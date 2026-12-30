-- Each browser that is signed in. The cookie carries the id with a signature,
-- so an id alone, such as from a copy of this database, does not sign in.
CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    -- How it began: 'github', 'link' or 'secret'.
    method TEXT NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

-- One-time sign-in links. Only a hash of the code is here.
CREATE TABLE login_codes (
    code_hash TEXT PRIMARY KEY,
    expires_at TEXT NOT NULL
);

-- The GitHub account that signs in to this server. The id stays the same when
-- the account gets another name.
CREATE TABLE owner_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    github_user_id INTEGER NOT NULL,
    github_login TEXT NOT NULL,
    linked_at TEXT NOT NULL
);

-- Where the GitHub App may send people back after a sign-in.
CREATE TABLE github_sign_in_addresses (
    url TEXT PRIMARY KEY
);
