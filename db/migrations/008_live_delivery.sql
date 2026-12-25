-- Independent real delivery records. No simulated remote IDs or worker jobs.
CREATE TABLE sp_live_batches (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, owner_id uuid NOT NULL,
 media_id uuid NOT NULL, media_sha256 text NOT NULL CHECK(media_sha256 ~ '^[a-f0-9]{64}$'),
 media_bytes integer NOT NULL CHECK(media_bytes BETWEEN 1 AND 104857600),
 request_key text NOT NULL CHECK(request_key ~ '^[a-zA-Z0-9_-]{1,100}$'),
 payload_fingerprint text NOT NULL CHECK(payload_fingerprint ~ '^[a-f0-9]{64}$'),
 consented_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(workspace_id,owner_id,request_key), UNIQUE(id,workspace_id),
 FOREIGN KEY(workspace_id,owner_id) REFERENCES sp_demo_workspaces(id,owner_id) ON DELETE CASCADE
);
CREATE TABLE sp_live_jobs (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL, batch_id uuid NOT NULL,
 platform text NOT NULL CHECK(platform IN ('instagram','facebook','tiktok')),
 connection_id uuid NOT NULL, connection_revision integer NOT NULL CHECK(connection_revision>0),
 mode text NOT NULL CHECK((platform='tiktok' AND mode='draft') OR (platform<>'tiktok' AND mode='reel')),
 caption text NOT NULL CHECK(char_length(caption)<=2200), is_ai_generated boolean NOT NULL,
 stage text NOT NULL CHECK(stage IN ('initialize','transfer','await_ready','publish','verify','completed','failed','uncertain')),
 outcome text CHECK(outcome IN ('published','draft_ready','published_by_user')),
 error_code text CHECK(error_code IN ('AUTHORIZATION_REQUIRED','QUOTA','REJECTED','UNCERTAIN','POLL_LIMIT')),
 checkpoint_revision integer NOT NULL DEFAULT 1 CHECK(checkpoint_revision>0),
 checkpoint jsonb NOT NULL CHECK(jsonb_typeof(checkpoint)='object' AND octet_length(checkpoint::text)<=20000),
 due_at timestamptz NOT NULL DEFAULT clock_timestamp(), claim_id uuid, lease_until timestamptz,
 grant_hash text UNIQUE CHECK(grant_hash IS NULL OR grant_hash ~ '^[a-f0-9]{64}$'),
 grant_until timestamptz,
 CHECK((claim_id IS NULL)=(lease_until IS NULL)),
 CHECK((grant_hash IS NULL)=(grant_until IS NULL)),
 CHECK((stage='completed')=(outcome IS NOT NULL)),
 CHECK(outcome IS NULL OR ((platform='tiktok' AND outcome IN ('draft_ready','published_by_user')) OR (platform<>'tiktok' AND outcome='published'))),
 UNIQUE(batch_id,platform),
 FOREIGN KEY(batch_id,workspace_id) REFERENCES sp_live_batches(id,workspace_id) ON DELETE CASCADE
);
CREATE INDEX sp_live_claim_due ON sp_live_jobs(due_at,id) WHERE claim_id IS NULL AND stage NOT IN ('completed','failed','uncertain');
CREATE TABLE sp_live_events (
 id bigserial PRIMARY KEY, job_id uuid NOT NULL REFERENCES sp_live_jobs(id) ON DELETE CASCADE,
 stage text NOT NULL, kind text NOT NULL CHECK(kind IN ('enqueued','claimed','settled','lease_expired')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
