package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	ErrDatabaseDeleteInProgress = errors.New("the database is already being deleted")
	ErrDatabaseOperationRunning = errors.New("database operation is currently running")
	// ErrDatabaseLastBackupUnavailable means that a last backup was asked for
	// and an environment has data that nothing can back up now.
	ErrDatabaseLastBackupUnavailable = errors.New("a last backup is not possible")
)

// lastDatabaseBackupRetentionDays is how long the backup from just before a
// delete stays, unless the database's own schedule keeps backups longer.
const lastDatabaseBackupRetentionDays = 30

// QueueDatabaseDeletion queues the removal of a database in every environment.
// With lastBackup it also queues one backup for each environment that has
// data, and the removal waits for all of them.
func (s *Store) QueueDatabaseDeletion(ctx context.Context, serviceID, actor string, lastBackup bool, maxTransfersPerHour int) (DatabaseOperation, error) {
	serviceID = strings.TrimSpace(serviceID)
	instances, err := s.ListDatabaseInstances(ctx, serviceID)
	if err != nil {
		return DatabaseOperation{}, err
	}
	if len(instances) == 0 {
		return DatabaseOperation{}, ErrDatabaseServiceNotFound
	}
	type job struct {
		input  databaseBackupInput
		backup DatabaseBackup
	}
	var backups []job
	if lastBackup {
		destinations, err := s.ListBackupDestinations(ctx)
		if err != nil {
			return DatabaseOperation{}, err
		}
		for _, instance := range instances {
			if instance.DockerContainerID == "" && instance.DeletedAt.IsZero() && instance.DesiredState != "deleted" {
				continue // It never ran, so it has no data.
			}
			if len(destinations) == 0 {
				return DatabaseOperation{}, ErrDatabaseLastBackupUnavailable
			}
			input := databaseBackupInput{instanceID: instance.ID, destinationID: destinations[0].ID, triggerKind: "manual", actor: actor, retentionDays: lastDatabaseBackupRetentionDays}
			policy, err := s.GetDatabaseBackupPolicy(ctx, instance.ID)
			if err == nil {
				input.destinationID, input.retentionDays = policy.DestinationID, max(policy.RetentionDays, lastDatabaseBackupRetentionDays)
			} else if !errors.Is(err, sql.ErrNoRows) {
				return DatabaseOperation{}, err
			}
			backup, err := s.newDatabaseBackup(ctx, input)
			if err != nil {
				return DatabaseOperation{}, fmt.Errorf("%w: %v", ErrDatabaseLastBackupUnavailable, err)
			}
			backups = append(backups, job{input, backup})
		}
	}

	now := time.Now().UTC()
	operation := DatabaseOperation{ID: newID(), ServiceID: serviceID, OperationType: "delete", Status: "queued", ProgressStep: "queued", Actor: strings.TrimSpace(actor), CreatedAt: now, UpdatedAt: now}
	if len(backups) > 0 {
		operation.ProgressStep = "waiting"
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return DatabaseOperation{}, err
	}
	defer tx.Rollback()
	var active int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM database_operations WHERE service_id=? AND operation_type='delete' AND status IN ('queued','running')`, serviceID).Scan(&active); err != nil {
		return DatabaseOperation{}, err
	}
	if active > 0 {
		return DatabaseOperation{}, ErrDatabaseDeleteInProgress
	}
	for _, item := range backups {
		item.backup.DeleteOperationID = operation.ID
		if err = enforceDatabaseTransferRateLimit(ctx, tx, now, maxTransfersPerHour); err != nil {
			return DatabaseOperation{}, err
		}
		if err = insertDatabaseBackupTx(ctx, tx, item.backup, serviceID, item.input.actor); err != nil {
			return DatabaseOperation{}, err
		}
	}
	stamp := now.Format(time.RFC3339)
	if _, err = tx.ExecContext(ctx, `
		INSERT INTO database_operations(
			id,service_id,database_instance_id,operation_type,status,progress_step,progress_percent,
			actor,created_at,updated_at
		) VALUES(?,?,NULL,'delete','queued',?,0,?,?,?)`,
		operation.ID, serviceID, operation.ProgressStep, operation.Actor, stamp, stamp); err != nil {
		return DatabaseOperation{}, err
	}
	if err = insertDatabaseOperationQueueRow(ctx, tx, operation.ID); err != nil {
		return DatabaseOperation{}, err
	}
	return operation, tx.Commit()
}

// ListLastDatabaseBackups returns the backups that a delete waits for.
func (s *Store) ListLastDatabaseBackups(ctx context.Context, deleteOperationID string) ([]DatabaseBackup, error) {
	return s.queryDatabaseBackups(ctx, `WHERE delete_operation_id=? ORDER BY id`, strings.TrimSpace(deleteOperationID))
}

// ListDeletedDatabaseBackups returns the usable backups of databases that are
// gone, newest first.
func (s *Store) ListDeletedDatabaseBackups(ctx context.Context) ([]DatabaseBackup, error) {
	return s.queryDatabaseBackups(ctx, `WHERE database_instance_id IS NULL AND status='success' ORDER BY created_at DESC,id DESC`)
}

// BeginDatabaseServiceDeletion takes the database out of use: it cancels the
// work that waits, disconnects the apps and blocks new work. The container ids
// stay, so that a delete that stops halfway can be tried again. operationID is
// the delete itself.
//
// While other work runs it asks that work to stop and returns
// ErrDatabaseOperationRunning; try again a moment later.
func (s *Store) BeginDatabaseServiceDeletion(ctx context.Context, serviceID, operationID string) ([]DatabaseInstance, error) {
	serviceID, operationID = strings.TrimSpace(serviceID), strings.TrimSpace(operationID)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var running int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM operations WHERE service_id=? AND id<>? AND status='running'`, serviceID, operationID).Scan(&running); err != nil {
		return nil, err
	}
	if running > 0 {
		if _, err = tx.ExecContext(ctx, `
			UPDATE operations SET cancel_requested_at=?,updated_at=?
			WHERE service_id=? AND id<>? AND status='running' AND cancel_requested_at=''`,
			now, now, serviceID, operationID); err != nil {
			return nil, err
		}
		if err = tx.Commit(); err != nil {
			return nil, err
		}
		return nil, ErrDatabaseOperationRunning
	}
	for _, table := range []string{"database_operations", "operations"} {
		if _, err = tx.ExecContext(ctx, `
			UPDATE `+table+`
			SET status='cancelled',progress_step='cancelled_by_delete',completed_at=?,lease_owner='',lease_expires_at='',updated_at=?
			WHERE service_id=? AND id<>? AND status='queued'`, now, now, serviceID, operationID); err != nil {
			return nil, err
		}
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM database_bindings WHERE database_instance_id IN (SELECT id FROM database_instances WHERE service_id=?)`, serviceID); err != nil {
		return nil, err
	}
	// A database from before this version can still be in its seven days. From
	// here on its data goes, so nothing may offer to restore it.
	result, err := tx.ExecContext(ctx, `UPDATE database_instances SET desired_state='deleted',status='purging',deleted_at='',purge_after='',updated_at=? WHERE service_id=?`, now, serviceID)
	if err != nil {
		return nil, err
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return nil, ErrDatabaseServiceNotFound
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.ListDatabaseInstances(ctx, serviceID)
}

// RemoveDatabaseServiceRecords forgets a database whose containers and volumes
// are gone. Its backups stay, and get the names they need to be found again.
func (s *Store) RemoveDatabaseServiceRecords(ctx context.Context, serviceID string) error {
	serviceID = strings.TrimSpace(serviceID)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var inUse int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM database_instances WHERE service_id=? AND desired_state<>'deleted'`, serviceID).Scan(&inUse); err != nil {
		return err
	}
	if inUse > 0 {
		return fmt.Errorf("database is still in use")
	}
	if _, err = tx.ExecContext(ctx, `
		UPDATE database_backups AS b
		SET service_name=svc.name,application_id=app.id,application_name=app.name,environment_id=env.id,environment_name=env.name
		FROM database_instances inst
		JOIN services svc ON svc.id=inst.service_id
		JOIN applications app ON app.id=svc.application_id
		JOIN environments env ON env.id=inst.environment_id
		WHERE b.database_instance_id=inst.id AND inst.service_id=?`, serviceID); err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `DELETE FROM services WHERE id=? AND service_type='database'`, serviceID)
	if err != nil {
		return err
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return ErrDatabaseServiceNotFound
	}
	return tx.Commit()
}

