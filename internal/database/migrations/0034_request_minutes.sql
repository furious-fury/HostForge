-- The requests to HostForge, one row per minute, because http_requests keeps
-- only the newest ones. `at` is the start of the minute in Unix seconds. A
-- minute without requests has a row with no time; without a row, HostForge did
-- not run.
CREATE TABLE request_minutes (
    at INTEGER PRIMARY KEY,
    requests INTEGER NOT NULL,
    p95_ms INTEGER
);
