-- Simulation-only records. No provider credentials, video bytes or captions are stored.
CREATE TABLE sp_demo_publications (
  workspace_id text NOT NULL CHECK (length(workspace_id) BETWEEN 1 AND 256),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[a-zA-Z0-9_-]{1,100}$'),
  payload_fingerprint text NOT NULL CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  batch_id uuid NOT NULL,
  result jsonb NOT NULL CHECK (
    jsonb_typeof(result) = 'object' AND result ? 'id' AND result ? 'simulation'
    AND result->>'id' = batch_id::text AND result->'simulation' = 'true'::jsonb
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, idempotency_key),
  UNIQUE (workspace_id, batch_id)
);
