import {DemoStore,runBatch,summarize,fingerprint,normalize,type Batch,type Publisher,type Request,type Platform} from '../../../packages/domain/src/publication.ts';
import {DomainError} from '../../../packages/domain/src/errors.ts';

export const DEMO_WORKSPACE='local-demo';
export const MAX_DEMO_BATCHES=200;
export const CONSENT_MAX_AGE_MS=15*60_000;
export const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export type DemoDelivery={id:string;platform:Platform;mode:'direct'|'draft';status:'published'|'draft_ready';attempts:1;simulatedRemoteId:string;errorCode:null};
export type DemoView={simulation:true;id:string;status:'published_all'|'completed_with_drafts';deliveries:DemoDelivery[]};
export type DemoHistoryItem={createdAt:string;publication:DemoView};
export type DemoCursor={at:string;id:string};
export type DemoHistoryPage={items:DemoHistoryItem[];nextCursor:string|null};
export type StoreFailureCode='CONSENT_EXPIRED'|'CAPACITY_EXCEEDED'|'STORE_UNAVAILABLE';
export class StoreFailure extends Error { constructor(readonly code:StoreFailureCode){super(code);this.name='StoreFailure';} }
export interface DemoPublicationStore {
 create(input:Request,key:string,validateNew?:()=>Promise<void>):Promise<DemoView>;
 find(workspaceId:string,id:string):Promise<DemoView|null>;
 list(workspaceId:string,limit:number,cursor:DemoCursor|null):Promise<DemoHistoryPage>;
 health():Promise<void>;
 close():Promise<void>;
}
export function encodeCursor(cursor:DemoCursor):string{return Buffer.from(JSON.stringify(cursor),'utf8').toString('base64url');}
export function decodeCursor(value:unknown):DemoCursor|null{
 if(value===undefined)return null;
 if(typeof value!=='string'||value.length>256||!/^[-_a-zA-Z0-9]+$/.test(value))throw new DomainError('INVALID_MEDIA_REFERENCE');
 try{const raw=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));if(!record(raw)||Object.keys(raw).length!==2||typeof raw.at!=='string'||typeof raw.id!=='string'||!uuidPattern.test(raw.id)||new Date(raw.at).toISOString()!==raw.at||encodeCursor({at:raw.at,id:raw.id})!==value)throw new Error('invalid');return {at:raw.at,id:raw.id};}catch{throw new DomainError('INVALID_MEDIA_REFERENCE');}
}
export function pageItems(rows:DemoHistoryItem[],limit:number):DemoHistoryPage{
 const items=rows.slice(0,limit);const last=items.at(-1);return {items,nextCursor:rows.length>limit&&last?encodeCursor({at:last.createdAt,id:last.publication.id}):null};
}
export function prepare(input:Request,key:string){
 if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(key))throw new DomainError('INVALID_IDEMPOTENCY_KEY');
 const request=normalize(input);return {request,hash:fingerprint(request)};
}
export function assertFresh(request:Request,now:number){
 if(request.targets.some(target=>{const consent=Date.parse(target.consentedAt);return consent>now||now-consent>CONSENT_MAX_AGE_MS;}))throw new StoreFailure('CONSENT_EXPIRED');
}
const simulated:Publisher={async submit({deliveryId,target}){return {kind:target.mode==='draft'?'draft_ready':'published',externalId:'SIMULATED-'+deliveryId};}};
function project(batch:Batch):DemoView{
 const status=summarize(batch);
 if(status!=='published_all'&&status!=='completed_with_drafts')throw new StoreFailure('STORE_UNAVAILABLE');
 const view={simulation:true,id:batch.id,status,deliveries:batch.deliveries.map(d=>({id:d.id,platform:d.target.platform,mode:d.target.mode,status:d.status,attempts:d.attempts,simulatedRemoteId:d.externalId??null,errorCode:d.errorCode??null}))};
 return validateView(view,batch.id);
}
export async function settleDemo(request:Request,key:string):Promise<DemoView>{
 const batch=new DemoStore().create(request,key);await runBatch(batch,{instagram:simulated,facebook:simulated,tiktok:simulated,threads:simulated,youtube:simulated,bilibili:simulated});return project(batch);
}
const record=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
/** Rebuild the public response: a malformed persistent record fails closed and no extra fields escape. */
export function validateView(raw:unknown,expectedId:string):DemoView{
 if(!record(raw)||raw.simulation!==true||raw.id!==expectedId||!uuidPattern.test(expectedId)||!Array.isArray(raw.deliveries)||raw.deliveries.length<1||raw.deliveries.length>6)throw new StoreFailure('STORE_UNAVAILABLE');
 const ids=new Set<string>(),platforms=new Set<Platform>();const deliveries:DemoDelivery[]=[];
 for(const item of raw.deliveries){
  if(!record(item)||typeof item.id!=='string'||!uuidPattern.test(item.id)||ids.has(item.id)||!['instagram','facebook','tiktok','threads','youtube','bilibili'].includes(item.platform as string)||platforms.has(item.platform as Platform)||item.attempts!==1||item.simulatedRemoteId!=='SIMULATED-'+item.id||item.errorCode!==null)throw new StoreFailure('STORE_UNAVAILABLE');
  const platform=item.platform as Platform,mode=platform==='tiktok'?'draft' as const:'direct' as const,status=platform==='tiktok'?'draft_ready' as const:'published' as const;
  if(item.mode!==mode||item.status!==status)throw new StoreFailure('STORE_UNAVAILABLE');
  ids.add(item.id);platforms.add(platform);deliveries.push({id:item.id,platform,mode,status,attempts:1,simulatedRemoteId:'SIMULATED-'+item.id,errorCode:null});
 }
 const status=deliveries.some(d=>d.status==='draft_ready')?'completed_with_drafts':'published_all';
 if(raw.status!==status)throw new StoreFailure('STORE_UNAVAILABLE');
 return {simulation:true,id:expectedId,status,deliveries};
}
/** In-memory default, serialized so identical concurrent requests also get identical final views. */
export class MemoryPublicationStore implements DemoPublicationStore {
 #rows=new Map<string,{workspaceId:string;hash:string;view:DemoView;createdAt:string}>();#byId=new Map<string,DemoView>();#sizes=new Map<string,number>();#tail:Promise<unknown>=Promise.resolve();
 constructor(private readonly now:()=>number=()=>Date.now()){}
 async create(input:Request,key:string,validateNew?:()=>Promise<void>){
  const {request,hash}=prepare(input,key);const scoped=JSON.stringify([request.workspaceId,key]);
  const execute=async()=>{const existing=this.#rows.get(scoped);if(existing){if(existing.hash!==hash)throw new DomainError('IDEMPOTENCY_CONFLICT');return structuredClone(existing.view);}
   assertFresh(request,this.now());const count=this.#sizes.get(request.workspaceId)??0;if(count>=MAX_DEMO_BATCHES)throw new StoreFailure('CAPACITY_EXCEEDED');
   await validateNew?.();const view=await settleDemo(request,key);this.#rows.set(scoped,{workspaceId:request.workspaceId,hash,view,createdAt:new Date(this.now()).toISOString()});this.#byId.set(JSON.stringify([request.workspaceId,view.id]),view);this.#sizes.set(request.workspaceId,count+1);return structuredClone(view);
  };
  const next=this.#tail.then(execute);this.#tail=next.catch(()=>{});return next;
 }
 async find(workspaceId:string,id:string){const result=this.#byId.get(JSON.stringify([workspaceId,id]));return result?structuredClone(result):null;}
 async list(workspaceId:string,limit:number,cursor:DemoCursor|null){
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new DomainError('INVALID_MEDIA_REFERENCE');
  const rows=[...this.#rows.values()].filter(row=>row.workspaceId===workspaceId&&(!cursor||row.createdAt<cursor.at||(row.createdAt===cursor.at&&row.view.id<cursor.id))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||(a.view.id===b.view.id?0:a.view.id<b.view.id?1:-1)).slice(0,limit+1).map(row=>({createdAt:row.createdAt,publication:structuredClone(row.view)}));return pageItems(rows,limit);
 }
 async health(){} async close(){}
}
