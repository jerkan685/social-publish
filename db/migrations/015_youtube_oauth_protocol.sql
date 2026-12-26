-- Independent YouTube OAuth 2.0 + PKCE durable foundation.
CREATE TABLE sp_provider_youtube_flows (
  id uuid NOT NULL UNIQUE,
  workspace_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  configuration_hash text NOT NULL CHECK (configuration_hash ~ '^[a-f0-9]{64}$'),
  browser_return_hash text UNIQUE CHECK (browser_return_hash IS NULL OR browser_return_hash ~ '^[a-f0-9]{64}$'),
  pkce_envelope jsonb NOT NULL CHECK (jsonb_typeof(pkce_envelope)='object' AND octet_length(pkce_envelope::text)<=10000),
  expires_at timestamptz NOT NULL,
  claim_id uuid, lease_until timestamptz,
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);

CREATE TABLE sp_provider_youtube_connections (
  workspace_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  revision integer NOT NULL CHECK (revision>0),
  configuration_hash text NOT NULL CHECK (configuration_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('active','refreshing','revoking','uncertain','reconnect_required')),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object' AND octet_length(envelope::text)<=50000),
  claim_id uuid, lease_until timestamptz,
  CHECK ((state IN ('refreshing','revoking'))=(claim_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
