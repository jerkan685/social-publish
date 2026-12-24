-- Durable simulation queue only. No real provider credentials, captions or side effects.
CREATE TABLE sp_demo_queue_batches (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{1,100}$'),
  payload_fingerprint text NOT NULL CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  media_id uuid NOT NULL,
  media_sha256 text NOT NULL CHECK (media_sha256 ~ '^[a-f0-9]{64}$'),
  consented_at timestamptz NOT NULL,
  scenario text NOT NULL CHECK (scenario IN ('success','transient_fb','uncertain_ig','exhausted_fb')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id),
  UNIQUE(workspace_id,idempotency_key),
  UNIQUE(workspace_id,id)
);
CREATE TABLE sp_demo_queue_jobs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('instagram','facebook','tiktok')),
  status text NOT NULL CHECK (status IN ('queued','processing','retry_wait','published','draft_ready','uncertain','failed')),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  due_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  error_code text CHECK (error_code IN ('TEMPORARY_REJECTION','RETRY_EXHAUSTED','UNCONFIRMED_EFFECT','LEASE_EXPIRED','MEDIA_UNAVAILABLE','CONSENT_EXPIRED')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,batch_id) REFERENCES sp_demo_queue_batches(workspace_id,id),
  UNIQUE(batch_id,platform),
  UNIQUE(workspace_id,id),
  CHECK ((status='processing') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
  CHECK ((status='queued' AND attempts=0) OR (status<>'queued' AND attempts>0)),
  CHECK (status NOT IN ('queued','processing','published','draft_ready') OR error_code IS NULL),
  CHECK (status NOT IN ('retry_wait','uncertain','failed') OR error_code IS NOT NULL),
  CHECK (status<>'published' OR platform<>'tiktok'),
  CHECK (status<>'draft_ready' OR platform='tiktok')
);
CREATE INDEX sp_demo_queue_due ON sp_demo_queue_jobs(due_at,id) WHERE status IN ('queued','retry_wait');
CREATE INDEX sp_demo_queue_leases ON sp_demo_queue_jobs(lease_until) WHERE status='processing';
CREATE INDEX sp_demo_queue_history ON sp_demo_queue_batches(workspace_id,created_at DESC,id DESC);
CREATE INDEX sp_demo_queue_media ON sp_demo_queue_batches(workspace_id,media_id);

CREATE TABLE sp_demo_queue_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL,
  job_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('enqueued','claimed','retry_requested','retry_wait','published','draft_ready','failed','uncertain','lease_expired')),
  attempt smallint NOT NULL CHECK (attempt BETWEEN 0 AND 3),
  error_code text CHECK (error_code IN ('TEMPORARY_REJECTION','RETRY_EXHAUSTED','UNCONFIRMED_EFFECT','LEASE_EXPIRED','MEDIA_UNAVAILABLE','CONSENT_EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(workspace_id,job_id) REFERENCES sp_demo_queue_jobs(workspace_id,id)
);
CREATE INDEX sp_demo_queue_event_job ON sp_demo_queue_events(job_id,id);
