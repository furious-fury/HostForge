package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

const (
	FileBackupOperationKind  = "files_backup"
	FileRestoreOperationKind = "files_restore"

	// safetyFileBackupDays is the least time that the files from before a
	// restore stay.
	safetyFileBackupDays = 7
)

var (
	ErrFileBackupNotFound    = errors.New("file_backup_not_found")
	ErrFileBackupBusy        = errors.New("file_backup_busy")
	ErrFileBackupUnusable    = errors.New("file_backup_unusable")
	ErrFileBackupNoFiles     = errors.New("file_backup_no_files")
	ErrFileBackupNoSchedule  = errors.New("file_backup_no_schedule")
	ErrFileBackupDestination = errors.New("backup_destination_not_found")
	ErrFileRestoreJobRuns    = errors.New("file_restore_job_runs")
)

// FileBackupSchedule says when the files of one app in one environment are
// backed up, and where the backups go.
type FileBackupSchedule struct {
	ServiceID       string    `json:"-"`
	EnvironmentID   string    `json:"-"`
	DestinationID   string    `json:"destination_id"`
	Enabled         bool      `json:"enabled"`
	Schedule        string    `json:"schedule"`
	Timezone        string    `json:"timezone"`
	RetentionDays   int       `json:"retention_days"`
	NextScheduledAt time.Time `json:"next_scheduled_at"`
}

// FileBackup is one copy of all storage folders of an app.
type FileBackup struct {
	ID              string    `json:"id"`
	OperationID     string    `json:"-"`
	ServiceID       string    `json:"service_id"`
	ServiceName     string    `json:"service_name"`
	ApplicationID   string    `json:"application_id"`
	ApplicationName string    `json:"application_name"`
	EnvironmentID   string    `json:"environment_id"`
	EnvironmentName string    `json:"environment_name"`
	DestinationID   string    `json:"destination_id"`
	Status          string    `json:"status"`
	TriggerKind     string    `json:"trigger_kind"`
	Folders         []string  `json:"folders"`
	FilesSize       int64     `json:"files_size"`
	StoredSize      int64     `json:"stored_size"`
	ObjectKey       string    `json:"-"`
	Checksum        string    `json:"-"`
	EncryptedKey    []byte    `json:"-"`
	ErrorCode       string    `json:"error_code,omitempty"`
	ErrorMessage    string    `json:"error_message,omitempty"`
	CompletedAt     time.Time `json:"completed_at"`
	ExpiresAt       time.Time `json:"expires_at"`
	CreatedAt       time.Time `json:"created_at"`
}

// FileRestore puts a backup in place of the files that an app has now.
type FileRestore struct {
	OperationID     string    `json:"id"`
	BackupID        string    `json:"backup_id"`
	SafetyBackupID  string    `json:"safety_backup_id"`
	Status          string    `json:"status"`
	Step            string    `json:"step"`
	ErrorCode       string    `json:"error_code,omitempty"`
	BackupCreatedAt time.Time `json:"backup_created_at"`
	CreatedAt       time.Time `json:"created_at"`
}

// AppWithFiles is an app that has files to back up in one environment.
type AppWithFiles struct {
	ServiceID         string        `json:"service_id"`
	ServiceName       string        `json:"service_name"`
	ApplicationID     string        `json:"application_id"`
	ApplicationName   string        `json:"application_name"`
	EnvironmentID     string        `json:"environment_id"`
	EnvironmentName   string        `json:"environment_name"`
	Volumes           []FileVolume  `json:"folders"`
	LastBackup        *ListedBackup `json:"last_backup,omitempty"`
	BackupSchedule    string        `json:"backup_schedule,omitempty"`
	BackupTimezone    string        `json:"backup_timezone,omitempty"`
	BackupDestination string        `json:"backup_destination,omitempty"`
	NextBackupAt      *time.Time    `json:"next_backup_at,omitempty"`
}

