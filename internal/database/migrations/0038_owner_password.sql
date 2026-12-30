-- The person who owns this server. The password works beside the GitHub
-- account. Only a slow hash of it is here.
CREATE TABLE owner_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    password_set_at TEXT NOT NULL DEFAULT ''
);

INSERT INTO owner_profile(id) VALUES(1);

-- The name on the GitHub profile, which the setup suggests.
ALTER TABLE owner_account ADD COLUMN github_name TEXT NOT NULL DEFAULT '';
