---
name: social-oauth-security
description: Design/review SocialPublish OAuth callbacks, connection permissions, tokens, tenant isolation, storage, webhooks and media security; use before adding external authorization or reviewing credential/identity flows.
---

# OAuth and security

Read `docs/PLATFORM-APIS.md`, `docs/ARCHITECTURE.md` §7, `docs/QA-TEST-PLAN.md` security group and provider documentation for the precise version/scopes for any live connector.

- Bind OAuth state (unguessable, stored hashed, single use, TTL) to authenticated actor, workspace, provider, exact redirect and required scope; PKCE where supported. Atomically consume state, validate issuer/provider and current membership before exchanging code. Store tokens server-side and encrypted at rest with external key version. Never expose full token/code/secret, signed upload URL or raw HTTP auth in logs, browser or error payloads. Refresh under a per-connection lock; do not retry revoked or invalid grants indefinitely.
- Never trust client workspace or account IDs. Enforce current membership, role and connection ownership in every API and worker stage. Composite workspace keys and RLS are defense in depth, not a substitute for explicit checks. Revoked connection forbids new sends; an already submitted delivery must be reconciled, not resent.
- Private bucket, random storage keys tied to workspace, short-lived purpose-specific signed grants. Recheck exact object hash and metadata before processing. No arbitrary remote URLs or SSRF; validate redirects/host and remove network from untrusted decoder. Limit media size, timeout, CPU, RAM, temporary storage and worker process privileges.
- Verify webhook authenticity using provider's specified scheme and raw request bytes where required, reject replay/incorrect tenant, persist unique event identity, process duplicate or late events idempotently. Never let a callback directly enqueue a second publish.
- Audit authorization, consent, disconnection and target state mutations with request/target IDs; redact or hash sensitive fields. Preserve safe diagnostics and enforce retention/deletion with active job checks.

## Security gate

Negative authorization matrix for owner/admin/editor/viewer + outsider, expired/reused OAuth state, callback provider mismatch, token refresh/revocation race, tampered webhook, signed URL misuse, invalid MIME/hash and sanitized error output. Use synthetic credentials in tests; do not ask for or commit real tokens. Creating provider apps, granting access or posting requires authorization; approval and production verification remain explicit milestones.
