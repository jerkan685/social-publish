# Facebook Pages OAuth connector

## Status

Server-side Facebook authorization protocol using Meta Graph API v27.0 and separately registered `/oauth/callback/facebook`. All tests use offline responses injected in the connector; a real Meta app, its reviewed permissions and actual Page access have **not** been verified. No publication or metrics call is part of this connector. It is independent from Instagram business login.

## Setup and sequence

1. Register the app and enable the applicable Facebook Login product/use case in Meta for Developers; register the exact HTTPS callback `https://<deployment-host>/oauth/callback/facebook`. Do not derive it from an incoming Host header. Keep the Facebook app ID and secret exclusively in server configuration.
2. Request only `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`. The default public-profile grant may be implicit; it does not authorize posting to personal profiles.
3. Generate a fresh high-entropy 64-character hex state on the server. Bind the state to the authenticated workspace/session, Facebook, configuration fingerprint, redirect URI and expiration. On the callback, consume the one-time state before any provider call, even if consent was denied.
4. Exchange the authorization code with the same redirect URI. Inspect the short-lived token on Graph debug-token. Convert it server-side with the documented `fb_exchange_token` grant, then independently inspect the long-lived token; same app/user, validity, deadlines, granted scopes and intersection of granular asset restrictions. No short-token fallback after uncertain conversion. The callback itself is not permission proof.
5. Re-inspect the user token and enumerate its managed Pages with `id,name,access_token,tasks`. Only Pages with the content-creation task and overlapping granular grants are eligible. Return only `{id,name}` to the authenticated UI. Pagination uses a maximum of ten requests, 50 rows per request, and never follows provider-supplied next URLs. The entire enumeration fails if incomplete or ambiguous.
6. An explicit authenticated Page selection is mandatory. Re-inspect the user grant and freshly enumerate permitted managed Pages; do not trust a client-supplied Page credential or old candidate list. Inspect the selected Page token's originating app, Page identity, owner where returned, validity, effective read and publishing scope and asset grants. Independently confirm Page identity using `/me?fields=id` with the Page token. Only then persist that Page credential using encrypted provider-specific storage.

## Credential contract

- `FacebookGrant` is a temporary encrypted server-only pending-selection record. It contains the user's access token, granted scopes, verified identity, granular asset restrictions and expiration.
- `FacebookPageCredential` is a separately encrypted server-only selected Page record. It contains the Page token, one Page ID, originating user ID, configuration fingerprint and grant proof. `pages_show_list` in this record is proof of the original user grant, not a claim that the Page token grants the user-list permission.
- Timestamps use epoch milliseconds. User token and data-access deadlines must be positive and verified. Page zero-expiration values are never interpreted as indefinite; both deadlines are strictly capped by the user grant. This intentionally conservative first implementation requires reconnection when those deadlines expire. The durable store uses the verified long-lived user exchange (up to 60 days). Manual server authorization is not treated as an automatically refreshable SDK token. Refresh, provider revocation, deauthorization events and unattended lasting credentials remain separate.
- No access token, authorization code, app secret, raw response, upstream URL or provider error message belongs in logs, UI models or URLs sent to the browser. The official GET token/debug exchange uses credentials in the outbound query string; configure infrastructure and HTTP telemetry to redact or exclude all such URLs. Requests have a fixed official host/version, no redirects or automatic retries, no cookies, a bounded body and timeout. HMAC app-secret proof accompanies authenticated Graph reads.
- Validate credentials when loading from encryption. Local deletion is not provider-side revocation. Do not claim revocation unless confirmed by a separately authorized Meta operation.
- `PROFILE_PLUS_CREATE_CONTENT` (New Pages Experience) and `CREATE_CONTENT` (classic Page tasks) are supported based on Meta examples. Unknown or insufficient tasks, missing token, wrong owner/profile or target-restricted permissions cannot produce a credential.
- OAuth success is not permission to publish a video. Review the specific consent, current token and Page eligibility again before publishing; provider policy/app-review and the actual publication API remain separate gates.

## Official references

- [Meta Facebook Login: manual flow](https://developers.facebook.com/documentation/facebook-login/guides/advanced/manual-flow) (authorization, code exchange, state and token inspection).
- [Meta long-lived access tokens](https://developers.facebook.com/documentation/facebook-login/guides/access-tokens/get-long-lived) (user extension before Page discovery, Page token semantics).
- [Meta Facebook access tokens](https://developers.facebook.com/documentation/facebook-login/guides/access-tokens) (app token construction, user and Page token distinction, managed Pages).
- [Meta Graph API: debug token](https://developers.facebook.com/docs/graph-api/reference/debug_token) (app identity, validity, user/Page identity, scope and granular targets, expiry).
- [Meta Graph API: managed Pages](https://developers.facebook.com/docs/graph-api/reference/user/accounts) (user accounts endpoint).
- [Meta official Postman Facebook collection](https://www.postman.com/meta/facebook/documentation/r56bjfd/facebook-api) (Page token retrieval and New Pages Experience tasks).
- [Meta Graph API: Page videos](https://developers.facebook.com/docs/graph-api/reference/page/videos/) (content task and permissions).
- [Meta secure Graph requests](https://developers.facebook.com/docs/graph-api/guides/secure-requests/) (TLS and app-secret proof).
- [Meta application access for tech providers](https://developers.facebook.com/docs/development/release/tech-providers/) (review/advanced access for apps serving external businesses).

## Remaining production verification

The [durable Meta HTTPS module](META-OAUTH-PERSISTENCE.md) stores the pending grant separately, and discards all unselected Page tokens. It is not mounted by the demo.

Use a Meta development app and assigned test Page to validate actual response shapes, account/task eligibility, app-secret proof configuration, granted/denied scopes and expiry semantics. Then validate HTTPS redirect registration and request the relevant permission review/Advanced Access for real external-account use. Do not enable or claim real public publication before those checks.
