import test from 'node:test';
import assert from 'node:assert/strict';
import { PLATFORMS, emptyCaptions, validateFile, validateMedia, validateComposer,makeBatch,settleTarget,retryTarget,getBatchState,parseHistory,formatDuration,MAX_DEMO_BYTES } from '../lib/demo.ts';

const media = {name:'demo.mp4',bytes:9200,duration:30,width:1080,height:1920};
const when = '2026-12-24T12:00:00Z';
test('file extension, MIME and size constraints prevent unsuitable demo input',()=>{
  assert.equal(validateFile({name:'sample.mp4',size:1,type:'video/mp4'}),null);
  assert.equal(validateFile({name:'sample.MOV',size:1,type:''}),null);
  assert.match(validateFile({name:'sample.js',size:100,type:''})!,/Formato/);
  assert.match(validateFile({name:'sample.mp4',size:100,type:'text/html'})!,/Formato/);
  assert.match(validateFile({name:'sample.mp4',size:0,type:'video/mp4'})!,/vacío/);
  assert.match(validateFile({name:'sample.mp4',size:MAX_DEMO_BYTES+1,type:'video/mp4'})!,/100 MB/);
});
test('metadata constraints distinguish preflight-only checks',()=>{
  assert.equal(validateMedia(media),null);
  assert.match(validateMedia({...media,duration:NaN})!,/duración/);
  assert.match(validateMedia({...media,width:0})!,/dimensiones/);
  assert.match(validateMedia({...media,duration:181})!,/3 minutos/);
});
test('composer checks source and destination independently',()=>{
  assert.equal(validateComposer(null,[],'',emptyCaptions()).length,2);
  assert.equal(validateComposer(media,['facebook'],'',emptyCaptions()).length,0);
  assert.equal(validateComposer(media,['facebook'],'x'.repeat(2201),emptyCaptions()).length,1);
  assert.equal(validateComposer(media,['facebook'],'x'.repeat(2201),{...emptyCaptions(),facebook:'personalizado'}).length,0);
  assert.equal(validateComposer(media,['facebook'],'',{...emptyCaptions(),tiktok:'x'.repeat(2201)}).length,0);
  assert.equal(validateComposer(media,['threads'],'x'.repeat(500),emptyCaptions()).length,0);
  assert.equal(validateComposer(media,['threads'],'x'.repeat(501),emptyCaptions()).length,1);
  assert.equal(validateComposer(media,['bilibili'],'x'.repeat(2000),emptyCaptions()).length,0);
  assert.equal(validateComposer(media,['bilibili'],'x'.repeat(2001),emptyCaptions()).length,1);
});
test('immutable batch snapshot, independent captions, TikTok is draft-only',()=>{
  const captions={...emptyCaptions(),instagram:'Un texto distinto'};
  const batch=makeBatch('a',media,['instagram','facebook','tiktok','instagram'],'General',captions,'success',when);
  captions.instagram='cambió';
  assert.equal(batch.targets.length,3);
  assert.equal(batch.targets[0].caption,'Un texto distinto');
  assert.equal(batch.targets[1].caption,'General');
  assert.equal(batch.targets[2].mode,'draft');
  assert.equal(getBatchState(batch).label,'Procesando');
});
test('happy path never presents TikTok as a public result',()=>{
  let batch=makeBatch('a',media,PLATFORMS,'',emptyCaptions(),'success',when);
  for(const platform of PLATFORMS) batch=settleTarget(batch,platform);
  assert.equal(batch.targets[0].status,'published');
  assert.equal(batch.targets[1].status,'published');
  assert.equal(batch.targets[2].status,'draft_ready');
  assert.equal(batch.targets[3].status,'published');
  assert.equal(batch.targets[3].mode,'video');
  assert.equal(batch.targets[4].status,'published');
  assert.equal(batch.targets[4].mode,'short');
  assert.equal(batch.targets[5].status,'published');
  assert.equal(batch.targets[5].mode,'video');
  assert.equal(getBatchState(batch).label,'Listo con borrador');
});
test('definitive Facebook rejection can retry only Facebook',()=>{
  let batch=makeBatch('b',media,PLATFORMS,'',emptyCaptions(),'partial',when);
  for(const platform of PLATFORMS) batch=settleTarget(batch,platform);
  assert.equal(getBatchState(batch).label,'Resultado parcial');
  assert.equal(batch.targets[1].status,'retryable');
  const prior=batch.targets[0];
  batch=retryTarget(batch,'facebook');
  batch=retryTarget(batch,'facebook'); // duplicate click does not increment attempt
  batch=retryTarget(batch,'instagram'); // already confirmed
  batch=settleTarget(batch,'facebook');
  assert.deepEqual(batch.targets[0],prior);
  assert.equal(batch.targets[1].attempts,2);
  assert.equal(batch.targets[1].status,'published');
  assert.equal(getBatchState(batch).label,'Listo con borrador');
});
test('ambiguous result stays blocked and cannot be retried',()=>{
  let batch=makeBatch('c',media,['instagram'],'',emptyCaptions(),'uncertain',when);
  batch=settleTarget(batch,'instagram');
  assert.equal(batch.targets[0].status,'uncertain');
  assert.deepEqual(retryTarget(batch,'instagram'),batch);
  assert.deepEqual(settleTarget(batch,'instagram'),batch);
  assert.equal(getBatchState(batch).label,'Requiere atención');
});
test('restore fails closed on malformed history, pending outcomes become uncertain',()=>{
  const batch=makeBatch('d',media,['instagram'],'',emptyCaptions(),'success',when);
  assert.deepEqual(parseHistory('broken'),[]);
  assert.deepEqual(parseHistory(JSON.stringify([{id:'bad'}])),[]);
  assert.equal(parseHistory(JSON.stringify([batch]))[0].targets[0].status,'uncertain');
  assert.equal(parseHistory(JSON.stringify([settleTarget(batch,'instagram')]))[0].targets[0].status,'published');
});
test('media duration formatting handles minute boundaries',()=>{
  assert.equal(formatDuration(0.5),'00:00');
  assert.equal(formatDuration(65.9),'01:05');
});
