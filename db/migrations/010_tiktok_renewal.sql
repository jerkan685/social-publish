-- Schedule metadata contains no token, scopes or provider account identifier.
ALTER TABLE sp_provider_tiktok_connections ADD COLUMN renewal_due_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE INDEX sp_provider_tiktok_renewal_due ON sp_provider_tiktok_connections(renewal_due_at,workspace_id) WHERE state='active';
CREATE INDEX sp_provider_tiktok_renewal_lease ON sp_provider_tiktok_connections(lease_until,workspace_id) WHERE state IN ('refreshing','revoking');
