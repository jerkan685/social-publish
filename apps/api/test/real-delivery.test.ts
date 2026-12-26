import test from 'node:test';import assert from 'node:assert/strict';
import {stepDelivery,publicCheckpoint,type DeliveryCheckpoint,type DeliveryContext,type Snapshot,type VerifiedMedia} from '../src/real-delivery.ts';
import {DraftError,draftChunkPlan} from '../src/tiktok-draft-client.ts';import {ReelError} from '../src/meta-reels-client.ts';import {youtubeChunkPlan} from '../src/youtube-shorts-client.ts';import {bilibiliChunkPlan} from '../src/bilibili-video-client.ts';
const context=(platform:DeliveryContext['platform'])=>({platform,credential:{}} as DeliveryContext);
const media:VerifiedMedia={size:4,mime:'video/mp4',readRange:async(_s,l)=>new Uint8Array(l),stream:()=>new ReadableStream({start(c){c.enqueue(new Uint8Array(4));c.close();}})};
const target=(platform:DeliveryCheckpoint['platform']):DeliveryCheckpoint=>({platform,stage:'initialize',polls:0});
const snap=(approvedMode:Snapshot['approvedMode'],extra:Partial<Snapshot>={}):Snapshot=>({approvedMode,size:4,caption:'hola',isAiGenerated:false,mediaGrant:'fixture',...extra});
function fixtures(){let igPublish=0,fbFinish=0,ttUpload=0,thPublish=0,ytUpload=0,biliSubmit=0;const clients={
 instagram:{create:async()=>({containerId:'100'}),status:async()=>({status:'FINISHED' as const}),publish:async()=>{igPublish++;return {mediaId:'101'};},verifyMedia:async()=>({mediaId:'101',state:'published' as const})},
 facebook:{start:async()=>({videoId:'200'}),upload:async()=>({transferred:true as const}),status:async()=>({state:fbFinish?'published' as const:'ready_to_finish' as const}),finish:async()=>{fbFinish++;return {submitted:true as const};}},
 tiktok:{initialize:async()=>({publishId:'v~1',uploadUrl:'fixture-private-transfer',...draftChunkPlan(4)}),uploadChunk:async()=>{ttUpload++;return {uploadedBytes:4,transferComplete:true};},status:async()=>({state:'draft_ready' as const})},
 threads:{create:async()=>({containerId:'300'}),status:async()=>({status:'FINISHED' as const}),publish:async()=>{thPublish++;return {mediaId:'301'};},verifyMedia:async()=>({mediaId:'301',state:'published' as const})},
 youtube:{initialize:async()=>({uploadUrl:'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=yt-fixture',...youtubeChunkPlan(4)}),uploadChunk:async()=>{ytUpload++;return {complete:true as const,videoId:'dQw4w9WgXcQ'};},status:async()=>({state:'published' as const})},
 bilibili:{initialize:async()=>({uploadToken:'bili_utoken_fixture_secret',...bilibiliChunkPlan(4)}),uploadChunk:async()=>({uploadedBytes:4,transferComplete:true}),completeUpload:async()=>{},submit:async()=>{biliSubmit++;return {resourceId:'BV1fixture99'};},status:async()=>({state:'published' as const})}
 };return {clients,counts:()=>({igPublish,fbFinish,ttUpload,thPublish,ytUpload,biliSubmit})};}
