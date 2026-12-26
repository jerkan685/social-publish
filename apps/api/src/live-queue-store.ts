import {createHash,randomUUID} from 'node:crypto';import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {MEDIA_UUID,SHA256} from '../../../packages/domain/src/media.ts';
import type {Identity} from './auth-store.ts';import type {LocalMediaStore} from './media-store.ts';
import {LiveCheckpointVault} from './live-checkpoint-vault.ts';import {publicCheckpoint,type DeliveryCheckpoint,type DeliveryTarget} from './real-delivery.ts';import type {YouTubePrivacy} from './youtube-shorts-client.ts';
const migrations=[['008_live_delivery',new URL('../../../../../../db/migrations/008_live_delivery.sql',import.meta.url)],['012_live_delivery_threads',new URL('../../../../../../db/migrations/012_live_delivery_threads.sql',import.meta.url)],['016_live_delivery_youtube',new URL('../../../../../../db/migrations/016_live_delivery_youtube.sql',import.meta.url)]] as const,lease=180;
type Target={platform:DeliveryTarget;connectionId:string;connectionRevision:number;mode:'reel'|'draft'|'video'|'short';caption:string;isAiGenerated:boolean;privacy?:YouTubePrivacy};
export type LiveRequest={mediaId:string;mediaSha256:string;confirmed:true;targets:Target[]};
type Batch={id:string;workspace_id:string;owner_id:string;media_id:string;media_sha256:string;media_bytes:number;payload_fingerprint:string;consented_at:Date};
type Job={id:string;workspace_id:string;batch_id:string;platform:DeliveryTarget;connection_id:string;connection_revision:number;mode:'reel'|'draft'|'video'|'short';caption:string;is_ai_generated:boolean;privacy:YouTubePrivacy|null;stage:DeliveryCheckpoint['stage'];outcome:DeliveryCheckpoint['outcome']|null;error_code:DeliveryCheckpoint['error']|null;checkpoint_revision:number;checkpoint:Parameters<LiveCheckpointVault['open']>[1];claim_id:string|null;lease_until:Date|null};
export type LiveClaim=Job&Pick<Batch,'owner_id'|'media_id'|'media_sha256'|'media_bytes'|'consented_at'>&{current:DeliveryCheckpoint};
const allowedTransition=(from:DeliveryCheckpoint['stage'],to:DeliveryCheckpoint['stage'])=>!['completed','failed','uncertain'].includes(from)&&(['failed','uncertain'].includes(to)||({initialize:['transfer','await_ready'],transfer:['transfer','await_ready','verify'],await_ready:['await_ready','publish'],publish:['verify'],verify:['verify','completed'],completed:[],failed:[],uncertain:[]}[from] as string[]).includes(to));
const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const plain=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const platform=(x:unknown):x is DeliveryTarget=>['instagram','facebook','tiktok','threads','youtube'].includes(x as string);
export class LiveQueueError extends Error{constructor(readonly code:'LIVE_INVALID'|'LIVE_CONFLICT'|'LIVE_NOT_FOUND'|'LIVE_UNAVAILABLE'|'LIVE_CONNECTION_CHANGED'){super(code);}}
export function parseLiveRequest(raw:unknown):LiveRequest{
 if(!plain(raw)||Object.keys(raw).length!==4||typeof raw.mediaId!=='string'||!MEDIA_UUID.test(raw.mediaId)||typeof raw.mediaSha256!=='string'||!SHA256.test(raw.mediaSha256)||raw.confirmed!==true||!Array.isArray(raw.targets)||raw.targets.length<1||raw.targets.length>5)throw new LiveQueueError('LIVE_INVALID');
 const targets:Target[]=raw.targets.map(t=>{
  if(!plain(t)||!platform(t.platform))throw new LiveQueueError('LIVE_INVALID');
  const keys=Object.keys(t),isYt=t.platform==='youtube';
  if(keys.length!==(isYt?7:6)||keys.some(k=>!['platform','connectionId','connectionRevision','mode','caption','isAiGenerated',...(isYt?['privacy']:[])].includes(k)))throw new LiveQueueError('LIVE_INVALID');
  const expectedMode=t.platform==='tiktok'?'draft':t.platform==='threads'?'video':t.platform==='youtube'?'short':'reel';
  const maxCaption=t.platform==='threads'?500:2200;
  if(typeof t.connectionId!=='string'||!MEDIA_UUID.test(t.connectionId)||typeof t.connectionRevision!=='number'||!Number.isSafeInteger(t.connectionRevision)||t.connectionRevision<1||t.mode!==expectedMode||typeof t.caption!=='string'||[...t.caption].length>maxCaption||t.caption.includes('\0')||typeof t.isAiGenerated!=='boolean')throw new LiveQueueError('LIVE_INVALID');
  if(isYt&&!['public','unlisted','private'].includes(String(t.privacy)))throw new LiveQueueError('LIVE_INVALID');
  return {platform:t.platform,connectionId:t.connectionId,connectionRevision:t.connectionRevision,mode:expectedMode,caption:t.caption,isAiGenerated:t.isAiGenerated,...(isYt?{privacy:t.privacy as YouTubePrivacy}:{})};
 });
 if(new Set(targets.map(t=>t.platform)).size!==targets.length)throw new LiveQueueError('LIVE_INVALID');
 return {mediaId:raw.mediaId,mediaSha256:raw.mediaSha256,confirmed:true,targets:targets.sort((a,b)=>a.platform.localeCompare(b.platform))};
}
export class LiveQueueStore{
 constructor(private readonly pool:Pool,private readonly vault:LiveCheckpointVault){pool.on('error',()=>{});}
 private async tx<T>(fn:(c:PoolClient)=>Promise<T>):Promise<T>{let c:PoolClient|undefined,discard=false;try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await fn(c);await c.query('COMMIT');return result;}catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof LiveQueueError)throw e;throw new LiveQueueError('LIVE_UNAVAILABLE');}finally{c?.release(discard);}}
 async migrate(){await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);for(const [ver,url] of migrations){const sql=readFileSync(url,'utf8'),hash=digest(sql);const old=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[ver]);if(old.rowCount){if(old.rows[0].checksum!==hash)throw new LiveQueueError('LIVE_UNAVAILABLE');continue;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[ver,hash]);}});}
 private async connection(c:PoolClient,w:string,u:string,t:Target){
  // These SQL strings are fixed; credentials and account IDs never leave their store.
  const q=t.platform==='tiktok'
   ?await c.query("SELECT 1 FROM sp_provider_tiktok_connections WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 AND revision=$4 AND state='active' AND NOT EXISTS(SELECT 1 FROM sp_provider_tiktok_flows f WHERE f.workspace_id=$1) FOR SHARE",[w,u,t.connectionId,t.connectionRevision])
   :t.platform==='youtube'
    ?await c.query("SELECT 1 FROM sp_provider_youtube_connections WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 AND revision=$4 AND state='active' AND NOT EXISTS(SELECT 1 FROM sp_provider_youtube_flows f WHERE f.workspace_id=$1) FOR SHARE",[w,u,t.connectionId,t.connectionRevision])
    :await c.query("SELECT 1 FROM sp_provider_meta_connections WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 AND revision=$4 AND state='active' AND provider=$5 AND NOT EXISTS(SELECT 1 FROM sp_provider_meta_flows f WHERE f.workspace_id=$1 AND f.provider=$5) FOR SHARE",[w,u,t.connectionId,t.connectionRevision,t.platform]);
  if(!q.rowCount)throw new LiveQueueError('LIVE_CONNECTION_CHANGED');
 }
 private binding(j:Pick<Job,'id'|'workspace_id'|'checkpoint_revision'>){return {workspaceId:j.workspace_id,jobId:j.id,revision:j.checkpoint_revision};}
 private view(j:Job){return {id:j.id,platform:j.platform,stage:j.stage,...(j.outcome?{outcome:j.outcome}:{}),...(j.error_code?{error:j.error_code}:{})};}
 private async detail(c:PoolClient,b:Batch){const r=await c.query<Job>('SELECT * FROM sp_live_jobs WHERE workspace_id=$1 AND batch_id=$2 ORDER BY platform',[b.workspace_id,b.id]);return {id:b.id,consentedAt:b.consented_at.toISOString(),simulation:false,jobs:r.rows.map(j=>this.view(j))};}
 async create(who:Identity,key:string,raw:unknown,media:Pick<LocalMediaStore,'get'>){
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key))throw new LiveQueueError('LIVE_INVALID');const request=parseLiveRequest(raw),fingerprint=digest(JSON.stringify(request));
  return this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:live:workspace:'+who.workspaceId]);const previous=await c.query<Batch>('SELECT * FROM sp_live_batches WHERE workspace_id=$1 AND owner_id=$2 AND request_key=$3',[who.workspaceId,who.userId,key]);if(previous.rowCount){if(previous.rows[0].payload_fingerprint!==fingerprint)throw new LiveQueueError('LIVE_CONFLICT');return this.detail(c,previous.rows[0]);}
   const count=await c.query<{count:number}>('SELECT count(*)::int count FROM sp_live_batches WHERE workspace_id=$1',[who.workspaceId]);if(count.rows[0].count>=200)throw new LiveQueueError('LIVE_UNAVAILABLE');
   const asset=await media.get(who.workspaceId,request.mediaId);if(asset.sha256!==request.mediaSha256||asset.info.container!=='mp4-mov'||asset.info.codec!=='h264'||asset.info.durationMs<3000)throw new LiveQueueError('LIVE_INVALID');
   for(const t of request.targets){
    await this.connection(c,who.workspaceId,who.userId,t);
    const daily=await c.query<{count:number}>("SELECT count(*)::int count FROM sp_live_jobs j JOIN sp_live_batches b ON b.id=j.batch_id AND b.workspace_id=j.workspace_id WHERE b.workspace_id=$1 AND j.platform=$2 AND b.consented_at>clock_timestamp()-interval '24 hours'",[who.workspaceId,t.platform]);if(daily.rows[0].count>=(t.platform==='tiktok'?5:20))throw new LiveQueueError('LIVE_UNAVAILABLE');
   }
   const batch=await c.query<Batch>('INSERT INTO sp_live_batches(id,workspace_id,owner_id,media_id,media_sha256,media_bytes,request_key,payload_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[randomUUID(),who.workspaceId,who.userId,asset.id,asset.sha256,asset.bytes,key,fingerprint]);
   for(const t of request.targets){const id=randomUUID(),value:DeliveryCheckpoint={platform:t.platform,stage:'initialize',polls:0};const sealed=this.vault.seal({workspaceId:who.workspaceId,jobId:id,revision:1},value);await c.query('INSERT INTO sp_live_jobs(id,workspace_id,batch_id,platform,connection_id,connection_revision,mode,caption,is_ai_generated,privacy,stage,checkpoint) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[id,who.workspaceId,batch.rows[0].id,t.platform,t.connectionId,t.connectionRevision,t.mode,t.caption,t.isAiGenerated,t.privacy??null,value.stage,JSON.stringify(sealed)]);await c.query("INSERT INTO sp_live_events(job_id,stage,kind) VALUES($1,'initialize','enqueued')",[id]);}
   return this.detail(c,batch.rows[0]);
  });
 }
 async get(who:Identity,id:string){if(!MEDIA_UUID.test(id))throw new LiveQueueError('LIVE_NOT_FOUND');return this.tx(async c=>{const r=await c.query<Batch>('SELECT * FROM sp_live_batches WHERE workspace_id=$1 AND owner_id=$2 AND id=$3',[who.workspaceId,who.userId,id]);if(!r.rowCount)throw new LiveQueueError('LIVE_NOT_FOUND');return this.detail(c,r.rows[0]);});}
 async claim():Promise<LiveClaim|null>{return this.tx(async c=>{
  // A lost claim might have performed an irreversible provider operation.
  await c.query("WITH stale AS (UPDATE sp_live_jobs SET stage='uncertain',error_code='UNCERTAIN',claim_id=NULL,lease_until=NULL,grant_hash=NULL,grant_until=NULL WHERE claim_id IS NOT NULL AND lease_until<=clock_timestamp() RETURNING id) INSERT INTO sp_live_events(job_id,stage,kind) SELECT id,'uncertain','lease_expired' FROM stale");
  const r=await c.query<Job&Pick<Batch,'owner_id'|'media_id'|'media_sha256'|'media_bytes'|'consented_at'>>("WITH candidate AS (SELECT id FROM sp_live_jobs WHERE claim_id IS NULL AND stage NOT IN ('completed','failed','uncertain') AND due_at<=clock_timestamp() ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 1), leased AS (UPDATE sp_live_jobs j SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) FROM candidate WHERE j.id=candidate.id RETURNING j.*), audit AS (INSERT INTO sp_live_events(job_id,stage,kind) SELECT id,stage,'claimed' FROM leased) SELECT leased.*,b.owner_id,b.media_id,b.media_sha256,b.media_bytes,b.consented_at FROM leased JOIN sp_live_batches b ON b.id=leased.batch_id AND b.workspace_id=leased.workspace_id",[randomUUID(),lease]);const row=r.rows[0];if(!row)return null;
  const current=this.vault.open(this.binding(row),row.checkpoint);if(current.platform!==row.platform||current.stage!==row.stage)throw new LiveQueueError('LIVE_UNAVAILABLE');return {...row,current};
 });}
 async settle(claim:LiveClaim,next:DeliveryCheckpoint){if(next.platform!==claim.platform||!allowedTransition(claim.stage,next.stage))throw new LiveQueueError('LIVE_INVALID');const safe=publicCheckpoint(next);const revision=claim.checkpoint_revision+1,sealed=this.vault.seal({workspaceId:claim.workspace_id,jobId:claim.id,revision},next);return this.tx(async c=>{
  const r=await c.query("UPDATE sp_live_jobs SET stage=$1,outcome=$2,error_code=$3,checkpoint_revision=$4,checkpoint=$5,claim_id=NULL,lease_until=NULL,due_at=clock_timestamp()+make_interval(secs=>$6),grant_hash=CASE WHEN $1 IN ('completed','failed','uncertain') THEN NULL ELSE grant_hash END,grant_until=CASE WHEN $1 IN ('completed','failed','uncertain') THEN NULL ELSE grant_until END WHERE id=$7 AND workspace_id=$8 AND claim_id=$9 AND checkpoint_revision=$10 AND lease_until>clock_timestamp() RETURNING id",[safe.stage,safe.outcome??null,safe.error??null,revision,JSON.stringify(sealed),['await_ready','verify'].includes(next.stage)?60:0,claim.id,claim.workspace_id,claim.claim_id,claim.checkpoint_revision]);if(r.rowCount)await c.query("INSERT INTO sp_live_events(job_id,stage,kind) VALUES($1,$2,'settled')",[claim.id,next.stage]);return r.rowCount===1;
 });}

 async byKey(who:Identity,key:string){if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key))throw new LiveQueueError('LIVE_NOT_FOUND');return this.tx(async c=>{const r=await c.query<Batch>('SELECT * FROM sp_live_batches WHERE workspace_id=$1 AND owner_id=$2 AND request_key=$3',[who.workspaceId,who.userId,key]);if(!r.rowCount)throw new LiveQueueError('LIVE_NOT_FOUND');return this.detail(c,r.rows[0]);});}
 async list(who:Identity){return this.tx(async c=>{const result=await c.query<Batch>('SELECT * FROM sp_live_batches WHERE workspace_id=$1 AND owner_id=$2 ORDER BY consented_at DESC,id DESC LIMIT 25',[who.workspaceId,who.userId]);return Promise.all(result.rows.map(b=>this.detail(c,b)));});}
 async issueGrant(claim:LiveClaim,token:string){if((claim.platform!=='instagram'&&claim.platform!=='threads')||claim.stage!=='initialize'||!SHA256.test(token))throw new LiveQueueError('LIVE_INVALID');return this.tx(async c=>{const r=await c.query("UPDATE sp_live_jobs SET grant_hash=$1,grant_until=clock_timestamp()+interval '15 minutes' WHERE id=$2 AND workspace_id=$3 AND claim_id=$4 AND checkpoint_revision=$5 AND lease_until>clock_timestamp() AND stage='initialize' AND grant_hash IS NULL RETURNING id",[digest(token),claim.id,claim.workspace_id,claim.claim_id,claim.checkpoint_revision]);if(!r.rowCount)throw new LiveQueueError('LIVE_CONFLICT');});}
 async grant(token:string){if(!SHA256.test(token))throw new LiveQueueError('LIVE_NOT_FOUND');return this.tx(async c=>{const r=await c.query<Pick<Batch,'workspace_id'|'media_id'|'media_sha256'|'media_bytes'>>("SELECT b.workspace_id,b.media_id,b.media_sha256,b.media_bytes FROM sp_live_jobs j JOIN sp_live_batches b ON b.id=j.batch_id AND b.workspace_id=j.workspace_id WHERE grant_hash=$1 AND grant_until>clock_timestamp() AND platform IN ('instagram','threads') AND stage IN ('initialize','await_ready','publish','verify')",[digest(token)]);if(!r.rowCount)throw new LiveQueueError('LIVE_NOT_FOUND');return r.rows[0];});}
 async close(){await this.pool.end();}
}
export async function openLiveQueueStore(config:PoolConfig,vault:LiveCheckpointVault){const store=new LiveQueueStore(new Pool({...config,max:4}),vault);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
