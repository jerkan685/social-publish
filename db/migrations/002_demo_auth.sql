-- Local simulation identities only. Exactly one owner per demo workspace.
CREATE TABLE sp_demo_users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email=lower(email)),
  password_salt text NOT NULL CHECK (password_salt ~ '^[a-f0-9]{64}$'),
  password_hash text NOT NULL CHECK (password_hash ~ '^[a-f0-9]{128}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sp_demo_workspaces (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL UNIQUE REFERENCES sp_demo_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,owner_id)
);
CREATE TABLE sp_demo_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
  FOREIGN KEY (workspace_id,user_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
CREATE INDEX sp_demo_sessions_user ON sp_demo_sessions(user_id,created_at);
CREATE INDEX sp_demo_sessions_expiry ON sp_demo_sessions(expires_at);
