import {DraftError,TikTokDraftClient,draftChunkPlan,draftChunkRange,type DraftTransfer} from './tiktok-draft-client.ts';
import {FacebookReelClient,InstagramReelClient,ReelError} from './meta-reels-client.ts';
import {ThreadsVideoClient,ThreadsVideoError} from './threads-video-client.ts';
import {YouTubeShortsClient,YouTubeError,youtubeChunkPlan,youtubeChunkRange,youtubeTitleFromCaption,type YouTubePrivacy,type YouTubeTransfer} from './youtube-shorts-client.ts';
import {BilibiliVideoClient,BilibiliVideoError,bilibiliChunkPlan,bilibiliChunkRange,bilibiliTagFromCaption,bilibiliTitleFromCaption,type BilibiliTransfer} from './bilibili-video-client.ts';
import type {TikTokCredential} from './tiktok-oauth-client.ts';
import type {InstagramCredential} from './instagram-oauth-client.ts';
import type {FacebookPageCredential} from './facebook-oauth-client.ts';
import type {ThreadsCredential} from './threads-oauth-client.ts';
import type {YouTubeCredential} from './youtube-oauth-client.ts';
import type {BilibiliCredential} from './bilibili-oauth-client.ts';

export type DeliveryStage='initialize'|'transfer'|'await_ready'|'publish'|'verify'|'completed'|'failed'|'uncertain';
export type DeliveryTarget='instagram'|'facebook'|'tiktok'|'threads'|'youtube'|'bilibili';
export type DeliveryCheckpoint=Readonly<{platform:DeliveryTarget;stage:DeliveryStage;remoteId?:string;publishedId?:string;transfer?:DraftTransfer;youtubeTransfer?:YouTubeTransfer;bilibiliTransfer?:BilibiliTransfer;nextChunk?:number;polls:number;outcome?:'published'|'draft_ready'|'published_by_user';error?:'AUTHORIZATION_REQUIRED'|'QUOTA'|'REJECTED'|'UNCERTAIN'|'POLL_LIMIT'}>;
export type Snapshot=Readonly<{size:number;caption:string;isAiGenerated:boolean;mediaGrant?:string;privacy?:YouTubePrivacy;approvedMode:'reel'|'draft'|'video'|'short'}>;
export type VerifiedMedia=Readonly<{size:number;mime:'video/mp4';readRange:(start:number,length:number)=>Promise<Uint8Array>;stream:()=>ReadableStream<Uint8Array>}>;
type Connector={instagram:Pick<InstagramReelClient,'create'|'status'|'publish'|'verifyMedia'>;facebook:Pick<FacebookReelClient,'start'|'upload'|'status'|'finish'>;tiktok:Pick<TikTokDraftClient,'initialize'|'uploadChunk'|'status'>;threads:Pick<ThreadsVideoClient,'create'|'status'|'publish'|'verifyMedia'>;youtube:Pick<YouTubeShortsClient,'initialize'|'uploadChunk'|'status'>;bilibili?:Pick<BilibiliVideoClient,'initialize'|'uploadChunk'|'completeUpload'|'submit'|'status'>};
export type DeliveryContext={platform:'instagram';credential:InstagramCredential}|{platform:'facebook';credential:FacebookPageCredential}|{platform:'tiktok';credential:TikTokCredential}|{platform:'threads';credential:ThreadsCredential}|{platform:'youtube';credential:YouTubeCredential}|{platform:'bilibili';credential:BilibiliCredential};
const maxPolls=5;
const remote=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,256}$/.test(v);
const terminal=(s:DeliveryStage)=>['completed','failed','uncertain'].includes(s);
function failed(current:DeliveryCheckpoint,error:DeliveryCheckpoint['error'],uncertain=false):DeliveryCheckpoint{return {...current,stage:uncertain?'uncertain':'failed',error};}
function wait(current:DeliveryCheckpoint):DeliveryCheckpoint{return current.polls+1>=maxPolls?failed(current,'POLL_LIMIT',true):{...current,polls:current.polls+1};}
function next(current:DeliveryCheckpoint,patch:Partial<DeliveryCheckpoint>):DeliveryCheckpoint{return {...current,...patch,polls:0};}
/** Pure single checkpoint operation. A durable caller may invoke exactly one step
 * only after claim+fence and account/consent/media validation. Persist the result
 * before the next invocation. An expired mutation claim becomes uncertain. */
