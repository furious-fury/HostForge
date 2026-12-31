-- Commands that an app runs at fixed times. Each environment has its own.
CREATE TABLE scheduled_jobs (
    id TEXT PRIMARY KEY,
    service_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    schedule TEXT NOT NULL,
    timezone TEXT NOT NULL,
    timeout_minutes INTEGER NOT NULL CHECK(timeout_minutes > 0),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
    -- The last run that came to an end by itself failed.
    failing INTEGER NOT NULL DEFAULT 0 CHECK(failing IN (0, 1)),
    next_run_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(service_id, environment_id, name),
    FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE CASCADE,
    FOREIGN KEY(environment_id) REFERENCES environments(id) ON DELETE CASCADE
);

-- The operation of a run has its status, its times and why it failed.
CREATE TABLE scheduled_job_runs (
    operation_id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    -- The command as it was then.
    command TEXT NOT NULL,
    trigger_kind TEXT NOT NULL CHECK(trigger_kind IN ('manual', 'scheduled')),
    exit_code INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY(operation_id) REFERENCES operations(id) ON DELETE CASCADE,
    FOREIGN KEY(job_id) REFERENCES scheduled_jobs(id) ON DELETE CASCADE
);
CREATE INDEX idx_scheduled_job_runs_job ON scheduled_job_runs(job_id, created_at);
