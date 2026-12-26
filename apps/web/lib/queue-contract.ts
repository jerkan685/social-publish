import {isDemoId,isDemoCursor} from './connected-contract.ts';
import {PLATFORMS,type Platform} from './demo.ts';
export type QueueScenario='success'|'transient_fb'|'uncertain_ig'|'exhausted_fb';
export type QueueStatus='queued'|'processing'|'retry_wait'|'published'|'draft_ready'|'uncertain'|'failed';
export type QueueSummary='in_progress'|'published_all'|'completed_with_drafts'|'partial'|'attention_required'|'failed';
export type QueueDelivery={id:string;platform:Platform;mode:'direct'|'draft';status:QueueStatus;attempts:number;errorCode:string|null;nextAttemptAt:string|null};
export type QueueView={simulation:true;queue:true;id:string;createdAt:string;status:QueueSummary;deliveries:QueueDelivery[]};
const record=(x:unknown):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&!Array.isArray(x);
const validDate=(x:unknown):x is string=>typeof x==='string'&&new Date(x).toISOString()===x;
const statuses=['queued','processing','retry_wait','published','draft_ready','uncertain','failed'] as const;
const errors=['TEMPORARY_REJECTION','RETRY_EXHAUSTED','UNCONFIRMED_EFFECT','LEASE_EXPIRED','MEDIA_UNAVAILABLE','CONSENT_EXPIRED'];
export function queueSummary(items:QueueDelivery[]):QueueSummary{
 if(items.some(x=>['queued','processing','retry_wait'].includes(x.status)))return 'in_progress';
 const ok=items.filter(x=>x.status==='published'||x.status==='draft_ready').length;
 if(ok===items.length)return items.some(x=>x.status==='draft_ready')?'completed_with_drafts':'published_all';
 if(items.some(x=>x.status==='uncertain'))return 'attention_required';
 return ok?'partial':'failed';
}
export function decodeQueue(raw:unknown):QueueView{
 if(!record(raw)||raw.simulation!==true||raw.queue!==true||!isDemoId(raw.id)||!validDate(raw.createdAt)||!Array.isArray(raw.deliveries)||raw.deliveries.length<1||raw.deliveries.length>PLATFORMS.length)throw new Error('Invalid queue');
 const seen=new Set<Platform>(),ids=new Set<string>();const deliveries:QueueDelivery[]=[];
 for(const v of raw.deliveries){
  if(!record(v)||!isDemoId(v.id)||ids.has(v.id)||!PLATFORMS.includes(v.platform as Platform)||seen.has(v.platform as Platform)||!statuses.includes(v.status as QueueStatus)||!Number.isInteger(v.attempts)||Number(v.attempts)<0||Number(v.attempts)>3)throw new Error('Invalid job');
  const platform=v.platform as Platform,status=v.status as QueueStatus,mode=platform==='tiktok'?'draft':'direct',attempts=Number(v.attempts);
  if(v.mode!==mode||(status==='queued')!==(attempts===0)||(status==='draft_ready'&&platform!=='tiktok')||(status==='published'&&platform==='tiktok'))throw new Error('Invalid job lifecycle');
  if(status==='retry_wait'){if(attempts>=3||v.errorCode!=='TEMPORARY_REJECTION'||!validDate(v.nextAttemptAt))throw new Error('Invalid retry');}
  else if(v.nextAttemptAt!==null)throw new Error('Invalid schedule');
  if(['failed','uncertain','retry_wait'].includes(status)){if(typeof v.errorCode!=='string'||!errors.includes(v.errorCode)||(status==='uncertain'&&!['UNCONFIRMED_EFFECT','LEASE_EXPIRED'].includes(v.errorCode))||(status==='failed'&&!['RETRY_EXHAUSTED','MEDIA_UNAVAILABLE','CONSENT_EXPIRED'].includes(v.errorCode)))throw new Error('Invalid job error');}
  else if(v.errorCode!==null)throw new Error('Unexpected error');
  seen.add(platform);ids.add(v.id);deliveries.push({id:v.id,platform,mode,status,attempts,errorCode:v.errorCode as string|null,nextAttemptAt:v.nextAttemptAt as string|null});
 }
 const status=queueSummary(deliveries);if(raw.status!==status)throw new Error('Invalid summary');return {simulation:true,queue:true,id:raw.id,createdAt:raw.createdAt,status,deliveries};
}
export function decodeQueuePage(raw:unknown):{items:QueueView[];nextCursor:string|null}{
 if(!record(raw)||raw.simulation!==true||raw.queue!==true||!Array.isArray(raw.items)||raw.items.length>50||!(raw.nextCursor===null||isDemoCursor(raw.nextCursor))||(!raw.items.length&&raw.nextCursor!==null))throw new Error('Invalid queue page');
 const items=raw.items.map(decodeQueue);if(new Set(items.map(x=>x.id)).size!==items.length)throw new Error('Duplicate batch');return {items,nextCursor:raw.nextCursor};
}

export type QueueEvent={platform:Platform;kind:'enqueued'|'claimed'|'retry_requested'|'retry_wait'|'published'|'draft_ready'|'failed'|'uncertain'|'lease_expired';attempt:number;errorCode:string|null;createdAt:string};
export function decodeQueueEvents(raw:unknown):QueueEvent[]{
 if(!record(raw)||raw.simulation!==true||raw.queue!==true||!Array.isArray(raw.events)||raw.events.length>100)throw new Error('Invalid events');
 return raw.events.map(e=>{if(!record(e)||!PLATFORMS.includes(e.platform as Platform)||!['enqueued','claimed','retry_requested','retry_wait','published','draft_ready','failed','uncertain','lease_expired'].includes(e.kind as string)||!Number.isInteger(e.attempt)||Number(e.attempt)<0||Number(e.attempt)>3||!(e.errorCode===null||typeof e.errorCode==='string'&&errors.includes(e.errorCode))||!validDate(e.createdAt))throw new Error('Invalid event');return {platform:e.platform as Platform,kind:e.kind as QueueEvent['kind'],attempt:Number(e.attempt),errorCode:e.errorCode as string|null,createdAt:e.createdAt};});
}
