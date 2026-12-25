import test from 'node:test';import assert from 'node:assert/strict';
import {liveConnections,liveHistory,liveView} from '../lib/live-publication-contract.ts';
import {decodeLiveConfig} from '../lib/real-oauth-contract.ts';
const id='12345678-1234-4321-8123-123456789abc';
test('configured publication trial requires explicit true and three separate known providers',()=>{assert.deepEqual(decodeLiveConfig({mode:'live_connections',providers:['instagram','facebook','tiktok'],publicationEnabled:true}),{providers:['instagram','facebook','tiktok'],publicationEnabled:true});assert.throws(()=>decodeLiveConfig({mode:'live_connections',providers:['instagram'],publicationEnabled:'true'}));});
test('live connections strip sensitive extra fields and reject duplicate platform or forged identifiers',()=>{const x={provider:'instagram',id,revision:1,account:'fixture',extra:'secret'};assert.deepEqual(liveConnections({simulation:false,connections:[x]}),[{provider:'instagram',id,revision:1,account:'fixture'}]);assert.throws(()=>liveConnections({simulation:false,connections:[x,x]}));assert.throws(()=>liveConnections({simulation:false,connections:[{...x,id:'external'}]}));});
test('live history rejects synthetic outcomes and publication conflated with TikTok draft',()=>{const batch={id,simulation:false,consentedAt:'2026-12-24T00:00:00Z',jobs:[{id,platform:'tiktok',stage:'completed',outcome:'draft_ready'}]};assert.equal(liveView(batch).jobs[0].outcome,'draft_ready');assert.equal(liveHistory({simulation:false,items:[batch]}).length,1);assert.throws(()=>liveView({...batch,simulation:true}));assert.throws(()=>liveView({...batch,jobs:[{...batch.jobs[0],outcome:'published'}]}));assert.throws(()=>liveView({...batch,jobs:[{...batch.jobs[0],stage:'transfer'}]}));});

test('SEC-01 429 hint is bounded and keeps the pending publication idempotent',async()=>{
 const {liveRateLimitMessage}=await import('../lib/live-publication-contract.ts');
 assert.match(liveRateLimitMessage('17',true),/17 s.*misma solicitud/);
 for(const v of [null,'0','-1','99999','<script>','Wed, 21 Oct 2015 07:28:00 GMT'])assert.match(liveRateLimitMessage(v,true),/60 s.*misma solicitud/);
 assert.match(liveRateLimitMessage('3',false),/3 s.*subida/);
});
