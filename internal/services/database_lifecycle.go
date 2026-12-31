package services

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/databases"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/workers"
	mobyclient "github.com/moby/moby/client"
)

// databaseDeleteWait is how long a delete waits before it looks again at work
// that it asked to stop, or at the last backup.
const databaseDeleteWait = time.Second

// databaseDeleteHandler removes a database in every environment: outside
// access, containers, volumes and records. Each step can run twice, so a delete
// that a restart interrupts goes on where it was.
type databaseDeleteHandler struct {
	databaseOperationHandler
}

// Ready holds the delete back until its last backups are in the backup storage.
// Nothing is touched before that, so a failed backup leaves the database as it was.
func (h *databaseDeleteHandler) Ready(ctx context.Context, op workers.Operation) (time.Duration, error) {
	backups, err := h.store.ListLastDatabaseBackups(ctx, op.ID)
	if err != nil {
		return 0, fmt.Errorf("read the last backups: %w", err)
	}
	var wait time.Duration
	for _, backup := range backups {
		switch backup.Status {
		case "success":
		case "queued", "running":
			wait = databaseDeleteWait
		default:
			reason := backup.ErrorMessage
			if reason == "" {
				reason = "the last backup was " + backup.Status
			}
			return 0, workers.Failf("database_last_backup_failed", "%s", reason)
		}
	}
	return wait, nil
}

func (h *databaseDeleteHandler) Handle(ctx context.Context, op workers.Operation) error {
	err := h.remove(ctx, op)
	if err == nil || ctx.Err() != nil {
		return err
	}
	return &workers.HandlerError{Code: PublicCode(err), Err: safeDatabaseOperationError(err)}
}

func (h *databaseDeleteHandler) remove(ctx context.Context, op workers.Operation) error {
	service, err := h.store.GetService(ctx, op.ServiceID)
	if errors.Is(err, repository.ErrServiceNotFound) || errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	databaseService, err := h.store.GetDatabaseService(ctx, op.ServiceID)
	if err != nil {
		return ErrCode("database_service_not_found", err)
	}
	step := func(name string, percent int) {
		_, _ = h.store.UpdateDatabaseOperation(ctx, op.ID, "running", name, percent, "", "")
	}

	step("stopping_work", 10)
	instances, err := h.store.BeginDatabaseServiceDeletion(ctx, op.ServiceID, op.ID)
	for errors.Is(err, repository.ErrDatabaseOperationRunning) {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(databaseDeleteWait):
		}
		instances, err = h.store.BeginDatabaseServiceDeletion(ctx, op.ServiceID, op.ID)
	}
	if err != nil {
		return err
	}

	step("outside_access", 30)
	for _, instance := range instances {
		if _, err := h.store.GetDatabaseGatewayRouteByInstance(ctx, instance.ID); errors.Is(err, repository.ErrDatabaseGatewayRouteNotFound) {
			continue
		} else if err != nil {
			return ErrCode("database_gateway_route_lookup_failed", err)
		}
		if h.cfg == nil || h.sealer == nil {
			return ErrCode("database_gateway_revocation_unavailable", errors.New("gateway configuration and encryption key are required to revoke external access"))
		}
		if err := revokePostgreSQLGatewayRouteForDeletion(ctx, h.log, h.cfg, h.store, h.sealer, h.dockerClient, instance, h.routeNotifier); err != nil {
			return ErrCode("database_gateway_revocation_failed", err)
		}
	}

	step("remove_container", 55)
	stopSeconds := 30
	if engine, ok := databases.Find(databaseService.Engine); ok {
		stopSeconds = engine.StopTimeoutSeconds
	}
	for _, instance := range instances {
		if err := docker.RemoveDatabaseContainers(ctx, h.dockerClient, instance.ID, stopSeconds); err != nil {
			return ErrCode("database_container_remove_failed", err)
		}
	}

	step("free_space", 80)
	return removeDatabaseData(ctx, h.log, h.store, h.dockerClient, service, instances, op.Actor)
}

