import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {AuthError,validToken,type Identity} from './auth-store.ts';
import {MetaCredentialVault,type MetaBinding,type MetaPurpose} from './meta-credential-vault.ts';
import type {CredentialEnvelope} from './provider-credential-vault.ts';
import {facebookDeadline,instagramDeadline,IG_REFRESH_AGE_MS,IG_REFRESH_AHEAD_MS,RENEWAL_DEFER_MS,hasOpenDelivery,type RenewalCandidate,type RenewalResult} from './oauth-renewal.ts';
import {InstagramOAuthClient,InstagramOAuthError,completeInstagramCallback,validateInstagramCredential,type InstagramCredential} from './instagram-oauth-client.ts';
import {FacebookOAuthClient,FacebookOAuthError,completeFacebookCallback,validateFacebookGrant,validateFacebookPageCredential,type FacebookGrant,type FacebookPageView} from './facebook-oauth-client.ts';

export type MetaProvider='instagram'|'facebook';
type State='disconnected'|'authorizing'|'selection_required'|'selecting'|'active'|'refreshing'|'uncertain'|'reconnect_required';
export type MetaView=Readonly<{provider:MetaProvider;state:State;account?:Readonly<{id:string;displayName?:string}>}>;
const view=(provider:MetaProvider,state:State):MetaView=>({provider,state});
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const migrations=[['007_meta_oauth_protocol',new URL('../../../../../../db/migrations/007_meta_oauth_protocol.sql',import.meta.url)],['010_meta_renewal',new URL('../../../../../../db/migrations/010_meta_renewal.sql',import.meta.url)]] as const;
const LEASE=75;
type Row={id:string;owner_id:string;renewal_due_at:Date;revision:number;configuration_identity:string;state:'active'|'refreshing'|'uncertain'|'reconnect_required';envelope:CredentialEnvelope;observed_at:Date};
type Selection={id:string;session_hash:string;configuration_identity:string;claim_id:string|null;envelope:CredentialEnvelope;expires_at:Date;observed_at:Date};
type Clients={instagram?:InstagramOAuthClient;facebook?:FacebookOAuthClient};
export class MetaStoreError extends Error{constructor(readonly code:'unavailable'|'busy'|'state_invalid'|'stale_claim'|'selection_invalid'|'connection_blocked'){super(code);}}
/** Isolated, opt-in provider store. Never constructed by the demo bootstrap. */
export class MetaOAuthStore{
 private readonly clients:Readonly<Clients>;
 constructor(private readonly pool:Pool,private readonly vault:MetaCredentialVault,clients:Clients){this.clients=Object.freeze({...clients});pool.on('error',()=>{});}
 private client(provider:MetaProvider){if(provider!=='instagram'&&provider!=='facebook')throw new MetaStoreError('unavailable');const c=this.clients[provider];if(!c)throw new MetaStoreError('unavailable');return c;}
 registeredRedirectUri(provider:MetaProvider){return this.client(provider).registeredRedirectUri();}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{let c:PoolClient|undefined,discard=false;try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await work(c);await c.query('COMMIT');return result;}catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof AuthError||e instanceof MetaStoreError)throw e;throw new MetaStoreError('unavailable');}finally{c?.release(discard);}}
 async migrate(){await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);for(const [version,url] of migrations){const sql=readFileSync(url,'utf8'),checksum=hash(sql);const old=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);if(old.rowCount){if(old.rows[0].checksum!==checksum)throw new MetaStoreError('unavailable');continue;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);}});}
 private rawSession(token:unknown){if(!validToken(token))throw new AuthError('AUTH_REQUIRED');return hash(token);}
 private async scope(c:PoolClient,who:Identity,p:MetaProvider,sessionHash:string|null){await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['socialpublish:provider:meta',who.workspaceId,p])]);if(sessionHash!==null){const r=await c.query('SELECT 1 FROM sp_demo_sessions WHERE token_hash=$1 AND user_id=$2 AND workspace_id=$3 AND expires_at>clock_timestamp() FOR SHARE',[sessionHash,who.userId,who.workspaceId]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');}}
 private async sweep(c:PoolClient,w:string,p:MetaProvider){
  const lost=await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2 AND claim_id IS NOT NULL AND lease_until<=clock_timestamp() RETURNING claim_id',[w,p]);if(lost.rowCount)await this.block(c,w,p);
  await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2 AND claim_id IS NULL AND expires_at<=clock_timestamp()',[w,p]);
  await c.query("UPDATE sp_provider_meta_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND provider=$2 AND state='refreshing' AND lease_until<=clock_timestamp()",[w,p]);
  if(p==='facebook'){const selected=await c.query('DELETE FROM sp_provider_facebook_selections WHERE workspace_id=$1 AND ((claim_id IS NOT NULL AND lease_until<=clock_timestamp()) OR (claim_id IS NULL AND expires_at<=clock_timestamp())) RETURNING claim_id',[w]);if(selected.rowCount&&selected.rows[0].claim_id)await this.block(c,w,p);}
 }
 private async block(c:PoolClient,w:string,p:MetaProvider){await c.query("UPDATE sp_provider_meta_connections SET state='uncertain',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND provider=$2",[w,p]);}
 private async flow(c:PoolClient,w:string,p:MetaProvider){return (await c.query<{claim_id:string|null}>('SELECT claim_id FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2',[w,p])).rows[0];}
 private async row(c:PoolClient,w:string,p:MetaProvider){return (await c.query<Row>('SELECT id,owner_id,revision,configuration_identity,state,envelope,renewal_due_at,clock_timestamp() AS observed_at FROM sp_provider_meta_connections WHERE workspace_id=$1 AND provider=$2',[w,p])).rows[0];}
 private async selection(c:PoolClient,w:string){return (await c.query<Selection>('SELECT id,session_hash,configuration_identity,claim_id,envelope,expires_at,clock_timestamp() AS observed_at FROM sp_provider_facebook_selections WHERE workspace_id=$1',[w])).rows[0];}
 private binding(w:string,id:string,revision:number,purpose:MetaPurpose,fingerprint:string):MetaBinding{return {workspaceId:w,id,revision,purpose,configurationIdentity:fingerprint};}
 private async status(c:PoolClient,w:string,p:MetaProvider):Promise<MetaView>{
  if(await this.flow(c,w,p))return view(p,'authorizing');if(p==='facebook'){const selection=await this.selection(c,w);if(selection)return view(p,selection.claim_id?'selecting':'selection_required');}
  const row=await this.row(c,w,p);if(!row)return view(p,'disconnected');if(row.state==='active'){const config=this.client(p).configurationIdentity();if(row.configuration_identity!==config)return view(p,'reconnect_required');try{if(p==='instagram'){const grant=this.vault.open(this.binding(w,row.id,row.revision,'instagram_connection',config),row.envelope,validateInstagramCredential);if(grant.accessExpiresAt<=row.observed_at.getTime())return view(p,'reconnect_required');return {...view(p,'active'),account:{id:grant.accountId,displayName:grant.username}};}else{const grant=this.vault.open(this.binding(w,row.id,row.revision,'facebook_page',config),row.envelope,validateFacebookPageCredential);if(grant.configurationIdentity!==config||!this.validExpiry(grant,row.observed_at.getTime()))return view(p,'reconnect_required');return {...view(p,'active'),account:{id:grant.pageId}};}}catch{return view(p,'reconnect_required');}}
  return view(p,row.state);
 }
 private validExpiry(g:{expiresAt:number;dataAccessExpiresAt:number},now:number){return g.expiresAt>now&&g.dataAccessExpiresAt>now;}
 async inspect(who:Identity,token:unknown,p:MetaProvider){this.client(p);const session=this.rawSession(token);return this.tx(async c=>{await this.scope(c,who,p,session);await this.sweep(c,who.workspaceId,p);return this.status(c,who.workspaceId,p);});}
 async begin(who:Identity,token:unknown,p:MetaProvider){return this.start(who,token,p,null);}
 async beginBrowser(who:Identity,token:unknown,p:MetaProvider){const ticket=randomBytes(32).toString('hex');return {...await this.start(who,token,p,hash(ticket)),ticket};}
 private async start(who:Identity,token:unknown,p:MetaProvider,browserHash:string|null){const client=this.client(p),w=who.workspaceId,session=this.rawSession(token),state=randomBytes(32).toString('hex'),url=client.authorization(state).toString(),configuration=client.configurationIdentity();const result=await this.tx(async c=>{await this.scope(c,who,p,session);await this.sweep(c,w,p);if((await this.flow(c,w,p))?.claim_id||(await this.row(c,w,p))?.state==='refreshing'||p==='facebook'&&(await this.selection(c,w))?.claim_id)return null;
   await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2',[w,p]);if(p==='facebook')await c.query('DELETE FROM sp_provider_facebook_selections WHERE workspace_id=$1',[w]);
   await c.query("INSERT INTO sp_provider_meta_flows(workspace_id,owner_id,provider,state_hash,session_hash,configuration_identity,browser_return_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '5 minutes')",[w,who.userId,p,hash(state),session,configuration,browserHash]);return {url};});if(!result)throw new MetaStoreError('busy');return result;}
 async callback(who:Identity,token:unknown,p:MetaProvider,query:string){return this.complete(who,this.rawSession(token),p,null,query);}
 async callbackBrowser(p:MetaProvider,ticket:unknown,query:string){const configuration=this.client(p).configurationIdentity();if(!validToken(ticket))throw new MetaStoreError('state_invalid');const ticketHash=hash(ticket);const actor=await this.tx(async c=>(await c.query<Identity&{session_hash:string}>(`SELECT f.owner_id AS "userId",f.workspace_id AS "workspaceId",u.email,f.session_hash FROM sp_provider_meta_flows f JOIN sp_demo_sessions s ON s.token_hash=f.session_hash AND s.user_id=f.owner_id AND s.workspace_id=f.workspace_id JOIN sp_demo_users u ON u.id=f.owner_id WHERE f.provider=$1 AND f.browser_return_hash=$2 AND f.configuration_identity=$3 AND f.claim_id IS NULL AND f.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp()`,[p,ticketHash,configuration])).rows[0]);if(!actor)throw new MetaStoreError('state_invalid');return this.complete(actor,actor.session_hash,p,ticketHash,query);}
 private async complete(who:Identity,session:string,p:MetaProvider,browserHash:string|null,query:string):Promise<MetaView>{const client=this.client(p),configuration=client.configurationIdentity(),w=who.workspaceId,claim=randomUUID();let claimed=false;
  const consume=async(state:string)=>{const accepted=await this.tx(async c=>{await this.scope(c,who,p,session);await this.sweep(c,w,p);if((await this.row(c,w,p))?.state==='refreshing')return false;const r=await c.query("UPDATE sp_provider_meta_flows SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND provider=$4 AND owner_id=$5 AND state_hash=$6 AND session_hash=$7 AND configuration_identity=$8 AND browser_return_hash IS NOT DISTINCT FROM $9 AND claim_id IS NULL AND expires_at>clock_timestamp()",[claim,LEASE,w,p,who.userId,hash(state),session,configuration,browserHash]);return r.rowCount===1;});claimed=accepted;return accepted;};
  try{
   if(p==='instagram'){const result=await completeInstagramCallback(query,consume,this.clients.instagram!);return await this.tx(async c=>{await this.scope(c,who,p,session);await this.consumeClaim(c,w,p,claim);if(result.outcome==='denied')return this.status(c,w,p);const id=randomUUID(),envelope=this.vault.seal(this.binding(w,id,1,'instagram_connection',configuration),result.credential,validateInstagramCredential);await this.activate(c,who,p,id,configuration,envelope);return this.status(c,w,p);});}
   const result=await completeFacebookCallback(query,consume,this.clients.facebook!,'long');return await this.tx(async c=>{await this.scope(c,who,p,session);await this.consumeClaim(c,w,p,claim);if(result.outcome==='denied')return this.status(c,w,p);const grant=validateFacebookGrant(result.grant);if(grant.configurationIdentity!==configuration)throw new MetaStoreError('connection_blocked');const id=randomUUID(),envelope=this.vault.seal(this.binding(w,id,1,'facebook_grant',configuration),grant,validateFacebookGrant);await this.block(c,w,p);await c.query("INSERT INTO sp_provider_facebook_selections(workspace_id,owner_id,id,session_hash,configuration_identity,expires_at,envelope) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '5 minutes',$6)",[w,who.userId,id,session,configuration,JSON.stringify(envelope)]);return view(p,'selection_required');});
  }catch{if(claimed)await this.tx(async c=>{await this.scope(c,who,p,null);const r=await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2 AND claim_id=$3 RETURNING claim_id',[w,p,claim]);if(r.rowCount)await this.block(c,w,p);}).catch(()=>{});throw new MetaStoreError(claimed?'connection_blocked':'state_invalid');}
 }
 private async consumeClaim(c:PoolClient,w:string,p:MetaProvider,claim:string){await this.sweep(c,w,p);const r=await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2 AND claim_id=$3 AND lease_until>clock_timestamp() RETURNING claim_id',[w,p,claim]);if(!r.rowCount)throw new MetaStoreError('stale_claim');}
 private async activate(c:PoolClient,who:Identity,p:MetaProvider,id:string,config:string,envelope:CredentialEnvelope){await c.query("INSERT INTO sp_provider_meta_connections(workspace_id,owner_id,provider,id,revision,configuration_identity,state,envelope) VALUES($1,$2,$3,$4,1,$5,'active',$6) ON CONFLICT(workspace_id,provider) DO UPDATE SET id=excluded.id,revision=1,configuration_identity=excluded.configuration_identity,state='active',envelope=excluded.envelope,claim_id=NULL,lease_until=NULL,renewal_due_at=clock_timestamp()",[who.workspaceId,who.userId,p,id,config,JSON.stringify(envelope)]);}
 private getPending(w:string,row:Selection|undefined,session:string,config:string){if(!row||row.session_hash!==session||row.configuration_identity!==config||row.claim_id||row.expires_at<=row.observed_at)throw new MetaStoreError('selection_invalid');const grant=this.vault.open(this.binding(w,row.id,1,'facebook_grant',config),row.envelope,validateFacebookGrant);if(grant.configurationIdentity!==config||!this.validExpiry(grant,row.observed_at.getTime()))throw new MetaStoreError('selection_invalid');return {id:row.id,grant};}
 async listFacebookPages(who:Identity,token:unknown):Promise<readonly FacebookPageView[]>{const client=this.clients.facebook;if(!client)throw new MetaStoreError('unavailable');const config=client.configurationIdentity(),w=who.workspaceId,session=this.rawSession(token),pending=await this.tx(async c=>{await this.scope(c,who,'facebook',session);await this.sweep(c,w,'facebook');return this.getPending(w,await this.selection(c,w),session,config);});
  let pages:readonly FacebookPageView[];try{pages=await client.listPages(pending.grant);}catch{throw new MetaStoreError('connection_blocked');}
  return this.tx(async c=>{await this.scope(c,who,'facebook',session);await this.sweep(c,w,'facebook');const current=this.getPending(w,await this.selection(c,w),session,config);if(current.id!==pending.id)throw new MetaStoreError('stale_claim');return pages.map(page=>Object.freeze({id:page.id,name:page.name}));});
 }
 async selectFacebookPage(who:Identity,token:unknown,selectedPageId:string):Promise<MetaView>{const client=this.clients.facebook;if(!client)throw new MetaStoreError('unavailable');if(typeof selectedPageId!=='string'||!/^\d{1,32}$/.test(selectedPageId))throw new MetaStoreError('selection_invalid');const config=client.configurationIdentity(),w=who.workspaceId,session=this.rawSession(token),claim=randomUUID();const pending=await this.tx(async c=>{await this.scope(c,who,'facebook',session);await this.sweep(c,w,'facebook');const current=this.getPending(w,await this.selection(c,w),session,config);await c.query('UPDATE sp_provider_facebook_selections SET claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND id=$4',[claim,LEASE,w,current.id]);return current;});
  try{const credential=await client.selectPage(pending.grant,selectedPageId);if(credential.pageId!==selectedPageId||credential.userId!==pending.grant.userId||credential.configurationIdentity!==config)throw new MetaStoreError('selection_invalid');return await this.tx(async c=>{await this.scope(c,who,'facebook',session);await this.sweep(c,w,'facebook');const r=await c.query('DELETE FROM sp_provider_facebook_selections WHERE workspace_id=$1 AND id=$2 AND claim_id=$3 AND lease_until>clock_timestamp() AND expires_at>clock_timestamp() RETURNING id',[w,pending.id,claim]);if(!r.rowCount)throw new MetaStoreError('stale_claim');const id=randomUUID(),envelope=this.vault.seal(this.binding(w,id,1,'facebook_page',config),credential,validateFacebookPageCredential);await this.activate(c,who,'facebook',id,config,envelope);return this.status(c,w,'facebook');});}
  catch(e){if(e instanceof FacebookOAuthError&&e.code==='page_unavailable'){await this.tx(async c=>{await this.scope(c,who,'facebook',session);await c.query('UPDATE sp_provider_facebook_selections SET claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND id=$2 AND claim_id=$3 AND lease_until>clock_timestamp() AND expires_at>clock_timestamp()',[w,pending.id,claim]);}).catch(()=>{});throw new MetaStoreError('selection_invalid');}await this.tx(async c=>{await this.scope(c,who,'facebook',null);const r=await c.query('DELETE FROM sp_provider_facebook_selections WHERE workspace_id=$1 AND id=$2 AND claim_id=$3 RETURNING id',[w,pending.id,claim]);if(r.rowCount)await this.block(c,w,'facebook');}).catch(()=>{});throw new MetaStoreError('selection_invalid');}
 }
 private matchesCandidate(row:Row|undefined,who:Identity,candidate?:RenewalCandidate){return !!row&&row.owner_id===who.userId&&(!candidate||row.id===candidate.id&&row.revision===candidate.revision);}
 private async nextCheck(c:PoolClient,w:string,p:MetaProvider,deadline:Date){await c.query("UPDATE sp_provider_meta_connections SET renewal_due_at=$1 WHERE workspace_id=$2 AND provider=$3 AND state='active'",[deadline,w,p]);}
 private async requireReconnect(c:PoolClient,w:string,p:MetaProvider){await c.query("UPDATE sp_provider_meta_connections SET state='reconnect_required',claim_id=NULL,lease_until=NULL WHERE workspace_id=$1 AND provider=$2 AND state='active'",[w,p]);return view(p,'reconnect_required');}
 async refreshInstagram(who:Identity,token:unknown):Promise<MetaView>{return this.refreshInstagramInternal(who,this.rawSession(token));}
 private async refreshInstagramInternal(who:Identity,session:string|null,candidate?:RenewalCandidate):Promise<MetaView>{
  const client=this.clients.instagram;if(!client)throw new MetaStoreError('unavailable');const p='instagram',w=who.workspaceId,config=client.configurationIdentity(),claim=randomUUID();
  const pending=await this.tx<{row:Row;credential:InstagramCredential}|MetaView>(async c=>{
   await this.scope(c,who,p,session);await this.sweep(c,w,p);
   const row=await this.row(c,w,p);if(!candidate&&await this.flow(c,w,p))return view(p,'authorizing');if(!this.matchesCandidate(row,who,candidate)||!row||row.state!=='active')return view(p,row?.state??'disconnected');
   const now=row.observed_at.getTime();
   if(candidate&&row.renewal_due_at.getTime()>now)return view(p,'active');
   if(await this.flow(c,w,p)){if(candidate)await this.nextCheck(c,w,p,new Date(now+RENEWAL_DEFER_MS));return view(p,'authorizing');}
   let credential:InstagramCredential;
   try{if(row.configuration_identity!==config||row.revision>=2147483647)throw new Error();credential=this.vault.open(this.binding(w,row.id,row.revision,'instagram_connection',config),row.envelope,validateInstagramCredential);if(credential.accessExpiresAt<=now)throw new Error();}
   catch{return this.requireReconnect(c,w,p);}
   if(credential.accessExpiresAt>now+IG_REFRESH_AHEAD_MS||credential.issuedAt+IG_REFRESH_AGE_MS>now){await this.nextCheck(c,w,p,instagramDeadline(credential,now));return view(p,'active');}
   if(candidate&&credential.accessExpiresAt>now+2*RENEWAL_DEFER_MS&&await hasOpenDelivery(c,w,p,row.id,row.revision)){await this.nextCheck(c,w,p,new Date(now+RENEWAL_DEFER_MS));return view(p,'active');}
   await c.query("UPDATE sp_provider_meta_connections SET state='refreshing',claim_id=$1,lease_until=clock_timestamp()+make_interval(secs=>$2) WHERE workspace_id=$3 AND provider=$4",[claim,LEASE,w,p]);return {row,credential};
  });if('state' in pending)return pending;
  try{
   const next=await client.refresh(pending.credential);if(next.accountId!==pending.credential.accountId||next.appScopedUserId!==pending.credential.appScopedUserId)throw new MetaStoreError('connection_blocked');
   const revision=pending.row.revision+1,envelope=this.vault.seal(this.binding(w,pending.row.id,revision,'instagram_connection',config),next,validateInstagramCredential);
   return await this.tx(async c=>{await this.scope(c,who,p,session);const due=instagramDeadline(next,Date.now());const r=await c.query("UPDATE sp_provider_meta_connections SET state='active',claim_id=NULL,lease_until=NULL,revision=$1,envelope=$2,renewal_due_at=$8 WHERE workspace_id=$3 AND provider=$4 AND id=$5 AND revision=$6 AND claim_id=$7 AND state='refreshing' AND lease_until>clock_timestamp()",[revision,JSON.stringify(envelope),w,p,pending.row.id,pending.row.revision,claim,due]);if(!r.rowCount)throw new MetaStoreError('stale_claim');return view(p,'active');});
  }catch(e){
   // A definitive grant rejection requires new consent. A potentially rotated
   // grant with a lost response never gets retried, even by the scheduler.
   const terminal=e instanceof InstagramOAuthError&&['reconnect_required','missing_permissions','ineligible_account','provider_rejected'].includes(e.code);
   const early=e instanceof InstagramOAuthError&&e.code==='refresh_too_early';
   const blocked=early?'active':terminal?'reconnect_required':'uncertain';
   await this.tx(async c=>{await this.scope(c,who,p,null);await c.query("UPDATE sp_provider_meta_connections SET state=$1,claim_id=NULL,lease_until=NULL,renewal_due_at=clock_timestamp()+interval '5 minutes' WHERE workspace_id=$2 AND provider=$3 AND id=$4 AND revision=$5 AND claim_id=$6 AND state='refreshing'",[blocked,w,p,pending.row.id,pending.row.revision,claim]);}).catch(()=>{});
   throw new MetaStoreError('connection_blocked');
  }
 }
 private async checkFacebookExpiry(who:Identity,candidate:RenewalCandidate){
  const p='facebook',w=who.workspaceId,config=this.client(p).configurationIdentity();
  return this.tx(async c=>{await this.scope(c,who,p,null);await this.sweep(c,w,p);const row=await this.row(c,w,p);
   if(!this.matchesCandidate(row,who,candidate)||!row||row.state!=='active')return;
   const now=row.observed_at.getTime();if(row.renewal_due_at.getTime()>now)return;
   if(await this.flow(c,w,p)||await this.selection(c,w)){await this.nextCheck(c,w,p,new Date(now+RENEWAL_DEFER_MS));return;}
   try{if(row.configuration_identity!==config)throw new Error();const grant=this.vault.open(this.binding(w,row.id,row.revision,'facebook_page',config),row.envelope,validateFacebookPageCredential);
    if(grant.configurationIdentity!==config||!this.validExpiry(grant,now))throw new Error();
    await this.nextCheck(c,w,p,facebookDeadline(grant));
   }catch{await this.requireReconnect(c,w,p);}
  });
 }
 /** Worker entry point: ownership comes from the persisted connection, never a
  * browser identity. All provider mutations still obtain the same tenant lock
  * and immutable connection/revision claim used by explicit refresh. */
 async renewDue(provider:MetaProvider,limit:number,signal:AbortSignal):Promise<RenewalResult>{
  this.client(provider);if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw new MetaStoreError('unavailable');
  const list=await this.tx(async c=>(await c.query<RenewalCandidate>("SELECT workspace_id,owner_id,id,revision FROM sp_provider_meta_connections WHERE provider=$1 AND ((state='active' AND renewal_due_at<=clock_timestamp()) OR (state='refreshing' AND lease_until<=clock_timestamp())) ORDER BY least(renewal_due_at,coalesce(lease_until,renewal_due_at)),workspace_id LIMIT $2",[provider,limit])).rows);
  const result:RenewalResult={checked:0,errors:0};
  for(const candidate of list){if(signal.aborted)break;const who={userId:candidate.owner_id,workspaceId:candidate.workspace_id,email:''};result.checked++;
   try{if(provider==='instagram')await this.refreshInstagramInternal(who,null,candidate);else await this.checkFacebookExpiry(who,candidate);}
   catch{result.errors++;break;}
  }return result;
 }
 /** Explicit local erasure only. No implied provider revocation, no network, no in-flight erasure. */
 async disconnectLocal(who:Identity,token:unknown,p:MetaProvider){this.client(p);const session=this.rawSession(token),w=who.workspaceId;const result=await this.tx(async c=>{await this.scope(c,who,p,session);await this.sweep(c,w,p);if((await this.flow(c,w,p))?.claim_id||(await this.row(c,w,p))?.state==='refreshing'||p==='facebook'&&(await this.selection(c,w))?.claim_id)return null;await c.query('DELETE FROM sp_provider_meta_flows WHERE workspace_id=$1 AND provider=$2',[w,p]);await c.query('DELETE FROM sp_provider_meta_connections WHERE workspace_id=$1 AND provider=$2',[w,p]);if(p==='facebook')await c.query('DELETE FROM sp_provider_facebook_selections WHERE workspace_id=$1',[w]);return {...view(p,'disconnected'),remoteRevoked:false as const};});if(!result)throw new MetaStoreError('busy');return result;}

 async deliveryCredential(who:Pick<Identity,'userId'|'workspaceId'>,provider:MetaProvider,expected?:{id:string;revision:number},session?:string){
  return this.tx(async c=>{const identity={...who,email:''};await this.scope(c,identity,provider,session===undefined?null:this.rawSession(session));await this.sweep(c,who.workspaceId,provider);
   if(await this.flow(c,who.workspaceId,provider)||provider==='facebook'&&await this.selection(c,who.workspaceId))throw new MetaStoreError('connection_blocked');
   const row=await this.row(c,who.workspaceId,provider),owner=await c.query('SELECT 1 FROM sp_provider_meta_connections WHERE workspace_id=$1 AND owner_id=$2 AND provider=$3',[who.workspaceId,who.userId,provider]),config=this.client(provider).configurationIdentity();
   if(!owner.rowCount||!row||row.state!=='active'||row.configuration_identity!==config||expected&&(row.id!==expected.id||row.revision!==expected.revision))throw new MetaStoreError('connection_blocked');
   if(provider==='instagram'){const credential=this.vault.open(this.binding(who.workspaceId,row.id,row.revision,'instagram_connection',config),row.envelope,validateInstagramCredential);if(credential.accessExpiresAt<=row.observed_at.getTime()+30_000)throw new MetaStoreError('connection_blocked');return {id:row.id,revision:row.revision,credential};}
   const credential=this.vault.open(this.binding(who.workspaceId,row.id,row.revision,'facebook_page',config),row.envelope,validateFacebookPageCredential);if(credential.configurationIdentity!==config||!this.validExpiry(credential,row.observed_at.getTime()+30_000))throw new MetaStoreError('connection_blocked');return {id:row.id,revision:row.revision,credential};
  });
 }
 async deliveryView(who:Identity,session:string,provider:MetaProvider){const r=await this.deliveryCredential(who,provider,undefined,session);return {provider,id:r.id,revision:r.revision,account:r.credential.provider==='instagram'?r.credential.username:r.credential.pageId};}
 async close(){await this.pool.end();}
}
export async function openMetaOAuthStore(config:PoolConfig,vault:MetaCredentialVault,clients:Clients){const store=new MetaOAuthStore(new Pool({...config,max:4}),vault,clients);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
