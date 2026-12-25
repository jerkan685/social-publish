import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {createServer as reservePort} from 'node:net';
import {request} from 'node:https';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool,type PoolConfig} from 'pg';
import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';
import {categories,openIngressQuota,type PostgresIngressQuota} from '../src/ingress-rate-limit.ts';
let config:PoolConfig,inspect:Pool,a:PostgresIngressQuota,b:PostgresIngressQuota;
const key=randomBytes(32),workspace='12345678-1234-4321-8123-123456789abc';
before(async()=>{
 if(process.env.SOCIAL_INGRESS_TEST_DB_NAME!=='socialpublish_ingress_test')throw new Error('Disposable ingress DB required');
 config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_ingress_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const base=await openPostgresStore(config);await base.close();
 inspect=new Pool(config);a=await openIngressQuota(config,key);b=await openIngressQuota(config,key);
});
after(async()=>{await Promise.allSettled([a?.close(),b?.close(),inspect?.end()]);});
async function awayFromBoundary(){
 const time=await inspect.query<{ms:number}>("SELECT (extract(epoch FROM clock_timestamp())::numeric%60*1000)::int AS ms");
 const ms=time.rows[0].ms;if(ms>55000)await new Promise(r=>setTimeout(r,60_200-ms));
}
test('SEC-01 independent ingress pools share atomic peer limits and retain no raw peer',async()=>{
 await awayFromBoundary();
 const responses=await Promise.all(Array.from({length:24},(_,i)=>(i%2?a:b).admit('auth',i%2?'192.0.2.55':'::ffff:192.0.2.55')));
 assert.equal(responses.filter(r=>r.allowed).length,categories.auth.client);
 assert(responses.filter(r=>!r.allowed).every(r=>r.retryAfter>=1&&r.retryAfter<=60));
 const rows=await inspect.query<{client_key:string;requests:number}>("SELECT client_key,requests FROM sp_ingress_rate_limits WHERE category='auth'");
 assert.equal(rows.rows.length,2);assert(rows.rows.every(x=>x.requests===categories.auth.client));
 assert(!JSON.stringify(rows.rows).includes('192.0.2.55'));
 assert.equal((await b.admit('auth','192.0.2.56')).allowed,true);
});
test('SEC-01 exhausted global quota denies new peers without creating rows; stale windows cleaned',async()=>{
 await awayFromBoundary();
 await inspect.query("INSERT INTO sp_ingress_rate_limits(category,window_at,client_key,requests) VALUES('write',date_trunc('minute',clock_timestamp())-interval '4 minutes','*',1),('write',date_trunc('minute',clock_timestamp()),'*',$1)",[categories.write.total-1]);
 assert.equal((await a.admit('write','203.0.113.1')).allowed,true);
 assert.equal((await b.admit('write','203.0.113.2')).allowed,false);
 const rows=await inspect.query<{client_key:string;requests:number}>("SELECT client_key,requests FROM sp_ingress_rate_limits WHERE category='write'");
 assert.equal(rows.rows.length,2);assert.equal(rows.rows.find(x=>x.client_key==='*')?.requests,categories.write.total);
});
test('SEC-01 workspace quotas are independent and survive reconnect; mismatching key rejected',async()=>{
 await awayFromBoundary();
 for(let i=0;i<categories.workspace_publish.client;i++)assert.equal((await a.admit('workspace_publish',workspace)).allowed,true);
 assert.equal((await b.admit('workspace_publish',workspace)).allowed,false);
 assert.equal((await b.admit('workspace_publish','12345678-1234-4321-8123-123456789abd')).allowed,true);
 await assert.rejects(openIngressQuota(config,randomBytes(32)),/Quota unavailable/);
 const stored=await inspect.query("SELECT client_key FROM sp_ingress_rate_limits WHERE category='workspace_publish'");
 assert(!JSON.stringify(stored.rows).includes(workspace));
});

test('SEC-01 real HTTPS bootstrap requires quota key and enforces shared DB limits with renewal enabled (no connections)',{timeout:30000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'sp-ingress-entry-')),keyPath=join(temp,'rate-key'),vaultPath=join(temp,'vault-key'),secretPath=join(temp,'fixture-key'),tlsKey=join(temp,'tls-key.pem'),tlsCert=join(temp,'tls-cert.pem');
 const host='app.example.test',origin='https://'+host;let running:ChildProcess|undefined;
 const exit=(p:ChildProcess)=>new Promise<number|null>(resolve=>{if(p.exitCode!==null)return resolve(p.exitCode);p.once('exit',resolve);});
 try{
  await writeFile(keyPath,key.toString('hex'),{mode:0o600});await writeFile(vaultPath,randomBytes(32).toString('hex'),{mode:0o600});await writeFile(secretPath,randomBytes(32).toString('hex'),{mode:0o600});
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',tlsKey,'-out',tlsCert],{stdio:'ignore'});
  const reservation=reservePort();await new Promise<void>(r=>reservation.listen(0,'127.0.0.1',r));const ad=reservation.address();assert(ad&&typeof ad!=='string');const port=ad.port;await new Promise<void>(r=>reservation.close(()=>r()));
  const env={...process.env,SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:String(process.env.SOCIAL_TEST_DB_PORT),SOCIAL_DB_NAME:'socialpublish_ingress_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE,SOCIAL_ACCOUNT_SECURITY_MODE:'off',SOCIAL_MVP_MODE:'connections',SOCIAL_MVP_ORIGIN:origin,SOCIAL_MVP_PORT:String(port),SOCIAL_MVP_PROVIDERS:'instagram',SOCIAL_INSTAGRAM_CLIENT_ID:'12345',SOCIAL_INSTAGRAM_SECRET_FILE:secretPath,SOCIAL_META_VAULT_FILE:vaultPath,SOCIAL_TLS_KEY_FILE:tlsKey,SOCIAL_TLS_CERT_FILE:tlsCert,SOCIAL_OAUTH_RENEWAL:'enabled',SOCIAL_RATE_LIMIT_KEY_FILE:keyPath};
  const program=new URL('../src/mvp-main.js',import.meta.url);
  const child=(overrides:Record<string,string>={})=>spawn(process.execPath,[program.pathname],{env:{...env,...overrides},stdio:'ignore'});
  assert.equal(await exit(child({SOCIAL_RATE_LIMIT_KEY_FILE:''})),1);
  assert.equal(await exit(child({SOCIAL_OAUTH_RENEWAL:'unexpected'})),1);
  await awayFromBoundary();running=child();
  const ca=await readFile(tlsCert);
  function get(){return new Promise<{status:number;retry:number}>((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port,servername:host,ca,path:'/oauth/config',headers:{host}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode!,retry:Number(res.headers['retry-after']??0)}));});req.on('error',reject);req.end();});}
  let status=0;for(let i=0;i<100;i++){try{status=(await get()).status;break}catch{await new Promise(r=>setTimeout(r,50));}}
  assert.equal(status,200);
  // Prepopulate a nearly-bound window using an actual accepted row and then
  // prove the real entry point crosses the bound, without a provider request.
  await inspect.query("UPDATE sp_ingress_rate_limits SET requests=$1 WHERE category='read' AND client_key<>'*' AND window_at=date_trunc('minute',clock_timestamp())",[categories.read.client-1]);
  assert.equal((await get()).status,200);const blocked=await get();assert.equal(blocked.status,429);assert(blocked.retry>=1&&blocked.retry<=60);
  running.kill('SIGTERM');assert.equal(await exit(running),0);running=undefined;
 }finally{if(running){running.kill('SIGTERM');await exit(running);}await rm(temp,{recursive:true,force:true});}
});
