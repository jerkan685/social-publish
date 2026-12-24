-- OAuth security sandbox only. No external providers or real tokens.
CREATE TABLE sp_demo_oauth_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('instagram','facebook','tiktok')),
  session_hash text NOT NULL REFERENCES sp_demo_sessions(token_hash) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE,
  UNIQUE (workspace_id,provider)
);
CREATE INDEX sp_demo_oauth_states_expiry ON sp_demo_oauth_states(expires_at);
CREATE TABLE sp_demo_oauth_connections (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('instagram','facebook','tiktok')),
  scopes text[] NOT NULL,
  encrypted_token text NOT NULL CHECK (length(encrypted_token) BETWEEN 1 AND 4096),
  nonce text NOT NULL CHECK (nonce ~ '^[a-f0-9]{24}$'),
  auth_tag text NOT NULL CHECK (auth_tag ~ '^[a-f0-9]{32}$'),
  key_version smallint NOT NULL CHECK (key_version=1),
  linked_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE,
  UNIQUE(workspace_id,provider)
);
