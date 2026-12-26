import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {AuthError,validToken,type Identity} from './auth-store.ts';
import type {CredentialEnvelope} from './provider-credential-vault.ts';
import {YouTubeCredentialVault,type YouTubeVaultBinding,type YouTubeVaultPurpose} from './youtube-credential-vault.ts';
import {YouTubeOAuthClient,YouTubeOAuthError,completeYouTubeCallback,generatePkceVerifier,validateYouTubeCredential,type YouTubeCredential} from './youtube-oauth-client.ts';

type State='disconnected'|'authorizing'|'active'|'refreshing'|'revoking'|'uncertain'|'reconnect_required';
export type YouTubeView=Readonly<{provider:'youtube';state:State;account?:Readonly<{id:string;displayName:string}>}>;
const view=(state:State):YouTubeView=>({provider:'youtube',state});
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const migration=new URL('../../../../../../db/migrations/015_youtube_oauth_protocol.sql',import.meta.url),version='015_youtube_oauth_protocol';
const LEASE=60,REFRESH_AHEAD_MS=10*60*1000;
type FlowRow={id:string;claim_id:string|null;pkce_envelope:CredentialEnvelope};
type ConnRow={id:string;revision:number;configuration_hash:string;state:'active'|'refreshing'|'revoking'|'uncertain'|'reconnect_required';envelope:CredentialEnvelope;observed_at:Date};
export class YouTubeStoreError extends Error{constructor(readonly code:'unavailable'|'busy'|'state_invalid'|'stale_claim'|'connection_blocked'){super(code);}}
function validatePkce(v:unknown):{verifier:string}{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==1)throw new Error('invalid');
 const verifier=(v as {verifier?:unknown}).verifier;
 if(typeof verifier!=='string'||!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))throw new Error('invalid');
 return {verifier};
}
/** Independent durable PostgreSQL store for YouTube OAuth + PKCE, fenced refresh and revocation. */
export class YouTubeOAuthStore{
 constructor(private readonly pool:Pool,private readonly vault:YouTubeCredentialVault,private readonly client:YouTubeOAuthClient){pool.on('error',()=>{});}
 registeredRedirectUri(){return this.client.registeredRedirectUri();}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient|undefined,discard=false;
  try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await work(c);await c.query('COMMIT');return result;}
  catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof AuthError||e instanceof YouTubeStoreError)throw e;throw new YouTubeStoreError('unavailable');}
  finally{c?.release(discard);}
 }
 async migrate(){
  const sql=readFileSync(migration,'utf8'),checksum=hash(sql);
  await this.tx(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);
   const old=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);
   if(old.rowCount){if(old.rows[0].checksum!==checksum)throw new YouTubeStoreError('unavailable');return;}
   await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);
  });
 }
 private rawSession(token:unknown){if(!validToken(token))throw new AuthError('AUTH_REQUIRED');return hash(token);}
 private async scope(c:PoolClient,who:Identity,sessionHash:string|null){
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['socialpublish:provider:youtube',who.workspaceId])]);
  if(sessionHash!==null){const r=await c.query('SELECT 1 FROM sp_demo_sessions WHERE token_hash=$1 AND user_id=$2 AND workspace_id=$3 AND expires_at>clock_timestamp() FOR SHARE',[sessionHash,who.userId,who.workspaceId]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');}
 }
 private async sweep(c:PoolClient,w:string){
  const lost=await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1 AND claim_id IS NOT NULL AND lease_until<=clock_timestamp() RETURNING claim_id',[w]);
  if(lost.rowCount)await c.query("UPDATE sp_provider_youtube_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1",[w]);
  await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1 AND claim_id IS NULL AND expires_at<=clock_timestamp()',[w]);
  await c.query("UPDATE sp_provider_youtube_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND state IN ('refreshing','revoking') AND lease_until<=clock_timestamp()",[w]);
 }
 private binding(w:string,id:string,revision:number,purpose:YouTubeVaultPurpose,fp:string):YouTubeVaultBinding{return {workspaceId:w,id,revision,purpose,configurationFingerprint:fp};}
 private async flow(c:PoolClient,w:string){return (await c.query<FlowRow>('SELECT id,claim_id,pkce_envelope FROM sp_provider_youtube_flows WHERE workspace_id=$1',[w])).rows[0];}
 private async row(c:PoolClient,w:string){return (await c.query<ConnRow>('SELECT id,revision,configuration_hash,state,envelope,clock_timestamp() AS observed_at FROM sp_provider_youtube_connections WHERE workspace_id=$1',[w])).rows[0];}
 private async status(c:PoolClient,w:string):Promise<YouTubeView>{
  if(await this.flow(c,w))return view('authorizing');
  const row=await this.row(c,w);if(!row)return view('disconnected');
  if(row.state==='active'){
   const fp=this.client.configurationFingerprint();
   if(row.configuration_hash!==fp)return view('reconnect_required');
   try{
    const cred=this.vault.open(this.binding(w,row.id,row.revision,'youtube_connection',fp),row.envelope,validateYouTubeCredential);
    return {...view('active'),account:{id:cred.channelId,displayName:cred.channelTitle}};
   }catch{return view('reconnect_required');}
  }
  return view(row.state);
 }
 async inspect(who:Identity,token:unknown){const session=this.rawSession(token);return this.tx(async c=>{await this.scope(c,who,session);await this.sweep(c,who.workspaceId);return this.status(c,who.workspaceId);});}
 async begin(who:Identity,token:unknown){return this.start(who,token,null);}
 async beginBrowser(who:Identity,token:unknown){const ticket=randomBytes(32).toString('hex');return {...await this.start(who,token,hash(ticket)),ticket};}
 private async start(who:Identity,token:unknown,browserHash:string|null){
  const w=who.workspaceId,session=this.rawSession(token),state=randomBytes(32).toString('hex'),verifier=generatePkceVerifier(),flowId=randomUUID(),fp=this.client.configurationFingerprint();
  const url=this.client.authorization(state,verifier).toString();
  const pkceEnvelope=this.vault.seal(this.binding(w,flowId,1,'youtube_flow_pkce',fp),{verifier},validatePkce);
  const ok=await this.tx(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if((await this.flow(c,w))?.claim_id||['refreshing','revoking'].includes((await this.row(c,w))?.state??''))return false;
   await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1',[w]);
   await c.query("INSERT INTO sp_provider_youtube_flows(id,workspace_id,owner_id,state_hash,session_hash,configuration_hash,browser_return_hash,pkce_envelope,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+interval '5 minutes')",[flowId,w,who.userId,hash(state),session,fp,browserHash,JSON.stringify(pkceEnvelope)]);
   return true;
  });
  if(!ok)throw new YouTubeStoreError('busy');
  return {url};
 }
 async callback(who:Identity,token:unknown,query:string){return this.complete(who,this.rawSession(token),null,query);}
 async callbackBrowser(ticket:unknown,query:string){
  const fp=this.client.configurationFingerprint();if(!validToken(ticket))throw new YouTubeStoreError('state_invalid');
  const ticketHash=hash(ticket);
  const actor=await this.tx(async c=>(await c.query<Identity&{session_hash:string}>(`SELECT f.owner_id AS "userId",f.workspace_id AS "workspaceId",u.email,f.session_hash FROM sp_provider_youtube_flows f JOIN sp_demo_sessions s ON s.token_hash=f.session_hash AND s.user_id=f.owner_id AND s.workspace_id=f.workspace_id JOIN sp_demo_users u ON u.id=f.owner_id WHERE f.browser_return_hash=$1 AND f.configuration_hash=$2 AND f.claim_id IS NULL AND f.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp()`,[ticketHash,fp])).rows[0]);
  if(!actor)throw new YouTubeStoreError('state_invalid');
  return this.complete(actor,actor.session_hash,ticketHash,query);
 }
 private async complete(who:Identity,session:string,browserHash:string|null,query:string):Promise<YouTubeView>{
  const fp=this.client.configurationFingerprint(),w=who.workspaceId,claim=randomUUID();let claimed=false;
  const consume=async(state:string):Promise<string|null>=>{
   const verifier=await this.tx(async c=>{
    await this.scope(c,who,session);await this.sweep(c,w);
    if(['refreshing','revoking'].includes((await this.row(c,w))?.state??''))return null;
    const r=await c.query<{id:string;pkce_envelope:CredentialEnvelope}>("UPDATE sp_provider_youtube_flows SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND owner_id=$4 AND state_hash=$5 AND session_hash=$6 AND configuration_hash=$7 AND browser_return_hash IS NOT DISTINCT FROM $8 AND claim_id IS NULL AND expires_at>clock_timestamp() RETURNING id,pkce_envelope",[claim,LEASE,w,who.userId,hash(state),session,fp,browserHash]);
    if(!r.rowCount)return null;
    return this.vault.open(this.binding(w,r.rows[0].id,1,'youtube_flow_pkce',fp),r.rows[0].pkce_envelope,validatePkce).verifier;
   });
   claimed=verifier!==null;return verifier;
  };
  try{
   const result=await completeYouTubeCallback(query,consume,this.client);
   return await this.tx(async c=>{
    await this.scope(c,who,session);await this.sweep(c,w);
    const done=await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1 AND claim_id=$2 AND lease_until>clock_timestamp() RETURNING claim_id',[w,claim]);
    if(!done.rowCount)throw new YouTubeStoreError('stale_claim');
    if(result.outcome==='denied')return this.status(c,w);
    const id=randomUUID(),envelope=this.vault.seal(this.binding(w,id,1,'youtube_connection',fp),result.credential,validateYouTubeCredential);
    await c.query("INSERT INTO sp_provider_youtube_connections(workspace_id,owner_id,id,revision,configuration_hash,state,envelope) VALUES($1,$2,$3,1,$4,'active',$5) ON CONFLICT(workspace_id) DO UPDATE SET id=excluded.id,revision=1,configuration_hash=excluded.configuration_hash,state='active',envelope=excluded.envelope,claim_id=NULL,lease_until=NULL",[w,who.userId,id,fp,JSON.stringify(envelope)]);
    return this.status(c,w);
   });
  }catch{
   if(claimed)await this.tx(async c=>{await this.scope(c,who,null);const r=await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1 AND claim_id=$2 RETURNING claim_id',[w,claim]);if(r.rowCount)await c.query("UPDATE sp_provider_youtube_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1",[w]);}).catch(()=>{});
   throw new YouTubeStoreError(claimed?'connection_blocked':'state_invalid');
  }
 }
 async refresh(who:Identity,token:unknown):Promise<YouTubeView>{
  const w=who.workspaceId,session=this.rawSession(token),fp=this.client.configurationFingerprint(),claim=randomUUID();
  const pending=await this.tx<{row:ConnRow;credential:YouTubeCredential}|YouTubeView>(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if(await this.flow(c,w))return view('authorizing');
   const row=await this.row(c,w);if(!row||row.state!=='active')return view(row?.state??'disconnected');
   let cred:YouTubeCredential;
   try{
    if(row.configuration_hash!==fp||row.revision>=2147483647)throw new Error();
    cred=this.vault.open(this.binding(w,row.id,row.revision,'youtube_connection',fp),row.envelope,validateYouTubeCredential);
   }catch{await c.query("UPDATE sp_provider_youtube_connections SET state='reconnect_required' WHERE workspace_id=$1",[w]);return view('reconnect_required');}
   if(cred.accessExpiresAt>row.observed_at.getTime()+REFRESH_AHEAD_MS)return {...view('active'),account:{id:cred.channelId,displayName:cred.channelTitle}};
   await c.query("UPDATE sp_provider_youtube_connections SET state='refreshing',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3",[claim,LEASE,w]);
   return {row,credential:cred};
  });
  if('state' in pending)return pending;
  try{
   const next=await this.client.refresh(pending.credential);
   if(next.channelId!==pending.credential.channelId)throw new YouTubeStoreError('connection_blocked');
   const revision=pending.row.revision+1,envelope=this.vault.seal(this.binding(w,pending.row.id,revision,'youtube_connection',fp),next,validateYouTubeCredential);
   return await this.tx(async c=>{
    await this.scope(c,who,session);
    const r=await c.query("UPDATE sp_provider_youtube_connections SET state='active',claim_id=NULL,lease_until=NULL,revision=$1,envelope=$2 WHERE workspace_id=$3 AND id=$4 AND revision=$5 AND claim_id=$6 AND state='refreshing' AND lease_until>clock_timestamp()",[revision,JSON.stringify(envelope),w,pending.row.id,pending.row.revision,claim]);
    if(!r.rowCount)throw new YouTubeStoreError('stale_claim');
    return {...view('active'),account:{id:next.channelId,displayName:next.channelTitle}};
   });
  }catch(e){
   const blocked=e instanceof YouTubeOAuthError&&e.code==='reconnect_required'?'reconnect_required':'uncertain';
   await this.tx(async c=>{await this.scope(c,who,null);await c.query("UPDATE sp_provider_youtube_connections SET state=$1,claim_id=NULL,lease_until=NULL WHERE workspace_id=$2 AND id=$3 AND revision=$4 AND claim_id=$5 AND state='refreshing'",[blocked,w,pending.row.id,pending.row.revision,claim]);}).catch(()=>{});
   throw new YouTubeStoreError('connection_blocked');
  }
 }
 async revoke(who:Identity,token:unknown):Promise<YouTubeView>{
  const w=who.workspaceId,session=this.rawSession(token),fp=this.client.configurationFingerprint(),claim=randomUUID();
  const pending=await this.tx<{row:ConnRow;credential:YouTubeCredential}|YouTubeView>(async c=>{
   await this.scope(c,who,session);await this.sweep(c,w);
   if((await this.flow(c,w))?.claim_id)throw new YouTubeStoreError('busy');
   await c.query('DELETE FROM sp_provider_youtube_flows WHERE workspace_id=$1',[w]);
   const row=await this.row(c,w);if(!row)return view('disconnected');
   if(['refreshing','revoking'].includes(row.state))throw new YouTubeStoreError('busy');
   let cred:YouTubeCredential;
   try{cred=this.vault.open(this.binding(w,row.id,row.revision,'youtube_connection',row.configuration_hash),row.envelope,validateYouTubeCredential);}
   catch{await c.query('DELETE FROM sp_provider_youtube_connections WHERE workspace_id=$1',[w]);return view('disconnected');}
   await c.query("UPDATE sp_provider_youtube_connections SET state='revoking',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3",[claim,LEASE,w]);
   return {row,credential:cred};
  });
  if('state' in pending)return pending;
  try{
   await this.client.revoke(pending.credential);
   return await this.tx(async c=>{
    await this.scope(c,who,session);
    const r=await c.query("DELETE FROM sp_provider_youtube_connections WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND claim_id=$4 AND state='revoking' AND lease_until>clock_timestamp()",[w,pending.row.id,pending.row.revision,claim]);
    if(!r.rowCount)throw new YouTubeStoreError('stale_claim');
    return view('disconnected');
   });
  }catch{
   await this.tx(async c=>{await this.scope(c,who,null);await c.query("UPDATE sp_provider_youtube_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND claim_id=$4 AND state='revoking'",[w,pending.row.id,pending.row.revision,claim]);}).catch(()=>{});
   throw new YouTubeStoreError('connection_blocked');
  }
 }
 async deliveryCredential(who:Pick<Identity,'userId'|'workspaceId'>,expected?:{id:string;revision:number},session?:string){
  return this.tx(async c=>{
   const identity={...who,email:''};await this.scope(c,identity,session===undefined?null:this.rawSession(session));await this.sweep(c,who.workspaceId);
   if(await this.flow(c,who.workspaceId))throw new YouTubeStoreError('connection_blocked');
   const row=await this.row(c,who.workspaceId),owner=await c.query('SELECT 1 FROM sp_provider_youtube_connections WHERE workspace_id=$1 AND owner_id=$2',[who.workspaceId,who.userId]),fp=this.client.configurationFingerprint();
   if(!owner.rowCount||!row||row.state!=='active'||row.configuration_hash!==fp||expected&&(row.id!==expected.id||row.revision!==expected.revision))throw new YouTubeStoreError('connection_blocked');
   const credential=this.vault.open(this.binding(who.workspaceId,row.id,row.revision,'youtube_connection',fp),row.envelope,validateYouTubeCredential);
   if(credential.accessExpiresAt<=row.observed_at.getTime()+30_000)throw new YouTubeStoreError('connection_blocked');
   return {id:row.id,revision:row.revision,credential};
  });
 }
 async deliveryView(who:Identity,session:string){const r=await this.deliveryCredential(who,undefined,session);return {provider:'youtube' as const,id:r.id,revision:r.revision,account:r.credential.channelTitle};}
 async close(){await this.pool.end();}
}
export async function openYouTubeOAuthStore(config:PoolConfig,vault:YouTubeCredentialVault,client:YouTubeOAuthClient){const store=new YouTubeOAuthStore(new Pool({...config,max:4}),vault,client);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
