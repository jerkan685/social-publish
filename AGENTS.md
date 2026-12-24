# AGENTS.md — SocialPublish

Scope: this repository only. Follow narrower instructions in subdirectories if present. Keep the product owner in control of actual publishing.

## Product invariants

- A single source video, a separately approved snapshot per destination and independent results for Instagram Reels, Facebook Reels and TikTok. Remote publishing is not atomic.
- Use official, authorized APIs only. Do not automate social websites, sideload cookies, use private endpoints or imply that OAuth/provider approval has already been obtained. TikTok Direct Post public requires eligibility and audit; authorized draft upload is not published. Revalidate policies before implementing a live connector.
- Public posts, third-party account linking, deletion, revocation, provider app registration and deployment are real external actions. Do not perform them from test code or without the user's explicit authorization for that specific action.
- No duplicate remote posts: idempotency at the API, durable per-target delivery identity and reconciliation of ambiguous outcomes. A timeout, HTTP 200, upload percentage or accepted submission alone is not evidence of publication.
- Make workspace isolation, explicit consent, credential protection, private media and auditable target states first-class behavior.
- Keep the reference domain/locally simulated UI clearly distinguished from production persistence, OAuth, external adapters and provider results.

## Before implementation

1. Read [architecture](docs/ARCHITECTURE.md), [provider constraints](docs/PLATFORM-APIS.md) and [master plan](docs/MASTER-PLAN.md) for the requested area.
2. Select the relevant skill below. Do not load unrelated guidance. Establish current behavior with the existing tests or exact entry point before changing it.
3. Add or update a requirement-linked test when changing behavior. Record new design decisions in the relevant architecture document or ADR; don't silently invent a new stack.

| Workflow | Repository skill |
| --- | --- |
| Domain, data, services and contracts | [.agents/skills/social-architecture/SKILL.md](.agents/skills/social-architecture/SKILL.md) |
| Regression, edge-case, contract, integration or E2E QA | [.agents/skills/social-qa/SKILL.md](.agents/skills/social-qa/SKILL.md) |
| Auth, OAuth, permission and security | [.agents/skills/social-oauth-security/SKILL.md](.agents/skills/social-oauth-security/SKILL.md) |
| Instagram, Facebook or TikTok integration | [.agents/skills/social-connectors/SKILL.md](.agents/skills/social-connectors/SKILL.md) |
| Responsive web dashboard, composer and status UX | [.agents/skills/social-ui-ux/SKILL.md](.agents/skills/social-ui-ux/SKILL.md) |
| Failures, retries, reconciliation and operations | [.agents/skills/social-error-recovery/SKILL.md](.agents/skills/social-error-recovery/SKILL.md) |

The modules are NestJS API, Next.js web, a Node worker, PostgreSQL, S3-compatible storage and FFmpeg for isolated media processing, as described in the architecture. Verify currently implemented paths; some are planned.

## Verification and collaboration

- Baseline commands from repo root (Node.js 24): `npm test`, `npm run demo`. For added workspaces, use the scripts and lockfiles documented in each workspace. Never label a mocked UI, stub or unit test as a provider E2E run.
- Run local tests and typecheck/build as available. No GitHub Actions workflow/remote run without owner authorization. Use temporary local infrastructure for integration tests. Do not run provider mutations or use real account credentials in automated unit/E2E tests.
- For fixes: write a red regression or capture a deterministic failure, correct the root cause, rerun the targeted test and full affected suite, then report test counts, branch/commit if applicable, and evidence/remaining blockers. For planned features, label acceptance scenarios as pending.
- Prefer scoped branches and PRs with a clear user-facing outcome, small reviews, and backward-safe migrations. Never merge to main without the owner's direction. Avoid unrelated formatting, large assets, credentials and screenshots containing private tokens or data. Keep secrets outside source; fixtures must be synthetic or explicitly sanitized.
- Complete work you can safely verify. If actual provider behavior or deployment is blocked by access/review, document the exact blocker and handoff rather than claiming success.
