---
name: social-ui-ux
description: Design and implement SocialPublish's responsive Next.js/React dashboard, video composer, previews, destination controls, confirmation, delivery status, history and error recovery UX.
---

# Product interface

Read product decisions in `docs/ARCHITECTURE.md`, design/acceptance in `docs/MASTER-PLAN.md` and UI cases in `docs/QA-TEST-PLAN.md`.

- Design a Spanish-first responsive workflow: upload/select video → configure platforms and captions → preview and review → explicit confirm → separate delivery results. Desktop can use side-by-side preview and controls; mobile stacks sections with an accessible action bar and visible errors.
- For onboarding, use four optional, resumable steps; never mark a network connected by selecting a preference. Each OAuth authorization remains independent; offer skip and reopening without deleting a draft.
- Keep one source video and individual target identities, captions, privacy/mode and warning. Show real account name when authorized (otherwise indicate demo or disconnected). Preserve draft when navigating and distinguish unsaved changes, upload in progress, failure and complete.
- Prefer a coherent product design (typographic hierarchy, consistent spacing, color tokens, restrained shadows, purposeful empty/loading states), not stock cards with random decoration. Distinguish statuses by readable text/icons, not color only. Design components for loading, disabled, invalid, active and keyboard focus.
- Preview local video via object URL and revoke on replacement/unmount; never upload or publish on mere selection. For server upload, show byte progress, cancellation and genuine state rather than invented percentages.
- Before send, show exact asset, accounts, captions, privacy/mode and disclosure. Disable action while submitting, use same idempotency key for one approved snapshot, block duplicate clicks; re-confirm material changes, and don't infer someone's privacy choice.
- Render each destination independently. Distinguish en cola, procesando, enviado/verificando, publicado confirmado, borrador listo, requiere acción, resultado incierto, fallido, cancelado. Draft isn't published. Only offer retry of a safe failed target; show why blocked and a clear reconnect/reconcile/manual path for uncertain statuses. Never expose secrets/raw exceptions.
- If mock: banner and button wording make simulation unmistakable; no misleading connected/account/publication claims. Don't add live requests or real publish buttons without the implemented authorized backend.

## UI completion

Verify actual rendering at 1440px and compact desktop/mid-size and 390/320px (no horizontal overflow, touch controls usable). Keyboard upload, review, focus trap if dialog, progress label/live region, reduced motion, text contrast, clear labels and deterministic errors. Test selections/back navigation, cancel and partial results. Capture sanitized before/after screenshot when delivering design; report browser evidence separately from static inspection.
