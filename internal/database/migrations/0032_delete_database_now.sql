-- A deleted database is removed at once, so nothing is left to say what its
-- backups were. The names are copied here just before the database goes, and
-- they are empty while it exists. The ids are not references, because the
-- project can go too.
ALTER TABLE database_backups ADD COLUMN service_name TEXT NOT NULL DEFAULT '';
ALTER TABLE database_backups ADD COLUMN application_id TEXT NOT NULL DEFAULT '';
ALTER TABLE database_backups ADD COLUMN application_name TEXT NOT NULL DEFAULT '';
ALTER TABLE database_backups ADD COLUMN environment_id TEXT NOT NULL DEFAULT '';
ALTER TABLE database_backups ADD COLUMN environment_name TEXT NOT NULL DEFAULT '';

-- The delete that waits for this backup. Empty for every other backup.
ALTER TABLE database_backups ADD COLUMN delete_operation_id TEXT NOT NULL DEFAULT '';
