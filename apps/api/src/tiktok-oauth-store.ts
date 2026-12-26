import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {AuthError,validToken,type Identity} from './auth-store.ts';
import {ProviderCredentialVault,type CredentialEnvelope} from './provider-credential-vault.ts';
import {tiktokDeadline,TT_REFRESH_AHEAD_MS,RENEWAL_DEFER_MS,hasOpenDelivery,type RenewalResult,type RenewalCandidate} from './oauth-renewal.ts';
import {completeTikTokCallback,TikTokOAuthClient,TikTokOAuthError,type TikTokCredential} from './tiktok-oauth-client.ts';

const migrations=[['005_tiktok_oauth_protocol',new URL('../../../../../../db/migrations/005_tiktok_oauth_protocol.sql',import.meta.url)],['006_tiktok_browser_return',new URL('../../../../../../db/migrations/006_tiktok_browser_return.sql',import.meta.url)],['010_tiktok_renewal',new URL('../../../../../../db/migrations/010_tiktok_renewal.sql',import.meta.url)]] as const;
const hash=(v:string)=>createHash('sha256').update(v,'utf8').digest('hex');
const LEASE_SECONDS=30;
type State='disconnected'|'active'|'refreshing'|'revoking'|'uncertain'|'reconnect_required'|'authorizing';
type View=Readonly<{provider:'tiktok';state:State}>;
const view=(state:State):View=>({provider:'tiktok',state});
type Row={id:string;owner_id:string;renewal_due_at:Date;revision:number;configuration_hash:string;state:'active'|'refreshing'|'revoking'|'uncertain'|'reconnect_required';envelope:CredentialEnvelope;observed_at:Date};
type Claims={id:string;revision:number;claim:string;credential:TikTokCredential};
export class DurableOAuthError extends Error{constructor(readonly code:'busy'|'unavailable'|'stale_claim'){super(code);}}
/** Server-side only. No route/worker is wired, and callers must provide the genuine authenticated server session. */
export class TikTokOAuthStore{
 readonly #configurationHash:string;
 constructor(private readonly pool:Pool,private readonly vault:ProviderCredentialVault,private readonly client:TikTokOAuthClient){
  this.#configurationHash=client.configurationFingerprint();pool.on('error',()=>{});
 }
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient|undefined,discard=false;
  try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await work(c);await c.query('COMMIT');return result;}
  catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof AuthError||e instanceof DurableOAuthError||e instanceof TikTokOAuthError)throw e;throw new DurableOAuthError('unavailable');}finally{c?.release(discard);}
 }
 registeredRedirectUri(){return this.client.registeredRedirectUri();}
 async migrate(){await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);for(const [version,url] of migrations){const sql=readFileSync(url,'utf8'),checksum=hash(sql);const old=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);if(old.rowCount){if(old.rows[0].checksum!==checksum)throw new DurableOAuthError('unavailable');continue;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);}});}
 private async sessionScope(c:PoolClient,who:Identity,sessionHash:string|null){
  // Consistent lock order across processes; no provider I/O under this transaction.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['socialpublish:provider:tiktok',who.workspaceId])]);
  if(sessionHash!==null){const r=await c.query('SELECT 1 FROM sp_demo_sessions WHERE token_hash=$1 AND user_id=$2 AND workspace_id=$3 AND expires_at>clock_timestamp() FOR SHARE',[sessionHash,who.userId,who.workspaceId]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');}
 }
 private async scope(c:PoolClient,who:Identity,token?:unknown,requireSession=true){if(requireSession&&!validToken(token))throw new AuthError('AUTH_REQUIRED');await this.sessionScope(c,who,requireSession?hash(token as string):null);}
 private async sweep(c:PoolClient,w:string){
  // An expired in-flight exchange may have rotated an existing grant; never resume that old credential.
  const lost=await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1 AND claim_id IS NOT NULL AND lease_until<=clock_timestamp() RETURNING claim_id',[w]);
  if(lost.rowCount)await c.query("UPDATE sp_provider_tiktok_connections SET state='uncertain',claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE workspace_id=$1",[w]);
  await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1 AND claim_id IS NULL AND expires_at<=clock_timestamp()',[w]);
  await c.query("UPDATE sp_provider_tiktok_connections SET state='uncertain',claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE workspace_id=$1 AND state IN ('refreshing','revoking') AND lease_until<=clock_timestamp()",[w]);
 }
 private async row(c:PoolClient,w:string):Promise<Row|undefined>{return (await c.query<Row>('SELECT id,owner_id,revision,configuration_hash,state,envelope,renewal_due_at,clock_timestamp() AS observed_at FROM sp_provider_tiktok_connections WHERE workspace_id=$1',[w])).rows[0];}
 private async flow(c:PoolClient,w:string){return (await c.query<{claim_id:string|null}>('SELECT claim_id FROM sp_provider_tiktok_flows WHERE workspace_id=$1',[w])).rows[0];}
 private async status(c:PoolClient,w:string):Promise<View>{if(await this.flow(c,w))return view('authorizing');const row=await this.row(c,w);if(!row)return view('disconnected');if(row.state==='active'){if(row.configuration_hash!==this.#configurationHash)return view('reconnect_required');try{const credential=this.vault.open({workspaceId:w,connectionId:row.id,revision:row.revision},row.envelope);if(credential.refreshExpiresAt<=row.observed_at.getTime())return view('reconnect_required');}catch{return view('reconnect_required');}}return view(row.state);}
 async inspect(who:Identity,token:unknown){return this.tx(async c=>{await this.scope(c,who,token);await this.sweep(c,who.workspaceId);return this.status(c,who.workspaceId);});}
 async begin(who:Identity,token:unknown){return this.start(who,token,null);}
 async beginBrowser(who:Identity,token:unknown){const ticket=randomBytes(32).toString('hex');const flow=await this.start(who,token,hash(ticket));return {...flow,ticket};}
 private async start(who:Identity,token:unknown,browserHash:string|null){
  const state=randomBytes(32).toString('hex'),url=this.client.authorization(state).toString();
  return this.tx(async c=>{await this.scope(c,who,token);const w=who.workspaceId;await this.sweep(c,w);
   if((await this.flow(c,w))?.claim_id||['refreshing','revoking'].includes((await this.row(c,w))?.state??''))return null;
   await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1',[w]);
   await c.query("INSERT INTO sp_provider_tiktok_flows(workspace_id,owner_id,state_hash,session_hash,configuration_hash,expires_at,browser_return_hash) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '5 minutes',$6)",[w,who.userId,hash(state),hash(token as string),this.#configurationHash,browserHash]);
   return {url};
  }).then(result=>{if(!result)throw new DurableOAuthError('busy');return result;});
 }
 async callback(who:Identity,token:unknown,query:string):Promise<View>{
  if(!validToken(token))throw new TikTokOAuthError('state_invalid');return this.complete(who,hash(token),null,query);
 }
 /** Ticket identifies the initiating session without exposing its raw token on cross-site return. */
 async callbackBrowser(ticket:unknown,query:string):Promise<View>{
  if(!validToken(ticket))throw new TikTokOAuthError('state_invalid');const ticketHash=hash(ticket);
  const flow=await this.tx(async c=>{const result=await c.query<Identity&{session_hash:string}>(`SELECT f.owner_id AS "userId",f.workspace_id AS "workspaceId",u.email,f.session_hash FROM sp_provider_tiktok_flows f
   JOIN sp_demo_sessions s ON s.token_hash=f.session_hash AND s.user_id=f.owner_id AND s.workspace_id=f.workspace_id
   JOIN sp_demo_users u ON u.id=f.owner_id
   WHERE f.browser_return_hash=$1 AND f.configuration_hash=$2 AND f.claim_id IS NULL AND f.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp()`,[ticketHash,this.#configurationHash]);return result.rows[0];});
  if(!flow)throw new TikTokOAuthError('state_invalid');return this.complete(flow,flow.session_hash,ticketHash,query);
 }
 private async complete(who:Identity,sessionHash:string,browserHash:string|null,query:string):Promise<View>{
  const w=who.workspaceId,claim=randomUUID();let claimed=false;
  try{
   const result=await completeTikTokCallback(query,async state=>{
    const won=await this.tx(async c=>{await this.sessionScope(c,who,sessionHash);await this.sweep(c,w);
     if(['refreshing','revoking'].includes((await this.row(c,w))?.state??''))return false;
     const r=await c.query("UPDATE sp_provider_tiktok_flows SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND owner_id=$4 AND state_hash=$5 AND session_hash=$6 AND configuration_hash=$7 AND browser_return_hash IS NOT DISTINCT FROM $8 AND claim_id IS NULL AND expires_at>clock_timestamp()",[claim,LEASE_SECONDS,w,who.userId,hash(state),sessionHash,this.#configurationHash,browserHash]);return r.rowCount===1;
    });claimed=won;return won;
   },this.client);
   return await this.tx(async c=>{await this.sessionScope(c,who,sessionHash);await this.sweep(c,w);
    const removed=await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1 AND owner_id=$2 AND claim_id=$3 AND lease_until>clock_timestamp() RETURNING claim_id',[w,who.userId,claim]);if(!removed.rowCount)throw new DurableOAuthError('stale_claim');
    if(result.outcome==='denied')return this.status(c,w);
    const id=randomUUID(),revision=1,envelope=this.vault.seal({workspaceId:w,connectionId:id,revision},result.credential);
    await c.query("INSERT INTO sp_provider_tiktok_connections(workspace_id,owner_id,id,revision,state,envelope,configuration_hash) VALUES($1,$2,$3,$4,'active',$5,$6) ON CONFLICT(workspace_id) DO UPDATE SET id=excluded.id,revision=excluded.revision,configuration_hash=excluded.configuration_hash,state='active',envelope=excluded.envelope,claim_id=NULL,lease_until=NULL,renewal_due_at=clock_timestamp(),updated_at=clock_timestamp()",[w,who.userId,id,revision,JSON.stringify(envelope),this.#configurationHash]);return view('active');
   });
  }catch(e){if(claimed)await this.tx(async c=>{await this.scope(c,who,undefined,false);const removed=await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1 AND owner_id=$2 AND claim_id=$3 RETURNING claim_id',[w,who.userId,claim]);if(removed.rowCount)await c.query("UPDATE sp_provider_tiktok_connections SET state='uncertain',claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE workspace_id=$1",[w]);}).catch(()=>{});throw e;}
 }
 async refreshIfDue(who:Identity,token:unknown):Promise<View>{
  if(!validToken(token))throw new AuthError('AUTH_REQUIRED');return this.refreshInternal(who,hash(token as string));
 }
 private async nextCheck(c:PoolClient,w:string,due:Date){await c.query("UPDATE sp_provider_tiktok_connections SET renewal_due_at=$1 WHERE workspace_id=$2 AND state='active'",[due,w]);}
 private async refreshInternal(who:Identity,sessionHash:string|null,candidate?:RenewalCandidate):Promise<View>{
  const w=who.workspaceId,claim=randomUUID();
  const acquired=await this.tx<Claims|View>(async c=>{
   await this.sessionScope(c,who,sessionHash);await this.sweep(c,w);const row=await this.row(c,w);
   if(!candidate&&await this.flow(c,w))return view('authorizing');
   if(!row||row.owner_id!==who.userId||candidate&&(row.id!==candidate.id||row.revision!==candidate.revision)||row.state!=='active')return view(row?.state??'disconnected');
   const now=row.observed_at.getTime();if(candidate&&row.renewal_due_at.getTime()>now)return view('active');
   if(await this.flow(c,w)){if(candidate)await this.nextCheck(c,w,new Date(now+RENEWAL_DEFER_MS));return view('authorizing');}
   let credential:TikTokCredential;try{credential=this.vault.open({workspaceId:w,connectionId:row.id,revision:row.revision},row.envelope);if(row.configuration_hash!==this.#configurationHash||credential.refreshExpiresAt<=now||row.revision>=2147483647)throw new Error();}catch{await c.query("UPDATE sp_provider_tiktok_connections SET state='reconnect_required',updated_at=clock_timestamp() WHERE workspace_id=$1",[w]);return view('reconnect_required');}
   const deadline=Math.min(credential.accessExpiresAt,credential.refreshExpiresAt);
   if(deadline>now+TT_REFRESH_AHEAD_MS){await this.nextCheck(c,w,tiktokDeadline(credential,now));return view('active');}
   if(candidate&&deadline>now+2*RENEWAL_DEFER_MS&&await hasOpenDelivery(c,w,'tiktok',row.id,row.revision)){await this.nextCheck(c,w,new Date(now+RENEWAL_DEFER_MS));return view('active');}
   await c.query("UPDATE sp_provider_tiktok_connections SET state='refreshing',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2),updated_at=clock_timestamp() WHERE workspace_id=$3",[claim,LEASE_SECONDS,w]);return {id:row.id,revision:row.revision,claim,credential};
  });if('state' in acquired)return acquired;
  const binding={workspaceId:w,connectionId:acquired.id,revision:acquired.revision+1};
  try{const next=await this.client.refresh(acquired.credential),envelope=this.vault.seal(binding,next);
   return await this.tx(async c=>{await this.sessionScope(c,who,sessionHash);const r=await c.query("UPDATE sp_provider_tiktok_connections SET revision=$1,envelope=$2,state='active',claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp(),renewal_due_at=$7 WHERE workspace_id=$3 AND id=$4 AND revision=$5 AND claim_id=$6 AND state='refreshing' AND lease_until>clock_timestamp()",[binding.revision,JSON.stringify(envelope),w,acquired.id,acquired.revision,claim,tiktokDeadline(next,Date.now())]);if(!r.rowCount)throw new DurableOAuthError('stale_claim');return view('active');});
  }catch(e){const blocked=e instanceof TikTokOAuthError&&['reconnect_required','missing_permissions','provider_rejected'].includes(e.code)?'reconnect_required':'uncertain';
   await this.tx(async c=>{await this.sessionScope(c,who,null);await c.query("UPDATE sp_provider_tiktok_connections SET state=$1,claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE workspace_id=$2 AND id=$3 AND revision=$4 AND claim_id=$5 AND state='refreshing'",[blocked,w,acquired.id,acquired.revision,claim]);}).catch(()=>{});
   throw e;
  }
 }
 async renewDue(limit:number,signal:AbortSignal):Promise<RenewalResult>{
  if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw new DurableOAuthError('unavailable');
  const list=await this.tx(async c=>(await c.query<RenewalCandidate>("SELECT workspace_id,owner_id,id,revision FROM sp_provider_tiktok_connections WHERE (state='active' AND renewal_due_at<=clock_timestamp()) OR (state IN ('refreshing','revoking') AND lease_until<=clock_timestamp()) ORDER BY least(renewal_due_at,coalesce(lease_until,renewal_due_at)),workspace_id LIMIT $1",[limit])).rows);
  const result:RenewalResult={checked:0,errors:0};
  for(const candidate of list){if(signal.aborted)break;result.checked++;
   try{await this.refreshInternal({userId:candidate.owner_id,workspaceId:candidate.workspace_id,email:''},null,candidate);}
   catch{result.errors++;break;}
  }return result;
 }
 /** Requires explicit unlink intent at the future server route. Never automatically retry a revocation. */
 async revoke(who:Identity,token:unknown):Promise<View>{
  const w=who.workspaceId,claim=randomUUID();
  const acquired=await this.tx<Claims|View>(async c=>{await this.scope(c,who,token);await this.sweep(c,w);
   const flow=await this.flow(c,w);if(flow?.claim_id)return view('authorizing');
   const row=await this.row(c,w);if(row&&['refreshing','revoking'].includes(row.state))return view(row.state);
   await c.query('DELETE FROM sp_provider_tiktok_flows WHERE workspace_id=$1',[w]);
   if(!row||row.state!=='active')return view(row?.state??'disconnected');
   let credential:TikTokCredential;try{if(row.configuration_hash!==this.#configurationHash)throw new Error();credential=this.vault.open({workspaceId:w,connectionId:row.id,revision:row.revision},row.envelope);}catch{await c.query("UPDATE sp_provider_tiktok_connections SET state='reconnect_required',updated_at=clock_timestamp() WHERE workspace_id=$1",[w]);return view('reconnect_required');}
   await c.query("UPDATE sp_provider_tiktok_connections SET state='revoking',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2),updated_at=clock_timestamp() WHERE workspace_id=$3",[claim,LEASE_SECONDS,w]);return {id:row.id,revision:row.revision,claim,credential};
  });if('state' in acquired)return acquired;
  try{await this.client.revoke(acquired.credential);
   return await this.tx(async c=>{await this.scope(c,who,token);const r=await c.query("DELETE FROM sp_provider_tiktok_connections WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND claim_id=$4 AND state='revoking' AND lease_until>clock_timestamp()",[w,acquired.id,acquired.revision,claim]);if(!r.rowCount)throw new DurableOAuthError('stale_claim');return view('disconnected');});
  }catch(e){await this.tx(async c=>{await this.scope(c,who,undefined,false);await c.query("UPDATE sp_provider_tiktok_connections SET state='uncertain',claim_id=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND claim_id=$4 AND state='revoking'",[w,acquired.id,acquired.revision,claim]);}).catch(()=>{});throw e;}
 }

 /** Worker access is limited to the exact workspace/owner/connection/revision approved in the job. */
 async deliveryCredential(who:Pick<Identity,'userId'|'workspaceId'>,expected?:{id:string;revision:number},session?:string){
  return this.tx(async c=>{const identity={...who,email:''};await this.scope(c,identity,session,session!==undefined);await this.sweep(c,who.workspaceId);
   if(await this.flow(c,who.workspaceId))throw new DurableOAuthError('unavailable');
   const row=await this.row(c,who.workspaceId);const owner=await c.query('SELECT 1 FROM sp_provider_tiktok_connections WHERE workspace_id=$1 AND owner_id=$2',[who.workspaceId,who.userId]);
   if(!owner.rowCount||!row||row.state!=='active'||row.configuration_hash!==this.#configurationHash||expected&&(row.id!==expected.id||row.revision!==expected.revision))throw new DurableOAuthError('unavailable');
   const credential=this.vault.open({workspaceId:who.workspaceId,connectionId:row.id,revision:row.revision},row.envelope);
   if(credential.accessExpiresAt<=row.observed_at.getTime()+30_000)throw new DurableOAuthError('unavailable');
   return {id:row.id,revision:row.revision,credential};
  });
 }
 async deliveryView(who:Identity,session:string){const r=await this.deliveryCredential(who,undefined,session);return {provider:'tiktok' as const,id:r.id,revision:r.revision,account:r.credential.openId};}
 async close(){await this.pool.end();}
}
export async function openTikTokOAuthStore(config:PoolConfig,vault:ProviderCredentialVault,client:TikTokOAuthClient){const store=new TikTokOAuthStore(new Pool({...config,max:4}),vault,client);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
