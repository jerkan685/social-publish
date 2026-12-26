import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {BilibiliVideoClient,BilibiliVideoError,bilibiliChunkPlan,bilibiliChunkRange,bilibiliTagFromCaption,bilibiliTitleFromCaption} from '../src/bilibili-video-client.ts';
import type {BilibiliCredential} from '../src/bilibili-oauth-client.ts';

const NOW=Date.UTC(2026,11,26);
const cfg={clientId:'bili_app_key_fixture',clientSecret:randomBytes(24).toString('hex')};
const cred:BilibiliCredential={version:1,provider:'bilibili',openId:'bili_open_1',accountName:'Creador Bili',accessToken:'bili_access_fixture',refreshToken:'bili_refresh_fixture',scopes:['USER_INFO','ARC_BASE'],issuedAt:NOW-1000,accessExpiresAt:NOW+2592000_000};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});

test('Bilibili chunk plan splits at 8 MiB and derives title (<=80) and tags safely',()=>{
 assert.deepEqual(bilibiliChunkPlan(1024),{size:1024,chunkSize:1024,chunkCount:1});
 const size=8*1024*1024+512;
 const plan=bilibiliChunkPlan(size);
 assert.equal(plan.chunkCount,2);assert.equal(plan.chunkSize,8*1024*1024);
 assert.deepEqual(bilibiliChunkRange(size,0),{start:0,end:8*1024*1024-1,length:8*1024*1024,last:false});
 assert.deepEqual(bilibiliChunkRange(size,1),{start:8*1024*1024,end:size-1,length:512,last:true});
 assert.equal(bilibiliTitleFromCaption('Mi video #tech #dev\nSegunda línea'),'Mi video #tech #dev');
 assert.equal(bilibiliTitleFromCaption('a'.repeat(120)).length,80);
 assert.equal(bilibiliTitleFromCaption('   '),'Video');
 assert.equal(bilibiliTagFromCaption('Hola #tech #dev #tech'),'tech,dev');
 assert.equal(bilibiliTagFromCaption('Sin etiquetas'),'video');
});

test('Bilibili video client signs ArcOpen endpoints, uploads raw binary to CDN without auth headers, completes, submits and polls view',async()=>{
 const size=8*1024*1024+4,calls:{url:string;init:RequestInit}[]=[];
 const replies=[
  json({code:0,data:{upload_token:'bili_utoken_fixture_12345'}}),
  json({code:0,data:{}}),
  json({code:0,data:{}}),
  json({code:0,data:{}}),
  json({code:0,data:{resource_id:'BV1fixture99'}}),
  json({code:0,data:{video_info:{state:-30}}}),
  json({code:0,data:{video_info:{state:0}}})
 ];
 const client=new BilibiliVideoClient(cfg,async(url,init)=>{calls.push({url,init});return replies[calls.length-1];},()=>NOW);
 const transfer=await client.initialize(cred,size);
 assert.equal(transfer.uploadToken,'bili_utoken_fixture_12345');assert.equal(transfer.chunkCount,2);
 const initHeaders=calls[0].init.headers as Record<string,string>;
 assert.equal(initHeaders['x-bili-signature-version'],'2.0');
 assert.equal(initHeaders['access-token'],cred.accessToken);
 const c0=await client.uploadChunk(transfer,0,new Uint8Array(8*1024*1024));
 assert.deepEqual(c0,{uploadedBytes:8*1024*1024,transferComplete:false});
 assert.equal(calls[1].url,'https://openupos.bilivideo.com/video/v2/upload?upload_token=bili_utoken_fixture_12345&part_number=1');
 const cdnHeaders=calls[1].init.headers as Record<string,string>;
 assert.equal(cdnHeaders['content-type'],'application/octet-stream');
 assert.equal(cdnHeaders['access-token'],undefined);
 assert.equal(cdnHeaders.authorization,undefined);
 assert.equal(cdnHeaders['x-bili-accesskeyid'],undefined);
 const c1=await client.uploadChunk(transfer,1,new Uint8Array(4));
 assert.deepEqual(c1,{uploadedBytes:size,transferComplete:true});
 assert.equal(calls[2].url,'https://openupos.bilivideo.com/video/v2/upload?upload_token=bili_utoken_fixture_12345&part_number=2');
 await client.completeUpload(cred,transfer);
 assert.equal(calls[3].url,'https://member.bilibili.com/arcopen/fn/archive/video/complete?upload_token=bili_utoken_fixture_12345');
 const sub=await client.submit(cred,transfer,'Título prueba','Descripción completa #demo','demo');
 assert.deepEqual(sub,{resourceId:'BV1fixture99'});
 assert.equal(calls[4].url,'https://member.bilibili.com/arcopen/fn/archive/add-by-utoken?upload_token=bili_utoken_fixture_12345');
 const subBody=JSON.parse(calls[4].init.body as string);
 assert.equal(subBody.title,'Título prueba');assert.equal(subBody.tag,'demo');assert.equal(subBody.copyright,1);assert.equal(subBody.tid,160);
 assert.deepEqual(await client.status(cred,'BV1fixture99'),{state:'processing'});
 assert.deepEqual(await client.status(cred,'BV1fixture99'),{state:'published'});
});

test('Bilibili video client fails closed on expired token, provider codes and rejected archive states',async()=>{
 for(const [res,code] of [
  [()=>json({code:10004,message:'token expired'}),'authorization_required'],
  [()=>json({code:-509,message:'rate limited'}),'quota'],
  [()=>json({code:21004,message:'invalid title'}),'rejected'],
  [()=>new Response('',{status:429}),'quota'],
  [()=>new Response('',{status:503}),'uncertain']
 ] as const){
  let calls=0;const client=new BilibiliVideoClient(cfg,async()=>{calls++;return res();},()=>NOW);
  await assert.rejects(client.initialize(cred,4),e=>e instanceof BilibiliVideoError&&e.code===code);
  assert.equal(calls,1);
 }
 const expired=new BilibiliVideoClient(cfg,async()=>{assert.fail('no network');},()=>NOW);
 await assert.rejects(expired.initialize({...cred,accessExpiresAt:NOW},4),e=>e instanceof BilibiliVideoError&&e.code==='authorization_required');
 const failedStatus=new BilibiliVideoClient(cfg,async()=>json({code:0,data:{video_info:{state:-2}}}),()=>NOW);
 assert.deepEqual(await failedStatus.status(cred,'BV1fixture99'),{state:'failed'});
});
