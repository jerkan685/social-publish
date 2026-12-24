import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {request as httpRequest} from 'node:http';
import type {INestApplication} from '@nestjs/common';
import {createApplication} from '../src/app.ts';
let app:INestApplication,base:string;
before(async()=>{app=await createApplication();await app.listen(0,'127.0.0.1');base=await app.getUrl();});
after(async()=>{await app?.close();});
const body=()=>({assetId:'video',assetSha256:'a'.repeat(64),confirmed:true,consentedAt:new Date().toISOString(),targets:[{platform:'instagram',caption:'Texto de prueba'},{platform:'tiktok',caption:'TikTok'}]});
const post=(key:string,value:unknown,headers:Record<string,string>={})=>fetch(base+'/v1/demo/publications',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key,...headers},body:JSON.stringify(value)});
const check=async(r:Response,status:number,code:string)=>{assert.equal(r.status,status);const b=await r.json();assert.equal(b.error.code,code);assert.equal(b.error.requestId,r.headers.get('x-request-id'));return b;};

test('API-QA-01 loopback service rejects a rebinding-like untrusted Host header',async()=>{
 // Native HTTP client preserves the actual Host field, unlike Fetch/Undici.
 const result=await new Promise<{status:number;headers:Record<string,unknown>;body:string}>((resolve,reject)=>{
  const req=httpRequest(new URL(base+'/v1/health'),{headers:{Host:'untrusted.example'}},res=>{let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode??0,headers:res.headers,body}));});req.on('error',reject);req.end();
 });
 assert.equal(result.status,403);const response=JSON.parse(result.body);assert.equal(response.error.code,'FORBIDDEN_HOST');assert.equal(response.error.requestId,result.headers['x-request-id']);
});
test('API-QA-02 read-only endpoints reject browser Origin headers just like writes',async()=>{
 await check(await fetch(base+'/v1/health',{headers:{origin:'https://untrusted.example'}}),400,'INVALID_REQUEST');
});
test('API-QA-03 cross-site fetch without Origin is rejected on read endpoints',async()=>{
 await check(await fetch(base+'/v1/health',{headers:{'sec-fetch-site':'cross-site'}}),400,'INVALID_REQUEST');
});
test('API-QA-04 unsupported content type gets a specific 415 instead of generic error',async()=>{
 await check(await post('unsupported-media',body(),{'content-type':'text/plain'}),415,'UNSUPPORTED_MEDIA_TYPE');
});
test('API-QA-05 unsupported charset is classified and never leaks submitted body',async()=>{
 const v=body();v.targets[0].caption='PRIVATE_DEMO_SENTINEL';
 const r=await post('charset',v,{'content-type':'application/json; charset=x-unsupported'});
 const b=await check(r,415,'UNSUPPORTED_MEDIA_TYPE');assert.ok(!JSON.stringify(b).includes('PRIVATE_DEMO_SENTINEL'));
});
test('API-QA-06 unsupported encoding yields 415, with stable error code',async()=>{
 await check(await post('encoding',body(),{'content-encoding':'custom-unknown'}),415,'UNSUPPORTED_MEDIA_TYPE');
});
test('API-QA-07 stale consent cannot start a new simulated publication',async()=>{
 const v=body();v.consentedAt=new Date(Date.now()-16*60_000).toISOString();
 await check(await post('stale',v),400,'CONSENT_EXPIRED');
});
test('API-QA-08 server does not disclose framework header',async()=>{
 const r=await fetch(base+'/v1/health');assert.equal(r.status,200);assert.equal(r.headers.get('x-powered-by'),null);
});
test('API-QA-09 expired approval permits exact replay but blocks new key',async(t)=>{
 const v=body(),now=Date.now();v.consentedAt=new Date(now).toISOString();
 const first=await post('expires-after-start',v);assert.equal(first.status,200);const b=await first.json();
 const mocked=t.mock.method(Date,'now',()=>now+16*60_000);
 try{
  const replay=await post('expires-after-start',v);assert.equal(replay.status,200);assert.deepEqual(await replay.json(),b);
  await check(await post('new-after-expiry',v),400,'CONSENT_EXPIRED');
 }finally{mocked.mock.restore();}
});
test('API-QA-10 simultaneous conflicting idempotency keys create one accepted result',async()=>{
 const a=body(),b=structuredClone(a);b.targets[0].caption='Otra descripción';
 const results=await Promise.all([post('race-conflict',a),post('race-conflict',b)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const conflict=results.find(r=>r.status===409)!;assert.equal((await conflict.json()).error.code,'IDEMPOTENCY_CONFLICT');
});
test('API-QA-11 200-batch capacity remains bounded and allows exact replay',async()=>{
 const isolated=await createApplication();await isolated.listen(0,'127.0.0.1');
 const isolatedBase=await isolated.getUrl();const v=body();
 const call=(key:string,x:unknown=v)=>fetch(isolatedBase+'/v1/demo/publications',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify(x)});
 try{
  const invalid=await call('invalid-before-capacity',{...v,confirmed:false});assert.equal(invalid.status,400);
  let firstId='';
  for(let start=0;start<200;start+=10){
   const rs=await Promise.all(Array.from({length:10},(_,offset)=>call('capacity-'+(start+offset))));
   assert.ok(rs.every(r=>r.status===200));const parsed=await Promise.all(rs.map(r=>r.json()));if(start===0)firstId=parsed[0].id;
  }
  const overflow=await call('capacity-over');await check(overflow,503,'CAPACITY_EXCEEDED');
  const same=await call('capacity-0');assert.equal(same.status,200);assert.equal((await same.json()).id,firstId);
  const different=structuredClone(v);different.targets[0].caption='Cambio';await check(await call('capacity-0',different),409,'IDEMPOTENCY_CONFLICT');
 }finally{await isolated.close();}
});
test('API-QA-12 localhost authority remains allowed while forwarded host cannot bypass guard',async()=>{
 async function get(host:string,forwarded?:string){return await new Promise<number>((resolve,reject)=>{
  const headers:Record<string,string>={Host:host};if(forwarded)headers['X-Forwarded-Host']=forwarded;
  const req=httpRequest(new URL(base+'/v1/health'),{headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode??0));});req.on('error',reject);req.end();
 });}
 assert.equal(await get('localhost:'+new URL(base).port),200);
 assert.equal(await get('untrusted.example','localhost'),403);
 assert.equal(await get('127.0.0.1:99999'),403);
});
test('API-QA-13 gzip body is explicitly unsupported by local API',async()=>{
 await check(await post('compressed',body(),{'content-encoding':'gzip'}),415,'UNSUPPORTED_MEDIA_TYPE');
});
test('API-QA-14 lowercase UTF-8 JSON and expressive Unicode caption remain valid',async()=>{
 const v=body();v.targets[0].caption='Uñas 💅 — café';
 const r=await post('utf-8',v,{'content-type':'application/json; charset=utf-8'});assert.equal(r.status,200);assert.equal((await r.json()).status,'completed_with_drafts');
});
test('API-QA-15 a correctly typed empty body is invalid data rather than a server failure',async()=>{
 const r=await fetch(base+'/v1/demo/publications',{method:'POST',headers:{'content-type':'application/json','idempotency-key':'empty-body'},body:''});await check(r,400,'INVALID_REQUEST');
});
test('API-QA-16 invalid input or unsupported media does not reserve the idempotency key',async()=>{
 const v=body();await check(await post('recovery-key',v,{'content-type':'text/plain'}),415,'UNSUPPORTED_MEDIA_TYPE');
 await check(await post('recovery-key',{...v,confirmed:false}),400,'INVALID_REQUEST');
 const r=await post('recovery-key',v);assert.equal(r.status,200);assert.equal((await r.json()).simulation,true);
});
test('API-QA-17 JSON API sends protective embedding and referrer headers',async()=>{
 const r=await fetch(base+'/v1/health');assert.equal(r.status,200);
 assert.equal(r.headers.get('x-frame-options'),'DENY');assert.equal(r.headers.get('referrer-policy'),'no-referrer');
 assert.match(r.headers.get('content-security-policy')||'',/default-src 'none'.*frame-ancestors 'none'/);
});
