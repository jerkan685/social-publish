import { createHash, randomUUID } from 'node:crypto';

export const platforms = ['instagram', 'facebook', 'tiktok'] as const;
export type Platform = typeof platforms[number];
export type Status = 'queued' | 'processing' | 'submitted' | 'published' | 'draft_ready' | 'retry_wait' | 'action_required' | 'uncertain' | 'failed' | 'cancelled';
export type Mode = 'direct' | 'draft';
export type Target = { platform: Platform; accountId: string; caption: string; mode: Mode; privacy?: string; consentedAt: string };
export type Request = { workspaceId: string; mediaId: string; mediaSha256: string; targets: Target[] };
export type Delivery = { id: string; target: Target; status: Status; attempts: number; externalId?: string; reason?: string; nextAttemptAt?: number };
export type Batch = { id: string; fingerprint: string; request: Request; deliveries: Delivery[] };
export type Receipt = { kind: 'submitted'; externalId: string } | { kind: 'published'; externalId: string } | { kind: 'draft_ready'; externalId: string } | { kind: 'action_required'; reason: string } | { kind: 'definite_retry'; reason: string; retryAfterMs?: number } | { kind: 'uncertain'; reason: string } | { kind: 'failed'; reason: string };
export interface Publisher { submit(input: Readonly<{ deliveryId: string; workspaceId: string; mediaId: string; target: Target }>): Promise<Receipt> }

export function normalize(request: Request): Request {
  if (!request.workspaceId.trim() || !request.mediaId.trim() || !/^[a-f0-9]{64}$/.test(request.mediaSha256)) throw new Error('Invalid media reference');
  if (!request.targets.length || request.targets.length > 3) throw new Error('Select between one and three destinations');
  const seen = new Set<string>();
  const targets = request.targets.map((t) => {
    if (!platforms.includes(t.platform) || !t.accountId.trim() || !['direct','draft'].includes(t.mode) || !Number.isFinite(Date.parse(t.consentedAt))) throw new Error('Invalid destination or consent');
    if (seen.has(t.platform)) throw new Error('Duplicate platform');
    seen.add(t.platform);
    if (t.platform !== 'tiktok' && t.mode !== 'direct') throw new Error('Draft mode is only supported for TikTok');
    if (t.platform === 'tiktok' && t.mode === 'direct' && !t.privacy?.trim()) throw new Error('TikTok requires explicit privacy choice');
    // Canonical key order; caption and consent are part of the approved immutable payload.
    return { platform: t.platform, accountId: t.accountId, caption: t.caption, mode: t.mode, privacy: t.privacy, consentedAt: t.consentedAt };
  }).sort((a,b) => a.platform.localeCompare(b.platform));
  return { workspaceId: request.workspaceId, mediaId: request.mediaId, mediaSha256: request.mediaSha256, targets };
}
export function fingerprint(request: Request): string { return createHash('sha256').update(JSON.stringify(normalize(request))).digest('hex'); }

// Reference store for deterministic tests and demo. Production uses transactional PostgreSQL.
export class DemoStore {
  #keys = new Map<string, Batch>();
  create(input: Request, key: string): Batch {
    if (!key.trim()) throw new Error('Idempotency key required');
    const request = normalize(input), hash = fingerprint(request), scoped = JSON.stringify([request.workspaceId,key]);
    const existing = this.#keys.get(scoped);
    if (existing) { if (existing.fingerprint !== hash) throw new Error('Idempotency conflict'); return existing; }
    const batch: Batch = { id: randomUUID(), fingerprint: hash, request, deliveries: request.targets.map(target => ({id: randomUUID(), target, status:'queued', attempts:0})) };
    this.#keys.set(scoped,batch); return batch;
  }
}
const MAX_ATTEMPTS = 5;
export function applyReceipt(delivery: Delivery, receipt: Receipt, now: number) {
  if (delivery.status !== 'processing') throw new Error('Only processing jobs accept submit receipts');
  if (receipt.kind === 'definite_retry') {
    delivery.reason = receipt.reason;
    if (delivery.attempts >= MAX_ATTEMPTS) { delivery.status = 'failed'; return; }
    const backoff = 1_000 * 2 ** (delivery.attempts - 1);
    delivery.status = 'retry_wait'; delivery.nextAttemptAt = now + Math.max(backoff, receipt.retryAfterMs ?? 0); return;
  }
  if ('externalId' in receipt) {
    if (!receipt.externalId.trim()) { delivery.status = 'uncertain'; delivery.reason = 'Missing provider identifier'; return; }
    if (receipt.kind === 'draft_ready' && delivery.target.mode !== 'draft') { delivery.status = 'uncertain'; delivery.reason = 'Unexpected draft'; return; }
    if (receipt.kind === 'published' && delivery.target.mode === 'draft') { delivery.status = 'uncertain'; delivery.reason = 'Unexpected publication'; return; }
    delivery.externalId = receipt.externalId;
  }
  if ('reason' in receipt) delivery.reason = receipt.reason;
  delivery.status = receipt.kind;
}
export async function runDelivery(batch: Batch, delivery: Delivery, publisher: Publisher, now = Date.now()): Promise<void> {
  if (!batch.deliveries.includes(delivery)) throw new Error('Destination not in batch');
  if (delivery.status !== 'queued' && !(delivery.status === 'retry_wait' && (delivery.nextAttemptAt ?? Infinity) <= now)) return;
  delivery.status = 'processing'; delivery.attempts++; delete delivery.nextAttemptAt; delete delivery.reason;
  try { applyReceipt(delivery, await publisher.submit({deliveryId: delivery.id, workspaceId: batch.request.workspaceId, mediaId:batch.request.mediaId, target:structuredClone(delivery.target)}),now); }
  catch { if (delivery.status === 'processing') { delivery.status = 'uncertain'; delivery.reason = 'Provider outcome unknown; reconcile before retry'; } }
}
export async function runBatch(batch: Batch, publishers: Record<Platform, Publisher>, now = Date.now()) {
  await Promise.all(batch.deliveries.map(delivery => runDelivery(batch,delivery,publishers[delivery.target.platform],now)));
  return batch;
}
export function confirmRemote(delivery: Delivery, result: { status: 'published' | 'draft_ready' | 'failed'; externalId: string }) {
  if (delivery.status !== 'submitted' || delivery.externalId !== result.externalId) throw new Error('Receipt does not match active remote submission');
  if (result.status === 'published' && delivery.target.mode === 'draft' || result.status === 'draft_ready' && delivery.target.mode !== 'draft') throw new Error('Completion does not match approved mode');
  delivery.status = result.status;
}
export function cancel(delivery: Delivery): boolean {
  if (delivery.status !== 'queued' && delivery.status !== 'retry_wait') return false;
  delivery.status = 'cancelled'; delete delivery.nextAttemptAt; return true;
}
export function summarize(batch: Batch) {
  const statuses = batch.deliveries.map(d => d.status);
  if (statuses.every(s=>s==='published')) return 'published_all';
  if (statuses.every(s=>['published','draft_ready'].includes(s))) return 'completed_with_drafts';
  if (statuses.some(s=>['queued','processing','submitted','retry_wait'].includes(s))) return 'in_progress';
  if (statuses.some(s=>s==='published'||s==='draft_ready')) return 'partial';
  if (statuses.some(s=>s==='uncertain'||s==='action_required')) return 'attention_required';
  return statuses.every(s=>s==='cancelled') ? 'cancelled' : 'failed';
}
