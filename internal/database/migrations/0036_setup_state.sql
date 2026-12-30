-- The dashboard also answers on its free sslip.io address.
ALTER TABLE onboarding_state ADD COLUMN free_address INTEGER NOT NULL DEFAULT 0;
-- When the address of HostForge last changed. What GitHub sent before that
-- says nothing about the address of today.
ALTER TABLE onboarding_state ADD COLUMN address_changed_at TEXT NOT NULL DEFAULT '';
-- The last webhook with a good signature since then.
ALTER TABLE onboarding_state ADD COLUMN webhook_received_at TEXT NOT NULL DEFAULT '';
-- When the first app went live, or when somebody ended the setup.
ALTER TABLE onboarding_state ADD COLUMN setup_finished_at TEXT NOT NULL DEFAULT '';

-- A server that is in use has no setup to do.
UPDATE onboarding_state
SET setup_finished_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')
WHERE bootstrap_complete=1 OR EXISTS(SELECT 1 FROM service_environments WHERE active_deployment_id<>'');
