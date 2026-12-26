import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {request as httpsRequest,type Server as HttpsServer} from 'node:https';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {IncomingHttpHeaders} from 'node:http';
import {randomBytes} from 'node:crypto';
import {Pool,type PoolConfig} from 'pg';
import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';
import {openAuthStore,type LoginResult} from '../src/auth-store.ts';
import {BilibiliOAuthClient,validateBilibiliCredential} from '../src/bilibili-oauth-client.ts';
import {BilibiliCredentialVault,BilibiliVaultError} from '../src/bilibili-credential-vault.ts';
import {openBilibiliOAuthStore,type BilibiliOAuthStore} from '../src/bilibili-oauth-store.ts';
import {createBilibiliHttpsServer} from '../src/bilibili-https.ts';

const HOST='app.example.test',ORIGIN='https://'+HOST,RETURN_META={'sec-fetch-mode':'navigate','sec-fetch-dest':'document','sec-fetch-site':'cross-site'};
const scopes=['USER_INFO','ARC_BASE'];
const pw=randomBytes(24).toString('hex'),vaultKey=randomBytes(32);
const vault=new BilibiliCredentialVault(new Map([[1,vaultKey]]),1);
const biliCfg={clientId:'bili_app_key_pg',clientSecret:randomBytes(24).toString('hex'),redirectUri:ORIGIN+'/oauth/callback/bilibili'};
let db:Pool,config:PoolConfig,store:BilibiliOAuthStore,other:BilibiliOAuthStore,auth:Awaited<ReturnType<typeof openAuthStore>>,alice:LoginResult,bob:LoginResult;
let tlsServer:HttpsServer,tlsCert:Buffer,tlsPort:number,tlsTemp:string;
let exchanges=0,refreshes=0;

const client=new BilibiliOAuthClient(biliCfg,async(raw,init)=>{
 const url=new URL(raw);assert.equal(init.redirect,'error');
 if(url.href==='https://api.bilibili.com/x/account-oauth2/v1/token'){
  exchanges++;
  return Response.json({code:0,data:{access_token:'bili_pg_access',refresh_token:'bili_pg_refresh',expires_in:2592000,openid:'bili_pg_open_1',scopes}});
 }
 if(url.href==='https://api.bilibili.com/x/account-oauth2/v1/refresh_token'){
  refreshes++;
  return Response.json({code:0,data:{access_token:'bili_pg_refreshed',expires_in:2592000,openid:'bili_pg_open_1',scopes}});
 }
 assert.equal(url.href,'https://member.bilibili.com/arcopen/fn/user/account/info');
 const headers=init.headers as Record<string,string>;
 assert.equal(headers['x-bili-signature-version'],'2.0');
 assert.equal(headers['x-bili-accesskeyid'],biliCfg.clientId);
 return Response.json({code:0,data:{openid:'bili_pg_open_1',name:'Creador Bilibili PG'}});
});
type HTTPSReply={status:number;headers:IncomingHttpHeaders;body:string};
function reqHttps(path:string,method='GET',headers:Record<string,string>={},body?:string):Promise<HTTPSReply>{
 return new Promise((resolve,reject)=>{
  const r=httpsRequest({host:'127.0.0.1',port:tlsPort,servername:HOST,ca:tlsCert,path,method,headers:{Host:HOST,...headers,...(body!==undefined?{'Content-Length':String(Buffer.byteLength(body))}:{})}},res=>{let text='';res.setEncoding('utf8');res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body:text}));});
  r.on('error',reject);r.end(body);
 });
}
const session=(u=alice)=>'__Host-sp-session='+u.token;
const post=(path:string,fields:Record<string,string>={},headers:Record<string,string>={})=>reqHttps(path,'POST',{Cookie:session(),Origin:ORIGIN,'sec-fetch-site':'same-origin','Content-Type':'application/x-www-form-urlencoded',...headers},new URLSearchParams({workspace:alice.identity.workspaceId,...fields}).toString());

