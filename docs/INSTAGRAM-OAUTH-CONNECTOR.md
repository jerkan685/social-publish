# Instagram API with Instagram Login — server protocol

This connector is independent of Facebook Page Login. It uses a professional Instagram account (Business or Creator), not a Facebook Page token. It is a local, fixture-tested protocol component, not a live, reviewed integration.

## Provider prerequisites

1. Register the Meta app and Instagram product following [Instagram Business Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login) and [Instagram Login getting started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started).
2. Register exactly the deployment's `https://<public-host>/oauth/callback/instagram` callback. Use the Instagram App ID and secret (not Facebook login credentials); configure only in the backend's secret store. Do not publish them or expose them to Next.js client bundles.
3. Request `instagram_business_basic` and `instagram_business_content_publish` only. Standard Access is for professional accounts owned or managed and added to the app; serving other accounts requires Advanced Access and the applicable Meta review. Confirm this in the real app dashboard. This work does not request review or modify an app.

## Protocol (local implementation)

- Browser navigation: Instagram authorize, exact redirect URI, `enable_fb_login=false`, random bound state and requested scopes.
- Callback: atomically consume provider/session/workspace/redirect/expiry-bound state before exchanging the code; denial consumes state without an exchange.
- Backend: short grant via multipart POST to `api.instagram.com/oauth/access_token`; require exactly the granted scopes reported in the token reply, never a browser or callback scope claim.
- Exchange short grant for long-lived token with `graph.instagram.com/access_token` (documented GET); obtain an authoritative professional account using v27.0 `/me` fields `id,user_id,username,account_type`. Require exact app-scoped ID match, preserve both IDs as decimal strings (not JS numbers), and reject personal or ambiguous accounts.
- Refresh only an unexpired long-lived token aged at least 24 hours, using the documented `/refresh_access_token` endpoint. Require the same account IDs and retain only previously proven scopes; a refresh does not prove new grants. Long-lived lifetime is at most 60 days; expired or rejected tokens must be reconnected.
- The documented long-lived and profile endpoints place secrets/tokens in HTTPS GET query parameters. Never log their URLs, raw errors, or provider responses. Configure any proxy/tracing/HTTP instrumentation to redact or omit these requests. Use the fixed hosts and reject redirects. Requests are bounded, timed out and not automatically retried. Uncertain outcomes remain uncertain.
- The versioned credential is server-only; encrypt it with the application credential vault and bind it to the owning workspace. A safe account projection contains no token, app secret, code or app-scoped ID.

## Remaining before live activation

The [Meta persistence and HTTPS connection module](META-OAUTH-PERSISTENCE.md) now provides the separate callback, transactionally bound state, encrypted credential, and anti-replay/reauthorization fencing. It remains unmounted in the demo. Verify the registered public HTTPS domain and metadata, request provider approval as needed, and test the actual provider with a permitted professional test account. [Refresh scheduling](OAUTH-RENEWAL.md) is available in the opt-in HTTPS server; permission-revocation detection, disconnect/revoke endpoint (not verified in the current primary Instagram Login documentation), content publishing, metrics, and operational TLS/monitoring are separate. A passing fixture test does not prove Meta app approval, account eligibility or real provider connectivity.
