-- Backups of the files that an app keeps in its storage folders. An app has one
-- schedule in each environment, and one backup holds all its folders.
CREATE TABLE file_backup_schedules (
    service_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    destination_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0, 1)),
    schedule TEXT NOT NULL,
    timezone TEXT NOT NULL,
    retention_days INTEGER NOT NULL CHECK(retention_days > 0),
    next_scheduled_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(service_id, environment_id),
    FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE CASCADE,
    FOREIGN KEY(environment_id) REFERENCES environments(id) ON DELETE CASCADE,
    FOREIGN KEY(destination_id) REFERENCES backup_destinations(id) ON DELETE RESTRICT
);

-- A backup stays when its app is deleted. So the ids of the app are not
-- references, and the names are those from when the backup was made.
CREATE TABLE file_backups (
    id TEXT PRIMARY KEY,
    operation_id TEXT NOT NULL,
    service_id TEXT NOT NULL,
    service_name TEXT NOT NULL,
    application_id TEXT NOT NULL,
    application_name TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    environment_name TEXT NOT NULL,
    destination_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'success', 'failed', 'deleting')),
    trigger_kind TEXT NOT NULL CHECK(trigger_kind IN ('manual', 'scheduled', 'safety')),
    -- The paths of the folders in the backup, as a JSON list.
    folders TEXT NOT NULL DEFAULT '[]',
    files_size INTEGER NOT NULL DEFAULT 0,
    stored_size INTEGER NOT NULL DEFAULT 0,
    object_key TEXT NOT NULL DEFAULT '',
    checksum TEXT NOT NULL DEFAULT '',
    encrypted_data_key BLOB NOT NULL DEFAULT x'',
    error_code TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    completed_at TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(destination_id) REFERENCES backup_destinations(id) ON DELETE SET NULL
);
CREATE INDEX idx_file_backups_app ON file_backups(service_id, environment_id, created_at);
CREATE INDEX idx_file_backups_operation ON file_backups(operation_id);

-- The operation of a restore has its status. The safety backup has the files
-- that the restore replaces.
CREATE TABLE file_restores (
    operation_id TEXT PRIMARY KEY,
    backup_id TEXT NOT NULL,
    safety_backup_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(operation_id) REFERENCES operations(id) ON DELETE CASCADE,
    FOREIGN KEY(backup_id) REFERENCES file_backups(id) ON DELETE CASCADE,
    FOREIGN KEY(safety_backup_id) REFERENCES file_backups(id) ON DELETE CASCADE
);
CREATE INDEX idx_file_restores_backup ON file_restores(backup_id);
CREATE INDEX idx_file_restores_safety ON file_restores(safety_backup_id);
