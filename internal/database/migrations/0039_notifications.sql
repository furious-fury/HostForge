-- Where HostForge sends messages.
CREATE TABLE notification_channels (
    id TEXT PRIMARY KEY,
    -- 'slack', 'discord', 'telegram' or 'email'.
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    -- What the service needs, as encrypted JSON: a webhook address, a bot token
    -- and a chat, or a mail server with its password.
    settings_ct BLOB NOT NULL,
    -- The kinds of messages it gets, with a comma between them.
    messages TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_sent_at TEXT NOT NULL DEFAULT '',
    -- Why the last message did not arrive. Empty after one that did.
    last_error TEXT NOT NULL DEFAULT ''
);

-- Messages that wait to be sent. A restart does not lose them.
CREATE TABLE notification_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    -- The page of the dashboard, without its address.
    path TEXT NOT NULL DEFAULT '',
    good INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- The last event that became a message, or did not need one.
CREATE TABLE notification_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_event_id INTEGER NOT NULL
);
INSERT INTO notification_state(id,last_event_id) SELECT 1,COALESCE(MAX(id),0) FROM platform_events;
