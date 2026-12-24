import {readFileSync} from 'node:fs';
import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
export type Identity={userId:string;workspaceId:string;email:string};
export type LoginResult={identity:Identity;token:string;expiresAt:string};
export type AuthErrorCode='AUTH_INVALID'|'AUTH_REQUIRED'|'AUTH_EXISTS'|'AUTH_LIMIT'|'AUTH_UNAVAILABLE'|'SESSION_CHANGED';
export class AuthError extends Error{constructor(readonly code:AuthErrorCode){super(code);}}
const migrationUrl=new URL('../../../../../../db/migrations/002_demo_auth.sql',import.meta.url);
const version='002_demo_auth';
export const SESSION_SECONDS=8*60*60;
const tokenPattern=/^[a-f0-9]{64}$/;
export const validToken=(v:unknown):v is string=>typeof v==='string'&&tokenPattern.test(v);
const hashToken=(v:string)=>createHash('sha256').update(v,'ascii').digest('hex');
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function credentials(body:unknown){
 if(!record(body)||Object.keys(body).length!==2||typeof body.email!=='string'||typeof body.password!=='string')throw new AuthError('AUTH_INVALID');
 const email=body.email.trim().toLowerCase(),password=body.password;
 if(email.length<3||email.length>254||!(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email))||email.includes('..')||email.startsWith('.')||email.includes('.@')||Array.from(password).length<15||Buffer.byteLength(password,'utf8')>128||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(password))throw new AuthError('AUTH_INVALID');
 return {email,password};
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
 constructor(private readonly pool:Pool){pool.on('error',()=>{});}
 private async safe<T>(work:()=>Promise<T>):Promise<T>{try{return await work();}catch(e){if(e instanceof AuthError)throw e;throw new AuthError('AUTH_UNAVAILABLE');}}
 private async tx<T>(work:(c:PoolClient)=>Promise<T>):Promise<T>{
  return this.safe(async()=>{const c=await this.pool.connect();let discard=false;try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");const result=await work(c);await c.query('COMMIT');return result;}catch(e){try{await c.query('ROLLBACK');}catch{discard=true;}throw e;}finally{c.release(discard);}});
 }
 async migrate(){
  const sql=readFileSync(migrationUrl,'utf8'),checksum=createHash('sha256').update(sql).digest('hex');
  await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);const r=await c.query('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);if(r.rowCount){if(r.rows[0].checksum!==checksum)throw new AuthError('AUTH_UNAVAILABLE');return;}await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);});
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
  const {email,password}=credentials(body);
  return this.throttle.run(email,()=>this.safe(async()=>{
   const r=await this.pool.query<IdentityRow&{password_salt:string;password_hash:string}>('SELECT u.id AS user_id,w.id AS workspace_id,u.email,u.password_salt,u.password_hash FROM sp_demo_users u JOIN sp_demo_workspaces w ON w.owner_id=u.id WHERE u.email=$1',[email]);
   const row=r.rows[0];const actual=await derive(password,row?.password_salt??'0'.repeat(64));const expected=Buffer.from(row?.password_hash??'0'.repeat(128),'hex');
   if(!timingSafeEqual(actual,expected)||!row)throw new AuthError('AUTH_REQUIRED');
   return this.tx(c=>this.issue(c,identity(row),previous));
  }));
 }
 async session(token:unknown):Promise<Identity>{
  if(!validToken(token))throw new AuthError('AUTH_REQUIRED');
  return this.safe(async()=>{const r=await this.pool.query<IdentityRow>('SELECT s.user_id,s.workspace_id,u.email FROM sp_demo_sessions s JOIN sp_demo_users u ON u.id=s.user_id JOIN sp_demo_workspaces w ON w.id=s.workspace_id AND w.owner_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now()',[hashToken(token)]);if(!r.rowCount)throw new AuthError('AUTH_REQUIRED');return identity(r.rows[0]);});
 }
 async logout(token:unknown){if(validToken(token))await this.safe(()=>this.pool.query('DELETE FROM sp_demo_sessions WHERE token_hash=$1',[hashToken(token)]));}
 async close(){await this.pool.end();}
}
export async function openAuthStore(config:PoolConfig){const store=new PostgresAuthStore(new Pool({...config,max:3}));try{await store.migrate();return store;}catch(e){await store.close().catch(()=>{});throw e;}}
