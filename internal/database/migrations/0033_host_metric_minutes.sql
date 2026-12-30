-- The use of the server, one row per minute, so its history survives a restart
-- and goes back further than the samples in memory. `at` is the start of the
-- minute in Unix seconds. A minute without a row is a time without data.
CREATE TABLE host_metric_minutes (
    at INTEGER PRIMARY KEY,
    cpu_pct REAL NOT NULL,
    memory_pct REAL NOT NULL,
    disk_pct REAL NOT NULL,
    rx_bps REAL NOT NULL,
    tx_bps REAL NOT NULL
);