// FileVolume is a storage folder of an app in one environment.
type FileVolume struct {
	Name string `json:"-"`
	Path string `json:"path"`
	// SizeBytes is left out when Docker did not say it.
	SizeBytes *int64 `json:"size_bytes,omitempty"`
}

// ListFileVolumes returns the folders of an app that have files in an
// environment. What does not start with / belongs to Docker Compose, which has
// no backups yet.
func (s *Store) ListFileVolumes(ctx context.Context, serviceID, environmentID string) ([]FileVolume, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT v.name,f.path FROM app_volumes v JOIN service_storage f ON f.id=v.storage_id
		WHERE f.service_id=? AND v.environment_id=? AND f.path LIKE '/%' ORDER BY f.path`, serviceID, environmentID)
	if err != nil {
		return nil, fmt.Errorf("list file volumes: %w", err)
	}
	defer rows.Close()
	volumes := []FileVolume{}
	for rows.Next() {
		var volume FileVolume
		if err := rows.Scan(&volume.Name, &volume.Path); err != nil {
			return nil, fmt.Errorf("scan file volume: %w", err)
		}
		volumes = append(volumes, volume)
	}
	return volumes, rows.Err()
}

// HasFilesToBackUp says whether an app has a storage folder, or still has
// backups from when it had one. The volumes of a Compose file have a name
// instead of a path, and no backups yet.
func (s *Store) HasFilesToBackUp(ctx context.Context, serviceID string) (bool, error) {
	var has bool
	err := s.db.QueryRowContext(ctx, `
		SELECT EXISTS(SELECT 1 FROM service_storage WHERE service_id=? AND path LIKE '/%')
		    OR EXISTS(SELECT 1 FROM file_backups WHERE service_id=?)`, serviceID, serviceID).Scan(&has)
	if err != nil {
		return false, fmt.Errorf("look for files to back up: %w", err)
	}
	return has, nil
}

// ListAppsWithFiles returns every app and environment that has files to back up.
func (s *Store) ListAppsWithFiles(ctx context.Context) ([]AppWithFiles, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT s.id,s.name,a.id,a.name,e.id,e.name,v.name,f.path,
		       b.status,b.created_at,
		       COALESCE(p.schedule,''),COALESCE(p.timezone,''),COALESCE(place.name,''),COALESCE(p.next_scheduled_at,'')
		FROM app_volumes v
		JOIN service_storage f ON f.id=v.storage_id
		JOIN services s ON s.id=f.service_id
		JOIN applications a ON a.id=s.application_id
		JOIN environments e ON e.id=v.environment_id
		LEFT JOIN file_backup_schedules p ON p.service_id=s.id AND p.environment_id=e.id AND p.enabled=1
		LEFT JOIN backup_destinations place ON place.id=p.destination_id
		LEFT JOIN file_backups b ON b.id=(
		    SELECT newest.id FROM file_backups newest WHERE newest.service_id=s.id AND newest.environment_id=e.id
		    ORDER BY newest.created_at DESC,newest.id DESC LIMIT 1
		)
		WHERE f.path LIKE '/%'
		ORDER BY a.name COLLATE NOCASE,a.id,s.name COLLATE NOCASE,s.id,e.created_at,e.id,f.path`)
	if err != nil {
		return nil, fmt.Errorf("list apps with files: %w", err)
	}
	defer rows.Close()
	apps := []AppWithFiles{}
	for rows.Next() {
		var app AppWithFiles
		var volume FileVolume
		var status, created sql.NullString
		var next string
		if err := rows.Scan(&app.ServiceID, &app.ServiceName, &app.ApplicationID, &app.ApplicationName, &app.EnvironmentID, &app.EnvironmentName,
			&volume.Name, &volume.Path, &status, &created, &app.BackupSchedule, &app.BackupTimezone, &app.BackupDestination, &next); err != nil {
			return nil, fmt.Errorf("scan app with files: %w", err)
		}
		if last := len(apps) - 1; last >= 0 && apps[last].ServiceID == app.ServiceID && apps[last].EnvironmentID == app.EnvironmentID {
			apps[last].Volumes = append(apps[last].Volumes, volume)
			continue
		}
		app.Volumes = []FileVolume{volume}
		if status.Valid {
			app.LastBackup = &ListedBackup{Status: status.String, CreatedAt: parseTime(created.String)}
		}
		if at := parseTime(next); !at.IsZero() {
			app.NextBackupAt = &at
		}
		apps = append(apps, app)
	}
	return apps, rows.Err()
}