before(async()=>{
 assert.equal(process.env.SOCIAL_BILIBILI_TEST_DB_NAME,'socialpublish_bilibili_test');
 config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_bilibili_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const demo=await openPostgresStore(config);await demo.close();
 auth=await openAuthStore(config);db=new Pool(config);
 store=await openBilibiliOAuthStore(config,vault,client);other=await openBilibiliOAuthStore(config,vault,client);
 alice=await auth.register({email:'bili-alice@example.test',password:pw},null);bob=await auth.register({email:'bili-bob@example.test',password:pw},null);
 tlsTemp=await mkdtemp(join(tmpdir(),'sp-bili-https-'));const key=join(tlsTemp,'key.pem'),cert=join(tlsTemp,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+HOST,'-addext','subjectAltName=DNS:'+HOST,'-keyout',key,'-out',cert],{stdio:'ignore'});
 tlsCert=await readFile(cert);tlsServer=createBilibiliHttpsServer({key:await readFile(key),cert:tlsCert},auth,store);
 await new Promise<void>(r=>tlsServer.listen(0,'127.0.0.1',r));const a=tlsServer.address();assert(a&&typeof a!=='string');tlsPort=a.port;
});
after(async()=>{
 if(tlsServer){tlsServer.closeAllConnections();await new Promise<void>(r=>tlsServer.close(()=>r()));}
 if(tlsTemp)await rm(tlsTemp,{recursive:true,force:true});
 await Promise.all([db?.end(),store?.close(),other?.close(),auth?.close()]);
});

test('Bilibili HTTPS OAuth persists hashed state and encrypted credential, isolates tenants and blocks replay',async()=>{
 const begin=await post('/oauth/bilibili/begin');assert.equal(begin.status,303);
 const redirect=new URL(begin.headers.location!);assert.equal(redirect.origin,'https://account.bilibili.com');assert.equal(redirect.pathname,'/pc/account-zn/auth');
 const ticket=begin.headers['set-cookie']![0].split(';')[0];assert(ticket.startsWith('__Host-sp-bilibili-return='));
 const st=redirect.searchParams.get('state')!;
 const flowRow=(await db.query('SELECT * FROM sp_provider_bilibili_flows WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert(!JSON.stringify(flowRow).includes(st));
 const cb=await reqHttps('/oauth/callback/bilibili?code=bili-fixture-code&state='+st,'GET',{...RETURN_META,Cookie:ticket});
 assert.equal(cb.headers.location,'/oauth/bilibili/result?result=returned');assert.equal(exchanges,1);
 const replay=await reqHttps('/oauth/callback/bilibili?code=bili-fixture-code&state='+st,'GET',{...RETURN_META,Cookie:ticket});
 assert.equal(replay.headers.location,'/oauth/bilibili/result?result=retry');assert.equal(exchanges,1);
 const status=await reqHttps('/oauth/bilibili/status','GET',{Cookie:session()});
 assert.deepEqual(JSON.parse(status.body),{provider:'bilibili',state:'active',account:{id:'bili_pg_open_1',displayName:'Creador Bilibili PG'}});
 const bobStatus=await reqHttps('/oauth/bilibili/status','GET',{Cookie:session(bob)});
 assert.deepEqual(JSON.parse(bobStatus.body),{provider:'bilibili',state:'disconnected'});
 const connRow=(await db.query('SELECT * FROM sp_provider_bilibili_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert(!JSON.stringify(connRow).includes('bili_pg_access'));assert(!JSON.stringify(connRow).includes('bili_pg_refresh'));
 assert.throws(()=>vault.open({workspaceId:bob.identity.workspaceId,id:connRow.id,revision:connRow.revision,purpose:'bilibili_connection',configurationFingerprint:client.configurationFingerprint()},connRow.envelope,validateBilibiliCredential),BilibiliVaultError);
});

test('Bilibili fenced refresh rotates revision once across pools and HTTPS disconnect removes local connection',async()=>{
 const row=(await db.query('SELECT * FROM sp_provider_bilibili_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 const binding={workspaceId:alice.identity.workspaceId,id:row.id,revision:row.revision,purpose:'bilibili_connection' as const,configurationFingerprint:client.configurationFingerprint()};
 const cred=vault.open(binding,row.envelope,validateBilibiliCredential);
 const due=vault.seal(binding,{...cred,accessExpiresAt:Date.now()+60_000},validateBilibiliCredential);
 await db.query('UPDATE sp_provider_bilibili_connections SET envelope=$1 WHERE workspace_id=$2',[JSON.stringify(due),alice.identity.workspaceId]);
 const results=await Promise.all(Array.from({length:8},(_,i)=>(i%2?store:other).refresh(alice.identity,alice.token)));
 assert(results.every(r=>['active','refreshing'].includes(r.state)));assert.equal(refreshes,1);
 const updated=(await db.query('SELECT revision FROM sp_provider_bilibili_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert.equal(updated.revision,2);
 assert.equal((await post('/oauth/bilibili/disconnect')).status,400);
 const disconnected=await post('/oauth/bilibili/disconnect',{confirm:'yes'});assert.equal(disconnected.status,303);assert.equal(disconnected.headers.location,'/oauth/bilibili/connect');
 assert.equal((await store.inspect(alice.identity,alice.token)).state,'disconnected');
});
