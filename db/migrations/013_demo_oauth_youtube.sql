-- Additive forward migration enabling YouTube Shorts in the local OAuth sandbox.
ALTER TABLE sp_demo_oauth_states
  DROP CONSTRAINT IF EXISTS sp_demo_oauth_states_provider_check,
  ADD CONSTRAINT sp_demo_oauth_states_provider_check CHECK (provider IN ('instagram','facebook','tiktok','threads','youtube'));

ALTER TABLE sp_demo_oauth_connections
  DROP CONSTRAINT IF EXISTS sp_demo_oauth_connections_provider_check,
  ADD CONSTRAINT sp_demo_oauth_connections_provider_check CHECK (provider IN ('instagram','facebook','tiktok','threads','youtube'));