// StartDatabasePurgeLoop removes databases that an older version deleted, once
// the seven days that it promised are over. A delete is immediate now, so this
// finds nothing on a new server.
func StartDatabasePurgeLoop(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) {
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			purgeDueDatabaseServices(ctx, log, store, dockerClient, time.Now().UTC())
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func purgeDueDatabaseServices(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, at time.Time) {
	due, err := store.ListDatabaseInstancesDueForPurge(ctx, at, 100)
	if err != nil {
		if log != nil {
			log.Error("list retained databases for purge failed", "error", err)
		}
		return
	}
	serviceIDs := map[string]struct{}{}
	for _, instance := range due {
		serviceIDs[instance.ServiceID] = struct{}{}
	}
	for serviceID := range serviceIDs {
		if err := purgeRetainedDatabase(ctx, log, store, dockerClient, serviceID); err != nil && log != nil {
			log.Error("purge retained database failed", "service_id", serviceID, "error", err)
		}
	}
}

func purgeRetainedDatabase(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, serviceID string) error {
	service, err := store.GetService(ctx, serviceID)
	if err != nil {
		return ErrCode("database_service_not_found", err)
	}
	instances, err := store.ListDatabaseInstances(ctx, serviceID)
	if err != nil {
		return ErrCode("database_instances_lookup_failed", err)
	}
	for _, instance := range instances {
		if instance.DeletedAt.IsZero() {
			return ErrCode("database_in_use", fmt.Errorf("instance %s is not deleted", instance.ID))
		}
	}
	return removeDatabaseData(ctx, log, store, dockerClient, service, instances, "system")
}

// removeDatabaseData removes the volumes and the records of a database that no
// container uses any more. Nobody can undo it.
func removeDatabaseData(ctx context.Context, log *slog.Logger, store *repository.Store, client *mobyclient.Client, service repository.Service, instances []repository.DatabaseInstance, actor string) error {
	for _, instance := range instances {
		if err := docker.RemoveManagedDatabaseVolume(ctx, client, instance.VolumeName, instance.ID); err != nil {
			return ErrCode("database_volume_purge_failed", err)
		}
		if log != nil {
			log.Info("database volume removed", "service_id", service.ID, "instance_id", instance.ID, "volume", instance.VolumeName)
		}
	}
	if err := store.RemoveDatabaseServiceRecords(ctx, service.ID); err != nil {
		return ErrCode("database_record_purge_failed", err)
	}
	if err := store.RecordPlatformEvent(ctx, repository.PlatformEventInput{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "database", Status: "deleted", Actor: strings.TrimSpace(actor), Message: "Database deleted", Detail: service.Name}); err != nil && log != nil {
		log.Warn("record the database delete failed", "service_id", service.ID, "error", err)
	}
	for _, instance := range instances {
		retained, err := store.EnvironmentHasRetainedDatabaseInstances(ctx, instance.EnvironmentID)
		if err == nil && !retained {
			_, err = docker.RemoveEnvironmentNetworkIfEmpty(ctx, client, instance.EnvironmentID)
		}
		if err != nil && log != nil {
			log.Warn("database environment network cleanup failed", "environment_id", instance.EnvironmentID, "error", err)
		}
	}
	return nil
}

// AppsThatUseDatabase finds the apps that have the internal address of this
// database in a variable, in any project. The address holds a random part, so a
// match is never by accident.
func AppsThatUseDatabase(ctx context.Context, store *repository.Store, sealer *envcrypt.Sealer, serviceID string) ([]repository.DatabaseUser, error) {
	instances, err := store.ListDatabaseInstances(ctx, serviceID)
	if err != nil {
		return nil, err
	}
	return appsThatUseInstances(ctx, store, sealer, instances)
}

func appsThatUseInstances(ctx context.Context, store *repository.Store, sealer *envcrypt.Sealer, instances []repository.DatabaseInstance) ([]repository.DatabaseUser, error) {
	users := []repository.DatabaseUser{}
	seen := map[repository.DatabaseUser]bool{}
	add := func(user repository.DatabaseUser) {
		if !seen[user] {
			seen[user] = true
			users = append(users, user)
		}
	}
	for _, instance := range instances {
		bound, err := store.ListDatabaseBindingUsers(ctx, instance.ID)
		if err != nil {
			return nil, err
		}
		for _, user := range bound {
			add(user)
		}
	}
	variables, err := store.ListSealedVariablesOfApps(ctx)
	if err != nil {
		return nil, err
	}
	for _, variable := range variables {
		value, err := sealer.Open(variable.ValueCT)
		if err != nil {
			return nil, err
		}
		for _, instance := range instances {
			if instance.NetworkAlias != "" && bytes.Contains(value, []byte(instance.NetworkAlias)) {
				add(variable.App)
			}
		}
		zeroBytes(value)
	}
	return users, nil
}
