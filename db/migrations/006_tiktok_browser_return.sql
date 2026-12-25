-- Independent browser return ticket, never a session token. 005 is immutable.
ALTER TABLE sp_provider_tiktok_flows ADD COLUMN browser_return_hash text
  CHECK (browser_return_hash IS NULL OR browser_return_hash ~ '^[a-f0-9]{64}$');
CREATE UNIQUE INDEX sp_provider_tiktok_browser_return ON sp_provider_tiktok_flows(browser_return_hash)
  WHERE browser_return_hash IS NOT NULL;
