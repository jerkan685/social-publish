import {MediaError} from './media-store.ts';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {DomainError} from '../../../packages/domain/src/errors.ts';
import {MAX_DEMO_BATCHES,StoreFailure,prepare,assertFresh,settleDemo,validateView,uuidPattern,pageItems,type DemoCursor,type DemoPublicationStore,type DemoView} from './demo-store.ts';
import type {Request} from '../../../packages/domain/src/publication.ts';
const VERSION='001_demo_publications';
const migrationUrl=new URL('../../../../../../db/migrations/001_demo_publications.sql',import.meta.url);
export class PostgresPublicationStore implements DemoPublicationStore {
 #closed=false;
 constructor(private readonly pool:Pool,private readonly now:()=>number=()=>Date.now()){
  // Idle-client error events must not become uncaught process errors or raw logs.
  pool.on('error',()=>{});
 }
 private async query<T>(work:()=>Promise<T>):Promise<T>{try{return await work()}catch(e){if(e instanceof DomainError||e instanceof StoreFailure||e instanceof MediaError)throw e;throw new StoreFailure('STORE_UNAVAILABLE');}}
 private async tx<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
  return this.query(async()=>{
   const client=await this.pool.connect();let discard=false;
   try{await client.query('BEGIN');await client.query("SET LOCAL lock_timeout = '5s'");await client.query("SET LOCAL statement_timeout = '10s'");const result=await work(client);await client.query('COMMIT');return result;}
   catch(error){try{await client.query('ROLLBACK')}catch{discard=true}throw error;}
   finally{client.release(discard);}
  });
 }
 async migrate(){
  const sql=readFileSync(migrationUrl,'utf8');const checksum=createHash('sha256').update(sql).digest('hex');
  await this.tx(async client=>{
   await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['socialpublish:demo:migrations']);
   await client.query('CREATE TABLE IF NOT EXISTS sp_demo_schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
   const result=await client.query<{checksum:string}>('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[VERSION]);
   if(result.rowCount){if(result.rows[0].checksum!==checksum)throw new StoreFailure('STORE_UNAVAILABLE');return;}
   // The SQL comes only from the checked-in migration, never from API input.
   await client.query(sql);await client.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[VERSION,checksum]);
  });
 }
 async create(input:Request,key:string,validateNew?:()=>Promise<void>):Promise<DemoView>{
  const {request,hash}=prepare(input,key);
  return this.tx(async client=>{
   // Serialize only this demo workspace, including across pools/processes. The
   // unique constraint is an independent backstop; there is no external side effect.
   await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['socialpublish:demo:workspace:'+request.workspaceId]);
   const existing=await client.query<{payload_fingerprint:string;batch_id:string;result:unknown}>('SELECT payload_fingerprint,batch_id,result FROM sp_demo_publications WHERE workspace_id=$1 AND idempotency_key=$2',[request.workspaceId,key]);
   if(existing.rowCount){const row=existing.rows[0];if(row.payload_fingerprint!==hash)throw new DomainError('IDEMPOTENCY_CONFLICT');return validateView(row.result,row.batch_id);}
   assertFresh(request,this.now());const capacity=await client.query<{count:number}>('SELECT count(*)::int AS count FROM sp_demo_publications WHERE workspace_id=$1',[request.workspaceId]);
   if(capacity.rows[0].count>=MAX_DEMO_BATCHES)throw new StoreFailure('CAPACITY_EXCEEDED');
   // Transaction includes simulation only. Never extend it to real provider calls.
   await validateNew?.();const view=await settleDemo(request,key);
   await client.query('INSERT INTO sp_demo_publications(workspace_id,idempotency_key,payload_fingerprint,batch_id,result) VALUES($1,$2,$3,$4,$5)',[request.workspaceId,key,hash,view.id,JSON.stringify(view)]);
   return view;
  });
 }
 async find(workspaceId:string,id:string):Promise<DemoView|null>{
  if(!uuidPattern.test(id))return null;
  return this.query(async()=>{const result=await this.pool.query<{batch_id:string;result:unknown}>('SELECT batch_id,result FROM sp_demo_publications WHERE workspace_id=$1 AND batch_id=$2',[workspaceId,id]);return result.rowCount?validateView(result.rows[0].result,result.rows[0].batch_id):null});
 }
 async list(workspaceId:string,limit:number,cursor:DemoCursor|null){
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new DomainError('INVALID_MEDIA_REFERENCE');
  return this.query(async()=>{const rows=await this.pool.query<{batch_id:string;result:unknown;created_at:Date}>(`SELECT batch_id,result,date_trunc('milliseconds',created_at) AS created_at FROM sp_demo_publications
   WHERE workspace_id=$1 AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds',created_at),batch_id) < ($2::timestamptz,$3::uuid))
   ORDER BY date_trunc('milliseconds',created_at) DESC,batch_id DESC LIMIT $4`,[workspaceId,cursor?.at??null,cursor?.id??null,limit+1]);return pageItems(rows.rows.map(row=>({createdAt:row.created_at.toISOString(),publication:validateView(row.result,row.batch_id)})),limit)});
 }
 async health(){await this.query(async()=>{const result=await this.pool.query('SELECT version FROM sp_demo_schema_migrations WHERE version=$1 AND to_regclass(\'sp_demo_publications\') IS NOT NULL',[VERSION]);if(result.rowCount!==1)throw new StoreFailure('STORE_UNAVAILABLE')});}
 async close(){if(!this.#closed){this.#closed=true;await this.pool.end();}}
}
/** Local demo only: named private Compose host or loopback; secrets via mounted file. */
export function postgresConfig(env:NodeJS.ProcessEnv):PoolConfig{
 const host=env.SOCIAL_DB_HOST??'127.0.0.1',port=Number(env.SOCIAL_DB_PORT??'5432'),database=env.SOCIAL_DB_NAME??'socialpublish_demo',user=env.SOCIAL_DB_USER??'social_demo',file=env.SOCIAL_DB_PASSWORD_FILE;
 if(!['127.0.0.1','localhost','db'].includes(host)||!Number.isInteger(port)||port<1||port>65535||!/^\w{1,63}$/.test(database)||!/^\w{1,63}$/.test(user)||!file)throw new StoreFailure('STORE_UNAVAILABLE');
 let password:string;try{const st=statSync(file);if(!st.isFile()||st.size>4096)throw new Error('invalid file');password=readFileSync(file,'utf8').replace(/\r?\n$/,'');}catch{throw new StoreFailure('STORE_UNAVAILABLE');}
 if(password.length<8||password.length>1024||password.includes('\0'))throw new StoreFailure('STORE_UNAVAILABLE');
 return {host,port,database,user,password,max:4,connectionTimeoutMillis:3000,idleTimeoutMillis:10_000,statement_timeout:10_000};
}
export async function openPostgresStore(config:PoolConfig){const store=new PostgresPublicationStore(new Pool(config));try{await store.migrate();await store.health();return store}catch{await store.close().catch(()=>{});throw new StoreFailure('STORE_UNAVAILABLE');}}