test('Instagram persists container then readiness, media ID then verification before completed',async()=>{
 const {clients,counts}=fixtures();let c=target('instagram');for(const stage of ['await_ready','publish','verify','completed']){c=await stepDelivery(c,snap('reel'),context('instagram'),media,clients);assert.equal(c.stage,stage);if(stage!=='completed')assert.equal(c.outcome,undefined);}
 assert.equal(c.outcome,'published');assert.equal(counts().igPublish,1);assert.equal(await stepDelivery(c,snap('reel'),context('instagram'),media,clients),c);
});
test('Facebook receipt and finish not published; only final status confirms',async()=>{
 const {clients,counts}=fixtures();let c=target('facebook');for(const stage of ['transfer','await_ready','publish','verify','completed']){c=await stepDelivery(c,snap('reel'),context('facebook'),media,clients);assert.equal(c.stage,stage);if(stage!=='completed')assert.equal(c.outcome,undefined);}
 assert.equal(c.outcome,'published');assert.equal(counts().fbFinish,1);
});
test('TikTok completion is draft, private transfer never projected and cleared after final chunk',async()=>{
 const {clients,counts}=fixtures();let c=await stepDelivery(target('tiktok'),snap('draft'),context('tiktok'),media,clients);
 assert.equal(c.stage,'transfer');assert(!JSON.stringify(publicCheckpoint(c)).includes('fixture-private-transfer'));c=await stepDelivery(c,snap('draft'),context('tiktok'),media,clients);assert.equal(c.stage,'verify');assert.equal(c.transfer,undefined);
 c=await stepDelivery(c,snap('draft'),context('tiktok'),media,clients);assert.equal(c.outcome,'draft_ready');assert.equal(c.stage,'completed');assert.equal(counts().ttUpload,1);
});
test('unknown mutation becomes uncertain and no repetition occurs even if called again',async()=>{
 const {clients}=fixtures();let calls=0;clients.instagram.create=async()=>{calls++;throw new ReelError('uncertain');};let c=await stepDelivery(target('instagram'),snap('reel'),context('instagram'),media,clients);
 assert.equal(c.stage,'uncertain');c=await stepDelivery(c,snap('reel'),context('instagram'),media,clients);assert.equal(calls,1);
});
test('read-only polls retry at most five and do not start another upload',async()=>{
 const {clients,counts}=fixtures();const c0=await stepDelivery(target('tiktok'),snap('draft'),context('tiktok'),media,clients);let c=await stepDelivery(c0,snap('draft'),context('tiktok'),media,clients);let polls=0;
 clients.tiktok.status=async()=>{polls++;throw new DraftError('uncertain');};
 for(let i=0;i<6;i++)c=await stepDelivery(c,snap('draft'),context('tiktok'),media,clients);
 assert.equal(c.stage,'uncertain');assert.equal(c.error,'POLL_LIMIT');assert.equal(polls,5);assert.equal(counts().ttUpload,1);
});
test('Threads persists container, polls readiness, publishes once and verifies VIDEO before completed',async()=>{
 const {clients,counts}=fixtures();let c=target('threads');for(const stage of ['await_ready','publish','verify','completed']){c=await stepDelivery(c,snap('video'),context('threads'),media,clients);assert.equal(c.stage,stage);if(stage!=='completed')assert.equal(c.outcome,undefined);}
 assert.equal(c.outcome,'published');assert.equal(counts().thPublish,1);assert.equal(await stepDelivery(c,snap('video'),context('threads'),media,clients),c);
});
test('YouTube initializes resumable upload, hides transfer URL, clears it after upload and verifies processed status',async()=>{
 const {clients,counts}=fixtures();let c=await stepDelivery(target('youtube'),snap('short',{privacy:'unlisted'}),context('youtube'),media,clients);
 assert.equal(c.stage,'transfer');assert(!JSON.stringify(publicCheckpoint(c)).includes('yt-fixture'));
 c=await stepDelivery(c,snap('short',{privacy:'unlisted'}),context('youtube'),media,clients);
 assert.equal(c.stage,'verify');assert.equal(c.youtubeTransfer,undefined);assert.equal(c.publishedId,'dQw4w9WgXcQ');
 c=await stepDelivery(c,snap('short',{privacy:'unlisted'}),context('youtube'),media,clients);
 assert.equal(c.stage,'completed');assert.equal(c.outcome,'published');assert.equal(counts().ytUpload,1);
});
test('Bilibili initializes upload token, hides it, completes upload, submits once and verifies archive state',async()=>{
 const {clients,counts}=fixtures();let c=await stepDelivery(target('bilibili'),snap('video'),context('bilibili'),media,clients);
 assert.equal(c.stage,'transfer');assert(!JSON.stringify(publicCheckpoint(c)).includes('bili_utoken_fixture_secret'));
 c=await stepDelivery(c,snap('video'),context('bilibili'),media,clients);
 assert.equal(c.stage,'publish');assert(c.bilibiliTransfer!==undefined);
 c=await stepDelivery(c,snap('video'),context('bilibili'),media,clients);
 assert.equal(c.stage,'verify');assert.equal(c.bilibiliTransfer,undefined);assert.equal(c.publishedId,'BV1fixture99');
 c=await stepDelivery(c,snap('video'),context('bilibili'),media,clients);
 assert.equal(c.stage,'completed');assert.equal(c.outcome,'published');assert.equal(counts().biliSubmit,1);
});
test('cross-platform context, wrong consent mode and missing checkpoints rejected before network',async()=>{
 const {clients,counts}=fixtures();for(const [c,s,x] of [[target('tiktok'),snap('reel'),context('tiktok')],[target('threads'),snap('reel'),context('threads')],[target('threads'),{...snap('video'),caption:'a'.repeat(501)},context('threads')],[target('bilibili'),snap('reel'),context('bilibili')],[target('bilibili'),{...snap('video'),caption:'a'.repeat(2001)},context('bilibili')],[target('youtube'),snap('short'),context('youtube')],[target('youtube'),snap('reel',{privacy:'private'}),context('youtube')],[target('facebook'),snap('reel'),context('instagram')],[{...target('instagram'),stage:'publish'},snap('reel'),context('instagram')]] as const){const r=await stepDelivery(c as DeliveryCheckpoint,s,x,media,clients);assert(['failed','uncertain'].includes(r.stage));}assert.deepEqual(counts(),{igPublish:0,fbFinish:0,ttUpload:0,thPublish:0,ytUpload:0,biliSubmit:0});
});