const fileBackupScheduleColumns = `service_id,environment_id,destination_id,enabled,schedule,timezone,retention_days,next_scheduled_at`

func scanFileBackupSchedule(row rowScanner) (FileBackupSchedule, error) {
	var item FileBackupSchedule
	var next string
	err := row.Scan(&item.ServiceID, &item.EnvironmentID, &item.DestinationID, &item.Enabled, &item.Schedule, &item.Timezone, &item.RetentionDays, &next)
	item.NextScheduledAt = parseTime(next)
	return item, err
}

// GetFileBackupSchedule returns ErrFileBackupNoSchedule when nobody made one.
func (s *Store) GetFileBackupSchedule(ctx context.Context, serviceID, environmentID string) (FileBackupSchedule, error) {
	item, err := scanFileBackupSchedule(s.db.QueryRowContext(ctx, `SELECT `+fileBackupScheduleColumns+` FROM file_backup_schedules WHERE service_id=? AND environment_id=?`, serviceID, environmentID))
	if errors.Is(err, sql.ErrNoRows) {
		return FileBackupSchedule{}, ErrFileBackupNoSchedule
	}
	if err != nil {
		return FileBackupSchedule{}, fmt.Errorf("read file backup schedule: %w", err)
	}
	return item, nil
}

func (s *Store) SaveFileBackupSchedule(ctx context.Context, item FileBackupSchedule) error {
	if _, err := s.GetBackupDestination(ctx, item.DestinationID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrFileBackupDestination
		}
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO file_backup_schedules(`+fileBackupScheduleColumns+`,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(service_id,environment_id) DO UPDATE SET destination_id=excluded.destination_id,enabled=excluded.enabled,schedule=excluded.schedule,
		    timezone=excluded.timezone,retention_days=excluded.retention_days,next_scheduled_at=excluded.next_scheduled_at,updated_at=excluded.updated_at`,
		item.ServiceID, item.EnvironmentID, item.DestinationID, item.Enabled, item.Schedule, item.Timezone, item.RetentionDays, formatOptionalTime(item.NextScheduledAt), now, now); err != nil {
		return fmt.Errorf("save file backup schedule: %w", err)
	}
	return nil
}

func (s *Store) ListDueFileBackupSchedules(ctx context.Context, at time.Time) ([]FileBackupSchedule, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+fileBackupScheduleColumns+` FROM file_backup_schedules
		WHERE enabled=1 AND next_scheduled_at<>'' AND next_scheduled_at<=? ORDER BY next_scheduled_at,service_id,environment_id`, at.UTC().Format(time.RFC3339))
	if err != nil {
		return nil, fmt.Errorf("list due file backups: %w", err)
	}
	defer rows.Close()
	var due []FileBackupSchedule
	for rows.Next() {
		item, err := scanFileBackupSchedule(rows)
		if err != nil {
			return nil, fmt.Errorf("scan due file backup: %w", err)
		}
		due = append(due, item)
	}
	return due, rows.Err()
}

func (s *Store) SetNextFileBackup(ctx context.Context, serviceID, environmentID string, next time.Time) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE file_backup_schedules SET next_scheduled_at=? WHERE service_id=? AND environment_id=?`,
		formatOptionalTime(next), serviceID, environmentID); err != nil {
		return fmt.Errorf("set next file backup: %w", err)
	}
	return nil
}

