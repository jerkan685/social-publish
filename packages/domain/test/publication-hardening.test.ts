import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoStore, runBatch, summarize, confirmRemote, cancel, type Request, type Publisher, type Receipt, type Batch } from '../src/publication.ts';

const sample = (): Request => ({
  workspaceId: 'tenant-a',
  mediaId: 'asset:1',
  mediaSha256: 'a'.repeat(64),
  targets: [{platform:'instagram', accountId:'ig:1', caption:'Texto 🎉\n#video', mode:'direct', consentedAt:'2026-12-24T12:00:00Z'}]
});
const create = () => new DemoStore().create(sample(), 'idempotency-1');
const publisher = (value: unknown): Publisher => ({ async submit() { return value as Receipt; } });
const all = (p: Publisher) => ({instagram:p,facebook:p,tiktok:p,threads:p,youtube:p,bilibili:p});
const domainReject = (fn:()=>unknown, code:string) => assert.throws(fn, (e:unknown) =>
  e instanceof Error && (e as Error & { code?:string }).code === code);

test('malformed JSON root, identifiers, target container and null target produce controlled errors', () => {
  const createWith = (value: unknown) => new DemoStore().create(value as Request, 'valid');
  domainReject(()=>createWith(null), 'INVALID_MEDIA_REFERENCE');
  domainReject(()=>createWith({...sample(), workspaceId: null}), 'INVALID_MEDIA_REFERENCE');
  domainReject(()=>createWith({...sample(), targets: 'instagram'}), 'INVALID_DESTINATIONS');
  domainReject(()=>createWith({...sample(), targets: [null]}), 'INVALID_DESTINATION');
});
test('reject nonstring, control characters and oversized caption with stable code', () => {
  for (const caption of [null, 123, 'ok\u0000bad', '😀'.repeat(9000)]) {
    const r=sample(); const bad={...r,targets:[{...r.targets[0],caption}]} as Request;
    domainReject(()=>new DemoStore().create(bad,'a'), 'INVALID_CAPTION');
  }
});
test('reject impossible or ambiguous consent instants', () => {
  for (const consentedAt of ['2026-02-30T12:00:00Z','2026-12-24','2026-12-24T12:00:00','yesterday']) {
    const r=sample();r.targets[0].consentedAt=consentedAt;
    domainReject(()=>new DemoStore().create(r,'a'), 'INVALID_CONSENT');
  }
});
test('reject nonstring, whitespace-padded, and excessive idempotency keys', () => {
  for (const key of [null, ' padded ', 'x'.repeat(129)]) {
    domainReject(()=>new DemoStore().create(sample(),key as string), 'INVALID_IDEMPOTENCY_KEY');
  }
});
test('idempotency treats canonical UTC consent instants as equivalent', () => {
  const s=new DemoStore(),r=sample(),b=s.create(r,'1');
  r.targets[0].consentedAt='2026-12-24T12:00:00.000Z';
  assert.equal(s.create(r,'1').id,b.id);
});
test('direct mutation of approved values via batch references cannot alter the submitted destination',async()=>{
  const b=create();const d=b.deliveries[0];
  assert.throws(()=>{(d.target as {caption:string}).caption='unapproved'});
  assert.throws(()=>{(b.request as {mediaId:string}).mediaId='other-asset'});
  assert.throws(()=>{(b.deliveries as unknown[]).push(d)});
  let seen:string|undefined;
  await runBatch(b,all({async submit({target}){seen=target.caption;return {kind:'published',externalId:'remote1'};}}));
  assert.equal(seen,sample().targets[0].caption);
});
test('unrecognised, nonobject, or malformed adapter receipt never installs invalid states',async()=>{
  for(const receipt of [null,[],{}, {kind:'nonsense'}, {kind:'published',externalId:123}, {kind:'submitted',externalId:'x\nsecret'}]){
    const b=create();await runBatch(b,all(publisher(receipt)));
    assert.equal(b.deliveries[0].status,'uncertain');
    assert.equal((b.deliveries[0] as {errorCode?:string}).errorCode,'PROVIDER_INVALID_RECEIPT');
  }
});
test('invalid retry hints pause instead of creating an infinite or NaN schedule',async()=>{
  for(const retryAfterMs of [NaN,Infinity,-1,10.5,86_400_001,'1000']){
    const b=create();
    await runBatch(b,all(publisher({kind:'definite_retry',reason:'rate limit',retryAfterMs})),1000);
    assert.equal(b.deliveries[0].status,'action_required');
    assert.equal((b.deliveries[0] as {errorCode?:string}).errorCode,'INVALID_RETRY_DELAY');
    assert.equal(b.deliveries[0].nextAttemptAt,undefined);
  }
});
test('provider text, URLs and token-shaped data never appear in stored failure details',async()=>{
  const raw='Authorization: Bearer secret123 https://provider.example/?access_token=abc';
  for(const kind of ['action_required','uncertain','failed','definite_retry']) {
    const b=create();await runBatch(b,all(publisher({kind,reason:raw})),1000);
    assert.ok(b.deliveries[0].reason);
    assert.ok(!JSON.stringify(b.deliveries[0]).includes('secret123'));
    assert.ok(!JSON.stringify(b.deliveries[0]).includes('access_token'));
  }
});
test('invalid clock is rejected before any external attempt',async()=>{
  const b=create();let calls=0;
  await assert.rejects(()=>runBatch(b,all({async submit(){calls++;return {kind:'published',externalId:'remote1'};}}),NaN),
    (e:unknown)=>e instanceof Error && (e as Error & {code?:string}).code==='INVALID_CLOCK');
  assert.equal(calls,0);assert.equal(b.deliveries[0].status,'queued');
});
test('confirmed provider updates reject non-enum terminal status and do not corrupt state',async()=>{
  const b=create();await runBatch(b,all(publisher({kind:'submitted',externalId:'remote1'})));
  const d=b.deliveries[0];
  domainReject(()=>confirmRemote(d,{status:'arbitrary',externalId:'remote1'} as never),'INVALID_REMOTE_RESULT');
  assert.equal(d.status,'submitted');
});
test('duplicate terminal confirmation is idempotent, contradictory terminal result rejected',async()=>{
  const b=create();await runBatch(b,all(publisher({kind:'submitted',externalId:'remote1'})));
  const d=b.deliveries[0];
  confirmRemote(d,{status:'published',externalId:'remote1'});
  assert.doesNotThrow(()=>confirmRemote(d,{status:'published',externalId:'remote1'}));
  domainReject(()=>confirmRemote(d,{status:'failed',externalId:'remote1'}),'INVALID_TRANSITION');
  assert.equal(d.status,'published');
});
test('uncertain with confirmed provider reference can reconcile without re-sending',async()=>{
  const b=create();let calls=0;
  const p:Publisher={async submit(){calls++;return {kind:'uncertain',reason:'pending',externalId:'remote1'} as Receipt;}};
  await runBatch(b,all(p));assert.equal(b.deliveries[0].status,'uncertain');
  await runBatch(b,all(p));assert.equal(calls,1);
  confirmRemote(b.deliveries[0],{status:'published',externalId:'remote1'});
  assert.equal(summarize(b),'published_all');
});
test('summary must not claim success for an impossible empty delivery list',()=>{
  domainReject(()=>summarize({...create(),deliveries:[]} as Batch),'INVALID_DESTINATIONS');
});

