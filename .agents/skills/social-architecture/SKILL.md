---
name: social-architecture
description: Design or change SocialPublish domain boundaries, API contracts, PostgreSQL models, queue/state transitions and media architecture; use when implementation affects several layers or a durable invariant.
---

# Architecture and contracts

Read `docs/ARCHITECTURE.md` and the relevant requirement in `docs/MASTER-PLAN.md`. Check the existing implementation: the baseline domain is a reference in-memory model, not the production worker.

## Workflow

- Model a publication with immutable source/profile/consent identity and separate targets. Derive aggregate state from target states, never let the aggregate drive a remote retry.
- Put stable domain rules in `packages/domain`, validated versioned DTOs in `packages/contracts`, Nest application orchestration in API services and provider protocol I/O in connectors/worker. Modules talk through explicit contracts, not mutable shared state.
- Resolve persistence across process/restart with PostgreSQL transaction boundaries: write publication + targets + jobs atomically; use composite workspace constraints; persist exact stage and external IDs; atomically acquire/update leases with fencing. Calls to providers or S3 occur outside DB transactions.
- Media: issue tenant-scoped, time-limited upload grant; verify uploaded object's key, bytes, hash and actual stream metadata before preparing renditions. Reuse source by immutable identity. Do not accept arbitrary pull URLs.
- Specify DB constraints, indices, rollback/forward migration order and backwards-compatible API behavior. Adopt Redis or separate services only with measured need.
- Re-evaluate status transitions, duplicate submission windows, concurrent jobs, worker crash, permission changes and event order. Use [error recovery rules](../../../docs/ERROR-HANDLING.md) for ambiguous effects.
- If adding a new contract, record payloads, invariant, failure cases, security boundary, test and migration impact; note what is implemented versus proposed.

## Completion gate

Passing local domain tests plus applicable Postgres integration, migration and cross-tenant tests. Reproduce changes through the actual API where implemented. Document a schema or adapter proof only as planned if its backing service was not exercised.