const fileBackupColumns = `b.id,b.operation_id,b.service_id,b.service_name,b.application_id,b.application_name,b.environment_id,b.environment_name,COALESCE(b.destination_id,''),
	b.status,b.trigger_kind,b.folders,b.files_size,b.stored_size,b.object_key,b.checksum,b.encrypted_data_key,b.error_code,b.error_message,b.completed_at,b.expires_at,b.created_at`

func (s *Store) queryFileBackups(ctx context.Context, where string, args ...any) ([]FileBackup, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+fileBackupColumns+` FROM file_backups b `+where, args...)
	if err != nil {
		return nil, fmt.Errorf("list file backups: %w", err)
	}
	defer rows.Close()
	backups := []FileBackup{}
	for rows.Next() {
		var item FileBackup
		var folders, completed, expires, created string
		if err := rows.Scan(&item.ID, &item.OperationID, &item.ServiceID, &item.ServiceName, &item.ApplicationID, &item.ApplicationName, &item.EnvironmentID, &item.EnvironmentName, &item.DestinationID,
			&item.Status, &item.TriggerKind, &folders, &item.FilesSize, &item.StoredSize, &item.ObjectKey, &item.Checksum, &item.EncryptedKey, &item.ErrorCode, &item.ErrorMessage, &completed, &expires, &created); err != nil {
			return nil, fmt.Errorf("scan file backup: %w", err)
		}
		if err := json.Unmarshal([]byte(folders), &item.Folders); err != nil {
			return nil, fmt.Errorf("read folders of file backup %s: %w", item.ID, err)
		}
		item.CompletedAt, item.ExpiresAt, item.CreatedAt = parseTime(completed), parseTime(expires), parseTime(created)
		backups = append(backups, item)
	}
	return backups, rows.Err()
}

func (s *Store) oneFileBackup(ctx context.Context, where string, args ...any) (FileBackup, error) {
	backups, err := s.queryFileBackups(ctx, where, args...)
	if err != nil {
		return FileBackup{}, err
	}
	if len(backups) == 0 {
		return FileBackup{}, ErrFileBackupNotFound
	}
	return backups[0], nil
}

func (s *Store) GetFileBackup(ctx context.Context, id string) (FileBackup, error) {
	return s.oneFileBackup(ctx, `WHERE b.id=?`, strings.TrimSpace(id))
}

func (s *Store) GetFileBackupOfOperation(ctx context.Context, operationID string) (FileBackup, error) {
	return s.oneFileBackup(ctx, `WHERE b.operation_id=?`, operationID)
}

func (s *Store) ListFileBackups(ctx context.Context, serviceID, environmentID string) ([]FileBackup, error) {
	return s.queryFileBackups(ctx, `WHERE b.service_id=? AND b.environment_id=? ORDER BY b.created_at DESC,b.id DESC LIMIT 100`, serviceID, environmentID)
}

// ListDeletedAppFileBackups returns the usable backups whose app or
// environment is gone.
func (s *Store) ListDeletedAppFileBackups(ctx context.Context) ([]FileBackup, error) {
	return s.queryFileBackups(ctx, `
		WHERE b.status='success' AND (b.service_id NOT IN (SELECT id FROM services) OR b.environment_id NOT IN (SELECT id FROM environments))
		ORDER BY b.created_at DESC,b.id DESC`)
}

