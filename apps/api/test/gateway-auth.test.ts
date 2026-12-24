import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {request} from 'node:http';
import type {INestApplication} from '@nestjs/common';
import {createApplication} from '../src/app.ts';
import {MemoryPublicationStore} from '../src/demo-store.ts';
import {gatewayConfig,matchesGatewayKey} from '../src/gateway-auth.ts';
const key=randomBytes(32).toString('hex');let app:INestApplication,base:string;
before(async()=>{app=await createApplication(new MemoryPublicationStore(),{mode:'container',key});await app.listen(0,'127.0.0.1');base=await app.getUrl();});
after(async()=>{await app?.close()});
const body=()=>({assetId:'gateway-test',assetSha256:'a'.repeat(64),confirmed:true,consentedAt:new Date().toISOString(),targets:[{platform:'tiktok',caption:'demo only'}]});
const get=(path:string,headers:Record<string,string>={})=>fetch(base+path,{headers});
async function nativeGet(path:string,host:string,headers:Record<string,string>={}){return new Promise<number>((resolve,reject)=>{const req=request(base+path,{headers:{Host:host,...headers}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode??0));});req.on('error',reject);req.end();});}
test('gateway config defaults off and fails closed for missing/invalid key',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sp-api-key-'));try{
  const file=join(dir,'key');assert.equal(gatewayConfig({}),undefined);assert.throws(()=>gatewayConfig({SOCIAL_DEMO_GATEWAY_MODE:'container'}));assert.throws(()=>gatewayConfig({SOCIAL_DEMO_GATEWAY_MODE:'public'}));
  writeFileSync(file,'short');assert.throws(()=>gatewayConfig({SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:file}));
  writeFileSync(file,key+'\n');assert.deepEqual(gatewayConfig({SOCIAL_DEMO_GATEWAY_MODE:'container',SOCIAL_DEMO_KEY_FILE:file}),{mode:'container',key});
  writeFileSync(file,'x'.repeat(129));assert.throws(()=>gatewayConfig({SOCIAL_DEMO_GATEWAY_MODE:'container',SOCIAL_DEMO_KEY_FILE:file}));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('key comparison rejects malformed, incorrect and repeated headers',()=>{assert(matchesGatewayKey(key,key));for(const value of [null,[],key+' '+key,'b'.repeat(64),key.slice(1)])assert(!matchesGatewayKey(value,key));});
test('loopback health only remains accessible without key',async()=>{assert.equal((await get('/v1/health')).status,200);assert.equal((await get('/v1/health?extra=1')).status,403);assert.equal((await get('/v1/demo/publications')).status,403);});
test('container authority requires key even for health',async()=>{assert.equal(await nativeGet('/v1/health','api:3001'),403);assert.equal(await nativeGet('/v1/health','api:3001',{'x-social-demo-key':key}),200);assert.equal(await nativeGet('/v1/health','evil.example',{'x-social-demo-key':key}),403);});
test('wrong key and spoofed host do not bypass gateway',async()=>{assert.equal((await get('/v1/demo/publications',{'x-social-demo-key':'f'.repeat(64)})).status,403);assert.equal(await nativeGet('/v1/demo/publications','api:3002',{'x-social-demo-key':key}),403);});
test('authenticated gateway request still rejects cross-origin browser',async()=>{assert.equal((await get('/v1/demo/publications',{'x-social-demo-key':key,origin:'http://127.0.0.1:3000'})).status,400);});
test('authorized exact create/replay and history, no key or text returned',async()=>{
 const input=body(),headers={'content-type':'application/json','idempotency-key':'fixed','x-social-demo-key':key};
 const send=()=>fetch(base+'/v1/demo/publications',{method:'POST',headers,body:JSON.stringify(input)});
 const first=await send();assert.equal(first.status,200);const view=await first.json();assert.equal(view.status,'completed_with_drafts');
 assert.deepEqual(await (await send()).json(),view);
 const history=await (await get('/v1/demo/publications',{'x-social-demo-key':key})).text();assert.ok(!history.includes(key)&&!history.includes('demo only'));assert.equal(JSON.parse(history).items.length,1);
});
