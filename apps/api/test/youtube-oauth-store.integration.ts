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
import {YouTubeOAuthClient,validateYouTubeCredential} from '../src/youtube-oauth-client.ts';
import {YouTubeCredentialVault,YouTubeVaultError} from '../src/youtube-credential-vault.ts';
import {openYouTubeOAuthStore,type YouTubeOAuthStore} from '../src/youtube-oauth-store.ts';
import {createYouTubeHttpsServer} from '../src/youtube-https.ts';

const HOST='app.example.test',ORIGIN='https://'+HOST,RETURN_META={'sec-fetch-mode':'navigate','sec-fetch-dest':'document','sec-fetch-site':'cross-site'};
const scopes='https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload';
const pw=randomBytes(24).toString('hex'),vaultKey=randomBytes(32);
const vault=new YouTubeCredentialVault(new Map([[1,vaultKey]]),1);
const ytCfg={clientId:'99999-test.apps.googleusercontent.com',clientSecret:randomBytes(24).toString('hex'),redirectUri:ORIGIN+'/oauth/callback/youtube'};
let db:Pool,config:PoolConfig,store:YouTubeOAuthStore,other:YouTubeOAuthStore,auth:Awaited<ReturnType<typeof openAuthStore>>,alice:LoginResult,bob:LoginResult;
let tlsServer:HttpsServer,tlsCert:Buffer,tlsPort:number,tlsTemp:string;
let exchanges=0,refreshes=0,revokes=0;

const client=new YouTubeOAuthClient(ytCfg,async(raw,init)=>{
 const url=new URL(raw);assert.equal(init.redirect,'error');
 if(url.href==='https://oauth2.googleapis.com/token'){
  const body=init.body as URLSearchParams;
  if(body.get('grant_type')==='authorization_code'){
   exchanges++;assert(body.get('code_verifier')!.length>=43);
   return Response.json({access_token:'ya29.pg-access',refresh_token:'1//04pg-refresh',expires_in:3599,token_type:'Bearer',scope:scopes});
  }
  refreshes++;
  return Response.json({access_token:'ya29.pg-refreshed',expires_in:3599,token_type:'Bearer',scope:scopes});
 }
 if(url.href==='https://oauth2.googleapis.com/revoke'){revokes++;return new Response('',{status:200});}
 assert.equal(url.href,'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
 return Response.json({items:[{id:'UC_pg_channel_1',snippet:{title:'Canal Integración'}}]});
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
 assert.equal(process.env.SOCIAL_YOUTUBE_TEST_DB_NAME,'socialpublish_youtube_test');
 config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_youtube_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const demo=await openPostgresStore(config);await demo.close();
 auth=await openAuthStore(config);db=new Pool(config);
 store=await openYouTubeOAuthStore(config,vault,client);other=await openYouTubeOAuthStore(config,vault,client);
 alice=await auth.register({email:'yt-alice@example.test',password:pw},null);bob=await auth.register({email:'yt-bob@example.test',password:pw},null);
 tlsTemp=await mkdtemp(join(tmpdir(),'sp-yt-https-'));const key=join(tlsTemp,'key.pem'),cert=join(tlsTemp,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+HOST,'-addext','subjectAltName=DNS:'+HOST,'-keyout',key,'-out',cert],{stdio:'ignore'});
 tlsCert=await readFile(cert);tlsServer=createYouTubeHttpsServer({key:await readFile(key),cert:tlsCert},auth,store);
 await new Promise<void>(r=>tlsServer.listen(0,'127.0.0.1',r));const a=tlsServer.address();assert(a&&typeof a!=='string');tlsPort=a.port;
});
after(async()=>{
 if(tlsServer){tlsServer.closeAllConnections();await new Promise<void>(r=>tlsServer.close(()=>r()));}
 if(tlsTemp)await rm(tlsTemp,{recursive:true,force:true});
 await Promise.all([db?.end(),store?.close(),other?.close(),auth?.close()]);
});