// fileWorkTx finds a backup or a restore of the same files that is not done.
// Only one can exist at a time, so a backup never reads half-replaced files.
func fileWorkTx(ctx context.Context, tx *sql.Tx, serviceID, environmentID string) (bool, error) {
	var busy bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM operations WHERE kind IN (?,?) AND status IN ('queued','running') AND service_id=? AND environment_id=?)`,
		FileBackupOperationKind, FileRestoreOperationKind, serviceID, environmentID).Scan(&busy)
	if err != nil {
		return false, fmt.Errorf("check for a running file backup: %w", err)
	}
	return busy, nil
}

type newFileBackup struct {
	serviceID, environmentID, destinationID, trigger, operationID string
	retentionDays                                                 int
}

func insertFileBackupTx(ctx context.Context, tx *sql.Tx, in newFileBackup, now time.Time) (string, error) {
	id, stamp := newID(), now.Format(time.RFC3339)
	result, err := tx.ExecContext(ctx, `
		INSERT INTO file_backups(id,operation_id,service_id,service_name,application_id,application_name,environment_id,environment_name,destination_id,status,trigger_kind,expires_at,created_at,updated_at)
		SELECT ?,?,s.id,s.name,a.id,a.name,e.id,e.name,?,'queued',?,?,?,?
		FROM services s JOIN applications a ON a.id=s.application_id JOIN environments e ON e.application_id=a.id
		WHERE s.id=? AND e.id=?`,
		id, in.operationID, in.destinationID, in.trigger, now.AddDate(0, 0, in.retentionDays).Format(time.RFC3339), stamp, stamp, in.serviceID, in.environmentID)
	if err != nil {
		return "", fmt.Errorf("add file backup: %w", err)
	}
	if added, _ := result.RowsAffected(); added != 1 {
		return "", ErrEnvironmentNotFound
	}
	return id, nil
}

// QueueFileBackup backs up the files of an app as its schedule says, also when
// the schedule is off.
func (s *Store) QueueFileBackup(ctx context.Context, schedule FileBackupSchedule, trigger, actor string) (FileBackup, error) {
	volumes, err := s.ListFileVolumes(ctx, schedule.ServiceID, schedule.EnvironmentID)
	if err != nil {
		return FileBackup{}, err
	}
	if len(volumes) == 0 {
		return FileBackup{}, ErrFileBackupNoFiles
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return FileBackup{}, err
	}
	defer tx.Rollback()
	busy, err := fileWorkTx(ctx, tx, schedule.ServiceID, schedule.EnvironmentID)
	if err != nil {
		return FileBackup{}, err
	}
	if busy {
		return FileBackup{}, ErrFileBackupBusy
	}
	now, operationID := time.Now().UTC(), newID()
	id, err := insertFileBackupTx(ctx, tx, newFileBackup{
		serviceID: schedule.ServiceID, environmentID: schedule.EnvironmentID, destinationID: schedule.DestinationID,
		trigger: trigger, operationID: operationID, retentionDays: schedule.RetentionDays,
	}, now)
	if err != nil {
		return FileBackup{}, err
	}
	if err := insertOperationTx(ctx, tx, NewOperationInput{
		ID: operationID, Kind: FileBackupOperationKind, LockKey: "files:" + schedule.ServiceID + ":" + schedule.EnvironmentID,
		ServiceID: schedule.ServiceID, EnvironmentID: schedule.EnvironmentID, Actor: actor,
	}, now); err != nil {
		return FileBackup{}, err
	}
	if err := tx.Commit(); err != nil {
		return FileBackup{}, err
	}
	return s.GetFileBackup(ctx, id)
}

// QueueFileRestore puts a backup back. lockKey is the one of the deploys of the
// app: a restore stops the app, so the two take turns.
func (s *Store) QueueFileRestore(ctx context.Context, backup FileBackup, lockKey, actor string) error {
	if backup.Status != "success" || backup.DestinationID == "" {
		return ErrFileBackupUnusable
	}
	destinationID, retentionDays := backup.DestinationID, safetyFileBackupDays
	schedule, err := s.GetFileBackupSchedule(ctx, backup.ServiceID, backup.EnvironmentID)
	switch {
	case err == nil:
		destinationID, retentionDays = schedule.DestinationID, max(schedule.RetentionDays, safetyFileBackupDays)
	case !errors.Is(err, ErrFileBackupNoSchedule):
		return err
	}
	volumes, err := s.ListFileVolumes(ctx, backup.ServiceID, backup.EnvironmentID)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(volumes, func(volume FileVolume) bool { return slices.Contains(backup.Folders, volume.Path) }) {
		return ErrFileBackupNoFiles
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	busy, err := fileWorkTx(ctx, tx, backup.ServiceID, backup.EnvironmentID)
	if err != nil {
		return err
	}
	if busy {
		return ErrFileBackupBusy
	}
	// A job writes to the same files.
	var jobRuns bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM operations WHERE kind=? AND status IN ('queued','running') AND service_id=? AND environment_id=?)`,
		ScheduledJobOperationKind, backup.ServiceID, backup.EnvironmentID).Scan(&jobRuns); err != nil {
		return fmt.Errorf("check for running jobs: %w", err)
	}
	if jobRuns {
		return ErrFileRestoreJobRuns
	}
	now, operationID := time.Now().UTC(), newID()
	safetyID, err := insertFileBackupTx(ctx, tx, newFileBackup{
		serviceID: backup.ServiceID, environmentID: backup.EnvironmentID, destinationID: destinationID,
		trigger: "safety", operationID: operationID, retentionDays: retentionDays,
	}, now)
	if err != nil {
		return err
	}
	if err := insertOperationTx(ctx, tx, NewOperationInput{
		ID: operationID, Kind: FileRestoreOperationKind, LockKey: lockKey,
		ServiceID: backup.ServiceID, EnvironmentID: backup.EnvironmentID, Actor: actor,
	}, now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO file_restores(operation_id,backup_id,safety_backup_id,created_at) VALUES(?,?,?,?)`,
		operationID, backup.ID, safetyID, now.Format(time.RFC3339)); err != nil {
		return fmt.Errorf("add file restore: %w", err)
	}
	return tx.Commit()
}

const fileRestoreSelect = `
	SELECT r.operation_id,r.backup_id,r.safety_backup_id,o.status,o.progress_step,o.error_code,b.created_at,r.created_at
	FROM file_restores r JOIN operations o ON o.id=r.operation_id JOIN file_backups b ON b.id=r.backup_id `

func scanFileRestore(row rowScanner) (FileRestore, error) {
	var item FileRestore
	var backupCreated, created string
	if err := row.Scan(&item.OperationID, &item.BackupID, &item.SafetyBackupID, &item.Status, &item.Step, &item.ErrorCode, &backupCreated, &created); err != nil {
		return FileRestore{}, fmt.Errorf("read file restore: %w", err)
	}
	item.BackupCreatedAt, item.CreatedAt = parseTime(backupCreated), parseTime(created)
	return item, nil
}

func (s *Store) GetFileRestore(ctx context.Context, operationID string) (FileRestore, error) {
	return scanFileRestore(s.db.QueryRowContext(ctx, fileRestoreSelect+`WHERE r.operation_id=?`, operationID))
}

// LastFileRestore returns the newest restore of an app, or nil.
func (s *Store) LastFileRestore(ctx context.Context, serviceID, environmentID string) (*FileRestore, error) {
	item, err := scanFileRestore(s.db.QueryRowContext(ctx, fileRestoreSelect+`WHERE o.service_id=? AND o.environment_id=? ORDER BY r.created_at DESC,o.rowid DESC LIMIT 1`, serviceID, environmentID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (s *Store) SetOperationStep(ctx context.Context, id, step string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE operations SET progress_step=?,updated_at=? WHERE id=? AND status='running'`, step, time.Now().UTC().Format(time.RFC3339Nano), id); err != nil {
		return fmt.Errorf("set operation step: %w", err)
	}
	return nil
}

