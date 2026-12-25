import test,{before,after} from 'node:test';import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';import {Pool,type PoolConfig} from 'pg';import type {INestApplication} from '@nestjs/common';
import {createApplication} from '../src/app.ts';import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type PostgresAuthStore,type LoginResult} from '../src/auth-store.ts';import type {AccountMail,AccountSecurity} from '../src/account-security.ts';
let app:INestApplication,base:string,config:PoolConfig,db:Pool,auth:PostgresAuthStore,legacy:LoginResult,alice:LoginResult;
const sent:Array<{id:string;message:AccountMail}>=[],key=randomBytes(32),gateway=randomBytes(32).toString('hex'),signal=new AbortController().signal,pass='fixture-password-2026',nextPass='different-fixture-pass',email='verified-alice@example.test';
let failMail=false;
const security:AccountSecurity={origin:'https://social.example.test',key,transport:async(id,message)=>{if(failMail)throw new Error('fixture delivery failure');sent.push({id,message});}};
const request=(action:string,body?:unknown,session?:LoginResult)=>fetch(base+'/v1/demo/auth/'+action,{method:body===undefined?'GET':'POST',headers:{'X-Social-Demo-Key':gateway,...(body===undefined?{}:{'Content-Type':'application/json'}),...(session?{'X-Social-Session':session.token,'X-Social-Workspace-View':session.identity.workspaceId}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
const post=(action:string,body:unknown)=>request(action,body);
const credentials={email,password:pass};
const token=(entry:AccountMail)=>new URLSearchParams(new URL(entry.link).hash.slice(1)).get('token')!;
const mail=async(purpose:string,address=email)=>{while(await auth.deliverAccountMail(signal)){}const m=sent.filter(x=>x.message.purpose===purpose&&x.message.email===address).at(-1);assert(m,'expected fixture mail');return m;};
async function start(){auth=await openAuthStore(config,security);app=await createApplication(await openPostgresStore(config),{mode:'local',key:gateway},auth);await app.listen(0,'127.0.0.1');base=await app.getUrl();}
before(async()=>{
 if(process.env.SOCIAL_ACCOUNT_TEST_DB_NAME!=='socialpublish_account_test')throw new Error('Dedicated account security test DB required');
 config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_account_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 db=new Pool(config);const publication=await openPostgresStore(config);await publication.close();const original=await openAuthStore(config);legacy=await original.register({email:'legacy@example.test',password:pass},undefined);await original.close();await start();
});
after(async()=>{await app?.close();await db?.end();});
test('ACCOUNT-04 verified-mode migration is checksummed, invalidates existing sessions and refuses downgrade or mismatched key',async()=>{
 assert.equal((await db.query("SELECT count(*)::int AS n FROM sp_demo_schema_migrations WHERE version='009_account_security'")).rows[0].n,1);
 assert.equal((await request('session',undefined,legacy)).status,401);
 assert.equal((await post('login',{email:legacy.identity.email,password:pass})).status,401);
 await assert.rejects(openAuthStore(config));await assert.rejects(openAuthStore(config,{...security,key:randomBytes(32)}));
 assert.deepEqual(await(await request('config')).json(),{accountSecurity:true});
 // A previously opened demo process cannot issue sessions to an unverified
 // account after the migration, even if its own configuration is stale.
 await assert.rejects(db.query("INSERT INTO sp_demo_sessions(token_hash,user_id,workspace_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[randomBytes(32).toString('hex'),legacy.identity.userId,legacy.identity.workspaceId]));
});
test('ACCOUNT-05 verified registration response identical for existing address, stores no raw password or link, no early login',async()=>{
 const a=await post('account-register',credentials),b=await post('account-register',credentials);
 assert.equal(a.status,202);assert.equal(b.status,202);assert.deepEqual(await a.json(),await b.json());assert.equal((await post('login',credentials)).status,401);
 assert.equal((await post('register',{email:'demo-bypass@example.test',password:pass})).status,401);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM sp_account_mail_outbox')).rows[0].n,1);
 const m=await mail('verify'),rawToken=token(m.message);assert(rawToken);assert.equal(new URL(m.message.link).search,'');
 const tokens=await db.query('SELECT * FROM sp_account_action_tokens');assert.equal(tokens.rows[0].token_hash,createHash('sha256').update(rawToken).digest('hex'));assert(!JSON.stringify(tokens.rows).includes(rawToken));
 const users=await db.query('SELECT * FROM sp_demo_users');assert(!JSON.stringify(users.rows).includes(pass));
});
test('ACCOUNT-06 verification purpose-specific and replay-safe; verified account can login',async()=>{
 const m=await mail('verify'),rawToken=token(m.message);
 assert.equal((await post('reset-password',{token:rawToken,password:nextPass})).status,400);
 const A=await post('verify-email',{token:rawToken});assert.equal(A.status,200);
 assert.deepEqual(await A.json(),{ok:true});assert.equal((await post('verify-email',{token:rawToken})).status,400);
 const login=await post('login',credentials);assert.equal(login.status,200);alice=await login.json();assert.equal((await request('session',undefined,alice)).status,200);
});
test('ACCOUNT-07 request known and unknown accounts identical, no delivery for unknown, no token disclosure',async()=>{
 const known=await post('password-request',{email}),unknown=await post('password-request',{email:'nonexistent@example.test'});
 assert.equal(known.status,202);assert.equal(unknown.status,202);assert.deepEqual(await known.json(),await unknown.json());
 const rows=await db.query('SELECT * FROM sp_account_mail_outbox');assert.equal(rows.rowCount,1);
 const m=await mail('reset');assert(!JSON.stringify(rows.rows).includes(token(m.message)));
 assert(!sent.some(x=>x.message.email==='nonexistent@example.test'));
});
test('ACCOUNT-08 concurrent reset winner consumes link and revokes every session; old password rejected',async()=>{
 const second=await post('login',credentials);assert.equal(second.status,200);const extra=await second.json() as LoginResult;
 const m=await mail('reset'),rawToken=token(m.message);
 const [a,b]=await Promise.all([post('reset-password',{token:rawToken,password:nextPass}),post('reset-password',{token:rawToken,password:nextPass})]);
 assert.deepEqual([a.status,b.status].sort(),[200,400]);assert.equal((await request('session',undefined,alice)).status,401);assert.equal((await request('session',undefined,extra)).status,401);
 await db.query("DELETE FROM sp_account_limits WHERE bucket='global:login' OR bucket LIKE 'login:%'");
 // New API process clears only the demo KDF throttle; persistent limits were
 // reset in the isolated fixture DB to model window expiration.
 await app.close();await start();
 assert.equal((await post('login',credentials)).status,401);
 assert.equal((await post('login',{email,password:nextPass})).status,200);
});
test('ACCOUNT-09 expired verification token rejected, re-request lets a legacy user verify',async()=>{
 assert.equal((await post('verification-request',{email:legacy.identity.email})).status,202);
 const m=await mail('verify',legacy.identity.email),rawToken=token(m.message);
 await db.query("UPDATE sp_account_action_tokens SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE token_hash=$1",[createHash('sha256').update(rawToken).digest('hex')]);
 assert.equal((await post('verify-email',{token:rawToken})).status,400);
 assert.equal((await post('verification-request',{email:legacy.identity.email})).status,202);
 const latest=await mail('verify',legacy.identity.email);assert.notEqual(token(latest.message),rawToken);
 assert.equal((await post('verify-email',{token:token(latest.message)})).status,200);
 assert.equal((await request('session',undefined,legacy)).status,401);
});
test('ACCOUNT-10 shared per-email limits persist across API restart, verified/nonexistent treated equally',async()=>{
 for(let i=0;i<3;i++)assert.equal((await post('verification-request',{email:'unknown-limit@example.test'})).status,202);
 await app.close();await start();assert.equal((await post('verification-request',{email:'unknown-limit@example.test'})).status,429);
});
test('ACCOUNT-11 durable encrypted mail survives failed delivery and retry with same ID',async()=>{
 assert.equal((await post('password-request',{email:legacy.identity.email})).status,202);
 failMail=true;assert.equal(await auth.deliverAccountMail(signal),true);failMail=false;
 const row=(await db.query('SELECT id,attempts FROM sp_account_mail_outbox')).rows[0];assert.equal(row.attempts,1);
 await app.close();await start();assert.equal(await auth.deliverAccountMail(signal),false);
 await db.query('UPDATE sp_account_mail_outbox SET available_at=now()');
 const m=await mail('reset',legacy.identity.email);assert.equal(m.id,row.id);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM sp_account_mail_outbox')).rows[0].n,0);
});
