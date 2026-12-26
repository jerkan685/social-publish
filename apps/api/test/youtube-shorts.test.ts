import test from 'node:test';
import assert from 'node:assert/strict';
import {YouTubeShortsClient,YouTubeError,youtubeChunkPlan,youtubeChunkRange,youtubeTitleFromCaption} from '../src/youtube-shorts-client.ts';
import type {YouTubeCredential} from '../src/youtube-oauth-client.ts';

const NOW=Date.UTC(2026,11,26);
const cred:YouTubeCredential={version:1,provider:'youtube',channelId:'UC_fixture_1',channelTitle:'Canal Estudio',accessToken:'ya29.fixture',refreshToken:'1//04fixture',scopes:['https://www.googleapis.com/auth/youtube.readonly','https://www.googleapis.com/auth/youtube.upload'],issuedAt:NOW-1000,accessExpiresAt:NOW+3600_000};
const SESSION_URL='https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=fixture-session-123';
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});

test('YouTube chunk plan aligns intermediate chunks to 8 MiB (multiple of 256 KiB)',()=>{
 assert.deepEqual(youtubeChunkPlan(1024),{size:1024,chunkSize:1024,chunkCount:1});
 const size=8*1024*1024+512;
 const plan=youtubeChunkPlan(size);
 assert.equal(plan.chunkCount,2);assert.equal(plan.chunkSize%(256*1024),0);
 assert.deepEqual(youtubeChunkRange(size,0),{start:0,end:8*1024*1024-1,length:8*1024*1024,last:false});
 assert.deepEqual(youtubeChunkRange(size,1),{start:8*1024*1024,end:size-1,length:512,last:true});
 assert.equal(youtubeTitleFromCaption('Mi video #Shorts\nSegunda línea'),'Mi video #Shorts');
 assert.equal(youtubeTitleFromCaption('   '),'YouTube Short');
 assert.throws(()=>youtubeTitleFromCaption('<script>bad</script>'),YouTubeError);
});

test('YouTube resumable upload initializes session, uploads multi-chunk with 308 Range check and polls status',async()=>{
 const size=8*1024*1024+4,calls:{url:string;init:RequestInit}[]=[];
 const replies=[
  new Response('',{status:200,headers:{location:SESSION_URL}}),
  new Response('',{status:308,headers:{range:`bytes=0-${8*1024*1024-1}`}}),
  json({id:'dQw4w9WgXcQ'},200),
  json({items:[{id:'dQw4w9WgXcQ',status:{uploadStatus:'uploaded'}}]}),
  json({items:[{id:'dQw4w9WgXcQ',status:{uploadStatus:'processed'}}]})
 ];
 const client=new YouTubeShortsClient(async(url,init)=>{calls.push({url,init});return replies[calls.length-1];},()=>NOW);
 const transfer=await client.initialize(cred,size,'Mi Short #Shorts','Descripción completa','unlisted');
 assert.equal(transfer.uploadUrl,SESSION_URL);assert.equal(transfer.chunkCount,2);
 const initBody=JSON.parse(calls[0].init.body as string);
 assert.equal(initBody.snippet.title,'Mi Short #Shorts');assert.equal(initBody.status.privacyStatus,'unlisted');assert.equal(initBody.status.selfDeclaredMadeForKids,false);
 const c0=await client.uploadChunk(cred,transfer,0,new Uint8Array(8*1024*1024));
 assert.deepEqual(c0,{complete:false,uploadedBytes:8*1024*1024});
 const c1=await client.uploadChunk(cred,transfer,1,new Uint8Array(4));
 assert.deepEqual(c1,{complete:true,videoId:'dQw4w9WgXcQ'});
 assert.deepEqual(await client.status(cred,'dQw4w9WgXcQ'),{state:'processing'});
 assert.deepEqual(await client.status(cred,'dQw4w9WgXcQ'),{state:'published'});
});

test('YouTube rejects untrusted Location hosts, expired tokens, invalid ranges and maps errors safely',async()=>{
 for(const badLoc of ['https://evil.example/upload/youtube/v3/videos?upload_id=1','http://www.googleapis.com/upload/youtube/v3/videos?upload_id=1','https://www.googleapis.com/other?a=1']){
  const client=new YouTubeShortsClient(async()=>new Response('',{status:200,headers:{location:badLoc}}),()=>NOW);
  await assert.rejects(client.initialize(cred,4,'Ok','Desc','private'),e=>e instanceof YouTubeError&&e.code==='uncertain');
 }
 for(const [res,code] of [
  [()=>json({error:{errors:[{reason:'quotaExceeded'}]}},403),'quota'],
  [()=>json({error:{errors:[{reason:'uploadLimitExceeded'}]}},400),'quota'],
  [()=>json({error:{errors:[{reason:'authError'}]}},401),'authorization_required'],
  [()=>json({error:{errors:[{reason:'invalidTitle'}]}},400),'rejected'],
  [()=>new Response('',{status:503}),'uncertain']
 ] as const){
  let calls=0;const client=new YouTubeShortsClient(async()=>{calls++;return res();},()=>NOW);
  await assert.rejects(client.initialize(cred,4,'Ok','Desc','private'),e=>e instanceof YouTubeError&&e.code===code);
  assert.equal(calls,1);
 }
 const expired=new YouTubeShortsClient(async()=>{assert.fail('no network');},()=>NOW);
 await assert.rejects(expired.initialize({...cred,accessExpiresAt:NOW},4,'Ok','Desc','private'),e=>e instanceof YouTubeError&&e.code==='authorization_required');
 const failedStatus=new YouTubeShortsClient(async()=>json({items:[{id:'dQw4w9WgXcQ',status:{uploadStatus:'rejected'}}]}),()=>NOW);
 assert.deepEqual(await failedStatus.status(cred,'dQw4w9WgXcQ'),{state:'failed'});
});
