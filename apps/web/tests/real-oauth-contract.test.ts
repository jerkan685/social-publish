import test from 'node:test';import assert from 'node:assert/strict';
import {decodeRealConfig,decodeRealStatus} from '../lib/real-oauth-contract.ts';
import {trustedBrowser,sessionCookie,auth} from '../lib/demo-gateway.ts';
test('trial config and statuses are strict and strip unexpected credential-like fields',()=>{
 assert.deepEqual(decodeRealConfig({mode:'live_connections',providers:['instagram','threads','tiktok','youtube','bilibili'],publicationEnabled:false}),['instagram','threads','tiktok','youtube','bilibili']);
 assert.deepEqual(decodeRealStatus({provider:'threads',state:'active',account:{id:'88',displayName:'creator.threads',extra:'discard'}},'threads'),{provider:'threads',state:'active',account:{id:'88',displayName:'creator.threads'}});
 assert.deepEqual(decodeRealStatus({provider:'youtube',state:'active',account:{id:'UC_channel_1',displayName:'Canal Demo'}},'youtube'),{provider:'youtube',state:'active',account:{id:'UC_channel_1',displayName:'Canal Demo'}});
 assert.deepEqual(decodeRealStatus({provider:'youtube',state:'revoking'},'youtube'),{provider:'youtube',state:'revoking'});
 assert.deepEqual(decodeRealStatus({provider:'bilibili',state:'active',account:{id:'bili_open_123',displayName:'Creador Bilibili'}},'bilibili'),{provider:'bilibili',state:'active',account:{id:'bili_open_123',displayName:'Creador Bilibili'}});
 assert.throws(()=>decodeRealStatus({provider:'threads',state:'selection_required'},'threads'));
 assert.throws(()=>decodeRealStatus({provider:'youtube',state:'selection_required'},'youtube'));
 assert.throws(()=>decodeRealStatus({provider:'bilibili',state:'selection_required'},'bilibili'));
 assert.throws(()=>decodeRealStatus({provider:'bilibili',state:'revoking'},'bilibili'));
 for(const providers of [[],['instagram','instagram'],['other'],['https://evil.example']])assert.throws(()=>decodeRealConfig({mode:'live_connections',providers,publicationEnabled:false}));
 assert.throws(()=>decodeRealConfig({mode:'live_connections',providers:['instagram'],publicationEnabled:true}));
 assert.deepEqual(decodeRealStatus({provider:'instagram',state:'active',account:{id:'42',displayName:'fixture',extra:'discard'},extra:'discard'},'instagram'),{provider:'instagram',state:'active',account:{id:'42',displayName:'fixture'}});
 assert.throws(()=>decodeRealStatus({provider:'facebook',state:'active'},'instagram'));
 assert.throws(()=>decodeRealStatus({provider:'tiktok',state:'selection_required'},'tiktok'));
});
test('HTTPS configured gateway rejects loopback, cross-origin, demo cookie and public registration',async()=>{
 const old={...process.env};try{
 Object.assign(process.env,{SOCIAL_MVP_MODE:'connections',SOCIAL_MVP_ORIGIN:'https://app.example.test',SOCIAL_AUTH_MODE:'local'});
 const req=(headers:Record<string,string>={},method='GET')=>new Request('https://app.example.test/api/demo/auth/session',{method,headers:{host:'app.example.test',...headers}});
 assert(trustedBrowser(req()));assert(!trustedBrowser(req({host:'localhost:3000'})));assert(!trustedBrowser(req({origin:'http://app.example.test'})));
 assert.equal(sessionCookie(req({cookie:'socialpublish_demo_session='+'a'.repeat(64)})),undefined);
 assert.equal(sessionCookie(req({cookie:'__Host-sp-session='+'a'.repeat(64)})),'a'.repeat(64));
 assert.equal(sessionCookie(req({cookie:'__Host-sp-session='+'a'.repeat(64)+'; __Host-sp-session='+'b'.repeat(64)})),undefined);
 assert.equal((await auth(req({origin:'https://app.example.test','sec-fetch-site':'same-origin'},'POST'),'register')).status,404);
 }finally{for(const k of ['SOCIAL_MVP_MODE','SOCIAL_MVP_ORIGIN','SOCIAL_AUTH_MODE'])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}
});
