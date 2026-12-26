import {PLATFORMS,type Platform} from './demo.ts';import {isDemoId} from './connected-contract.ts';
export type LiveConnection={provider:Platform;id:string;revision:number;account:string};
type Stage='initialize'|'transfer'|'await_ready'|'publish'|'verify'|'completed'|'failed'|'uncertain';
export type LiveView={id:string;simulation:false;consentedAt:string;jobs:{id:string;platform:Platform;stage:Stage;outcome?:'published'|'draft_ready'|'published_by_user';error?:string}[]};
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const platform=(x:unknown):x is Platform=>typeof x==='string'&&PLATFORMS.includes(x as Platform);
export function liveConnections(raw:unknown):LiveConnection[]{
 if(!record(raw)||raw.simulation!==false||!Array.isArray(raw.connections)||raw.connections.length>PLATFORMS.length)throw new Error('Invalid connections');
 const result=raw.connections.map(c=>{if(!record(c)||!platform(c.provider)||!isDemoId(c.id)||typeof c.revision!=='number'||!Number.isSafeInteger(c.revision)||c.revision<1||typeof c.account!=='string'||c.account.length<1||c.account.length>256)throw new Error('Invalid connection');return {provider:c.provider,id:c.id,revision:c.revision,account:c.account};});
 if(new Set(result.map(r=>r.provider)).size!==result.length)throw new Error('Duplicate account');return result;
}
const stages=['initialize','transfer','await_ready','publish','verify','completed','failed','uncertain'];
export function liveView(raw:unknown):LiveView{
 if(!record(raw)||!isDemoId(raw.id)||raw.simulation!==false||typeof raw.consentedAt!=='string'||!Number.isFinite(Date.parse(raw.consentedAt))||!Array.isArray(raw.jobs)||raw.jobs.length<1||raw.jobs.length>PLATFORMS.length)throw new Error('Invalid publication');
 const jobs=raw.jobs.map(j=>{if(!record(j)||!isDemoId(j.id)||!platform(j.platform)||!stages.includes(String(j.stage))||j.outcome!==undefined&&!['published','draft_ready','published_by_user'].includes(String(j.outcome))||j.error!==undefined&&!['AUTHORIZATION_REQUIRED','QUOTA','REJECTED','UNCERTAIN','POLL_LIMIT'].includes(String(j.error)))throw new Error('Invalid result');
 if((j.stage==='completed')!==(j.outcome!==undefined)||j.platform==='tiktok'&&j.outcome==='published'||j.platform!=='tiktok'&&(j.outcome==='draft_ready'||j.outcome==='published_by_user'))throw new Error('Invalid completion');
 return {id:j.id,platform:j.platform,stage:j.stage as Stage,...(j.outcome?{outcome:j.outcome as 'published'|'draft_ready'|'published_by_user'}:{}),...(typeof j.error==='string'?{error:j.error}:{})};});
 if(new Set(jobs.map(j=>j.platform)).size!==jobs.length)throw new Error('Duplicate jobs');return {id:raw.id,simulation:false,consentedAt:raw.consentedAt,jobs};
}
export function liveHistory(raw:unknown):LiveView[]{if(!record(raw)||raw.simulation!==false||!Array.isArray(raw.items)||raw.items.length>25)throw new Error('Invalid history');return raw.items.map(liveView);}

/** Only an exact, bounded server retry hint can be shown. Never use response text. */
export function liveRateLimitMessage(retryAfter:string|null,publication:boolean){
 const seconds=retryAfter&&/^[1-9][0-9]?$/.test(retryAfter)&&Number(retryAfter)<=60?Number(retryAfter):60;
 return 'Demasiadas solicitudes. Espera '+seconds+' s.'+(publication?' Reintenta la misma solicitud, sin generar otro envío.':' Vuelve a intentar la subida.');
}
