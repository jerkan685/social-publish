---
name: social-connectors
description: Implement or troubleshoot the official Instagram Reels, Facebook Reels and TikTok adapters, including OAuth scopes, upload, remote state reconciliation and capability/eligibility checks.
---

# Provider adapters

Read `docs/PLATFORM-APIS.md` and verify the exact official API version, endpoint, scopes, media profile, account eligibility, limits and response/event fields against current provider docs before implementing a live route. Do not extrapolate one provider's states to another.

## Adapter contract

- Accept the immutable target/consent, tenant-scoped connection and prepared media reference; server obtains credentials. Run preflight and check consent/connection at the last safe stage before remote effect.
- Split upload, creation/init, transfer, publish/finalize and reconcile into named steps that persist remote identity/session and stage. Do not hold DB locks over calls. Keep publish and status fetch separate.
- Map each provider receipt into definitive success, draft ready, submitted, definitive rejection with safe retry, action required, permanent failure or uncertainty. An HTTP success is not enough to claim visible publication. Check `docs/ERROR-HANDLING.md` before classifying ambiguous failures.
- Poll/webhook with bounded backoff, provider rate limit and duplicate-safe handling. Missing external ID or timeout after a potentially accepted effect must block automatic duplicate sends.
- Reuse canonical prepared video where compatible, maintain per-target caption/flags, request explicit approval on any material change. Preserve provider error code/request ID only if sanitized.

## Platforms

- Instagram: confirm professional account and selected login variant; create container, persist ID, wait for ready, publish, confirm remote media. Don't mix Facebook Login and Instagram Login token/endpoint variants.
- Facebook: authorized Page, capability/task; initialize upload session, transfer, finish Reel and confirm published state.
- TikTok: recheck audit/eligibility and creator info. Privacy and required disclosures must be shown and explicitly selected. Direct Post public is disabled without verified audit and required access; authorized upload-to-draft requires user to finish in TikTok, and is never recorded as published. If product/use case is ineligible, export manually. No browser automation, private APIs or bypass.

## Tests and handoff

Synthetic provider server: known success/failure, 429, missing IDs, unknown response, token expiry, partial delivery, duplicate/late event, accepted effect with lost response. Record call counts. Live verification is a separate authorized activity with user's own test media and provider eligibility; log safe receipt IDs only. Do not turn on external writes yet merely because mock tests pass.
