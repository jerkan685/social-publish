import { createHash, randomUUID } from 'node:crypto';
import { DomainError, deliveryErrors, type DeliveryErrorCode } from './errors.ts';
export { DomainError } from './errors.ts';
export type { DomainErrorCode, DeliveryErrorCode } from './errors.ts';

export const platforms = ['instagram', 'facebook', 'tiktok', 'threads', 'youtube', 'bilibili'] as const;
export type Platform = typeof platforms[number];
export type Status = 'queued' | 'processing' | 'submitted' | 'published' | 'draft_ready' | 'retry_wait' | 'action_required' | 'uncertain' | 'failed' | 'cancelled';
export type Mode = 'direct' | 'draft';
export type Target = { platform: Platform; accountId: string; caption: string; mode: Mode; privacy?: string; consentedAt: string };
export type Request = { workspaceId: string; mediaId: string; mediaSha256: string; targets: Target[] };
export type ApprovedRequest = Readonly<Omit<Request,'targets'> & { targets: readonly Readonly<Target>[] }>;
export type Delivery = {
  readonly id: string;
  readonly target: Readonly<Target>;
  status: Status; attempts: number; externalId?: string; reason?: string;
  errorCode?: DeliveryErrorCode; nextAttemptAt?: number;
};
export type Batch = Readonly<{ id: string; fingerprint: string; request: ApprovedRequest; deliveries: readonly Delivery[] }>;
/** Legacy reason may be supplied by an adapter but is never saved or returned. */
export type Receipt =
  | { kind: 'submitted' | 'published' | 'draft_ready'; externalId: string }
  | { kind: 'action_required' | 'failed'; reason?: string; code?: DeliveryErrorCode }
  | { kind: 'definite_retry'; reason?: string; code?: DeliveryErrorCode; retryAfterMs?: number }
  | { kind: 'uncertain'; reason?: string; code?: DeliveryErrorCode; externalId?: string };
export interface Publisher {
  submit(input: Readonly<{
    deliveryId: string; workspaceId: string; mediaId: string; target: Readonly<Target>; signal: AbortSignal
  }>): Promise<Receipt>
}
export type ExecutionOptions = { timeoutMs?: number };