test('timeout aborts local wait and late response cannot change uncertain state or trigger duplication',async()=>{
  const b=create();let calls=0;let aborted=false;let finish:((r:Receipt)=>void)|undefined;
  const p:Publisher={async submit({signal}){
    calls++;
    signal.addEventListener('abort',()=>{aborted=true;},{once:true});
    return new Promise(resolve=>{finish=resolve;});
  }};
  await runBatch(b,all(p),1000,{timeoutMs:10});
  const d=b.deliveries[0];
  assert.equal(d.status,'uncertain');assert.equal(d.errorCode,'PROVIDER_TIMEOUT');assert.equal(aborted,true);
  finish?.({kind:'published',externalId:'late-remote'});
  await new Promise(resolve=>setImmediate(resolve));
  await runBatch(b,all(p),2000,{timeoutMs:10});
  assert.equal(calls,1);assert.equal(d.status,'uncertain');assert.equal(d.externalId,undefined);
});
test('never resolving provider does not stop other destinations',async()=>{
  const r=sample();r.targets.push({platform:'facebook',accountId:'fb:1',caption:'Texto',mode:'direct',consentedAt:r.targets[0].consentedAt});
  const b=new DemoStore().create(r,'id');
  const p:Publisher={async submit(){return new Promise(()=>{});}};
  await runBatch(b,{instagram:p,facebook:publisher({kind:'published',externalId:'fb-remote'}),tiktok:p},1000,{timeoutMs:10});
  assert.equal(b.deliveries.find(d=>d.target.platform==='instagram')?.status,'uncertain');
  assert.equal(b.deliveries.find(d=>d.target.platform==='facebook')?.status,'published');
  assert.equal(summarize(b),'partial');
});
test('missing adapter is isolated and does not count a provider attempt',async()=>{
  const b=create();
  await runBatch(b,{} as Record<'instagram'|'facebook'|'tiktok',Publisher>);
  assert.equal(b.deliveries[0].status,'action_required');
  assert.equal(b.deliveries[0].attempts,0);
  assert.equal(b.deliveries[0].errorCode,'ADAPTER_UNAVAILABLE');
});
test('impossible timeout options reject before attempts',async()=>{
  for (const timeoutMs of [0,-1,Infinity,NaN,120001,null]){
    const b=create();await assert.rejects(()=>runBatch(b,all(publisher({kind:'published',externalId:'remote'})),1000,{timeoutMs} as never),
      (e:unknown)=>e instanceof Error&&(e as Error & {code?:string}).code==='INVALID_EXECUTION_OPTIONS');
    assert.equal(b.deliveries[0].attempts,0);
  }
});
test('adapter error code allowlist depends on outcome',async()=>{
  const badCodes=['AUTH_REQUIRED','__proto__','Authorization: Bearer xyz'];
  for(const code of badCodes){
    const b=create();await runBatch(b,all(publisher({kind:'definite_retry',code,reason:'raw'})),1000);
    assert.equal(b.deliveries[0].errorCode,'PROVIDER_RETRYABLE');
  }
  const b=create();await runBatch(b,all(publisher({kind:'action_required',code:'AUTH_REQUIRED'})),1000);
  assert.equal(b.deliveries[0].errorCode,'AUTH_REQUIRED');
});
test('contradictory definite rejection with remote id preserves evidence and never retries',async()=>{
  const b=create();let calls=0;const p:Publisher={async submit(){calls++;return {kind:'definite_retry',retryAfterMs:1000,externalId:'remote-evidence'} as Receipt;}};
  await runBatch(b,all(p),1000);await runBatch(b,all(p),10000);
  assert.equal(calls,1);assert.equal(b.deliveries[0].status,'uncertain');assert.equal(b.deliveries[0].externalId,'remote-evidence');
});
test('stale queued state with accepted remote reference cannot be cancelled or re-sent',async()=>{
  const b=create();let calls=0;b.deliveries[0].externalId='remote1';
  assert.equal(cancel(b.deliveries[0]),false);
  await runBatch(b,all({async submit(){calls++;return {kind:'published',externalId:'remote2'};}}));
  assert.equal(calls,0);assert.equal(b.deliveries[0].status,'uncertain');
});
test('cancel while processing returns false; late confirmed result is retained',async()=>{
  const b=create();let finish:((r:Receipt)=>void)|undefined;
  const run=runBatch(b,all({async submit(){return new Promise(resolve=>{finish=resolve;});}}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(cancel(b.deliveries[0]),false);
  finish?.({kind:'published',externalId:'remote1'});
  await run;assert.equal(b.deliveries[0].status,'published');
});
test('cancelling a safe scheduled retry clears failure and suppresses all later attempts',async()=>{
  const b=create();let calls=0;const p:Publisher={async submit(){calls++;return {kind:'definite_retry',retryAfterMs:2000,code:'RATE_LIMIT'};}};
  await runBatch(b,all(p),1000);assert.equal(b.deliveries[0].nextAttemptAt,3000);
  assert.equal(cancel(b.deliveries[0]),true);assert.equal(b.deliveries[0].reason,undefined);assert.equal(b.deliveries[0].nextAttemptAt,undefined);
  await runBatch(b,all(p),9999);assert.equal(calls,1);assert.equal(summarize(b),'cancelled');
});
test('retry respects full supported window, not shortened to backoff',async()=>{
  const b=create();
  await runBatch(b,all(publisher({kind:'definite_retry',code:'RATE_LIMIT',retryAfterMs:86_400_000})),1000);
  assert.equal(b.deliveries[0].nextAttemptAt,86_401_000);
});
test('same retry key with altered media hash or account conflicts',()=>{
  const s=new DemoStore(),r=sample();s.create(r,'key');
  domainReject(()=>s.create({...r,mediaSha256:'b'.repeat(64)},'key'),'IDEMPOTENCY_CONFLICT');
  domainReject(()=>s.create({...r,targets:[{...r.targets[0],accountId:'ig:another'}]},'key'),'IDEMPOTENCY_CONFLICT');
});
test('sparse target arrays fail domain validation',()=>{
  const r=sample();r.targets=new Array(1);
  domainReject(()=>new DemoStore().create(r,'key'),'INVALID_DESTINATION');
});
test('TikTok draft cannot contain unintended direct-post privacy',()=>{
  const r=sample();r.targets[0].platform='tiktok';r.targets[0].mode='draft';r.targets[0].privacy='PUBLIC_TO_EVERYONE';
  domainReject(()=>new DemoStore().create(r,'key'),'INVALID_PRIVACY');
});
test('unknown provider response cannot be confirmed by an arbitrary external id',async()=>{
  const b=create();await runBatch(b,all({async submit(){throw Error('timeout');}}));
  domainReject(()=>confirmRemote(b.deliveries[0],{status:'published',externalId:'unverified'}),'REMOTE_RECEIPT_MISMATCH');
  assert.equal(b.deliveries[0].status,'uncertain');
});
test('definitive failed provider status clears stale transient metadata',async()=>{
  const b=create();await runBatch(b,all(publisher({kind:'uncertain',externalId:'remote1'})));
  const d=b.deliveries[0];confirmRemote(d,{status:'failed',externalId:'remote1'});
  assert.equal(d.status,'failed');assert.equal(d.errorCode,'REMOTE_FAILED');assert.equal(d.nextAttemptAt,undefined);
});
