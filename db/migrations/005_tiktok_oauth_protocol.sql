-- Disabled provider foundation. Separate from all simulated OAuth data.
CREATE TABLE sp_provider_tiktok_flows (
  workspace_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  configuration_hash text NOT NULL CHECK (configuration_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
  claim_id uuid, lease_until timestamptz,
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
-- Deliberately no session FK: a logout cannot erase evidence of an in-flight exchange.
CREATE TABLE sp_provider_tiktok_connections (
  workspace_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  configuration_hash text NOT NULL CHECK (configuration_hash ~ '^[a-f0-9]{64}$'),
  revision integer NOT NULL CHECK (revision>0),
  state text NOT NULL CHECK (state IN ('active','refreshing','revoking','uncertain','reconnect_required')),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object' AND octet_length(envelope::text)<=50000),
  claim_id uuid, lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state IN ('refreshing','revoking'))=(claim_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