/** Product guardrails only; provider-specific limits and live eligibility must be preflighted. */
export const policy = Object.freeze({
  maxIdLength: 256, maxIdempotencyKeyLength: 128, maxCaptionBytes: 32_768,
  maxPrivacyLength: 64, maxAttempts: 5, initialBackoffMs: 1_000, maxRetryDelayMs: 86_400_000,
  timeoutMs: 30_000, maxTimeoutMs: 120_000
});
const MAX_CLOCK = 8_640_000_000_000_000 - policy.maxRetryDelayMs;
const control = /[\u0000-\u001f\u007f-\u009f]/u;
const captionControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function opaque(value: unknown, max: number = policy.maxIdLength): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max &&
    value === value.trim() && value.isWellFormed() && !control.test(value) && !/\s/u.test(value);
}
function captionIsValid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= policy.maxCaptionBytes && value.isWellFormed() &&
    !captionControl.test(value) && Buffer.byteLength(value,'utf8') <= policy.maxCaptionBytes;
}
function consentInstant(value: unknown): string {
  // Require UTC ISO-8601 and reject impossible dates (Date.parse normalizes e.g. Feb 30).
  if (typeof value !== 'string') throw new DomainError('INVALID_CONSENT');
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!m || !Number.isFinite(Date.parse(value))) throw new DomainError('INVALID_CONSENT');
  const canonical = new Date(value).toISOString();
  if (canonical !== `${m[1]}.${(m[2] ?? '').padEnd(3,'0')}Z`) throw new DomainError('INVALID_CONSENT');
  return canonical;
}
function asClock(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_CLOCK) {
    throw new DomainError('INVALID_CLOCK');
  }
  return value;
}
function executionTimeout(options: ExecutionOptions): number {
  if (!record(options)) throw new DomainError('INVALID_EXECUTION_OPTIONS');
  const timeout = options.timeoutMs === undefined ? policy.timeoutMs : options.timeoutMs;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > policy.maxTimeoutMs) {
    throw new DomainError('INVALID_EXECUTION_OPTIONS');
  }
  return timeout;
}
export function normalize(request: Request): Request {
  if (!record(request) || !opaque(request.workspaceId) || !opaque(request.mediaId) ||
      typeof request.mediaSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(request.mediaSha256)) {
    throw new DomainError('INVALID_MEDIA_REFERENCE');
  }
  if (!Array.isArray(request.targets) || !request.targets.length || request.targets.length > platforms.length) {
    throw new DomainError('INVALID_DESTINATIONS');
  }
  const seen = new Set<string>();
  const targets = Array.from(request.targets, (t): Target => {
    if (!record(t) || !platforms.includes(t.platform) || !opaque(t.accountId) || !['direct','draft'].includes(t.mode)) {
      throw new DomainError('INVALID_DESTINATION');
    }
    if (seen.has(t.platform)) throw new DomainError('DUPLICATE_PLATFORM');
    seen.add(t.platform);
    if (!captionIsValid(t.caption)) throw new DomainError('INVALID_CAPTION');
    if (t.platform !== 'tiktok' && t.mode !== 'direct') throw new DomainError('UNSUPPORTED_MODE');
    if (t.platform === 'tiktok' && t.mode === 'direct' && (t.privacy === undefined || t.privacy === '')) {
      throw new DomainError('PRIVACY_REQUIRED');
    }
    if (t.privacy !== undefined && !(
        (t.platform === 'tiktok' && t.mode === 'direct' && opaque(t.privacy, policy.maxPrivacyLength)) ||
        (t.platform === 'youtube' && ['public','unlisted','private'].includes(t.privacy))
    )) throw new DomainError('INVALID_PRIVACY');
    // Normalize representation, not user-chosen content. Only approved fields cross into a job.
    return {
      platform: t.platform, accountId: t.accountId, caption: t.caption, mode: t.mode,
      privacy: t.privacy, consentedAt: consentInstant(t.consentedAt)
    };
  }).sort((a,b) => a.platform.localeCompare(b.platform));
  return { workspaceId: request.workspaceId, mediaId: request.mediaId, mediaSha256: request.mediaSha256, targets };
}
function hashNormalized(request: ApprovedRequest): string {
  return createHash('sha256').update(JSON.stringify(request)).digest('hex');
}
export function fingerprint(request: Request): string { return hashNormalized(normalize(request)); }

