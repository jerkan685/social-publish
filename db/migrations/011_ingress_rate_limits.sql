-- Shared minute windows for the private HTTPS API; no raw IP, token or email.
CREATE TABLE sp_ingress_rate_limits (
 category text NOT NULL CHECK (category IN ('auth','read','write','media_upload','oauth_callback','provider_media','document','workspace_publish')),
 window_at timestamptz NOT NULL,
 client_key text NOT NULL CHECK (client_key='*' OR client_key ~ '^[a-f0-9]{64}$'),
 requests integer NOT NULL CHECK (requests>0 AND requests<=10000),
 PRIMARY KEY(category,window_at,client_key)
);
-- A common key is mandatory across ingress instances; inconsistent keys fail
-- startup and cannot silently reset a peer's active window.
CREATE TABLE sp_ingress_quota_config (
 singleton boolean PRIMARY KEY CHECK(singleton),
 key_fingerprint text NOT NULL CHECK(key_fingerprint ~ '^[a-f0-9]{64}$')
);
