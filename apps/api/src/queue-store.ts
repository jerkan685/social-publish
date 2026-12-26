import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {DomainError,type Request,type Platform} from '../../../packages/domain/src/publication.ts';
import {MEDIA_UUID} from '../../../packages/domain/src/media.ts';
import {QUEUE_MAX_ATTEMPTS,QUEUE_LEASE_SECONDS,isQueueScenario,nextQueueState,summarizeQueue,type QueueScenario,type QueueStatus,type QueueError as DeliveryError,type QueueResult,type QueueSummary} from '../../../packages/domain/src/queue.ts';
import {MediaError,type LocalMediaStore} from './media-store.ts';
import {StoreFailure,prepare,assertFresh,encodeCursor,type DemoCursor} from './demo-store.ts';
import type {Identity} from './auth-store.ts';
export type QueueErrorCode='QUEUE_INVALID'|'QUEUE_UNAVAILABLE'|'QUEUE_UNSAFE_RETRY'|'QUEUE_ASSET_BUSY'|'QUEUE_REQUIRED'|'QUEUE_NOT_FOUND';
export class QueueError extends Error{constructor(readonly code:QueueErrorCode){super(code);}}
export type QueueDelivery={id:string;platform:Platform;mode:'direct'|'draft';status:QueueStatus;attempts:number;errorCode:DeliveryError|null;nextAttemptAt:string|null};
export type QueueView={simulation:true;queue:true;id:string;createdAt:string;status:QueueSummary;deliveries:QueueDelivery[]};
type BatchRow={id:string;workspace_id:string;owner_id:string;media_id:string;media_sha256:string;consented_at:Date;scenario:QueueScenario;created_at:Date;payload_fingerprint:string};
type JobRow={id:string;batch_id:string;workspace_id:string;platform:Platform;status:QueueStatus;attempts:number;due_at:Date;lease_token:string|null;lease_until:Date|null;error_code:DeliveryError|null};
export type Claim=JobRow&{media_id:string;media_sha256:string;consented_at:Date;scenario:QueueScenario;observed_at:Date};
const migrations=[['004_demo_queue',new URL('../../../../../../db/migrations/004_demo_queue.sql',import.meta.url)],['010_demo_queue_threads',new URL('../../../../../../db/migrations/010_demo_queue_threads.sql',import.meta.url)],['014_demo_queue_youtube',new URL('../../../../../../db/migrations/014_demo_queue_youtube.sql',import.meta.url)],['018_demo_queue_bilibili',new URL('../../../../../../db/migrations/018_demo_queue_bilibili.sql',import.meta.url)]] as const;
const validity=(id:string)=>MEDIA_UUID.test(id);
export function queueEnabled(env:NodeJS.ProcessEnv):boolean{const mode=env.SOCIAL_QUEUE_MODE??'off';if(mode!=='off'&&mode!=='local')throw new QueueError('QUEUE_INVALID');return mode==='local';}
export class PostgresQueueStore{
 constructor(private readonly pool:Pool){pool.on('error',()=>{});}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient|undefined,discard=false;try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");const result=await work(c);await c.query('COMMIT');return result;}
  catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof QueueError||e instanceof DomainError||e instanceof StoreFailure||e instanceof MediaError)throw e;throw new QueueError('QUEUE_UNAVAILABLE');}finally{c?.release(discard);}
 }
 async migrate(){await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);for(const [ver,url] of migrations){const sql=readFileSync(url,'utf8'),checksum=createHash('sha256').update(sql).digest('hex');const r=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[ver]);if(r.rowCount){if(r.rows[0].checksum!==checksum)throw new QueueError('QUEUE_UNAVAILABLE');continue;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[ver,checksum]);}});}
 private async lock(c:PoolClient,workspace:string){await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:queue:'+workspace]);}
 private project(batch:BatchRow,jobs:JobRow[]):QueueView{
  const deliveries=jobs.filter(j=>j.batch_id===batch.id&&j.workspace_id===batch.workspace_id).map((j):QueueDelivery=>({id:j.id,platform:j.platform,mode:j.platform==='tiktok'?'draft':'direct',status:j.status,attempts:j.attempts,errorCode:j.error_code,nextAttemptAt:j.status==='retry_wait'?j.due_at.toISOString():null}));
  if(!deliveries.length||deliveries.length>6)throw new QueueError('QUEUE_UNAVAILABLE');
  return {id:batch.id,simulation:true,queue:true,createdAt:batch.created_at.toISOString(),status:summarizeQueue(deliveries.map(j=>j.status)),deliveries};
 }
 private async views(c:PoolClient,who:Identity,rows:BatchRow[]){
  if(!rows.length)return [];const jobs=await c.query<JobRow>('SELECT * FROM sp_demo_queue_jobs WHERE workspace_id=$1 AND batch_id=ANY($2::uuid[]) ORDER BY platform',[who.workspaceId,rows.map(r=>r.id)]);
  return rows.map(r=>this.project(r,jobs.rows));
 }
 async create(who:Identity,input:Request,key:string,scenario:unknown,media:LocalMediaStore){
  if(who.workspaceId!==input.workspaceId||!validity(input.mediaId)||!isQueueScenario(scenario))throw new QueueError('QUEUE_INVALID');
  const prepared=prepare(input,key),fingerprint=createHash('sha256').update(JSON.stringify([prepared.hash,scenario])).digest('hex');
  return this.tx(async c=>{
   await this.lock(c,who.workspaceId);
   const existing=await c.query<BatchRow>('SELECT * FROM sp_demo_queue_batches WHERE workspace_id=$1 AND owner_id=$2 AND idempotency_key=$3',[who.workspaceId,who.userId,key]);
   if(existing.rowCount){if(existing.rows[0].payload_fingerprint!==fingerprint)throw new DomainError('IDEMPOTENCY_CONFLICT');return (await this.views(c,who,existing.rows))[0];}
   assertFresh(prepared.request,Date.now());
   const count=await c.query<{count:number}>('SELECT count(*)::int AS count FROM sp_demo_queue_batches WHERE workspace_id=$1',[who.workspaceId]);if(count.rows[0].count>=200)throw new StoreFailure('CAPACITY_EXCEEDED');
   await media.assertReady(who.workspaceId,input.mediaId,input.mediaSha256);
   const id=randomUUID(),consent=new Date(Math.min(...prepared.request.targets.map(t=>Date.parse(t.consentedAt)))).toISOString();
   const row=await c.query<BatchRow>('INSERT INTO sp_demo_queue_batches(id,workspace_id,owner_id,idempotency_key,payload_fingerprint,media_id,media_sha256,consented_at,scenario) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[id,who.workspaceId,who.userId,key,fingerprint,input.mediaId,input.mediaSha256,consent,scenario]);
   for(const target of prepared.request.targets){const job=randomUUID();await c.query('INSERT INTO sp_demo_queue_jobs(id,workspace_id,batch_id,platform,status) VALUES($1,$2,$3,$4,$5)',[job,who.workspaceId,id,target.platform,'queued']);await c.query('INSERT INTO sp_demo_queue_events(workspace_id,job_id,kind,attempt) VALUES($1,$2,$3,0)',[who.workspaceId,job,'enqueued']);}
   return (await this.views(c,who,row.rows))[0];
  });
 }
 async get(who:Identity,id:string){if(!validity(id))throw new QueueError('QUEUE_NOT_FOUND');return this.tx(async c=>{const r=await c.query<BatchRow>('SELECT * FROM sp_demo_queue_batches WHERE workspace_id=$1 AND owner_id=$2 AND id=$3',[who.workspaceId,who.userId,id]);if(!r.rowCount)throw new QueueError('QUEUE_NOT_FOUND');return (await this.views(c,who,r.rows))[0];});}
 async list(who:Identity,limit:number,cursor:DemoCursor|null){if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new QueueError('QUEUE_INVALID');return this.tx(async c=>{const r=await c.query<BatchRow>(`SELECT * FROM sp_demo_queue_batches WHERE workspace_id=$1 AND owner_id=$2 AND ($3::timestamptz IS NULL OR (date_trunc('milliseconds',created_at),id)<($3::timestamptz,$4::uuid)) ORDER BY date_trunc('milliseconds',created_at) DESC,id DESC LIMIT $5`,[who.workspaceId,who.userId,cursor?.at??null,cursor?.id??null,limit+1]);const items=await this.views(c,who,r.rows.slice(0,limit)),last=items.at(-1);return {simulation:true,queue:true,items,nextCursor:r.rows.length>limit&&last?encodeCursor({at:last.createdAt,id:last.id}):null};});}
 /** Expired processing is ambiguous: do not turn it back into a job. */
 async claim():Promise<Claim|null>{
  return this.tx(async c=>{
   await c.query("WITH expired AS (UPDATE sp_demo_queue_jobs SET status='uncertain',error_code='LEASE_EXPIRED',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE status='processing' AND lease_until<=clock_timestamp() RETURNING id,workspace_id,attempts) INSERT INTO sp_demo_queue_events(workspace_id,job_id,kind,attempt,error_code) SELECT workspace_id,id,'lease_expired',attempts,'LEASE_EXPIRED' FROM expired");
   const result=await c.query<Claim>(`WITH candidate AS (SELECT id FROM sp_demo_queue_jobs WHERE status IN ('queued','retry_wait') AND due_at<=clock_timestamp() AND attempts<$1 ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 1), leased AS (UPDATE sp_demo_queue_jobs j SET status='processing',attempts=j.attempts+1,error_code=NULL,lease_token=$2,lease_until=clock_timestamp()+make_interval(secs=>$3),updated_at=clock_timestamp() FROM candidate WHERE j.id=candidate.id RETURNING j.*), audit AS (INSERT INTO sp_demo_queue_events(workspace_id,job_id,kind,attempt) SELECT workspace_id,id,'claimed',attempts FROM leased) SELECT leased.*,b.media_id,b.media_sha256,b.consented_at,b.scenario,clock_timestamp() AS observed_at FROM leased JOIN sp_demo_queue_batches b ON b.id=leased.batch_id AND b.workspace_id=leased.workspace_id`,[QUEUE_MAX_ATTEMPTS,randomUUID(),QUEUE_LEASE_SECONDS]);
   return result.rows[0]??null;
  });
 }
 async settle(claim:Claim,outcome:QueueResult):Promise<boolean>{
  const next=nextQueueState(claim.platform,claim.attempts,outcome);
  return this.tx(async c=>{const r=await c.query(`UPDATE sp_demo_queue_jobs SET status=$1,error_code=$2,due_at=clock_timestamp()+make_interval(secs=>COALESCE($3::int,0)),lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE id=$4 AND workspace_id=$5 AND status='processing' AND lease_token=$6 AND lease_until>clock_timestamp() AND attempts=$7 RETURNING id`,[next.status,next.error,next.delaySeconds,claim.id,claim.workspace_id,claim.lease_token,claim.attempts]);if(r.rowCount){await c.query('INSERT INTO sp_demo_queue_events(workspace_id,job_id,kind,attempt,error_code) VALUES($1,$2,$3,$4,$5)',[claim.workspace_id,claim.id,next.status,claim.attempts,next.error]);return true;}return false;});
 }
 async retryNow(who:Identity,batch:string,platform:unknown){
  if(!validity(batch)||!['instagram','facebook','tiktok','threads','youtube','bilibili'].includes(platform as string))throw new QueueError('QUEUE_INVALID');
  return this.tx(async c=>{const b=await c.query('SELECT id FROM sp_demo_queue_batches WHERE workspace_id=$1 AND owner_id=$2 AND id=$3',[who.workspaceId,who.userId,batch]);if(!b.rowCount)throw new QueueError('QUEUE_NOT_FOUND');
   const r=await c.query<{id:string;attempts:number}>("UPDATE sp_demo_queue_jobs SET due_at=clock_timestamp(),updated_at=clock_timestamp() WHERE workspace_id=$1 AND batch_id=$2 AND platform=$3 AND status='retry_wait' AND attempts<$4 AND due_at>clock_timestamp() RETURNING id,attempts",[who.workspaceId,batch,platform,QUEUE_MAX_ATTEMPTS]);if(r.rowCount){await c.query("INSERT INTO sp_demo_queue_events(workspace_id,job_id,kind,attempt) VALUES($1,$2,'retry_requested',$3)",[who.workspaceId,r.rows[0].id,r.rows[0].attempts]);return {ok:true};}const waiting=await c.query("SELECT id FROM sp_demo_queue_jobs WHERE workspace_id=$1 AND batch_id=$2 AND platform=$3 AND status='retry_wait' AND attempts<$4",[who.workspaceId,batch,platform,QUEUE_MAX_ATTEMPTS]);if(!waiting.rowCount)throw new QueueError('QUEUE_UNSAFE_RETRY');return {ok:true};});
 }
 async events(who:Identity,batch:string){if(!validity(batch))throw new QueueError('QUEUE_NOT_FOUND');return this.tx(async c=>{
  const b=await c.query('SELECT id FROM sp_demo_queue_batches WHERE workspace_id=$1 AND owner_id=$2 AND id=$3',[who.workspaceId,who.userId,batch]);if(!b.rowCount)throw new QueueError('QUEUE_NOT_FOUND');
  const r=await c.query<{platform:Platform;kind:string;attempt:number;error_code:DeliveryError|null;created_at:Date}>('SELECT j.platform,e.kind,e.attempt,e.error_code,e.created_at FROM sp_demo_queue_events e JOIN sp_demo_queue_jobs j ON j.id=e.job_id AND j.workspace_id=e.workspace_id WHERE j.workspace_id=$1 AND j.batch_id=$2 ORDER BY e.id LIMIT 100',[who.workspaceId,batch]);
  return {simulation:true,queue:true,events:r.rows.map(e=>({platform:e.platform,kind:e.kind,attempt:e.attempt,errorCode:e.error_code,createdAt:e.created_at.toISOString()}))};
 });}
 async protectDelete<T>(workspace:string,asset:string,work:()=>Promise<T>){
  if(!validity(asset))throw new MediaError('MEDIA_INVALID');
  return this.tx(async c=>{await this.lock(c,workspace);const r=await c.query("SELECT 1 FROM sp_demo_queue_batches b JOIN sp_demo_queue_jobs j ON b.id=j.batch_id AND b.workspace_id=j.workspace_id WHERE b.workspace_id=$1 AND b.media_id=$2 AND j.status IN ('queued','processing','retry_wait') LIMIT 1",[workspace,asset]);if(r.rowCount)throw new QueueError('QUEUE_ASSET_BUSY');return work();});
 }
 async close(){await this.pool.end();}
}
export async function openQueueStore(config:PoolConfig){const store=new PostgresQueueStore(new Pool({...config,max:3}));try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
