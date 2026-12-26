import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer as httpServer,type IncomingHttpHeaders} from 'node:http';
import {request,type Server} from 'node:https';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createMvpHttpsServer,mvpOrigin} from '../src/mvp-https.ts';
import type {MetaOAuthStore} from '../src/meta-oauth-store.ts';
import type {TikTokOAuthStore} from '../src/tiktok-oauth-store.ts';
import type {YouTubeOAuthStore} from '../src/youtube-oauth-store.ts';
import type {BilibiliOAuthStore} from '../src/bilibili-oauth-store.ts';
import {AuthError} from '../src/auth-store.ts';
const host='app.example.test',origin='https://'+host;
const token='a'.repeat(64),who={userId:'32165498-1234-4321-8123-123456789abc',workspaceId:'12345678-1234-4321-8123-123456789abc',email:'fixture@example.test'};
let server:Server,web:ReturnType<typeof httpServer>,cert:Buffer,port:number,temp:string,upstream=0;
const auth={session:async(v:unknown)=>{if(v!==token)throw new AuthError('AUTH_REQUIRED');return who;}};
const meta={registeredRedirectUri:(p:string)=>origin+'/oauth/callback/'+p,inspect:async(_w:unknown,_t:unknown,p:string)=>({provider:p,state:p==='instagram'||p==='threads'?'active':'selection_required',...(p==='instagram'||p==='threads'?{account:{id:'42',displayName:'test'}}:{})})} as MetaOAuthStore;
const tiktok={registeredRedirectUri:()=>origin+'/oauth/callback/tiktok',inspect:async()=>({provider:'tiktok',state:'disconnected'})} as unknown as TikTokOAuthStore;
const youtube={registeredRedirectUri:()=>origin+'/oauth/callback/youtube',inspect:async()=>({provider:'youtube',state:'active',account:{id:'UC_1',displayName:'Canal Demo'}})} as unknown as YouTubeOAuthStore;
const bilibili={registeredRedirectUri:()=>origin+'/oauth/callback/bilibili',inspect:async()=>({provider:'bilibili',state:'active',account:{id:'bili_open_1',displayName:'Creador Bilibili'}})} as unknown as BilibiliOAuthStore;
type Reply={status:number;headers:IncomingHttpHeaders;body:string};
function get(path:string,method='GET',headers:Record<string,string>={},body?:string):Promise<Reply>{return new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port,servername:host,ca:cert,path,method,headers:{Host:host,...headers,...(body?{'Content-Length':String(Buffer.byteLength(body))}:{})}},res=>{let text='';res.setEncoding('utf8');res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body:text}));});req.on('error',reject);req.end(body);});}
before(async()=>{temp=await mkdtemp(join(tmpdir(),'sp-mvp-'));const key=join(temp,'key.pem'),crt=join(temp,'cert.pem');execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',crt],{stdio:'ignore'});cert=await readFile(crt);
 web=httpServer((req,res)=>{upstream++;let data='';req.on('data',d=>data+=d);req.on('end',()=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({path:req.url,host:req.headers.host,origin:req.headers.origin,body:data}));});});await new Promise<void>(r=>web.listen(0,'127.0.0.1',r));const privateAddress=web.address();assert(privateAddress&&typeof privateAddress!=='string');
 server=createMvpHttpsServer({key:await readFile(key),cert},origin,auth,{meta,enabled:['instagram','facebook','threads'],tiktok,youtube,bilibili},privateAddress.port);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const address=server.address();assert(address&&typeof address!=='string');port=address.port;
});
after(async()=>{server?.closeAllConnections();web?.closeAllConnections();await Promise.all([server&&new Promise<void>(r=>server.close(()=>r())),web&&new Promise<void>(r=>web.close(()=>r()))]);if(temp)await rm(temp,{recursive:true,force:true});});
test('single canonical https origin, mismatched callback and alternate origin invalid',()=>{assert.equal(mvpOrigin(origin),origin);for(const x of ['http://app.example.test',origin+'/',origin+':8443','https://a.local','https://127.0.0.1','https://u:p@app.example.test'])assert.throws(()=>mvpOrigin(x));assert.throws(()=>createMvpHttpsServer({},origin,auth,{enabled:[],tiktok:{registeredRedirectUri:()=>origin+'/other'} as TikTokOAuthStore}));});
test('fixed private web upstream receives allowed paths and exact host, auth POST body preserved',async()=>{const r=await get('/?section=accounts');assert.equal(r.status,200);assert.equal(JSON.parse(r.body).host,host);assert.equal(r.headers['strict-transport-security'],'max-age=31536000');const body=JSON.stringify({email:'fixture@example.test'});const login=await get('/api/demo/auth/login','POST',{'origin':origin,'sec-fetch-site':'same-origin','content-type':'application/json'},body);assert.equal(login.status,200);assert.equal(JSON.parse(login.body).body,body);});
test('six independent live status endpoints route directly over TLS, config never reveals credentials',async()=>{const before=upstream,config=await get('/oauth/config');assert.deepEqual(JSON.parse(config.body),{mode:'live_connections',providers:['instagram','facebook','threads','tiktok','youtube','bilibili'],publicationEnabled:false});for(const [provider,state] of [['instagram','active'],['facebook','selection_required'],['threads','active'],['tiktok','disconnected'],['youtube','active'],['bilibili','active']]){assert.equal((await get('/oauth/'+provider+'/status')).status,401);const r=await get('/oauth/'+provider+'/status','GET',{cookie:'__Host-sp-session='+token,'sec-fetch-site':'same-origin'});assert.equal(r.status,200);assert.equal(JSON.parse(r.body).state,state);assert(!r.body.includes(token));}assert.equal(upstream,before);});
test('unknown provider, traversal, proxy header injection and cross-origin auth fail closed',async()=>{const before=upstream;for(const [path,headers] of [['/oauth/other/status',{}],['//evil.example',{}],['/%2e%2e/oauth/config',{}],['/api/demo/auth/session',{'x-forwarded-proto':'https'}],['/',{host:'evil.example'}]] as [string,Record<string,string>][])assert([400,403,404].includes((await get(path,'GET',headers)).status));assert.equal((await get('/api/demo/auth/login','POST',{'origin':'https://evil.example','sec-fetch-site':'cross-site'},'{}')).status,403);assert.equal(upstream,before);});
test('no sandbox OAuth or simulated remote writes reach the private upstream',async()=>{const before=upstream;for(const path of ['/api/demo/oauth/connections','/api/demo/queue/publications','/api/demo/publications','/api/demo/auth/register'])assert.equal((await get(path,'POST',{'origin':origin,'sec-fetch-site':'same-origin'},'{}')).status,403);assert.equal(upstream,before);});
test('opt-in live handlers receive only delegated routes; connections-only server returns 404',async()=>{
 assert.equal((await get('/api/live/jobs')).status,404);assert.equal((await get('/provider-media/'+'a'.repeat(64))).status,404);
});

