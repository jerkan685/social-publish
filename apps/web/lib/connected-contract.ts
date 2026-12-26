import {PLATFORMS,type Platform} from './demo.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const isDemoId=(v:unknown):v is string=>typeof v==='string'&&uuid.test(v);
export const isDemoCursor=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,256}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export type DemoDelivery={id:string;platform:Platform;mode:'direct'|'draft';status:'published'|'draft_ready';attempts:1;simulatedRemoteId:string;errorCode:null};
export type DemoPublication={simulation:true;id:string;status:'published_all'|'completed_with_drafts';deliveries:DemoDelivery[]};
export type DemoHistoryItem={createdAt:string;publication:DemoPublication};
export type DemoPage={items:DemoHistoryItem[];nextCursor:string|null};
export type DemoRequest={assetId:string;assetSha256:string;confirmed:true;consentedAt:string;targets:{platform:Platform;caption:string}[]};
export type PendingDemo={key:string;body:DemoRequest};
export function decodePublication(raw:unknown):DemoPublication{
 if(!record(raw)||raw.simulation!==true||!isDemoId(raw.id)||!Array.isArray(raw.deliveries)||raw.deliveries.length<1||raw.deliveries.length>PLATFORMS.length)throw new Error('Invalid simulation response');
 const seen=new Set<string>(),ids=new Set<string>();const deliveries:DemoDelivery[]=[];
 for(const item of raw.deliveries){
  if(!record(item)||!isDemoId(item.id)||ids.has(item.id)||typeof item.platform!=='string'||!PLATFORMS.includes(item.platform as Platform)||seen.has(item.platform)||item.attempts!==1||item.simulatedRemoteId!=='SIMULATED-'+item.id||item.errorCode!==null)throw new Error('Invalid delivery');
  const platform=item.platform as Platform,mode=platform==='tiktok'?'draft':'direct',status=platform==='tiktok'?'draft_ready':'published';
  if(item.mode!==mode||item.status!==status)throw new Error('Invalid delivery mode');
  seen.add(platform);ids.add(item.id);deliveries.push({id:item.id,platform,mode,status,attempts:1,simulatedRemoteId:'SIMULATED-'+item.id,errorCode:null});
 }
 const status=seen.has('tiktok')?'completed_with_drafts':'published_all';
 if(raw.status!==status)throw new Error('Invalid publication status');
 return {simulation:true,id:raw.id,status,deliveries};
}
export function decodeHistory(raw:unknown):DemoPage{
 if(!record(raw)||!Array.isArray(raw.items)||raw.items.length>50||!(raw.nextCursor===null||isDemoCursor(raw.nextCursor))||(!raw.items.length&&raw.nextCursor!==null))throw new Error('Invalid history');
 const ids=new Set<string>(),items:DemoHistoryItem[]=[];
 for(const item of raw.items){
  if(!record(item)||typeof item.createdAt!=='string'||new Date(item.createdAt).toISOString()!==item.createdAt)throw new Error('Invalid date');
  const publication=decodePublication(item.publication);if(ids.has(publication.id))throw new Error('Duplicate publication');ids.add(publication.id);
  items.push({createdAt:item.createdAt,publication});
 }
 return {items,nextCursor:raw.nextCursor};
}
export async function makePending(file:File,targets:DemoRequest['targets'],consentedAt:string):Promise<PendingDemo>{
 if(file.size<1||file.size>100*1024*1024)throw new Error('Invalid local media size');
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
 return {key:crypto.randomUUID(),body:{assetId:crypto.randomUUID(),assetSha256:Array.from(hash,b=>b.toString(16).padStart(2,'0')).join(''),confirmed:true,consentedAt,targets:targets.map(t=>({...t}))}};
}
