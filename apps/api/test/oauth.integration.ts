import test,{before,after} from 'node:test';import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';import {Pool,type PoolConfig} from 'pg';import type {INestApplication} from '@nestjs/common';
import {createApplication} from '../src/app.ts';import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type LoginResult} from '../src/auth-store.ts';import {openOAuthStore,decryptCredential} from '../src/oauth-store.ts';
let app:INestApplication,base:string,inspector:Pool,config:PoolConfig,alice:LoginResult,bob:LoginResult;const gateway=randomBytes(32).toString('hex'),vault=randomBytes(32);
const path='/v1/demo/oauth';
const call=(route:string,session?:LoginResult,body?:unknown,expected?:string)=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'X-Social-Demo-Key':gateway,...(session?{'X-Social-Session':session.token,'X-Social-Workspace-View':expected??session.identity.workspaceId}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
const begin=async(p:string,user:LoginResult)=>{const r=await call(path+'/'+p+'/begin',user,{});assert.equal(r.status,200);return r.json();};
const finish=(p:string,user:LoginResult,flow:any,decision='approve',grantedScopes=flow.requiredScopes)=>call(path+'/'+p+'/finish',user,{state:flow.state,decision,grantedScopes});
const list=async(user:LoginResult)=>{const r=await call(path+'/connections',user);assert.equal(r.status,200);return(await r.json()).connections;};
async function start(key=vault){app=await createApplication(await openPostgresStore(config),{mode:'local',key:gateway},await openAuthStore(config),await openOAuthStore(config,key));await app.listen(0,'127.0.0.1');base=await app.getUrl();}
before(async()=>{if(process.env.SOCIAL_OAUTH_TEST_DB_NAME!=='socialpublish_oauth_test')throw new Error('Disposable OAuth test DB required');config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_oauth_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});inspector=new Pool(config);await start();for(const [email,set]of [['oauth-alice@example.test',(x:LoginResult)=>alice=x],['oauth-bob@example.test',(x:LoginResult)=>bob=x]] as const){const r=await call('/v1/demo/auth/register',undefined,{email,password:'oauth-test-only-2026'});assert.equal(r.status,201);set(await r.json());}});
after(async()=>{await app?.close();await inspector?.end();});
test('OAuth integration requires valid user session and workspace',async()=>{assert.equal((await call(path+'/connections')).status,401);assert.equal((await call(path+'/connections',bob,undefined,alice.identity.workspaceId)).status,409);assert.equal((await list(alice)).length,6);assert((await list(alice)).every((x:any)=>x.status==='disconnected'));});
test('state stored as hash only; cross-workspace and cross-provider rejected without consuming legitimate state',async()=>{
 const flow=await begin('instagram',alice);assert.equal(flow.platform,'instagram');const rows=await inspector.query('SELECT * FROM sp_demo_oauth_states');assert(!JSON.stringify(rows.rows).includes(flow.state));assert.equal(rows.rows[0].state_hash,createHash('sha256').update(flow.state).digest('hex'));
 assert.equal((await finish('instagram',bob,flow)).status,409);assert.equal((await finish('facebook',alice,flow,'approve',['pages_show_list','pages_read_engagement','pages_manage_posts'])).status,409);
 const ok=await finish('instagram',alice,flow);assert.equal(ok.status,200);assert.equal((await ok.json()).outcome,'connected_simulated');assert.equal((await finish('instagram',alice,flow)).status,409);assert((await list(bob)).every((x:any)=>x.status==='disconnected'));
});
test('denial/partial permission consumes state without disturbing prior or other connection',async()=>{
 const f=await begin('facebook',alice);assert.equal((await (await finish('facebook',alice,f,'deny',[])).json()).outcome,'denied');assert.equal((await finish('facebook',alice,f)).status,409);
 const p=await begin('tiktok',alice);assert.equal((await (await finish('tiktok',alice,p,'approve',p.requiredScopes.slice(1))).json()).outcome,'missing_permissions');
 const status=await list(alice);assert.equal(status.find((c:any)=>c.platform==='instagram').status,'connected_simulated');assert.equal(status.find((c:any)=>c.platform==='facebook').status,'disconnected');assert.equal(status.find((c:any)=>c.platform==='tiktok').status,'disconnected');assert.equal(status.find((c:any)=>c.platform==='threads').status,'disconnected');assert.equal(status.find((c:any)=>c.platform==='youtube').status,'disconnected');assert.equal(status.find((c:any)=>c.platform==='bilibili').status,'disconnected');
});
test('new start invalidates older state; duplicate racing callbacks only one success',async()=>{
 const stale=await begin('facebook',alice),valid=await begin('facebook',alice);assert.equal((await finish('facebook',alice,stale)).status,409);const result=await Promise.all([finish('facebook',alice,valid),finish('facebook',alice,valid)]);assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);assert.equal((await list(alice)).filter((x:any)=>x.status==='connected_simulated').length,2);
});
test('expiry stops callback, and logout/relogin session cannot complete previous flow',async()=>{
 const f=await begin('tiktok',alice);await inspector.query("UPDATE sp_demo_oauth_states SET created_at=now()-interval '10 min',expires_at=now()-interval '1 min' WHERE workspace_id=$1 AND provider='tiktok'",[alice.identity.workspaceId]);assert.equal((await finish('tiktok',alice,f)).status,409);
 const prior=await begin('tiktok',bob);const login=await call('/v1/demo/auth/login',bob,{email:'oauth-bob@example.test',password:'oauth-test-only-2026'});assert.equal(login.status,200);bob=await login.json();assert.equal((await finish('tiktok',bob,prior)).status,409);
});
test('credentials encrypted with AAD; API returns no sensitive material and persists after restart',async()=>{
 const rows=await inspector.query('SELECT * FROM sp_demo_oauth_connections WHERE workspace_id=$1',[alice.identity.workspaceId]);assert.equal(rows.rowCount,2);
 for(const row of rows.rows){const token=decryptCredential(vault,alice.identity.workspaceId,row.provider,row.id,row);assert(!JSON.stringify(row).includes(token));assert(!JSON.stringify(await list(alice)).includes(token));assert(!JSON.stringify(await list(alice)).includes(row.encrypted_token));}
 await app.close();await start();assert.equal((await list(alice)).filter((x:any)=>x.status==='connected_simulated').length,2);
});
test('disconnect only selected platform and invalidates its pending state',async()=>{
 const flow=await begin('instagram',alice);const r=await call(path+'/instagram/disconnect',alice,{});assert.equal(r.status,200);assert.equal((await finish('instagram',alice,flow)).status,409);const current=await list(alice);assert.equal(current.find((c:any)=>c.platform==='instagram').status,'disconnected');assert.equal(current.find((c:any)=>c.platform==='facebook').status,'connected_simulated');
});
test('wrong vault key fails closed as reconnect required without exposing plaintext',async()=>{
 await app.close();await start(randomBytes(32));const current=await list(alice);assert.equal(current.find((c:any)=>c.platform==='facebook').status,'reconnect_required');assert.equal(current.find((c:any)=>c.platform==='facebook').linkedAt,null);
});