func (s *Store) StartFileBackup(ctx context.Context, id string, folders []string) error {
	encoded, err := json.Marshal(folders)
	if err != nil {
		return err
	}
	return s.updateFileBackup(ctx, `status='running',folders=?`, id, `status IN ('queued','running')`, string(encoded))
}

type FinishedFileBackup struct {
	ObjectKey, Checksum   string
	FilesSize, StoredSize int64
	EncryptedKey          []byte
}

func (s *Store) FinishFileBackup(ctx context.Context, id string, in FinishedFileBackup) error {
	return s.updateFileBackup(ctx, `status='success',object_key=?,checksum=?,files_size=?,stored_size=?,encrypted_data_key=?,completed_at=?`, id, `status='running'`,
		in.ObjectKey, in.Checksum, in.FilesSize, in.StoredSize, in.EncryptedKey, time.Now().UTC().Format(time.RFC3339))
}

func (s *Store) FailFileBackup(ctx context.Context, id, code, message string) error {
	return s.updateFileBackup(ctx, `status='failed',error_code=?,error_message=?,completed_at=?`, id, `status IN ('queued','running')`, code, message, time.Now().UTC().Format(time.RFC3339))
}

func (s *Store) updateFileBackup(ctx context.Context, set, id, condition string, args ...any) error {
	args = append(args, time.Now().UTC().Format(time.RFC3339), id)
	result, err := s.db.ExecContext(ctx, `UPDATE file_backups SET `+set+`,updated_at=? WHERE id=? AND `+condition, args...)
	if err != nil {
		return fmt.Errorf("update file backup: %w", err)
	}
	if changed, _ := result.RowsAffected(); changed != 1 {
		return ErrFileBackupNotFound
	}
	return nil
}

