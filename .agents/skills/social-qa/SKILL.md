---
name: social-qa
description: Build and execute reproducible SocialPublish test plans, regression suites, contract fixtures, integration and browser checks; use for bug reports, acceptance criteria or release verification.
---

# QA and regression workflow

Read `docs/QA-TEST-PLAN.md` for IDs, steps and the current evidence categories; `docs/MASTER-PLAN.md` for the requirement.

1. Identify the exact entry point, commit/version, environment, browser or provider fixture. Record input and expected output. A visual suspicion or hypothetical crash is not a reproduced bug.
2. Use the smallest deterministic invocation that reproduces it. For domain transitions use synthetic publishers and explicit clock; for worker concurrency use real local PostgreSQL and barriers; for provider contracts use sanitized recorded fixtures/mock HTTP and explicit response stage; for UI use actual browser interactions.
3. Initially assert the failing user-visible invariant (e.g. number of remote submissions, no token leak, blocked Publish button). Include control that should still pass. Fix minimally, rerun failing regression and nearby cases.
4. Cover multitenant tests, boundary inputs, cancellation, idempotency, stale events, partial outcomes, retries and timeouts. Add fixture of remote effect succeeded but local response lost; automatic re-submission must not occur.
5. Use `npm test` / `npm run demo` for existing domain and follow affected workspace scripts if present. Run builds, typecheck and integration/E2E separately. Use deterministic fixtures; no external account publication. The authorized read-only GitHub Actions QA workflow can run ordinary test suites; never add provider secrets, deploy steps, or privileged fork triggers.
6. For each finding record case ID, severity, setup, steps, actual versus expected and evidence. Separate unit/mock, local DB, browser, provider-authorized sandbox and production verification. A plan row without a run result remains pending; lack of access is not a green test.
7. Summarize exact command, passed/failed/skipped totals, coverage holes and blockers. Never count planned cases as passing.

Release gate: P0/P1 open defects block the affected release. A provider real-publish claim needs authorized account, verified provider confirmation and safe evidence, not a mock receipt.