// Reference store for deterministic tests and demo. Production uses transactional PostgreSQL.
// Freeze the approved data; delivery state still changes through the domain functions.
export class DemoStore {
  #keys = new Map<string, Batch>();
  create(input: Request, key: string): Batch {
    if (!opaque(key, policy.maxIdempotencyKeyLength)) throw new DomainError('INVALID_IDEMPOTENCY_KEY');
    const request = normalize(input), hash = hashNormalized(request), scoped = JSON.stringify([request.workspaceId,key]);
    const existing = this.#keys.get(scoped);
    if (existing) { if (existing.fingerprint !== hash) throw new DomainError('IDEMPOTENCY_CONFLICT'); return existing; }
    const approved: ApprovedRequest = Object.freeze({...request,targets:Object.freeze(request.targets.map(target=>Object.freeze(target)))});
    const deliveries = approved.targets.map(target=>{
      const delivery: Delivery = {id:randomUUID(),target,status:'queued',attempts:0};
      Object.defineProperties(delivery, {
        id: {writable:false,configurable:false}, target:{writable:false,configurable:false}
      });
      return delivery;
    });
    const batch: Batch = Object.freeze({ id:randomUUID(), fingerprint:hash, request:approved, deliveries:Object.freeze(deliveries) });
    this.#keys.set(scoped,batch); return batch;
  }
}
function clearFailure(delivery: Delivery) {
  delete delivery.reason; delete delivery.errorCode; delete delivery.nextAttemptAt;
}
function fail(delivery: Delivery, status: 'uncertain' | 'failed' | 'retry_wait' | 'action_required', code: DeliveryErrorCode) {
  clearFailure(delivery);
  delivery.status = status; delivery.errorCode = code; delivery.reason = deliveryErrors[code];
}
function allowedCode(value: unknown, allowed: readonly DeliveryErrorCode[], fallback: DeliveryErrorCode): DeliveryErrorCode {
  return typeof value === 'string' && allowed.includes(value as DeliveryErrorCode) ? value as DeliveryErrorCode : fallback;
}
/** An adapter assertion of definite rejection is required before auto-retrying. */
export function applyReceipt(delivery: Delivery, receipt: Receipt, now: number) {
  asClock(now);
  if (delivery.status !== 'processing') throw new DomainError('INVALID_TRANSITION');
  if (!record(receipt)) { fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT'); return; }
  // Failure/retry receipts carrying an identifier contradict their declared contract.
  // Do not schedule another submit when a remote acceptance may already exist.
  if (!['submitted','published','draft_ready','uncertain'].includes(receipt.kind) &&
      'externalId' in receipt) {
    if (opaque(receipt.externalId)) delivery.externalId = receipt.externalId;
    fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT'); return;
  }
  switch (receipt.kind) {
    case 'definite_retry': {
      const hint = receipt.retryAfterMs;
      if (hint !== undefined && (typeof hint !== 'number' || !Number.isSafeInteger(hint) || hint < 0 ||
        hint > policy.maxRetryDelayMs)) {
        fail(delivery,'action_required','INVALID_RETRY_DELAY'); return;
      }
      if (delivery.attempts >= policy.maxAttempts) { fail(delivery,'failed','RETRY_BUDGET_EXHAUSTED'); return; }
      if (!Number.isInteger(delivery.attempts) || delivery.attempts < 1) {
        fail(delivery,'action_required','RETRY_BUDGET_EXHAUSTED'); return;
      }
      const backoff = policy.initialBackoffMs * 2 ** (delivery.attempts - 1);
      fail(delivery,'retry_wait',allowedCode(receipt.code,['RATE_LIMIT','TEMPORARY_UNAVAILABLE','PROVIDER_RETRYABLE'],'PROVIDER_RETRYABLE'));
      delivery.nextAttemptAt = now + Math.max(backoff, hint ?? 0);
      return;
    }
    case 'submitted':
    case 'published':
    case 'draft_ready': {
      if (!opaque(receipt.externalId)) { fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT'); return; }
      // Keep a usable provider reference even if its mode contradicts the approved action.
      delivery.externalId = receipt.externalId;
      if ((receipt.kind === 'draft_ready' && delivery.target.mode !== 'draft') ||
          (receipt.kind === 'published' && delivery.target.mode === 'draft')) {
        fail(delivery,'uncertain','PROVIDER_MODE_MISMATCH'); return;
      }
      clearFailure(delivery);
      delivery.status = receipt.kind; return;
    }
    case 'action_required':
      fail(delivery,'action_required',allowedCode(receipt.code,['AUTH_REQUIRED','PERMISSION_REQUIRED','ACCOUNT_REVIEW_REQUIRED','ACTION_REQUIRED'],'ACTION_REQUIRED')); return;
    case 'failed':
      fail(delivery,'failed',allowedCode(receipt.code,['MEDIA_REJECTED','CAPTION_REJECTED','PROVIDER_REJECTED'],'PROVIDER_REJECTED')); return;
    case 'uncertain':
      if (receipt.externalId !== undefined) {
        if (!opaque(receipt.externalId)) { fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT'); return; }
        delivery.externalId = receipt.externalId;
      }
      fail(delivery,'uncertain',allowedCode(receipt.code,['PROVIDER_INVALID_RECEIPT','PROVIDER_TIMEOUT','PROVIDER_OUTCOME_UNKNOWN','PROVIDER_MODE_MISMATCH'],'PROVIDER_OUTCOME_UNKNOWN')); return;
    default:
      fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT');
  }
}
export async function runDelivery(batch: Batch, delivery: Delivery, publisher: Publisher, now?: number, options: ExecutionOptions = {}): Promise<void> {
  const startedAt = asClock(now === undefined ? Date.now() : now), timeoutMs = executionTimeout(options);
  if (!batch.deliveries.includes(delivery)) throw new DomainError('DESTINATION_NOT_FOUND');
  if (delivery.status !== 'queued' && delivery.status !== 'retry_wait') return;
  // Persisted accepted ID means this is not safe to submit again even if a stale
  // state says queued/retry_wait. Reconcile instead.
  if (delivery.externalId !== undefined) {
    fail(delivery,'uncertain','PROVIDER_INVALID_RECEIPT'); return;
  }
  if (delivery.status === 'retry_wait') {
    if (typeof delivery.nextAttemptAt !== 'number' || !Number.isSafeInteger(delivery.nextAttemptAt) || delivery.nextAttemptAt < 0 ||
        delivery.nextAttemptAt > MAX_CLOCK + policy.maxRetryDelayMs) {
      fail(delivery,'action_required','INVALID_RETRY_DELAY'); return;
    }
    if (delivery.nextAttemptAt > startedAt) return;
  }
  if (!Number.isSafeInteger(delivery.attempts) || delivery.attempts < 0 || delivery.attempts >= policy.maxAttempts) {
    fail(delivery,'failed','RETRY_BUDGET_EXHAUSTED'); return;
  }
  if (!publisher || typeof publisher.submit !== 'function') {
    fail(delivery,'action_required','ADAPTER_UNAVAILABLE'); return;
  }
  delivery.status = 'processing'; delivery.attempts++; clearFailure(delivery);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Receipt>(resolve=>{
    timer = setTimeout(()=>{
      // Resolve first; abort rejection must not mask the timeout. Abort cannot prove remote cancellation.
      resolve({kind:'uncertain',code:'PROVIDER_TIMEOUT'});
      controller.abort();
    },timeoutMs);
  });
  try {
    const submitted = Promise.resolve().then(()=>publisher.submit({
      deliveryId:delivery.id,workspaceId:batch.request.workspaceId,mediaId:batch.request.mediaId,
      target:structuredClone(delivery.target),signal:controller.signal
    }));
    const receipt = await Promise.race([submitted,deadline]);
    // Default uses completion time. Explicit clock is deterministic for local replay/tests.
    applyReceipt(delivery,receipt,asClock(now === undefined ? Date.now() : now));
  } catch {
    if (delivery.status === 'processing') fail(delivery,'uncertain','PROVIDER_OUTCOME_UNKNOWN');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
export async function runBatch(batch: Batch, publishers: Record<Platform, Publisher>, now?: number, options: ExecutionOptions = {}) {
  asClock(now === undefined ? Date.now() : now); executionTimeout(options);
  await Promise.all(batch.deliveries.map(delivery => runDelivery(batch,delivery,publishers?.[delivery.target.platform],now,options)));
  return batch;
}
export function confirmRemote(delivery: Delivery, result: { status: 'published' | 'draft_ready' | 'failed'; externalId: string }) {
  if (!record(result) || !['published','draft_ready','failed'].includes(result.status) || !opaque(result.externalId)) {
    throw new DomainError('INVALID_REMOTE_RESULT');
  }
  if (!delivery.externalId || delivery.externalId !== result.externalId) throw new DomainError('REMOTE_RECEIPT_MISMATCH');
  if (delivery.status === result.status) return; // Duplicate poll/webhook of the same outcome is harmless.
  if (delivery.status !== 'submitted' && delivery.status !== 'uncertain') throw new DomainError('INVALID_TRANSITION');
  if ((result.status === 'published' && delivery.target.mode === 'draft') ||
      (result.status === 'draft_ready' && delivery.target.mode !== 'draft')) throw new DomainError('REMOTE_MODE_MISMATCH');
  if (result.status === 'failed') { fail(delivery,'failed','REMOTE_FAILED'); return; }
  clearFailure(delivery); delivery.status = result.status;
}
export function cancel(delivery: Delivery): boolean {
  if ((delivery.status !== 'queued' && delivery.status !== 'retry_wait') || delivery.externalId !== undefined) return false;
  clearFailure(delivery); delivery.status = 'cancelled'; return true;
}
export function summarize(batch: Batch) {
  const statuses = batch.deliveries.map(d => d.status);
  if (!statuses.length) throw new DomainError('INVALID_DESTINATIONS');
  if (statuses.every(s=>s==='published')) return 'published_all';
  if (statuses.every(s=>['published','draft_ready'].includes(s))) return 'completed_with_drafts';
  if (statuses.some(s=>['queued','processing','submitted','retry_wait'].includes(s))) return 'in_progress';
  if (statuses.some(s=>s==='published'||s==='draft_ready')) return 'partial';
  if (statuses.some(s=>s==='uncertain'||s==='action_required')) return 'attention_required';
  return statuses.every(s=>s==='cancelled') ? 'cancelled' : 'failed';
}
