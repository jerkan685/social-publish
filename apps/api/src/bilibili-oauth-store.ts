import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {AuthError,validToken,type Identity} from './auth-store.ts';
import type {CredentialEnvelope} from './provider-credential-vault.ts';
import {BilibiliCredentialVault,type BilibiliVaultBinding} from './bilibili-credential-vault.ts';
import {BilibiliOAuthClient,BilibiliOAuthError,completeBilibiliCallback,validateBilibiliCredential,type BilibiliCredential} from './bilibili-oauth-client.ts';

type State='disconnected'|'authorizing'|'active'|'refreshing'|'uncertain'|'reconnect_required';
export type BilibiliView=Readonly<{provider:'bilibili';state:State;account?:Readonly<{id:string;displayName:string}>}>;
const view=(state:State):BilibiliView=>({provider:'bilibili',state});
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const migration=new URL('../../../../../../db/migrations/019_bilibili_oauth_protocol.sql',import.meta.url),version='019_bilibili_oauth_protocol';
const LEASE=60,REFRESH_AHEAD_MS=10*60*1000;
type FlowRow={id:string;claim_id:string|null};
type ConnRow={id:string;revision:number;configuration_hash:string;state:'active'|'refreshing'|'uncertain'|'reconnect_required';envelope:CredentialEnvelope;observed_at:Date};
export class BilibiliStoreError extends Error{constructor(readonly code:'unavailable'|'busy'|'state_invalid'|'stale_claim'|'connection_blocked'){super(code);}}

