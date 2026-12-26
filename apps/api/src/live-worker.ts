import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import type {LiveQueueStore,LiveClaim} from './live-queue-store.ts';
import type {LocalMediaStore} from './media-store.ts';
import type {MetaOAuthStore} from './meta-oauth-store.ts';
import type {TikTokOAuthStore} from './tiktok-oauth-store.ts';
import type {YouTubeOAuthStore} from './youtube-oauth-store.ts';
import type {BilibiliOAuthStore} from './bilibili-oauth-store.ts';
import {stepDelivery,type DeliveryCheckpoint,type DeliveryContext} from './real-delivery.ts';
import type {InstagramReelClient,FacebookReelClient} from './meta-reels-client.ts';
import type {TikTokDraftClient} from './tiktok-draft-client.ts';
type Clients=Parameters<typeof stepDelivery>[4];
export type WorkerConfig={queue:LiveQueueStore;media:LocalMediaStore;origin:string;meta:MetaOAuthStore;tiktok:TikTokOAuthStore;youtube?:YouTubeOAuthStore;bilibili?:BilibiliOAuthStore;clients:Clients};
async function credential(config:WorkerConfig,claim:LiveClaim):Promise<DeliveryContext>{
 const who={workspaceId:claim.workspace_id,userId:claim.owner_id},expected={id:claim.connection_id,revision:claim.connection_revision};
 if(claim.platform==='tiktok'){const r=await config.tiktok.deliveryCredential(who,expected);return {platform:'tiktok',credential:r.credential};}
 if(claim.platform==='youtube'){if(!config.youtube)throw new Error('YouTube unavailable');const r=await config.youtube.deliveryCredential(who,expected);return {platform:'youtube',credential:r.credential};}
 if(claim.platform==='bilibili'){if(!config.bilibili)throw new Error('Bilibili unavailable');const r=await config.bilibili.deliveryCredential(who,expected);return {platform:'bilibili',credential:r.credential};}
 const r=await config.meta.deliveryCredential(who,claim.platform,expected);
 if(r.credential.provider==='instagram'&&claim.platform==='instagram')return {platform:'instagram',credential:r.credential};
 if(r.credential.provider==='facebook'&&claim.platform==='facebook')return {platform:'facebook',credential:r.credential};
 if(r.credential.provider==='threads'&&claim.platform==='threads')return {platform:'threads',credential:r.credential};
 throw new Error('Connection changed');
}
export async function executeClaim(config:WorkerConfig,claim:LiveClaim):Promise<DeliveryCheckpoint>{
 const current=claim.current,blocked=(error:'AUTHORIZATION_REQUIRED'|'REJECTED'|'UNCERTAIN'):DeliveryCheckpoint=>({...current,stage:current.stage==='initialize'&&error!=='UNCERTAIN'?'failed':'uncertain',error});
 // User approval applies to the exact publication; don't initiate an old, unsent
 // job. A previously-submitted provider job may still be checked via polling.
 if(current.stage==='initialize'&&Date.now()-claim.consented_at.getTime()>10*60_000)return blocked('REJECTED');
 let authorization:DeliveryContext;try{authorization=await credential(config,claim);}catch{return blocked('AUTHORIZATION_REQUIRED');}
 try{
  return await config.media.withVerifiedFile(claim.workspace_id,claim.media_id,claim.media_sha256,async file=>{
   if(file.receipt.bytes!==claim.media_bytes||file.receipt.info.codec!=='h264'||file.receipt.info.container!=='mp4-mov')return blocked('REJECTED');
   let grant:string|undefined;
   if((claim.platform==='instagram'||claim.platform==='threads')&&claim.stage==='initialize'){const token=randomBytes(32).toString('hex');await config.queue.issueGrant(claim,token);grant=config.origin+'/provider-media/'+token;}
   return stepDelivery(current,{size:file.receipt.bytes,caption:claim.caption,isAiGenerated:claim.is_ai_generated,approvedMode:claim.mode,mediaGrant:grant,...(claim.privacy?{privacy:claim.privacy}:{})},authorization,{size:file.receipt.bytes,mime:'video/mp4',readRange:file.readRange,stream:file.stream},config.clients);
  });
 }catch{return blocked('UNCERTAIN');}
}
export async function runLiveWorker(config:WorkerConfig,signal:AbortSignal){
 while(!signal.aborted){try{const job=await config.queue.claim();if(!job){await wait(250,undefined,{signal});continue;}await config.queue.settle(job,await executeClaim(config,job));}catch{if(!signal.aborted)await wait(1000,undefined,{signal}).catch(()=>{});}}
}
