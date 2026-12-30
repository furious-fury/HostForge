-- A Docker Compose app runs several containers. The part is the name of the
-- service in the Compose file. It is empty for an app with one container.
ALTER TABLE containers ADD COLUMN part TEXT NOT NULL DEFAULT '';

-- The part that gets the address of the app. Empty lets HostForge choose.
ALTER TABLE services ADD COLUMN public_part TEXT NOT NULL DEFAULT '';
