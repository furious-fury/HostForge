-- How often HostForge cleans up and how much it keeps. NULL was never changed,
-- as for the other values here.
ALTER TABLE server_settings ADD COLUMN cleanup_hours INTEGER;
ALTER TABLE server_settings ADD COLUMN images_kept INTEGER;
ALTER TABLE server_settings ADD COLUMN build_log_days INTEGER;
ALTER TABLE server_settings ADD COLUMN build_cache_bytes INTEGER;
ALTER TABLE server_settings ADD COLUMN app_log_bytes INTEGER;

-- What the last cleanup did, in one row.
CREATE TABLE cleanup_result (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    finished_at TEXT NOT NULL,
    freed_bytes INTEGER NOT NULL,
    images INTEGER NOT NULL,
    containers INTEGER NOT NULL,
    build_logs INTEGER NOT NULL,
    folders INTEGER NOT NULL,
    failed TEXT NOT NULL
);
