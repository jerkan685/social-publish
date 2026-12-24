---
name: social-error-recovery
description: Design or fix SocialPublish error contracts, bounded retry policy, leases, timeout reconciliation, partial delivery, webhook ordering, recovery controls and incident handling.
---

# Error recovery and operations

Read `docs/ERROR-HANDLING.md`. Diagnose by exact target and stage. Correlate with sanitized request/job IDs, durable state and remote identifiers. Do not blindly retry a batch.

1. Classify whether a provider effect was impossible, definitely rejected, safely repeatable, confirmed or uncertain. HTTP code alone is insufficient. If request may have reached an irreversible create/publish/finalize operation and response is absent, freeze delivery as uncertain. Status polling/reconciliation only until definitive proof; manual action is required otherwise.
2. Preserve successful sibling targets. A quota or temporary failure schedules only the affected stage; bounded attempts, jitter, provider Retry-After and platform/account limits. Invalid/revoked authorization or changed user-approved content requires action, not a retry loop.
3. Use persistent target identity, lease ownership/fencing and remote IDs for every step. Losing lease during an external call blocks another non-idempotent call until old outcome is reconciled. Late receipt must not overwrite newer final state.
4. Make errors stable and structured (code, request/target ID, safe user message, stage, retryability, next step). Sanitize raw provider payload, URLs and headers. Show partial success accurately and avoid rollback claims for externally committed publications.
5. Reproduce with failure injection before and after remote acceptance, exact fake clock for retry bounds, missing IDs, malformed provider errors, duplicate webhooks and competing workers. Validate request count and final state. Reconnect/explicit retry may resume only when policy and consent allow.
6. Incident: stop outbound work for affected connection/target class, snapshot identifiers and sanitized evidence, repair and reconcile outstanding operations; cautiously resume safe jobs. Never delete published content or clear history as a generic recovery technique.

Completion requires the relevant tests in `docs/QA-TEST-PLAN.md`, clear operator/user actions, and evidence for actual recovery; if no remote integration exists, mark numerical policy and recovery scenario as planned.
