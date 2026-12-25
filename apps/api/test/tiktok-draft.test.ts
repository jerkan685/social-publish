import test from 'node:test';import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {TikTokDraftClient,DraftError,draftChunkPlan,draftChunkRange,type DraftTransfer} from '../src/tiktok-draft-client.ts';
const now=1_800_000_000_000,credential={openId:'fixture-id',accessToken:randomBytes(24).toString('hex'),refreshToken:randomBytes(24).toString('hex'),scopes:['user.info.basic','video.upload'],accessExpiresAt:now+100000,refreshExpiresAt:now+200000};
const upload='https://open-upload.tiktokapis.com/video/?upload_id=12345&upload_token=fixture',good={publish_id:'v_pub_file~v2.123',upload_url:upload};
const json=(data:unknown)=>Response.json({data,error:{code:'ok'}});
const failure=(code:string)=>((e:unknown)=>e instanceof DraftError&&e.code===code&&!String(e).includes(credential.accessToken));
test('small and 64MB videos are single chunk; >64MB uses floor plan with remainder merged',()=>{
 for(const size of [1,4_194_304,5_000_000,64_000_000,64_000_001,99_000_003,104_857_600]){
  const plan=draftChunkPlan(size),ranges=Array.from({length:plan.chunkCount},(_,i)=>draftChunkRange(size,i));assert.equal(ranges[0].start,0);assert.equal(ranges.at(-1)?.end,size-1);assert.equal(ranges.reduce((n,r)=>n+r.length,0),size);assert(ranges.every((r,i)=>i===0||r.start===ranges[i-1].end+1));assert.equal(plan.chunkCount,size<=64_000_000?1:Math.floor(size/10_000_000));
 }
 for(const size of [0,-1,NaN,1.5,104_857_601])assert.throws(()=>draftChunkPlan(size),failure('invalid_input'));
});
test('draft init calls only official inbox endpoint with FILE_UPLOAD and exact size',async()=>{
 let called=0;const c=new TikTokDraftClient(async(url,opts)=>{called++;assert.equal(url,'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/');assert.equal((opts.headers as Record<string,string>).authorization,'Bearer '+credential.accessToken);assert.deepEqual(JSON.parse(String(opts.body)),{source_info:{source:'FILE_UPLOAD',video_size:4,chunk_size:4,total_chunk_count:1}});assert.equal(opts.redirect,'error');return json(good);},()=>now);assert.equal((await c.initialize(credential,4)).publishId,good.publish_id);assert.equal(called,1);
});
test('invalid upload origin never used; ambiguous init returned without retry',async()=>{
 for(const endpoint of ['http://open-upload.tiktokapis.com/video/?x=1','https://open-upload.tiktokapis.com.evil.example/video/?x=1','https://user@open-upload.tiktokapis.com/video/?x=1','https://open-upload.tiktokapis.com/other/?x=1','https://open-upload.tiktokapis.com/video/']){let called=0;const c=new TikTokDraftClient(async()=>{called++;return json({...good,upload_url:endpoint});},()=>now);await assert.rejects(c.initialize(credential,2),failure('uncertain'));assert.equal(called,1);}
 let called=0;const c=new TikTokDraftClient(async()=>{called++;throw new Error(upload);},()=>now);await assert.rejects(c.initialize(credential,2),failure('uncertain'));assert.equal(called,1);
});
test('upload PUT verifies exact range, no access token, response offset and 201 not publication',async()=>{
 const transfer:DraftTransfer={publishId:good.publish_id,uploadUrl:upload,...draftChunkPlan(4)};
 const c=new TikTokDraftClient(async(url,opts)=>{assert.equal(url,upload);assert.equal(opts.method,'PUT');assert.deepEqual(opts.headers,{'content-type':'video/mp4','content-length':'4','content-range':'bytes 0-3/4'});assert.equal(opts.redirect,'error');assert.deepEqual(Buffer.from(opts.body as Uint8Array),Buffer.from([1,2,3,4]));return new Response(null,{status:201,headers:{'Content-Range':'bytes 0-3/4'}});},()=>now);
 assert.deepEqual(await c.uploadChunk(transfer,0,new Uint8Array([1,2,3,4]),'video/mp4'),{uploadedBytes:4,transferComplete:true});
 await assert.rejects(c.uploadChunk(transfer,0,new Uint8Array(3),'video/mp4'),failure('invalid_input'));
});
test('ambiguous offsets, expired transfer or 416 never trigger new upload',async()=>{
 const t={publishId:good.publish_id,uploadUrl:upload,...draftChunkPlan(4)};
 for(const [status,range] of [[201,'bytes 0-2/4'],[206,'bytes 0-3/4'],[416,'bytes 0-3/4'],[403,'bytes 0-3/4']] as const){let n=0;const c=new TikTokDraftClient(async()=>{n++;return new Response(null,{status,headers:{'content-range':range}});},()=>now);await assert.rejects(c.uploadChunk(t,0,new Uint8Array(4),'video/mp4'),failure('uncertain'));assert.equal(n,1);}
});
test('status separates transfer processing, inbox draft, user published, failure',async()=>{
 for(const [status,state] of [['PROCESSING_UPLOAD','processing'],['SEND_TO_USER_INBOX','draft_ready'],['PUBLISH_COMPLETE','published_by_user'],['FAILED','failed']]){
  const c=new TikTokDraftClient(async(url,opts)=>{assert.equal(url,'https://open.tiktokapis.com/v2/post/publish/status/fetch/');assert.deepEqual(JSON.parse(String(opts.body)),{publish_id:good.publish_id});return json({status,uploaded_bytes:4});},()=>now);assert.deepEqual(await c.status(credential,good.publish_id,4),{state,uploadedBytes:4});
 }
});
test('provider quota, expired OAuth and unknown errors use sanitized outcomes without extra calls',async()=>{
 for(const [code,status,expected] of [['spam_risk_too_many_pending_share',403,'quota'],['scope_not_authorized',401,'authorization_required'],['invalid_param',400,'rejected'],['unknown',400,'uncertain']] as const){const c=new TikTokDraftClient(async()=>Response.json({error:{code,message:credential.accessToken}},{status}),()=>now);await assert.rejects(c.initialize(credential,3),failure(expected));}
 const c=new TikTokDraftClient(async()=>{assert.fail('expired credential should not reach provider');},()=>now);await assert.rejects(c.initialize({...credential,accessExpiresAt:now},3),failure('authorization_required'));
});
