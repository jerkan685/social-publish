import {readFileSync} from 'node:fs';
import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
import {accountBucket,accountLink,accountTokenSeconds,openAccountMail,sealAccountMail,runAccountMailWorker,type AccountAction,type AccountSecurity,type EncryptedMail} from './account-security.ts';
export type Identity={userId:string;workspaceId:string;email:string};
export type LoginResult={identity:Identity;token:string;expiresAt:string};
export type AuthErrorCode='AUTH_INVALID'|'AUTH_REQUIRED'|'AUTH_EXISTS'|'AUTH_LIMIT'|'AUTH_UNAVAILABLE'|'SESSION_CHANGED';
export class AuthError extends Error{constructor(readonly code:AuthErrorCode){super(code);}}
const migrationUrl=new URL('../../../../../../db/migrations/002_demo_auth.sql',import.meta.url);
const version='002_demo_auth';
const securityVersion='009_account_security',securityMigrationUrl=new URL('../../../../../../db/migrations/009_account_security.sql',import.meta.url);
export const SESSION_SECONDS=8*60*60;
const tokenPattern=/^[a-f0-9]{64}$/;
export const validToken=(v:unknown):v is string=>typeof v==='string'&&tokenPattern.test(v);
const hashToken=(v:string)=>createHash('sha256').update(v,'ascii').digest('hex');
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function normalizedEmail(raw:unknown){
 if(typeof raw!=='string')throw new AuthError('AUTH_INVALID');
 const email=raw.trim().toLowerCase();
 if(email.length<3||email.length>254||!(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email))||email.includes('..')||email.startsWith('.')||email.includes('.@'))throw new AuthError('AUTH_INVALID');
 return email;
}
function accountPassword(password:unknown):string{
 if(typeof password!=='string'||Array.from(password).length<15||Buffer.byteLength(password,'utf8')>128||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(password))throw new AuthError('AUTH_INVALID');
 return password;
}
export function credentials(body:unknown){
 if(!record(body)||Object.keys(body).length!==2)throw new AuthError('AUTH_INVALID');
 return {email:normalizedEmail(body.email),password:accountPassword(body.password)};
}
function actionEmail(body:unknown){
 if(!record(body)||Object.keys(body).length!==1)throw new AuthError('AUTH_INVALID');
 return normalizedEmail(body.email);
}
function actionToken(body:unknown,purpose:AccountAction){
 if(!record(body)||Object.keys(body).length!==(purpose==='reset'?2:1)||!validToken(body.token))throw new AuthError('AUTH_INVALID');
 return {token:body.token,password:purpose==='reset'?accountPassword(body.password):undefined};
}
async function derive(password:string,salt:string):Promise<Buffer>{
 return new Promise((resolve,reject)=>scrypt(password,Buffer.from(salt,'hex'),64,{N:32768,r:8,p:3,maxmem:64*1024*1024},(err,key)=>err?reject(err):resolve(key)));
}
type IdentityRow={user_id:string;workspace_id:string;email:string};
const identity=(row:IdentityRow):Identity=>({userId:row.user_id,workspaceId:row.workspace_id,email:row.email});
/** Bounded single-process throttle for the localhost demo; a public service needs shared limits. */
export class AuthThrottle{
 #attempts:{key:string;at:number}[]=[];#active=0;
 constructor(private readonly now=()=>Date.now()){}
 async run<T>(email:string,work:()=>Promise<T>):Promise<T>{
  const now=this.now(),key=createHash('sha256').update(email).digest('hex');
  this.#attempts=this.#attempts.filter(x=>now-x.at<60_000);
  if(this.#active>=2||this.#attempts.length>=30||this.#attempts.filter(x=>x.key===key).length>=5)throw new AuthError('AUTH_LIMIT');
  this.#attempts.push({key,at:now});this.#active++;
  try{return await work();}finally{this.#active--;}
 }
}
export class PostgresAuthStore{
 readonly throttle=new AuthThrottle();
 #mailController:AbortController|undefined;#mailTask:Promise<void>|undefined;
 startMailWorker(){if(!this.security||this.#mailTask)return;this.#mailController=new AbortController();this.#mailTask=runAccountMailWorker(this,this.#mailController.signal);}
 constructor(private readonly pool:Pool,private readonly security?:AccountSecurity){pool.on('error',()=>{});}
 get accountSecurityEnabled(){return this.security!==undefined;}
 private async safe<T>(work:()=>Promise<T>):Promise<T>{try{return await work();}catch(e){if(e instanceof AuthError)throw e;throw new AuthError('AUTH_UNAVAILABLE');}}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  return this.safe(async()=>{const c=await this.pool.connect();let discard=false;try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await work(c);await c.query('COMMIT');return result;}catch(e){try{await c.query('ROLLBACK');}catch{discard=true;}throw e;}finally{c.release(discard);}});
 }
 async migrate(){
  const migrations=[{url:migrationUrl,version},...(this.security?[{url:securityMigrationUrl,version:securityVersion}]:[])];
  for(const migration of migrations){
   const sql=readFileSync(migration.url,'utf8'),checksum=createHash('sha256').update(sql).digest('hex');
   await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);const r=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[migration.version]);if(r.rowCount){if(r.rows[0].checksum!==checksum)throw new AuthError('AUTH_UNAVAILABLE');return;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[migration.version,checksum]);});
  }
  if(this.security){
   const fingerprint=createHash('sha256').update('socialpublish:account-config:v1:').update(this.security.origin).update(this.security.key).digest('hex');
   await this.tx(async c=>{
    await c.query('INSERT INTO sp_account_security_config(singleton,fingerprint) VALUES(true,$1) ON CONFLICT(singleton) DO NOTHING',[fingerprint]);
    if((await c.query<{fingerprint:string}>('SELECT fingerprint FROM sp_account_security_config WHERE singleton')).rows[0]?.fingerprint!==fingerprint)throw new AuthError('AUTH_UNAVAILABLE');
   });
  }
  // A verified DB must never be reopened by an auth process with verification
  // disabled. Enabling the migration is a one-way security boundary.
  if(!this.security&&await this.safe(async()=>!!(await this.pool.query('SELECT 1 FROM sp_demo_schema_migrations WHERE version=$1',[securityVersion])).rowCount))throw new AuthError('AUTH_UNAVAILABLE');
 }
 private requireSecurity(){
  if(!this.security)throw new AuthError('AUTH_UNAVAILABLE');
  return this.security;
 }
 private async accountLimits(category:string,email?:string){
  const {key}=this.requireSecurity();
  // Count both existent/nonexistent identities with the same durable limits.
  // A bounded global bucket is charged before a per-address one; both updates
  // commit even when the requester exceeded an allowance.
  const hit=async(c:PoolClient,bucket:string,seconds:number,max:number)=>{
   const r=await c.query<{hits:number}>(`INSERT INTO sp_account_limits(bucket,window_start,hits)
    VALUES($1,to_timestamp(floor(extract(epoch FROM now())/$2)*$2),1)
    ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,
    hits=CASE WHEN sp_account_limits.window_start=excluded.window_start THEN LEAST(sp_account_limits.hits+1,$3) ELSE 1 END RETURNING hits`,[bucket,seconds,max+1]);
   return r.rows[0].hits<=max;
  };
  const permitted=await this.tx(async c=>{
   await c.query("DELETE FROM sp_account_limits WHERE window_start<now()-interval '1 day'");
   if(!await hit(c,'global:'+category,60,category==='consume'?30:100))return false;
   return email===undefined||await hit(c,accountBucket(key,category,email),category==='login'?60:900,category==='login'?5:3);
  });
  if(!permitted)throw new AuthError('AUTH_LIMIT');
 }
 private async enqueueAction(c:PoolClient,userId:string,email:string,purpose:AccountAction){
  const {origin,key}=this.requireSecurity(),token=randomBytes(32).toString('hex'),hash=hashToken(token),id=randomUUID();
  await c.query('DELETE FROM sp_account_action_tokens WHERE expires_at<=now()');
  // Limit active links per user/purpose independently of the fixed-window throttle.
  await c.query('DELETE FROM sp_account_action_tokens WHERE token_hash IN (SELECT token_hash FROM sp_account_action_tokens WHERE user_id=$1 AND purpose=$2 ORDER BY created_at DESC,token_hash DESC OFFSET 2)',[userId,purpose]);
  await c.query("INSERT INTO sp_account_action_tokens(token_hash,user_id,purpose,expires_at) VALUES($1,$2,$3,now()+make_interval(secs=>$4))",[hash,userId,purpose,accountTokenSeconds[purpose]]);
  const sealed=sealAccountMail(key,id,{purpose,email,link:accountLink(origin,purpose,token)});
  await c.query('INSERT INTO sp_account_mail_outbox(id,token_hash,nonce,ciphertext,tag) VALUES($1,$2,$3,$4,$5)',[id,hash,sealed.nonce,sealed.ciphertext,sealed.tag]);
 }
 async registerVerified(body:unknown){
  this.requireSecurity();const {email,password}=credentials(body);await this.accountLimits('register',email);
  return this.throttle.run(email,()=>this.safe(async()=>{
   // KDF cost is the same for duplicate and fresh addresses.
   const salt=randomBytes(32).toString('hex'),hash=(await derive(password,salt)).toString('hex');
   await this.tx(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:register']);
    const existing=await c.query<{id:string}>('SELECT id FROM sp_demo_users WHERE email=$1 FOR UPDATE',[email]);
    if(existing.rowCount)return;
    const count=await c.query<{count:number}>('SELECT count(*)::int AS count FROM sp_demo_users');
    if(count.rows[0].count>=100)return; // Never expose existence or capacity via a registration probe.
    const id=randomUUID();
    await c.query('INSERT INTO sp_demo_users(id,email,password_salt,password_hash) VALUES($1,$2,$3,$4)',[id,email,salt,hash]);
    await c.query('INSERT INTO sp_demo_workspaces(id,owner_id) VALUES($1,$2)',[randomUUID(),id]);
    await this.enqueueAction(c,id,email,'verify');
   });
   return {ok:true};
  }));
 }
 async requestAccountAction(body:unknown,purpose:AccountAction){
  this.requireSecurity();const email=actionEmail(body);await this.accountLimits('request:'+purpose,email);
  await this.tx(async c=>{
   const r=await c.query<{id:string}>("SELECT id FROM sp_demo_users WHERE email=$1 AND ($2='reset' OR email_verified_at IS NULL) FOR UPDATE",[email,purpose]);
   if(r.rowCount)await this.enqueueAction(c,r.rows[0].id,email,purpose);
  });
  return {ok:true};
 }
 async consumeAccountAction(body:unknown,purpose:AccountAction){
  this.requireSecurity();const {token,password}=actionToken(body,purpose);await this.accountLimits('consume');
  // Always derive a fresh password hash before looking up a reset token to
  // avoid leaking token existence via KDF timing; keep KDF concurrency bounded.
  const change=async()=>{
   const salt=password?randomBytes(32).toString('hex'):undefined,hash=password&&salt?(await derive(password,salt)).toString('hex'):undefined;
   await this.tx(async c=>{
    // Always lock by user first (same order as login/issuance/reminders).
    const candidate=await c.query<{user_id:string}>('SELECT user_id FROM sp_account_action_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>now()',[hashToken(token),purpose]);
    if(!candidate.rowCount)throw new AuthError('AUTH_INVALID');
    const userId=candidate.rows[0].user_id;
    await c.query('SELECT id FROM sp_demo_users WHERE id=$1 FOR UPDATE',[userId]);
    const taken=await c.query('DELETE FROM sp_account_action_tokens WHERE token_hash=$1 AND purpose=$2 AND user_id=$3 AND expires_at>now() RETURNING user_id',[hashToken(token),purpose,userId]);
    if(!taken.rowCount)throw new AuthError('AUTH_INVALID');
    if(purpose==='verify'){
     await c.query('UPDATE sp_demo_users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1',[userId]);
     await c.query("DELETE FROM sp_account_action_tokens WHERE user_id=$1 AND purpose='verify'",[userId]);
    }else{
     // Ownership of the recovery email was demonstrated; also verifies an
     // unverified legacy account. Any other previously issued link is stale.
     await c.query('UPDATE sp_demo_users SET password_salt=$1,password_hash=$2,email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$3',[salt,hash,userId]);
     await c.query('DELETE FROM sp_account_action_tokens WHERE user_id=$1',[userId]);
     await c.query('DELETE FROM sp_demo_sessions WHERE user_id=$1',[userId]);
    }
   });
   return {ok:true};
  };
  return purpose==='reset'?this.throttle.run('reset-actions',change):change();
 }
 async deliverAccountMail(signal:AbortSignal){
  const {key,transport}=this.requireSecurity();
  if(signal.aborted)return false;
  const lease=randomUUID();
  const claim=await this.tx(async c=>{
   await c.query('DELETE FROM sp_account_action_tokens WHERE expires_at<=now()');
   await c.query('DELETE FROM sp_account_mail_outbox WHERE attempts>=5 AND (leased_until IS NULL OR leased_until<=now())');
   const r=await c.query<EncryptedMail&{id:string;attempts:number}>(`WITH candidate AS (
    SELECT o.id FROM sp_account_mail_outbox o JOIN sp_account_action_tokens t ON t.token_hash=o.token_hash
    WHERE o.available_at<=now() AND (o.leased_until IS NULL OR o.leased_until<=now()) AND o.attempts<5 AND t.expires_at>now()
    ORDER BY o.available_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
    UPDATE sp_account_mail_outbox o SET attempts=o.attempts+1,lease_id=$1,leased_until=now()+interval '30 seconds'
    FROM candidate WHERE o.id=candidate.id RETURNING o.id,o.attempts,o.nonce,o.ciphertext,o.tag`,[lease]);
   return r.rows[0];
  });
  if(!claim)return false;
  let sent=false;
  try{await transport(claim.id,openAccountMail(key,claim.id,claim),signal);sent=true;}catch{/* Retry with the same relay idempotency key; never log plaintext. */}
  await this.safe(async()=>{
   if(sent||claim.attempts>=5)await this.pool.query('DELETE FROM sp_account_mail_outbox WHERE id=$1 AND lease_id=$2',[claim.id,lease]);
   else await this.pool.query('UPDATE sp_account_mail_outbox SET lease_id=NULL,leased_until=NULL,available_at=now()+make_interval(secs=>$3) WHERE id=$1 AND lease_id=$2',[claim.id,lease,Math.min(600,15*2**claim.attempts)]);
  });
  return true;
 }
 private async issue(c:PoolClient,who:Identity,previous:unknown):Promise<LoginResult>{
  // Serialize session issuance per user across API processes; preserve a bounded number of active sessions.
  await c.query('SELECT id FROM sp_demo_users WHERE id=$1 FOR UPDATE',[who.userId]);
  await c.query('DELETE FROM sp_demo_sessions WHERE expires_at<=now()');
  if(validToken(previous))await c.query('DELETE FROM sp_demo_sessions WHERE token_hash=$1',[hashToken(previous)]);
  await c.query('DELETE FROM sp_demo_sessions WHERE token_hash IN (SELECT token_hash FROM sp_demo_sessions WHERE user_id=$1 ORDER BY created_at DESC,token_hash DESC OFFSET 9)',[who.userId]);
  const token=randomBytes(32).toString('hex');
  const r=await c.query<{expires_at:Date}>("INSERT INTO sp_demo_sessions(token_hash,user_id,workspace_id,expires_at) VALUES($1,$2,$3,now()+make_interval(secs=>$4)) RETURNING expires_at",[hashToken(token),who.userId,who.workspaceId,SESSION_SECONDS]);
  return {identity:who,token,expiresAt:r.rows[0].expires_at.toISOString()};
 }
 async register(body:unknown,previous:unknown){
  if(this.security)throw new AuthError('AUTH_REQUIRED');
  const {email,password}=credentials(body);
  return this.throttle.run(email,()=>this.safe(async()=>{
   const salt=randomBytes(32).toString('hex'),hash=(await derive(password,salt)).toString('hex');
   return this.tx(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:register']);
    if((await c.query('SELECT id FROM sp_demo_users WHERE email=$1',[email])).rowCount)throw new AuthError('AUTH_EXISTS');
    const count=await c.query<{count:number}>('SELECT count(*)::int AS count FROM sp_demo_users');if(count.rows[0].count>=100)throw new AuthError('AUTH_LIMIT');
    const who={userId:randomUUID(),workspaceId:randomUUID(),email};
    await c.query('INSERT INTO sp_demo_users(id,email,password_salt,password_hash) VALUES($1,$2,$3,$4)',[who.userId,email,salt,hash]);
    await c.query('INSERT INTO sp_demo_workspaces(id,owner_id) VALUES($1,$2)',[who.workspaceId,who.userId]);
    return this.issue(c,who,previous);
   });
  }));
 }
 async login(body:unknown,previous:unknown){
  const {email,password}=credentials(body);if(this.security)await this.accountLimits('login',email);
  return this.throttle.run(email,()=>this.safe(async()=>{
   const r=await this.pool.query<IdentityRow&{password_salt:string;password_hash:string;verified:boolean}>('SELECT u.id AS user_id,w.id AS workspace_id,u.email,u.password_salt,u.password_hash,'+(this.security?'u.email_verified_at IS NOT NULL':'true')+' AS verified FROM sp_demo_users u JOIN sp_demo_workspaces w ON w.owner_id=u.id WHERE u.email=$1',[email]);
   const row=r.rows[0];const actual=await derive(password,row?.password_salt??'0'.repeat(64));const expected=Buffer.from(row?.password_hash??'0'.repeat(128),'hex');
   if(!timingSafeEqual(actual,expected)||!row||!row.verified)throw new AuthError('AUTH_REQUIRED');
   return this.tx(async c=>{
    // A password reset may have committed since the earlier KDF query.
    // Lock/re-read before issuance; old credentials cannot get new sessions.
    const current=await c.query<{password_hash:string;verified:boolean}>('SELECT password_hash,'+(this.security?'email_verified_at IS NOT NULL':'true')+' AS verified FROM sp_demo_users WHERE id=$1 FOR UPDATE',[row.user_id]);
    if(!current.rows[0]?.verified||current.rows[0].password_hash!==row.password_hash)throw new AuthError('AUTH_REQUIRED');
    return this.issue(c,identity(row),previous);
   });
  }));
 }
 async session(token:unknown):Promise<Identity>{
  if(!validToken(token))throw new AuthError('AUTH_REQUIRED');
  return this.safe(async()=>{const r=await this.pool.query<IdentityRow>('SELECT s.user_id,s.workspace_id,u.email FROM sp_demo_sessions s JOIN sp_demo_users u ON u.id=s.user_id JOIN sp_demo_workspaces w ON w.id=s.workspace_id AND w.owner_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now()'+(this.security?' AND u.email_verified_at IS NOT NULL':''),[hashToken(token)]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');return identity(r.rows[0]);});
 }
 async logout(token:unknown){if(validToken(token))await this.safe(()=>this.pool.query('DELETE FROM sp_demo_sessions WHERE token_hash=$1',[hashToken(token)]));}
 async close(){this.#mailController?.abort();await this.#mailTask;await this.pool.end();}
}
export async function openAuthStore(config:PoolConfig,security?:AccountSecurity){const store=new PostgresAuthStore(new Pool({...config,max:3}),security);try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