export async function stepDelivery(current:DeliveryCheckpoint,snapshot:Snapshot,context:DeliveryContext,media:VerifiedMedia,clients:Connector):Promise<DeliveryCheckpoint>{
 if(terminal(current.stage))return current;
 const expectedMode=current.platform==='tiktok'?'draft':(current.platform==='threads'||current.platform==='bilibili')?'video':current.platform==='youtube'?'short':'reel';
 if(current.platform!==context.platform||snapshot.size!==media.size||snapshot.size<1||snapshot.size>100*1024*1024||media.mime!=='video/mp4'||typeof snapshot.isAiGenerated!=='boolean'||typeof snapshot.caption!=='string'||(current.platform==='threads'&&[...snapshot.caption].length>500)||(current.platform==='bilibili'&&[...snapshot.caption].length>2000)||(current.platform==='youtube'&&!['public','unlisted','private'].includes(String(snapshot.privacy)))||snapshot.approvedMode!==expectedMode||!Number.isSafeInteger(current.polls)||current.polls<0||current.polls>=maxPolls)return failed(current,'REJECTED');
 if(current.stage!=='initialize'&&!(current.platform==='youtube'&&current.stage==='transfer')&&!(current.platform==='bilibili'&&(current.stage==='transfer'||current.stage==='publish'))&&!remote(current.remoteId))return failed(current,'UNCERTAIN',true);
 try{
  if(context.platform==='instagram'){
   const c=clients.instagram;
   if(current.stage==='initialize'){
    if(!snapshot.mediaGrant)return failed(current,'REJECTED');
    const r=await c.create(context.credential,snapshot.mediaGrant,snapshot.caption,snapshot.isAiGenerated);
    if(!remote(r.containerId))return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'await_ready',remoteId:r.containerId});
   }
   if(current.stage==='await_ready'){
    const r=await c.status(context.credential,current.remoteId!);
    if(r.status==='FINISHED')return next(current,{stage:'publish'});
    if(r.status==='ERROR'||r.status==='EXPIRED')return failed(current,'REJECTED');
    if(r.status==='PUBLISHED')return failed(current,'UNCERTAIN',true); // no durable Media ID proof yet
    return wait(current);
   }
   if(current.stage==='publish'){
    const r=await c.publish(context.credential,current.remoteId!);
    if(!remote(r.mediaId))return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'verify',publishedId:r.mediaId});
   }
   if(current.stage==='verify'&&remote(current.publishedId)){
    const r=await c.verifyMedia(context.credential,current.publishedId);
    if(r.mediaId!==current.publishedId||r.state!=='published')return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'completed',outcome:'published'});
   }
  }
  if(context.platform==='facebook'){
   const c=clients.facebook;
   if(current.stage==='initialize'){
    const r=await c.start(context.credential);if(!remote(r.videoId))return failed(current,'UNCERTAIN',true);return next(current,{stage:'transfer',remoteId:r.videoId});
   }
   if(current.stage==='transfer'){
    await c.upload(context.credential,current.remoteId!,media.stream(),media.size);return next(current,{stage:'await_ready'});
   }
   if(current.stage==='await_ready'||current.stage==='verify'){
    const r=await c.status(context.credential,current.remoteId!);
    if(r.state==='failed')return failed(current,'REJECTED');
    if(current.stage==='await_ready'&&r.state==='ready_to_finish')return next(current,{stage:'publish'});
    if(current.stage==='verify'&&r.state==='published')return next(current,{stage:'completed',outcome:'published'});
    if(current.stage==='await_ready'&&r.state==='published')return failed(current,'UNCERTAIN',true);
    return wait(current);
   }
   if(current.stage==='publish'){
    const r=await c.finish(context.credential,current.remoteId!,snapshot.caption,snapshot.isAiGenerated);return next(current,{stage:'verify',...(r.postId?{publishedId:r.postId}:{})});
   }
  }
  if(context.platform==='tiktok'){
   const c=clients.tiktok;
   if(current.stage==='initialize'){
    const r=await c.initialize(context.credential,media.size);if(!remote(r.publishId)||r.size!==media.size)return failed(current,'UNCERTAIN',true);return next(current,{stage:'transfer',remoteId:r.publishId,transfer:r,nextChunk:0});
   }
   if(current.stage==='transfer'){
    const p=draftChunkPlan(media.size),index=current.nextChunk;
    if(!current.transfer||current.transfer.publishId!==current.remoteId||current.transfer.size!==media.size||current.transfer.chunkSize!==p.chunkSize||current.transfer.chunkCount!==p.chunkCount||!Number.isSafeInteger(index))return failed(current,'UNCERTAIN',true);
    const range=draftChunkRange(media.size,index!),bytes=await media.readRange(range.start,range.length),r=await c.uploadChunk(current.transfer,index!,bytes,media.mime);
    if(r.uploadedBytes!==range.end+1||r.transferComplete!==range.last)return failed(current,'UNCERTAIN',true);
    if(range.last){const {transfer:discard,nextChunk:_index,...rest}=current;return next(rest,{stage:'verify'});}
    return next(current,{nextChunk:index!+1});
   }
   if(current.stage==='verify'){
    const r=await c.status(context.credential,current.remoteId!,media.size);
    if(r.state==='failed')return failed(current,'REJECTED');
    if(r.state==='draft_ready'||r.state==='published_by_user')return next(current,{stage:'completed',outcome:r.state});
    return wait(current);
   }
  }
  if(context.platform==='threads'){
   const c=clients.threads;
   if(current.stage==='initialize'){
    if(!snapshot.mediaGrant)return failed(current,'REJECTED');
    const r=await c.create(context.credential,snapshot.mediaGrant,snapshot.caption);
    if(!remote(r.containerId))return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'await_ready',remoteId:r.containerId});
   }
   if(current.stage==='await_ready'){
    const r=await c.status(context.credential,current.remoteId!);
    if(r.status==='FINISHED')return next(current,{stage:'publish'});
    if(r.status==='ERROR'||r.status==='EXPIRED')return failed(current,'REJECTED');
    if(r.status==='PUBLISHED')return failed(current,'UNCERTAIN',true);
    return wait(current);
   }
   if(current.stage==='publish'){
    const r=await c.publish(context.credential,current.remoteId!);
    if(!remote(r.mediaId))return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'verify',publishedId:r.mediaId});
   }
   if(current.stage==='verify'&&remote(current.publishedId)){
    const r=await c.verifyMedia(context.credential,current.publishedId);
    if(r.mediaId!==current.publishedId||r.state!=='published')return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'completed',outcome:'published'});
   }
  }
  if(context.platform==='youtube'){
   const c=clients.youtube;
   if(current.stage==='initialize'){
    const title=youtubeTitleFromCaption(snapshot.caption);
    const r=await c.initialize(context.credential,media.size,title,snapshot.caption,snapshot.privacy!);
    if(r.size!==media.size)return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'transfer',youtubeTransfer:r,nextChunk:0});
   }
   if(current.stage==='transfer'){
    const p=youtubeChunkPlan(media.size),index=current.nextChunk;
    if(!current.youtubeTransfer||current.youtubeTransfer.size!==media.size||current.youtubeTransfer.chunkSize!==p.chunkSize||current.youtubeTransfer.chunkCount!==p.chunkCount||!Number.isSafeInteger(index))return failed(current,'UNCERTAIN',true);
    const range=youtubeChunkRange(media.size,index!),bytes=await media.readRange(range.start,range.length),r=await c.uploadChunk(context.credential,current.youtubeTransfer,index!,bytes);
    if(range.last){
     if(!r.complete||!remote(r.videoId))return failed(current,'UNCERTAIN',true);
     const {youtubeTransfer:_discard,nextChunk:_idx,...rest}=current;
     return next(rest,{stage:'verify',remoteId:r.videoId,publishedId:r.videoId});
    }
    if(r.complete||r.uploadedBytes!==range.end+1)return failed(current,'UNCERTAIN',true);
    return next(current,{nextChunk:index!+1});
   }
   if(current.stage==='verify'&&remote(current.remoteId)){
    const r=await c.status(context.credential,current.remoteId);
    if(r.state==='failed')return failed(current,'REJECTED');
    if(r.state==='published')return next(current,{stage:'completed',outcome:'published'});
    return wait(current);
   }
  }
  if(context.platform==='bilibili'){
   const c=clients.bilibili;
   if(!c)return failed(current,'UNCERTAIN',true);
   if(current.stage==='initialize'){
    const r=await c.initialize(context.credential,media.size);
    if(r.size!==media.size)return failed(current,'UNCERTAIN',true);
    return next(current,{stage:'transfer',bilibiliTransfer:r,nextChunk:0});
   }
   if(current.stage==='transfer'){
    const p=bilibiliChunkPlan(media.size),index=current.nextChunk;
    if(!current.bilibiliTransfer||current.bilibiliTransfer.size!==media.size||current.bilibiliTransfer.chunkSize!==p.chunkSize||current.bilibiliTransfer.chunkCount!==p.chunkCount||!Number.isSafeInteger(index))return failed(current,'UNCERTAIN',true);
    const range=bilibiliChunkRange(media.size,index!),bytes=await media.readRange(range.start,range.length),r=await c.uploadChunk(current.bilibiliTransfer,index!,bytes);
    if(r.uploadedBytes!==range.end+1||r.transferComplete!==range.last)return failed(current,'UNCERTAIN',true);
    if(range.last){
     await c.completeUpload(context.credential,current.bilibiliTransfer);
     const {nextChunk:_idx,...rest}=current;
     return next(rest,{stage:'publish'});
    }
    return next(current,{nextChunk:index!+1});
   }
   if(current.stage==='publish'){
    if(!current.bilibiliTransfer||current.bilibiliTransfer.size!==media.size)return failed(current,'UNCERTAIN',true);
    const title=bilibiliTitleFromCaption(snapshot.caption),tag=bilibiliTagFromCaption(snapshot.caption);
    const r=await c.submit(context.credential,current.bilibiliTransfer,title,snapshot.caption,tag);
    if(!remote(r.resourceId))return failed(current,'UNCERTAIN',true);
    const {bilibiliTransfer:_discard,...rest}=current;
    return next(rest,{stage:'verify',remoteId:r.resourceId,publishedId:r.resourceId});
   }
   if(current.stage==='verify'&&remote(current.remoteId)){
    const r=await c.status(context.credential,current.remoteId);
    if(r.state==='failed')return failed(current,'REJECTED');
    if(r.state==='published')return next(current,{stage:'completed',outcome:'published'});
    return wait(current);
   }
  }
  return failed(current,'UNCERTAIN',true);
 }catch(e){
  if(e instanceof ReelError||e instanceof DraftError||e instanceof ThreadsVideoError||e instanceof YouTubeError||e instanceof BilibiliVideoError){
   if(e.code==='authorization_required')return failed(current,'AUTHORIZATION_REQUIRED');
   if(e.code==='quota')return failed(current,'QUOTA');
   if(e.code==='rejected'||e.code==='invalid_input')return failed(current,'REJECTED');
  }
  // Status checks are read-only and safe to repeat; init, transfer and publish
  // are mutations with possible remote effects and never repeated blindly.
  return current.stage==='await_ready'||current.stage==='verify'?wait(current):failed(current,'UNCERTAIN',true);
 }
}
/** JSON for UI must never project upload URLs, grants, provider tokens or raw errors. */
export function publicCheckpoint(c:DeliveryCheckpoint){
 return {platform:c.platform,stage:c.stage,...(c.outcome?{outcome:c.outcome}:{}),...(c.error?{error:c.error}:{}),...(c.publishedId&&c.stage==='completed'?{publishedId:c.publishedId}:{})};
}
