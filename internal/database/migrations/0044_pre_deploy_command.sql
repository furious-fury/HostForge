-- A command that runs once in the new version before it goes live, such as a
-- database migration. A deployment keeps the one it ran with.
ALTER TABLE services ADD COLUMN pre_deploy_command TEXT NOT NULL DEFAULT '';
ALTER TABLE deployments ADD COLUMN pre_deploy_command TEXT NOT NULL DEFAULT '';
