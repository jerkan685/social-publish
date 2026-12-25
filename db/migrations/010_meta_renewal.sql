-- Persist deadlines for unattended maintenance; the credential and verified
-- expiry remain encrypted and authoritative. Existing connections are inspected
-- once to compute a deadline. Install independently of TikTok.
ALTER TABLE sp_provider_meta_connections ADD COLUMN renewal_due_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE INDEX sp_provider_meta_renewal_due ON sp_provider_meta_connections(provider,renewal_due_at,workspace_id) WHERE state='active';
CREATE INDEX sp_provider_meta_renewal_lease ON sp_provider_meta_connections(provider,lease_until,workspace_id) WHERE state='refreshing';
