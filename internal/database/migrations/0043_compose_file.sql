-- Where the Compose file is, from the root folder of the app. Empty lets
-- HostForge look for the usual names.
ALTER TABLE services ADD COLUMN compose_file TEXT NOT NULL DEFAULT '';