// fileBackupIsUsed is true for a backup that a restore still needs.
const fileBackupIsUsed = `EXISTS(SELECT 1 FROM file_restores r JOIN operations o ON o.id=r.operation_id WHERE (r.backup_id=b.id OR r.safety_backup_id=b.id) AND o.status IN ('queued','running'))`

// ListExpiredFileBackups returns the backups whose date passed, and those whose
// deletion did not get to its end. The last good backup of an app that still
// exists stays.
func (s *Store) ListExpiredFileBackups(ctx context.Context, at time.Time) ([]FileBackup, error) {
	return s.queryFileBackups(ctx, `
		WHERE (b.status='deleting' OR b.status='failed' AND b.expires_at<=?1 OR b.status='success' AND b.expires_at<=?1 AND (
		    NOT EXISTS (SELECT 1 FROM service_environments se WHERE se.service_id=b.service_id AND se.environment_id=b.environment_id)
		    OR EXISTS (SELECT 1 FROM file_backups newer
		        WHERE newer.service_id=b.service_id AND newer.environment_id=b.environment_id AND newer.status='success' AND (newer.created_at,newer.id)>(b.created_at,b.id))))
		  AND NOT `+fileBackupIsUsed+` ORDER BY b.expires_at,b.id LIMIT 100`, at.UTC().Format(time.RFC3339))
}

// StartFileBackupDeletion marks a backup, so that nobody restores it while its
// object in the bucket goes away.
func (s *Store) StartFileBackupDeletion(ctx context.Context, id string) (FileBackup, error) {
	backup, err := s.GetFileBackup(ctx, id)
	if err != nil {
		return FileBackup{}, err
	}
	result, err := s.db.ExecContext(ctx, `UPDATE file_backups AS b SET status='deleting' WHERE b.id=? AND b.status IN ('success','failed','deleting') AND NOT `+fileBackupIsUsed, backup.ID)
	if err != nil {
		return FileBackup{}, fmt.Errorf("mark file backup for deletion: %w", err)
	}
	if changed, _ := result.RowsAffected(); changed != 1 {
		return FileBackup{}, ErrFileBackupBusy
	}
	return backup, nil
}

func (s *Store) DeleteFileBackupRecord(ctx context.Context, id string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM file_backups WHERE id=? AND status='deleting'`, id); err != nil {
		return fmt.Errorf("delete file backup record: %w", err)
	}
	return nil
}
