import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';
import {createLiveHttp,type LiveHttpDependencies} from '../src/live-http.ts';import {AuthError} from '../src/auth-store.ts';
const origin='https://app.example.test',token='a'.repeat(64),who={userId:'12345678-1234-4321-8123-123456789abc',workspaceId:'12345678-1234-4321-8123-123456789abd',email:'fixture@example.test'};
test('real HTTP route requires session, workspace view, exact Origin and explicit distinct idempotency key',async()=>{
 let calls=0;const deps={auth:{session:async(t:unknown)=>{if(t!==token)throw new AuthError('AUTH_REQUIRED');return who;}},queue:{create:async(user:unknown,key:string,raw:unknown)=>{calls++;assert.deepEqual(user,who);assert.equal(key,'fixture-request');assert.deepEqual(raw,{confirmed:true});return {simulation:false,id:'fixture'};},list:async()=>[]},meta:{},tiktok:{},media:{}} as unknown as LiveHttpDependencies;
 const s=createServer(createLiveHttp(origin,deps));await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const a=s.address();assert(a&&typeof a!=='string');const url='http://127.0.0.1:'+a.port+'/api/live/jobs',headers={'content-type':'application/json','sec-fetch-site':'same-origin',origin,cookie:'__Host-sp-session='+token,'x-social-workspace-view':who.workspaceId,'idempotency-key':'fixture-request'};
 try{for(const [override,code] of [[{origin:'https://evil.example'},403],[{'sec-fetch-site':'cross-site'},403],[{cookie:'socialpublish_demo_session='+token},401],[{'x-social-workspace-view':'foreign'},409],[{'idempotency-key':''},400]] as [Record<string,string>,number][]){const r=await fetch(url,{method:'POST',headers:{...headers,...override},body:'{"confirmed":true}'});assert.equal(r.status,code);}
  assert.equal(calls,0);const r=await fetch(url,{method:'POST',headers,body:'{"confirmed":true}'});assert.equal(r.status,202);assert.equal(calls,1);assert.deepEqual(await r.json(),{simulation:false,id:'fixture'});
 }finally{s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}
});

test('SEC-01 per-workspace publication limiter runs after authenticated workspace check; 429 never enqueues',async()=>{
 let quotaCalls=0,enqueue=0,unavailable=false;
 const deps={auth:{session:async(t:unknown)=>{if(t!==token)throw new AuthError('AUTH_REQUIRED');return who;}},quota:{admit:async(category:string,key:string)=>{assert.equal(category,'workspace_publish');assert.equal(key,who.workspaceId);quotaCalls++;if(unavailable)throw new Error('private');return {allowed:false,retryAfter:18};}},queue:{create:async()=>{enqueue++;}},media:{},meta:{},tiktok:{}} as unknown as LiveHttpDependencies;
 const s=createServer(createLiveHttp(origin,deps));await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const a=s.address();assert(a&&typeof a!=='string');
 const url='http://127.0.0.1:'+a.port+'/api/live/jobs',headers={'content-type':'application/json','sec-fetch-site':'same-origin',origin,cookie:'__Host-sp-session='+token,'x-social-workspace-view':who.workspaceId,'idempotency-key':'fixture-request'};
 try{const send=(overrides:Record<string,string>={})=>fetch(url,{method:'POST',headers:{...headers,...overrides},body:'{}'});
  assert.equal((await send({'x-social-workspace-view':'other'})).status,409);assert.equal(quotaCalls,0);
  const blocked=await send();assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'18');assert.equal(quotaCalls,1);assert.equal(enqueue,0);
  unavailable=true;const noDb=await send();assert.equal(noDb.status,503);assert.equal((await noDb.json()).error.code,'RATE_LIMIT_UNAVAILABLE');assert.equal(enqueue,0);
 }finally{s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}
});
