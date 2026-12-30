-- The folders of an app that keep their files after a deploy.
CREATE TABLE service_storage (
    id TEXT PRIMARY KEY,
    service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(service_id, path)
);

-- The Docker volumes with the files: one for each folder and environment. The
-- ids are no foreign keys on purpose. A row whose folder or environment is gone
-- stays, and says that HostForge must still delete the volume. A volume that is
-- not in this table is never deleted.
CREATE TABLE app_volumes (
    name TEXT PRIMARY KEY,
    storage_id TEXT NOT NULL,
    environment_id TEXT NOT NULL
);
