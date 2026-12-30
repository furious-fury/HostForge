-- What the operator changed on the General settings page, in one row. A column
-- that is NULL was never changed, so the value of the config file still counts.
CREATE TABLE server_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    app_memory_bytes INTEGER,
    app_cpu_millis INTEGER,
    deploy_concurrency INTEGER,
    session_ttl_minutes INTEGER,
    updated_at TEXT NOT NULL
);
