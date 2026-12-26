import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {OAUTH_PLATFORMS,OAUTH_PROFILES,isOAuthPlatform,hasRequiredScopes} from '../../../packages/domain/src/oauth.ts';
import type {Platform} from '../../../packages/domain/src/publication.ts';
import {AuthError,validToken,type Identity} from './auth-store.ts';
export type OAuthErrorCode='OAUTH_INVALID'|'OAUTH_STATE_INVALID'|'OAUTH_UNAVAILABLE';
export class OAuthError extends Error{constructor(readonly code:OAuthErrorCode){super(code);}}
const migrations=[['003_demo_oauth',new URL('../../../../../../db/migrations/003_demo_oauth.sql',import.meta.url)],['009_demo_oauth_threads',new URL('../../../../../../db/migrations/009_demo_oauth_threads.sql',import.meta.url)],['013_demo_oauth_youtube',new URL('../../../../../../db/migrations/013_demo_oauth_youtube.sql',import.meta.url)],['017_demo_oauth_bilibili',new URL('../../../../../../db/migrations/017_demo_oauth_bilibili.sql',import.meta.url)]] as const;
const hash=(value:string)=>createHash('sha256').update(value,'ascii').digest('hex');
const tokenPattern=/^[a-f0-9]{64}$/;
const record=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
export function vaultConfig(env:NodeJS.ProcessEnv):Buffer|null{
 const mode=env.SOCIAL_OAUTH_MODE??'off';if(mode==='off')return null;if(mode!=='sandbox')throw new OAuthError('OAUTH_UNAVAILABLE');
 const file=env.SOCIAL_OAUTH_VAULT_KEY_FILE;if(!file||!statSync(file).isFile()||statSync(file).size>128)throw new OAuthError('OAUTH_UNAVAILABLE');
 const key=readFileSync(file,'utf8').trim();if(!tokenPattern.test(key))throw new OAuthError('OAUTH_UNAVAILABLE');return Buffer.from(key,'hex');
}
type Cipher={encrypted_token:string;nonce:string;auth_tag:string;key_version:1};
const aad=(workspaceId:string,platform:Platform,id:string)=>Buffer.from(JSON.stringify([1,workspaceId,platform,id]),'utf8');
export function encryptCredential(key:Buffer,workspaceId:string,platform:Platform,id:string,token:string):Cipher{
 if(key.length!==32||!tokenPattern.test(token))throw new OAuthError('OAUTH_INVALID');
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(aad(workspaceId,platform,id));
 return {encrypted_token:Buffer.concat([cipher.update(token,'utf8'),cipher.final()]).toString('base64'),nonce:nonce.toString('hex'),auth_tag:cipher.getAuthTag().toString('hex'),key_version:1};
}
export function decryptCredential(key:Buffer,workspaceId:string,platform:Platform,id:string,encrypted:Cipher):string{
 if(encrypted.key_version!==1)throw new OAuthError('OAUTH_UNAVAILABLE');
 const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(encrypted.nonce,'hex'));decipher.setAAD(aad(workspaceId,platform,id));decipher.setAuthTag(Buffer.from(encrypted.auth_tag,'hex'));
 const value=Buffer.concat([decipher.update(Buffer.from(encrypted.encrypted_token,'base64')),decipher.final()]).toString('utf8');
 if(!tokenPattern.test(value))throw new OAuthError('OAUTH_UNAVAILABLE');return value;
}
export type ConnectionView={platform:Platform;status:'disconnected'|'connected_simulated'|'reconnect_required';simulation:true;requiredScopes:string[];grantedScopes:string[];linkedAt:string|null};
type ConnectionRow=Cipher&{id:string;provider:Platform;scopes:string[];linked_at:Date};
export class PostgresOAuthStore{
 constructor(private readonly pool:Pool,private readonly vaultKey:Buffer){pool.on('error',()=>{});}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient|undefined,discard=false;try{c=await this.pool.connect();await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");const value=await work(c);await c.query('COMMIT');return value;}
  catch(e){if(c)try{await c.query('ROLLBACK');}catch{discard=true;}if(e instanceof OAuthError||e instanceof AuthError)throw e;throw new OAuthError('OAUTH_UNAVAILABLE');}finally{c?.release(discard);}
 }
 async migrate(){await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);for(const [ver,url] of migrations){const sql=readFileSync(url,'utf8'),checksum=createHash('sha256').update(sql,'utf8').digest('hex');const r=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[ver]);if(r.rowCount){if(r.rows[0].checksum!==checksum)throw new OAuthError('OAUTH_UNAVAILABLE');continue;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[ver,checksum]);}});}
 private async session(c:PoolClient,who:Identity,token:unknown){
  if(!validToken(token))throw new AuthError('AUTH_REQUIRED');const hashed=hash(token);
  const r=await c.query('SELECT token_hash FROM sp_demo_sessions WHERE token_hash=$1 AND user_id=$2 AND workspace_id=$3 AND expires_at>now() FOR SHARE',[hashed,who.userId,who.workspaceId]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');return hashed;
 }
 private async lock(c:PoolClient,who:Identity,platform:Platform){await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['socialpublish:demo:oauth',who.workspaceId,platform])]);}
 private platform(value:unknown):Platform{if(!isOAuthPlatform(value))throw new OAuthError('OAUTH_INVALID');return value;}
 async list(who:Identity,token:unknown):Promise<ConnectionView[]>{
  return this.tx(async c=>{await this.session(c,who,token);const r=await c.query<ConnectionRow>('SELECT id,provider,scopes,encrypted_token,nonce,auth_tag,key_version,linked_at FROM sp_demo_oauth_connections WHERE workspace_id=$1 AND owner_id=$2',[who.workspaceId,who.userId]);
   return OAUTH_PLATFORMS.map(platform=>{const row=r.rows.find(x=>x.provider===platform),requiredScopes=[...OAUTH_PROFILES[platform].required];let status:ConnectionView['status']='disconnected';if(row){try{decryptCredential(this.vaultKey,who.workspaceId,platform,row.id,row);status=hasRequiredScopes(platform,row.scopes)?'connected_simulated':'reconnect_required';}catch{status='reconnect_required';}}
    return {platform,status,simulation:true,requiredScopes,grantedScopes:status==='connected_simulated'?requiredScopes:[],linkedAt:status==='connected_simulated'?row!.linked_at.toISOString():null};
   });
  });
 }
 async begin(who:Identity,token:unknown,provider:unknown){
  const platform=this.platform(provider);
  return this.tx(async c=>{const session=await this.session(c,who,token);await this.lock(c,who,platform);
   await c.query('DELETE FROM sp_demo_oauth_states WHERE workspace_id=$1 AND provider=$2',[who.workspaceId,platform]);
   const state=randomBytes(32).toString('hex');
   const inserted=await c.query<{expires_at:Date}>("INSERT INTO sp_demo_oauth_states(state_hash,workspace_id,owner_id,provider,session_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes') RETURNING expires_at",[hash(state),who.workspaceId,who.userId,platform,session]);
   return {simulation:true,platform,state,expiresAt:inserted.rows[0].expires_at.toISOString(),requiredScopes:[...OAUTH_PROFILES[platform].required]};
  });
 }
 async finish(who:Identity,token:unknown,provider:unknown,body:unknown){
  const platform=this.platform(provider);
  if(!record(body)||Object.keys(body).length!==3||typeof body.state!=='string'||!tokenPattern.test(body.state)||!['approve','deny'].includes(body.decision as string)||!Array.isArray(body.grantedScopes)||body.grantedScopes.length>10||body.grantedScopes.some(s=>typeof s!=='string'||s.length>100))throw new OAuthError('OAUTH_INVALID');
  const state=body.state,decision=body.decision,scopes=body.grantedScopes;
  if(new Set(scopes).size!==scopes.length||scopes.some(scope=>!OAUTH_PROFILES[platform].required.includes(scope)))throw new OAuthError('OAUTH_INVALID');
  return this.tx(async c=>{const session=await this.session(c,who,token);await this.lock(c,who,platform);
   // DELETE RETURNING is a one-time atomic consumption, bound to actor, provider and session.
   const removed=await c.query('DELETE FROM sp_demo_oauth_states WHERE state_hash=$1 AND workspace_id=$2 AND owner_id=$3 AND provider=$4 AND session_hash=$5 AND expires_at>now() RETURNING state_hash',[hash(state),who.workspaceId,who.userId,platform,session]);
   if(!removed.rowCount)throw new OAuthError('OAUTH_STATE_INVALID');
   if(decision==='deny')return {simulation:true,platform,outcome:'denied'};
   if(!hasRequiredScopes(platform,scopes))return {simulation:true,platform,outcome:'missing_permissions'};
   const id=randomUUID(),encrypted=encryptCredential(this.vaultKey,who.workspaceId,platform,id,randomBytes(32).toString('hex'));
   await c.query('INSERT INTO sp_demo_oauth_connections(id,workspace_id,owner_id,provider,scopes,encrypted_token,nonce,auth_tag,key_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(workspace_id,provider) DO UPDATE SET id=excluded.id,scopes=excluded.scopes,encrypted_token=excluded.encrypted_token,nonce=excluded.nonce,auth_tag=excluded.auth_tag,key_version=excluded.key_version,linked_at=now()',[id,who.workspaceId,who.userId,platform,scopes,encrypted.encrypted_token,encrypted.nonce,encrypted.auth_tag,encrypted.key_version]);
   return {simulation:true,platform,outcome:'connected_simulated'};
  });
 }
 async disconnect(who:Identity,token:unknown,provider:unknown){
  const platform=this.platform(provider);
  return this.tx(async c=>{await this.session(c,who,token);await this.lock(c,who,platform);await c.query('DELETE FROM sp_demo_oauth_states WHERE workspace_id=$1 AND provider=$2',[who.workspaceId,platform]);await c.query('DELETE FROM sp_demo_oauth_connections WHERE workspace_id=$1 AND owner_id=$2 AND provider=$3',[who.workspaceId,who.userId,platform]);return {simulation:true,platform,outcome:'disconnected'};});
 }
 async close(){await this.pool.end();}
}
export async function openOAuthStore(config:PoolConfig,key:Buffer){const store=new PostgresOAuthStore(new Pool({...config,max:2}),key);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