/** Independent durable PostgreSQL store for Bilibili Open Platform OAuth, fenced refresh and local disconnect. */
export class BilibiliOAuthStore{
 constructor(private readonly pool:Pool,private readonly vault:BilibiliCredentialVault,private readonly client:BilibiliOAuthClient){pool.on('error',()=>{});}
 registeredRedirectUri(){return this.client.registeredRedirectUri();}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient|undefined,discard=false;
  try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await work(c);await c.query('COMMIT');return result;}
  catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof AuthError||e instanceof BilibiliStoreError)throw e;throw new BilibiliStoreError('unavailable');}
  finally{c?.release(discard);}
 }
 async migrate(){
  const sql=readFileSync(migration,'utf8'),checksum=hash(sql);
  await this.tx(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);
   const old=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);
   if(old.rowCount){if(old.rows[0].checksum!==checksum)throw new BilibiliStoreError('unavailable');return;}
   await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);
  });
 }
 private rawSession(token:unknown){if(!validToken(token))throw new AuthError('AUTH_REQUIRED');return hash(token);}
 private async scope(c:PoolClient,who:Identity,sessionHash:string|null){
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['socialpublish:provider:bilibili',who.workspaceId])]);
  if(sessionHash!==null){const r=await c.query('SELECT 1 FROM sp_demo_sessions WHERE token_hash=$1 AND user_id=$2 AND workspace_id=$3 AND expires_at>clock_timestamp() FOR SHARE',[sessionHash,who.userId,who.workspaceId]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');}
 }
 private async sweep(c:PoolClient,w:string){
  const lost=await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1 AND claim_id IS NOT NULL AND lease_until<=clock_timestamp() RETURNING claim_id',[w]);
  if(lost.rowCount)await c.query("UPDATE sp_provider_bilibili_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1",[w]);
  await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1 AND claim_id IS NULL AND expires_at<=clock_timestamp()',[w]);
  await c.query("UPDATE sp_provider_bilibili_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND state='refreshing' AND lease_until<=clock_timestamp()",[w]);
 }
 private binding(w:string,id:string,revision:number,fp:string):BilibiliVaultBinding{return {workspaceId:w,id,revision,purpose:'bilibili_connection',configurationFingerprint:fp};}
 private async flow(c:PoolClient,w:string){return (await c.query<FlowRow>('SELECT id,claim_id FROM sp_provider_bilibili_flows WHERE workspace_id=$1',[w])).rows[0];}
 private async row(c:PoolClient,w:string){return (await c.query<ConnRow>('SELECT id,revision,configuration_hash,state,envelope,clock_timestamp() AS observed_at FROM sp_provider_bilibili_connections WHERE workspace_id=$1',[w])).rows[0];}
 private async status(c:PoolClient,w:string):Promise<BilibiliView>{
  if(await this.flow(c,w))return view('authorizing');
  const row=await this.row(c,w);if(!row)return view('disconnected');
  if(row.state==='active'){
   const fp=this.client.configurationFingerprint();
   if(row.configuration_hash!==fp)return view('reconnect_required');
   try{
    const cred=this.vault.open(this.binding(w,row.id,row.revision,fp),row.envelope,validateBilibiliCredential);
    return {...view('active'),account:{id:cred.openId,displayName:cred.accountName}};
   }catch{return view('reconnect_required');}
  }
  return view(row.state);
 }
 async inspect(who:Identity,token:unknown){const session=this.rawSession(token);return this.tx(async c=>{await this.scope(c,who,session);await this.sweep(c,who.workspaceId);return this.status(c,who.workspaceId);});}
 async begin(who:Identity,token:unknown){return this.start(who,token,null);}
 async beginBrowser(who:Identity,token:unknown){const ticket=randomBytes(32).toString('hex');return {...await this.start(who,token,hash(ticket)),ticket};}
 private async start(who:Identity,token:unknown,browserHash:string|null){
  const w=who.workspaceId,session=this.rawSession(token),state=randomBytes(32).toString('hex'),flowId=randomUUID(),fp=this.client.configurationFingerprint();
  const url=this.client.authorization(state).toString();
  const ok=await this.tx(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if((await this.flow(c,w))?.claim_id||(await this.row(c,w))?.state==='refreshing')return false;
   await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1',[w]);
   await c.query("INSERT INTO sp_provider_bilibili_flows(id,workspace_id,owner_id,state_hash,session_hash,configuration_hash,browser_return_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '5 minutes')",[flowId,w,who.userId,hash(state),session,fp,browserHash]);
   return true;
  });
  if(!ok)throw new BilibiliStoreError('busy');
  return {url};
 }
 async callback(who:Identity,token:unknown,query:string){return this.complete(who,this.rawSession(token),null,query);}
 async callbackBrowser(ticket:unknown,query:string){
  const fp=this.client.configurationFingerprint();if(!validToken(ticket))throw new BilibiliStoreError('state_invalid');
  const ticketHash=hash(ticket);
  const actor=await this.tx(async c=>(await c.query<Identity&{session_hash:string}>(`SELECT f.owner_id AS "userId",f.workspace_id AS "workspaceId",u.email,f.session_hash FROM sp_provider_bilibili_flows f JOIN sp_demo_sessions s ON s.token_hash=f.session_hash AND s.user_id=f.owner_id AND s.workspace_id=f.workspace_id JOIN sp_demo_users u ON u.id=f.owner_id WHERE f.browser_return_hash=$1 AND f.configuration_hash=$2 AND f.claim_id IS NULL AND f.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp()`,[ticketHash,fp])).rows[0]);
  if(!actor)throw new BilibiliStoreError('state_invalid');
  return this.complete(actor,actor.session_hash,ticketHash,query);
 }
 private async complete(who:Identity,session:string,browserHash:string|null,query:string):Promise<BilibiliView>{
  const fp=this.client.configurationFingerprint(),w=who.workspaceId,claim=randomUUID();let claimed=false;
  const consume=async(state:string):Promise<boolean>=>{
   const ok=await this.tx(async c=>{
    await this.scope(c,who,session);await this.sweep(c,w);
    if((await this.row(c,w))?.state==='refreshing')return false;
    const r=await c.query("UPDATE sp_provider_bilibili_flows SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND owner_id=$4 AND state_hash=$5 AND session_hash=$6 AND configuration_hash=$7 AND browser_return_hash IS NOT DISTINCT FROM $8 AND claim_id IS NULL AND expires_at>clock_timestamp() RETURNING id",[claim,LEASE,w,who.userId,hash(state),session,fp,browserHash]);
    return r.rowCount===1;
   });
   claimed=ok;return ok;
  };
  try{
   const result=await completeBilibiliCallback(query,consume,this.client);
   return await this.tx(async c=>{
    await this.scope(c,who,session);await this.sweep(c,w);
    const done=await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1 AND claim_id=$2 AND lease_until>clock_timestamp() RETURNING claim_id',[w,claim]);
    if(!done.rowCount)throw new BilibiliStoreError('stale_claim');
    if(result.outcome==='denied')return this.status(c,w);
    const id=randomUUID(),envelope=this.vault.seal(this.binding(w,id,1,fp),result.credential,validateBilibiliCredential);
    await c.query("INSERT INTO sp_provider_bilibili_connections(workspace_id,owner_id,id,revision,configuration_hash,state,envelope) VALUES($1,$2,$3,1,$4,'active',$5) ON CONFLICT(workspace_id) DO UPDATE SET id=excluded.id,revision=1,configuration_hash=excluded.configuration_hash,state='active',envelope=excluded.envelope,claim_id=NULL,lease_until=NULL",[w,who.userId,id,fp,JSON.stringify(envelope)]);
    return this.status(c,w);
   });
  }catch{
   if(claimed)await this.tx(async c=>{await this.scope(c,who,null);const r=await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1 AND claim_id=$2 RETURNING claim_id',[w,claim]);if(r.rowCount)await c.query("UPDATE sp_provider_bilibili_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1",[w]);}).catch(()=>{});
   throw new BilibiliStoreError(claimed?'connection_blocked':'state_invalid');
  }
 }
 async refresh(who:Identity,token:unknown):Promise<BilibiliView>{
  const w=who.workspaceId,session=this.rawSession(token),fp=this.client.configurationFingerprint(),claim=randomUUID();
  const pending=await this.tx<{row:ConnRow;credential:BilibiliCredential}|BilibiliView>(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if(await this.flow(c,w))return view('authorizing');
   const row=await this.row(c,w);if(!row||row.state!=='active')return view(row?.state??'disconnected');
   let cred:BilibiliCredential;
   try{
    if(row.configuration_hash!==fp||row.revision>=2147483647)throw new Error();
    cred=this.vault.open(this.binding(w,row.id,row.revision,fp),row.envelope,validateBilibiliCredential);
   }catch{await c.query("UPDATE sp_provider_bilibili_connections SET state='reconnect_required' WHERE workspace_id=$1",[w]);return view('reconnect_required');}
   if(cred.accessExpiresAt>row.observed_at.getTime()+REFRESH_AHEAD_MS)return {...view('active'),account:{id:cred.openId,displayName:cred.accountName}};
   await c.query("UPDATE sp_provider_bilibili_connections SET state='refreshing',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3",[claim,LEASE,w]);
   return {row,credential:cred};
  });
  if('state' in pending)return pending;
  try{
   const next=await this.client.refresh(pending.credential);
   if(next.openId!==pending.credential.openId)throw new BilibiliStoreError('connection_blocked');
   const revision=pending.row.revision+1,envelope=this.vault.seal(this.binding(w,pending.row.id,revision,fp),next,validateBilibiliCredential);
   return await this.tx(async c=>{
    await this.scope(c,who,session);
    const r=await c.query("UPDATE sp_provider_bilibili_connections SET state='active',claim_id=NULL,lease_until=NULL,revision=$1,envelope=$2 WHERE workspace_id=$3 AND id=$4 AND revision=$5 AND claim_id=$6 AND state='refreshing' AND lease_until>clock_timestamp()",[revision,JSON.stringify(envelope),w,pending.row.id,pending.row.revision,claim]);
    if(!r.rowCount)throw new BilibiliStoreError('stale_claim');
    return {...view('active'),account:{id:next.openId,displayName:next.accountName}};
   });
  }catch(e){
   const blocked=e instanceof BilibiliOAuthError&&e.code==='reconnect_required'?'reconnect_required':'uncertain';
   await this.tx(async c=>{await this.scope(c,who,null);await c.query("UPDATE sp_provider_bilibili_connections SET state=$1,claim_id=NULL,lease_until=NULL WHERE workspace_id=$2 AND id=$3 AND revision=$4 AND claim_id=$5 AND state='refreshing'",[blocked,w,pending.row.id,pending.row.revision,claim]);}).catch(()=>{});
   throw new BilibiliStoreError('connection_blocked');
  }
 }
 /** Removes local encrypted Bilibili tokens. Bilibili Open Platform has no separate public revoke endpoint. */
 async disconnectLocal(who:Identity,token:unknown):Promise<BilibiliView>{
  const w=who.workspaceId,session=this.rawSession(token);
  return this.tx(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if((await this.flow(c,w))?.claim_id||(await this.row(c,w))?.state==='refreshing')throw new BilibiliStoreError('busy');
   await c.query('DELETE FROM sp_provider_bilibili_flows WHERE workspace_id=$1',[w]);
   await c.query('DELETE FROM sp_provider_bilibili_connections WHERE workspace_id=$1',[w]);
   return view('disconnected');
  });
 }
 async deliveryCredential(who:Pick<Identity,'userId'|'workspaceId'>,expected?:{id:string;revision:number},session?:string){
  return this.tx(async c=>{
   const identity={...who,email:''};await this.scope(c,identity,session===undefined?null:this.rawSession(session));await this.sweep(c,who.workspaceId);
   if(await this.flow(c,who.workspaceId))throw new BilibiliStoreError('connection_blocked');
   const row=await this.row(c,who.workspaceId),owner=await c.query('SELECT 1 FROM sp_provider_bilibili_connections WHERE workspace_id=$1 AND owner_id=$2',[who.workspaceId,who.userId]),fp=this.client.configurationFingerprint();
   if(!owner.rowCount||!row||row.state!=='active'||row.configuration_hash!==fp||(expected&&(row.id!==expected.id||row.revision!==expected.revision)))throw new BilibiliStoreError('connection_blocked');
   const credential=this.vault.open(this.binding(who.workspaceId,row.id,row.revision,fp),row.envelope,validateBilibiliCredential);
   if(credential.accessExpiresAt<=row.observed_at.getTime()+30_000)throw new BilibiliStoreError('connection_blocked');
   return {id:row.id,revision:row.revision,credential};
  });
 }
 async deliveryView(who:Identity,session:string){const r=await this.deliveryCredential(who,undefined,session);return {provider:'bilibili' as const,id:r.id,revision:r.revision,account:r.credential.accountName};}
 async close(){await this.pool.end();}
}
export async function openBilibiliOAuthStore(config:PoolConfig,vault:BilibiliCredentialVault,client:BilibiliOAuthClient){const store=new BilibiliOAuthStore(new Pool({...config,max:4}),vault,client);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
