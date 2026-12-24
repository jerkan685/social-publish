import type {Platform} from './publication.ts';
export const QUEUE_SCENARIOS=['success','transient_fb','uncertain_ig','exhausted_fb'] as const;
export type QueueScenario=typeof QUEUE_SCENARIOS[number];
export const QUEUE_MAX_ATTEMPTS=3;
export const QUEUE_LEASE_SECONDS=30;
export type QueueStatus='queued'|'processing'|'retry_wait'|'published'|'draft_ready'|'uncertain'|'failed';
export type QueueError='TEMPORARY_REJECTION'|'RETRY_EXHAUSTED'|'UNCONFIRMED_EFFECT'|'LEASE_EXPIRED'|'MEDIA_UNAVAILABLE'|'CONSENT_EXPIRED';
export type QueueResult='success'|'retryable'|'uncertain'|'media_unavailable'|'consent_expired';
export type QueueSummary='in_progress'|'published_all'|'completed_with_drafts'|'partial'|'attention_required'|'failed';
export function isQueueScenario(v:unknown):v is QueueScenario{return typeof v==='string'&&(QUEUE_SCENARIOS as readonly string[]).includes(v);}
export function summarizeQueue(statuses:readonly QueueStatus[]):QueueSummary{
 if(!statuses.length)return 'failed';
 if(statuses.some(s=>s==='queued'||s==='processing'||s==='retry_wait'))return 'in_progress';
 const successes=statuses.filter(s=>s==='published'||s==='draft_ready').length;
 if(successes===statuses.length)return statuses.includes('draft_ready')?'completed_with_drafts':'published_all';
 if(statuses.includes('uncertain'))return 'attention_required';
 return successes?'partial':'failed';
}
export function syntheticOutcome(platform:Platform,scenario:QueueScenario,attempt:number):QueueResult{
 if(!Number.isSafeInteger(attempt)||attempt<1||attempt>QUEUE_MAX_ATTEMPTS)throw new Error('Invalid attempt');
 if(scenario==='uncertain_ig'&&platform==='instagram')return 'uncertain';
 if(platform==='facebook'&&(scenario==='exhausted_fb'||(scenario==='transient_fb'&&attempt===1)))return 'retryable';
 return 'success';
}
export function nextQueueState(platform:Platform,attempt:number,result:QueueResult):{status:QueueStatus;error:QueueError|null;delaySeconds:number|null}{
 if(!Number.isSafeInteger(attempt)||attempt<1||attempt>QUEUE_MAX_ATTEMPTS)throw new Error('Invalid attempt');
 if(result==='success')return {status:platform==='tiktok'?'draft_ready':'published',error:null,delaySeconds:null};
 if(result==='uncertain')return {status:'uncertain',error:'UNCONFIRMED_EFFECT',delaySeconds:null};
 if(result==='media_unavailable')return {status:'failed',error:'MEDIA_UNAVAILABLE',delaySeconds:null};
 if(result==='consent_expired')return {status:'failed',error:'CONSENT_EXPIRED',delaySeconds:null};
 if(result==='retryable')return attempt>=QUEUE_MAX_ATTEMPTS?{status:'failed',error:'RETRY_EXHAUSTED',delaySeconds:null}:{status:'retry_wait',error:'TEMPORARY_REJECTION',delaySeconds:2**attempt};
 throw new Error('Invalid result');
}
