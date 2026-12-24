import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyCaptions, validateFile, validateMedia, validateComposer, makeBatch, settleTarget,
  retryTarget, parseHistory, getBatchState, formatDuration, MAX_DEMO_BYTES, type Batch, type Media,
} from '../lib/demo.ts';
const media:Media={name:'clip.mp4',bytes:1024,duration:30,width:1080,height:1920};
const now='2026-12-24T14:00:00Z';
const history=(...batches:unknown[])=>parseHistory(JSON.stringify(batches));
const batch=(id='lot')=>makeBatch(id,media,['instagram','facebook','tiktok'],'texto',emptyCaptions(),'success',now);
const okBatch=()=>{let b=batch();for(const p of ['instagram','facebook','tiktok'] as const)b=settleTarget(b,p);return b;};

test('QA-01 history cannot report TikTok draft publicly published',()=>{
  const b=okBatch();b.targets[2].status='published';assert.deepEqual(history(b),[]);
});
test('QA-02 history rejects a Meta target incorrectly marked draft',()=>{
  const b=okBatch();b.targets[0].status='draft_ready';assert.deepEqual(history(b),[]);
});
test('QA-03 one malformed target cannot silently disappear from a successful batch',()=>{
  const b=okBatch();(b.targets[1] as any).status='bogus';assert.deepEqual(history(b),[]);
});
test('QA-04 reject duplicate batch identifiers; valid unrelated batch survives',()=>{
  const one=okBatch(), duplicate=structuredClone(one);
  const distinct=batch('other');
  assert.deepEqual(history(one,duplicate,distinct).map(b=>b.id),['other']);
});
test('QA-05 impossible retry count does not restore a successful batch',()=>{
  const b=okBatch();b.targets[0].attempts=999;assert.deepEqual(history(b),[]);
});
test('QA-06 a corrupted retryable outcome cannot invent a Facebook retry in a success scenario',()=>{
  const b=batch();b.targets[1].status='retryable';assert.deepEqual(history(b),[]);assert.deepEqual(retryTarget(b,'facebook'),b);
});
test('QA-07 impossible dimensions NaN, Infinity, fractional rejected',()=>{
  for(const width of [NaN,Infinity,0.25])assert.ok(validateMedia({...media,width}));
  for(const height of [NaN,Infinity,1.2])assert.ok(validateMedia({...media,height}));
});
test('QA-08 metadata refuses out-of-range bytes',()=>{
  for(const bytes of [0,NaN,Infinity,MAX_DEMO_BYTES+1])assert.ok(validateMedia({...media,bytes}));
});
test('QA-09 file validator refuses nonfinite and fractional file sizes',()=>{
  for(const size of [NaN,Infinity,0.5])assert.ok(validateFile({name:'clip.mp4',size,type:'video/mp4'}));
});
test('QA-10 composer revalidates media before approval',()=>{
  assert.ok(validateComposer({...media,duration:1000},['instagram'],'',emptyCaptions()).length);
  assert.throws(()=>makeBatch('bad',{...media,duration:1000},['instagram'],'',emptyCaptions(),'success',now));
});
test('QA-11 invalid or oversized saved caption cannot enter valid history',()=>{
  const b=okBatch();b.targets[0].caption='x'.repeat(2201);assert.deepEqual(history(b),[]);
});
test('QA-12 empty target list cannot present successful completion',()=>{
  const b:Batch={...batch(),targets:[]};assert.equal(getBatchState(b).label,'Requiere atención');
});
test('QA-13 invalid or negative duration is displayed safely',()=>{
  for(const duration of [NaN,Infinity,-10])assert.equal(formatDuration(duration),'--:--');
});
test('QA-14 valid recovered pending state is uncertain, not retryable',()=>{
  const b=batch();b.targets[0].status='processing';const [restored]=history(b);assert.equal(restored.targets[0].status,'uncertain');assert.deepEqual(retryTarget(restored,'instagram'),restored);
});
test('QA-15 unknown platform never crashes validation or silently disappears from approval',()=>{
  assert.ok(validateComposer(media,['instagram','other' as any],'',emptyCaptions()).length);
  assert.throws(()=>makeBatch('bad',media,['instagram','other' as any],'',emptyCaptions(),'success',now));
});
test('QA-16 malformed scenario, batch id and consent time rejected before simulated submission',()=>{
  assert.throws(()=>makeBatch('bad',media,['instagram'],'',emptyCaptions(),'unknown' as any,now));
  assert.throws(()=>makeBatch('',media,['instagram'],'',emptyCaptions(),'success',now));
  assert.throws(()=>makeBatch('bad',media,['instagram'],'',emptyCaptions(),'success','not-a-date'));
});
test('QA-17 Unicode compatibility: emoji and composed text survive, lone surrogate does not',()=>{
  const text='Uñas 💅 — café';
  assert.deepEqual(validateComposer(media,['instagram'],text,emptyCaptions()),[]);
  assert.equal(history(makeBatch('emoji',media,['instagram'],text,emptyCaptions(),'success',now))[0].targets[0].caption,text);
  assert.ok(validateComposer(media,['instagram'],'\uD800',emptyCaptions()).length);
});