test('SEC-01 HTTPS quota gates provider and API dispatch, no forwarded IP spoof, fails closed',async()=>{
 const calls:Array<{category:string,peer:unknown}>=[];let decision:'allow'|'deny'|'unavailable'='deny';
 const quota={admit:async(category:string,peer:unknown)=>{calls.push({category,peer});if(decision==='unavailable')throw new Error('private diagnostic');return decision==='deny'?{allowed:false as const,retryAfter:17}:{allowed:true as const};}};
 const key=await readFile(join(temp,'key.pem'));const a=web.address();assert(a&&typeof a!=='string');
 const protectedServer=createMvpHttpsServer({key,cert},origin,auth,{meta,enabled:['instagram','facebook'],tiktok},a.port,undefined,quota);
 const originalPort=port;
 try{await new Promise<void>(r=>protectedServer.listen(0,'127.0.0.1',r));const b=protectedServer.address();assert(b&&typeof b!=='string');port=b.port;
  const before=upstream;
  const denied=await get('/api/demo/auth/login','POST',{origin,'sec-fetch-site':'same-origin','content-type':'application/json'},'{}');
  assert.equal(denied.status,429);assert.equal(denied.headers['retry-after'],'17');assert.equal(JSON.parse(denied.body).error.code,'RATE_LIMITED');
  assert.equal(upstream,before);assert.deepEqual(calls,[{category:'auth',peer:'127.0.0.1'}]);
  assert.equal((await get('/oauth/instagram/status','GET',{'x-forwarded-for':'203.0.113.1'})).status,403);assert.equal(calls.length,1);
  assert.equal((await get('/oauth/instagram/status','GET',{cookie:'__Host-sp-session='+token,'sec-fetch-site':'same-origin'})).status,429);assert.equal(upstream,before);
  decision='unavailable';const unavailable=await get('/oauth/config');assert.equal(unavailable.status,503);assert.equal(JSON.parse(unavailable.body).error.code,'RATE_LIMIT_UNAVAILABLE');assert(!unavailable.body.includes('private diagnostic'));
  decision='allow';assert.equal((await get('/api/demo/auth/login','POST',{origin,'sec-fetch-site':'same-origin','content-type':'application/json'},'{}')).status,200);assert.equal(upstream,before+1);
 }finally{port=originalPort;protectedServer.closeAllConnections();await new Promise<void>(r=>protectedServer.close(()=>r()));}
});
