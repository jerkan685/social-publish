-- Opt-in account security. Legacy demo users require verification if enabled.
ALTER TABLE sp_demo_users ADD COLUMN email_verified_at timestamptz;
CREATE TABLE sp_account_action_tokens (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 user_id uuid NOT NULL REFERENCES sp_demo_users(id) ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('verify','reset')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at)
);
CREATE INDEX sp_account_token_owner ON sp_account_action_tokens(user_id,purpose);
CREATE INDEX sp_account_token_expiry ON sp_account_action_tokens(expires_at);
CREATE TABLE sp_account_mail_outbox (
 id uuid PRIMARY KEY,
 token_hash text NOT NULL UNIQUE REFERENCES sp_account_action_tokens(token_hash) ON DELETE CASCADE,
 nonce bytea NOT NULL CHECK(octet_length(nonce)=12),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 1 AND 4096),
 tag bytea NOT NULL CHECK(octet_length(tag)=16),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_id uuid,
 leased_until timestamptz,
 CHECK((lease_id IS NULL)=(leased_until IS NULL))
);
CREATE INDEX sp_account_mail_available ON sp_account_mail_outbox(available_at,leased_until);
CREATE TABLE sp_account_limits (
 bucket text PRIMARY KEY CHECK(length(bucket) BETWEEN 1 AND 128),
 window_start timestamptz NOT NULL,
 hits integer NOT NULL CHECK(hits>0)
);
CREATE INDEX sp_account_limit_expiry ON sp_account_limits(window_start);
-- Pre-existing demo sessions must not become valid again after verification.
DELETE FROM sp_demo_sessions;
CREATE TABLE sp_account_security_config (
 singleton boolean PRIMARY KEY CHECK(singleton),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$')
);

-- Even an older process accidentally left online cannot issue a session for an
-- unverified user after the opt-in migration. Startup still rejects downgrade.
CREATE FUNCTION sp_verified_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM sp_demo_users WHERE id=NEW.user_id AND email_verified_at IS NOT NULL) THEN
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Account verification required';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER sp_verified_session_guard BEFORE INSERT ON sp_demo_sessions
 FOR EACH ROW EXECUTE FUNCTION sp_verified_session_guard();
