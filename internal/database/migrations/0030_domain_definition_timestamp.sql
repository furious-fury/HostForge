-- Separate "when this domain's definition last changed" from "when this row
-- was last written" (ADR-0002 §19.3).
--
-- The Caddy reconciler presumes the most-recently-changed domain guilty when
-- a fleet render fails validation, and it read that from updated_at. But the
-- reconciler writes updated_at itself: SetDomainsPublishState stamps every
-- published domain with one identical timestamp on every successful pass.
-- After a single success the whole fleet shares one second, the
-- most-recently-changed comparison never fires, and blame lands on whichever
-- domain happens to sort first by name. The heuristic therefore only ever
-- worked on a fleet that had never published -- which is to say, almost
-- never in a running install.
--
-- definition_updated_at moves only when the domain's own routable definition
-- moves: its name, or the service it points at. Publish state, ssl_status and
-- certificate bookkeeping all leave it alone.
--
-- It carries nanosecond precision, unlike every other timestamp in this
-- schema. Seconds cannot order two domains added in the same second, and
-- ordering is the only thing this column is for.
--
-- Existing rows seed from updated_at. That is the best estimate available and
-- exactly what updated_at meant for every row written before this migration.
ALTER TABLE domains ADD COLUMN definition_updated_at TEXT NOT NULL DEFAULT '';

UPDATE domains SET definition_updated_at=updated_at WHERE definition_updated_at='';