// SealedVariableOfApp is one variable that an app gets in one environment.
type SealedVariableOfApp struct {
	App     DatabaseUser
	ValueCT []byte
}

// DatabaseUser is an app that has the address of a database in a variable.
type DatabaseUser struct {
	ServiceID       string `json:"service_id"`
	ServiceName     string `json:"service_name"`
	ApplicationID   string `json:"application_id"`
	ApplicationName string `json:"application_name"`
	EnvironmentID   string `json:"environment_id"`
	EnvironmentName string `json:"environment_name"`
}

// ListSealedVariablesOfApps returns the variables of every app in every
// project. A variable for the whole environment comes once for each app.
func (s *Store) ListSealedVariablesOfApps(ctx context.Context) ([]SealedVariableOfApp, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT svc.id,svc.name,app.id,app.name,env.id,env.name,v.value_ct
		FROM environment_variables v
		JOIN services svc ON svc.application_id=v.application_id AND svc.service_type='application' AND (v.service_id IS NULL OR v.service_id=svc.id)
		JOIN applications app ON app.id=v.application_id
		JOIN environments env ON env.id=v.environment_id
		ORDER BY app.name,svc.name,env.name,svc.id,env.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SealedVariableOfApp{}
	for rows.Next() {
		var item SealedVariableOfApp
		if err := rows.Scan(&item.App.ServiceID, &item.App.ServiceName, &item.App.ApplicationID, &item.App.ApplicationName, &item.App.EnvironmentID, &item.App.EnvironmentName, &item.ValueCT); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// ListDatabaseBindingUsers returns the apps that HostForge connected to one
// database instance, from before the internal URL could be copied.
func (s *Store) ListDatabaseBindingUsers(ctx context.Context, instanceID string) ([]DatabaseUser, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT svc.id,svc.name,app.id,app.name,env.id,env.name
		FROM database_bindings b
		JOIN services svc ON svc.id=b.consumer_service_id
		JOIN applications app ON app.id=svc.application_id
		JOIN environments env ON env.id=b.environment_id
		WHERE b.database_instance_id=? ORDER BY svc.name`, strings.TrimSpace(instanceID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DatabaseUser{}
	for rows.Next() {
		var user DatabaseUser
		if err := rows.Scan(&user.ServiceID, &user.ServiceName, &user.ApplicationID, &user.ApplicationName, &user.EnvironmentID, &user.EnvironmentName); err != nil {
			return nil, err
		}
		out = append(out, user)
	}
	return out, rows.Err()
}
