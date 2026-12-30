-- The first line of the deployed commit's message, so a list of deployments
-- can say what changed. It is read from the checked-out commit. Rows written
-- before this migration keep an empty message.
ALTER TABLE deployments ADD COLUMN commit_message TEXT NOT NULL DEFAULT '';
