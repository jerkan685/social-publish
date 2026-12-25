-- Independent Meta OAuth foundation. No live routes, credentials, or posts enabled.
CREATE TABLE sp_provider_meta_flows (
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('instagram','facebook')),
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  configuration_identity text NOT NULL CHECK (char_length(configuration_identity)<=296 AND configuration_identity ~ '^(instagram|facebook):[0-9]{1,32}:[a-z0-9.-]+$' AND split_part(configuration_identity,':',1)=provider),
  browser_return_hash text UNIQUE CHECK (browser_return_hash IS NULL OR browser_return_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  claim_id uuid, lease_until timestamptz,
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  PRIMARY KEY (workspace_id,provider),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
CREATE TABLE sp_provider_meta_connections (
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('instagram','facebook')),
  id uuid NOT NULL UNIQUE, revision integer NOT NULL CHECK (revision>0),
  configuration_identity text NOT NULL CHECK (char_length(configuration_identity)<=296 AND configuration_identity ~ '^(instagram|facebook):[0-9]{1,32}:[a-z0-9.-]+$' AND split_part(configuration_identity,':',1)=provider),
  state text NOT NULL CHECK (state IN ('active','refreshing','uncertain','reconnect_required')),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object' AND octet_length(envelope::text)<=50000),
  claim_id uuid, lease_until timestamptz,
  CHECK ((state='refreshing')=(claim_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  PRIMARY KEY (workspace_id,provider),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
-- Facebook grants may only be used to choose a Page for five minutes, then discarded.
-- Never persist a list of Page credentials or silently choose the first Page.
CREATE TABLE sp_provider_facebook_selections (
  workspace_id uuid PRIMARY KEY, owner_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  configuration_identity text NOT NULL CHECK (char_length(configuration_identity)<=296 AND configuration_identity ~ '^facebook:[0-9]{1,32}:[a-z0-9.-]+$'),
  expires_at timestamptz NOT NULL,
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object' AND octet_length(envelope::text)<=50000),
  claim_id uuid, lease_until timestamptz,
  CHECK ((claim_id IS NULL)=(lease_until IS NULL)),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