test('YouTube HTTPS PKCE flow persists encrypted verifier and credential, isolates tenants and blocks replay',async()=>{
 const begin=await post('/oauth/youtube/begin');assert.equal(begin.status,303);
 const redirect=new URL(begin.headers.location!);assert.equal(redirect.origin,'https://accounts.google.com');assert.equal(redirect.searchParams.get('code_challenge_method'),'S256');
 const ticket=begin.headers['set-cookie']![0].split(';')[0];assert(ticket.startsWith('__Host-sp-youtube-return='));
 const st=redirect.searchParams.get('state')!;
 const flowRow=(await db.query('SELECT * FROM sp_provider_youtube_flows WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert(!JSON.stringify(flowRow).includes(st));
 const cb=await reqHttps('/oauth/callback/youtube?code=4/0fixture&state='+st,'GET',{...RETURN_META,Cookie:ticket});
 assert.equal(cb.headers.location,'/oauth/youtube/result?result=returned');assert.equal(exchanges,1);
 const replay=await reqHttps('/oauth/callback/youtube?code=4/0fixture&state='+st,'GET',{...RETURN_META,Cookie:ticket});
 assert.equal(replay.headers.location,'/oauth/youtube/result?result=retry');assert.equal(exchanges,1);
 const status=await reqHttps('/oauth/youtube/status','GET',{Cookie:session()});
 assert.deepEqual(JSON.parse(status.body),{provider:'youtube',state:'active',account:{id:'UC_pg_channel_1',displayName:'Canal Integración'}});
 const bobStatus=await reqHttps('/oauth/youtube/status','GET',{Cookie:session(bob)});
 assert.deepEqual(JSON.parse(bobStatus.body),{provider:'youtube',state:'disconnected'});
 const connRow=(await db.query('SELECT * FROM sp_provider_youtube_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert(!JSON.stringify(connRow).includes('ya29.pg-access'));assert(!JSON.stringify(connRow).includes('1//04pg-refresh'));
 assert.throws(()=>vault.open({workspaceId:bob.identity.workspaceId,id:connRow.id,revision:connRow.revision,purpose:'youtube_connection',configurationFingerprint:client.configurationFingerprint()},connRow.envelope,validateYouTubeCredential),YouTubeVaultError);
});

test('YouTube fenced refresh rotates revision once across pools and HTTPS revoke removes connection',async()=>{
 const row=(await db.query('SELECT * FROM sp_provider_youtube_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 const binding={workspaceId:alice.identity.workspaceId,id:row.id,revision:row.revision,purpose:'youtube_connection' as const,configurationFingerprint:client.configurationFingerprint()};
 const cred=vault.open(binding,row.envelope,validateYouTubeCredential);
 const due=vault.seal(binding,{...cred,accessExpiresAt:Date.now()+60_000},validateYouTubeCredential);
 await db.query('UPDATE sp_provider_youtube_connections SET envelope=$1 WHERE workspace_id=$2',[JSON.stringify(due),alice.identity.workspaceId]);
 const results=await Promise.all(Array.from({length:8},(_,i)=>(i%2?store:other).refresh(alice.identity,alice.token)));
 assert(results.every(r=>['active','refreshing'].includes(r.state)));assert.equal(refreshes,1);
 const updated=(await db.query('SELECT revision FROM sp_provider_youtube_connections WHERE workspace_id=$1',[alice.identity.workspaceId])).rows[0];
 assert.equal(updated.revision,2);
 assert.equal((await post('/oauth/youtube/revoke')).status,400);
 const revoked=await post('/oauth/youtube/revoke',{confirm:'yes'});assert.equal(revoked.status,303);assert.equal(revoked.headers.location,'/oauth/youtube/connect');
 assert.equal(revokes,1);assert.equal((await store.inspect(alice.identity,alice.token)).state,'disconnected');
});
