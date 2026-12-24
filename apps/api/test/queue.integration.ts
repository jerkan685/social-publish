import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID,createHash} from 'node:crypto';import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,execFileSync,type ChildProcess} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import {once} from 'node:events';import {Pool,type PoolConfig} from 'pg';
import {createApplication} from '../src/app.ts';import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type LoginResult} from '../src/auth-store.ts';import {LocalMediaStore} from '../src/media-store.ts';import {openQueueStore,type PostgresQueueStore} from '../src/queue-store.ts';import {simulateClaim} from '../src/queue-worker.ts';import type {INestApplication} from '@nestjs/common';
let app:INestApplication,base:string,root:string,temp:string,validator:ChildProcess,alice:LoginResult,bob:LoginResult,video:Buffer,sha:string,asset:string,bobAsset:string,media:LocalMediaStore,config:PoolConfig,queue:PostgresQueueStore,db:Pool;
const gateway=randomBytes(32).toString('hex'),route='/v1/demo/queue/publications';
const call=(path:string,user?:LoginResult,method='GET',body?:unknown,extra:Record<string,string>={})=>fetch(base+path,{method,headers:{'X-Social-Demo-Key':gateway,...(user?{'X-Social-Session':user.token,'X-Social-Workspace-View':user.identity.workspaceId}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
const submit=(user:LoginResult,scenario='success',key=randomUUID(),assetId=asset,targets=[{platform:'instagram',caption:'ig'},{platform:'facebook',caption:'fb'},{platform:'tiktok',caption:'tt'}],at=new Date().toISOString())=>call(route,user,'POST',{assetId,assetSha256:sha,confirmed:true,consentedAt:at,targets,scenario},{'Idempotency-Key':key});
async function batch(user:LoginResult,id:string){const r=await call(route+'/'+id,user);assert.equal(r.status,200);return r.json();}
async function drain(){for(let n=0;n<20;n++){const claim=await queue.claim();if(!claim)return;assert(await queue.settle(claim,await simulateClaim(claim,media,root)));}throw new Error('Drain not bounded');}
async function readyJobs(){await db.query("UPDATE sp_demo_queue_jobs SET due_at=now() WHERE status='retry_wait'");}
before(async()=>{
 if(process.env.SOCIAL_QUEUE_TEST_DB_NAME!=='socialpublish_queue_test')throw new Error('Disposable queue DB required');temp=await mkdtemp(join(tmpdir(),'sp-queue-'));root=join(temp,'store');media=new LocalMediaStore(root);await media.init();validator=spawn(process.execPath,[resolve('../../infra/media-validator.mjs')],{env:{PATH:process.env.PATH,SOCIAL_MEDIA_ROOT:root},stdio:'ignore'});
 const path=join(temp,'file.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=size=160x240:rate=5','-t','1','-an','-c:v','libx264',path]);video=await readFile(path);sha=createHash('sha256').update(video).digest('hex');
 config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_queue_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const publication=await openPostgresStore(config),auth=await openAuthStore(config);queue=await openQueueStore(config);db=new Pool(config);app=await createApplication(publication,{mode:'local',key:gateway},auth,null,media,queue);await app.listen(0,'127.0.0.1');base=await app.getUrl();
 for(const [email,set]of [['queue-alice@example.test',(x:LoginResult)=>alice=x],['queue-bob@example.test',(x:LoginResult)=>bob=x]] as const){const r=await call('/v1/demo/auth/register',undefined,'POST',{email,password:'queue-fixture-only-2026'});assert.equal(r.status,201);set(await r.json());}
 asset=randomUUID();bobAsset=randomUUID();async function* bytes(){yield video;}await media.upload(alice.identity.workspaceId,asset,video.length,sha,bytes());await media.upload(bob.identity.workspaceId,bobAsset,video.length,sha,bytes());
});
after(async()=>{await app?.close();await db?.end();if(validator)await new Promise(r=>{validator.once('exit',r);validator.kill();});if(temp)await rm(temp,{recursive:true,force:true});});
test('durable authenticated enqueue: independent jobs, idempotency and workspace-scoped history',async()=>{
 assert.equal((await call(route)).status,401);const key=randomUUID(),at=new Date().toISOString();
 const accepted=await submit(alice,'success',key,asset,undefined,at);assert.equal(accepted.status,202);const created=await accepted.json();assert.equal(created.status,'in_progress');assert.equal(created.deliveries.length,3);assert(created.deliveries.every((d:any)=>d.status==='queued'&&d.attempts===0));
 assert.deepEqual(await(await submit(alice,'success',key,asset,undefined,at)).json(),created);
 assert.equal((await submit(alice,'uncertain_ig',key,asset,undefined,at)).status,409);
 assert.equal((await call(route+'/'+created.id,bob)).status,404);assert.equal((await submit(bob,'success',randomUUID(),asset)).status,404);
 assert.equal((await call('/v1/demo/media/'+asset,alice,'DELETE')).status,409);
 await drain();const done=await batch(alice,created.id);assert.equal(done.status,'completed_with_drafts');assert.equal(done.deliveries.find((x:any)=>x.platform==='tiktok').status,'draft_ready');assert(done.deliveries.every((d:any)=>d.attempts===1));assert(!JSON.stringify(done).includes('caption'));
});
test('concurrent workers claim unique jobs, restart-safe queue and due retry',async()=>{
 const r=await submit(alice,'transient_fb');const b=await r.json();const second=await openQueueStore(config);
 try{const claims=await Promise.all([queue.claim(),second.claim(),queue.claim()]);assert(claims.every(Boolean));assert.equal(new Set(claims.map(c=>c!.id)).size,3);for(const c of claims)assert(await queue.settle(c!,await simulateClaim(c!,media,root)));const partial=await batch(alice,b.id);assert.equal(partial.status,'in_progress');assert.equal(partial.deliveries.find((d:any)=>d.platform==='facebook').status,'retry_wait');assert.equal((await call(route+'/'+b.id+'/targets/instagram/retry',alice,'POST',{})).status,409);assert.equal((await call(route+'/'+b.id+'/targets/facebook/retry',bob,'POST',{})).status,404);assert.equal((await call(route+'/'+b.id+'/targets/facebook/retry',alice,'POST',{})).status,200);
 const retry=await second.claim();assert(retry&&retry.platform==='facebook'&&retry.attempts===2);assert(await second.settle(retry,await simulateClaim(retry,media,root)));const done=await batch(alice,b.id);assert.equal(done.status,'completed_with_drafts');assert.equal(done.deliveries.find((d:any)=>d.platform==='facebook').attempts,2);
 }finally{await second.close();}
});
test('ambiguous outcome terminal, no re-send; exhausted retries bounded to three and partial success preserved',async()=>{
 const uncertain=await(await submit(alice,'uncertain_ig')).json();await drain();const u=await batch(alice,uncertain.id);assert.equal(u.status,'attention_required');assert.equal(u.deliveries.find((d:any)=>d.platform==='instagram').status,'uncertain');assert.equal((await call(route+'/'+u.id+'/targets/instagram/retry',alice,'POST',{})).status,409);
 const exhausted=await(await submit(alice,'exhausted_fb')).json();await drain();await readyJobs();await drain();await readyJobs();await drain();const e=await batch(alice,exhausted.id);assert.equal(e.status,'partial');const fb=e.deliveries.find((d:any)=>d.platform==='facebook');assert.equal(fb.attempts,3);assert.equal(fb.status,'failed');assert.equal(fb.errorCode,'RETRY_EXHAUSTED');assert.equal(await queue.claim(),null);
});
test('expired lease becomes uncertain; late fenced completion cannot overwrite or recreate job',async()=>{
 const b=await(await submit(alice,'success',randomUUID(),asset,[{platform:'instagram',caption:'fixture'}])).json(),claim=await queue.claim();assert(claim);await db.query("UPDATE sp_demo_queue_jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[claim.id]);assert.equal(await queue.claim(),null);assert.equal(await queue.settle(claim,'success'),false);const state=await batch(alice,b.id);assert.equal(state.status,'attention_required');assert.equal(state.deliveries[0].errorCode,'LEASE_EXPIRED');assert.equal(state.deliveries[0].attempts,1);
});
test('worker revalidates consent and file bytes before effect; file deletion after terminal allowed',async()=>{
 const b=await(await submit(bob,'success',randomUUID(),bobAsset,[{platform:'tiktok',caption:'fixture'}])).json();
 const claim=await queue.claim();assert(claim);await db.query("UPDATE sp_demo_queue_batches SET consented_at=now()-interval '16 minutes' WHERE id=$1",[b.id]);const outdated={...claim,consented_at:new Date(claim.observed_at.getTime()-16*60_000)};assert.equal(await simulateClaim(outdated,media,root),'consent_expired');assert(await queue.settle(claim,'consent_expired'));assert.equal((await batch(bob,b.id)).deliveries[0].errorCode,'CONSENT_EXPIRED');assert.equal((await call('/v1/demo/media/'+bobAsset,bob,'DELETE')).status,200);
});
test('history pagination stable and isolated; sync route cannot bypass queue',async()=>{const p=await(await call(route+'?limit=2',alice)).json();assert.equal(p.items.length,2);assert(p.nextCursor);const next=await(await call(route+'?limit=2&cursor='+encodeURIComponent(p.nextCursor),alice)).json();assert(!p.items.some((a:any)=>next.items.some((b:any)=>a.id===b.id)));assert.equal((await call('/v1/demo/publications',alice,'POST',{}, {'Idempotency-Key':'cannot-bypass'})).status,409);const b=await(await call(route,bob)).json();assert.equal(b.items.length,1);});

test('immutable trace records transitions and never exposes another workspace',async()=>{
 const r=await(await call(route+'?limit=50',alice)).json();const batchId=r.items.find((b:any)=>b.deliveries.some((d:any)=>d.errorCode==='LEASE_EXPIRED')).id;
 assert.equal((await call(route+'/'+batchId+'/events',bob)).status,404);
 const trace=await(await call(route+'/'+batchId+'/events',alice)).json();assert.deepEqual(trace.events.map((e:any)=>e.kind),['enqueued','claimed','lease_expired']);assert(!JSON.stringify(trace).includes('lease_token'));assert.equal(trace.events.at(-1).errorCode,'LEASE_EXPIRED');
});

test('16 concurrent exact submits reserve one batch; conflicting snapshots never both commit',async()=>{
 const key=randomUUID(),at=new Date().toISOString(),targets=[{platform:'instagram',caption:'same'}];const rs=await Promise.all(Array.from({length:16},()=>submit(alice,'success',key,asset,targets,at)));assert(rs.every(r=>r.status===202));const views=await Promise.all(rs.map(r=>r.json()));assert.equal(new Set(views.map(v=>v.id)).size,1);assert.equal((await db.query('SELECT count(*)::int AS count FROM sp_demo_queue_batches WHERE workspace_id=$1 AND idempotency_key=$2',[alice.identity.workspaceId,key])).rows[0].count,1);assert.equal((await db.query('SELECT count(*)::int AS count FROM sp_demo_queue_jobs WHERE batch_id=$1',[views[0].id])).rows[0].count,1);
 const conflictKey=randomUUID();const conflict=await Promise.all([submit(alice,'success',conflictKey,asset,targets,at),submit(alice,'uncertain_ig',conflictKey,asset,targets,at)]);assert.deepEqual(conflict.map(r=>r.status).sort(),[202,409]);await drain();
});
test('8 simultaneous retry requests expedite once; stable event trail and no extra attempts',async()=>{
 const b=await(await submit(alice,'transient_fb',randomUUID(),asset,[{platform:'facebook',caption:'retry race'}])).json();await drain();await db.query("UPDATE sp_demo_queue_jobs SET due_at=clock_timestamp()+interval '30 seconds' WHERE batch_id=$1",[b.id]);
 const replies=await Promise.all(Array.from({length:8},()=>call(route+'/'+b.id+'/targets/facebook/retry',alice,'POST',{})));assert(replies.every(r=>r.status===200));await drain();const final=await batch(alice,b.id);assert.equal(final.status,'published_all');assert.equal(final.deliveries[0].attempts,2);
 const events=(await(await call(route+'/'+b.id+'/events',alice)).json()).events;assert.deepEqual(events.map((e:any)=>e.kind),['enqueued','claimed','retry_wait','retry_requested','claimed','published']);
});
test('revalidated actual bytes reject same-length corrupt storage before worker effect',async()=>{
 const corrupt=Buffer.from(video);corrupt[0]^=0xff;const path=join(root,'ready',alice.identity.workspaceId,asset,'video.bin');
 const b=await(await submit(alice,'success',randomUUID(),asset,[{platform:'instagram',caption:'integrity-test'}])).json();await writeFile(path,corrupt);
 try{await drain();const state=await batch(alice,b.id);assert.equal(state.status,'failed');assert.equal(state.deliveries[0].errorCode,'MEDIA_UNAVAILABLE');assert.equal(state.deliveries[0].attempts,1);}finally{await writeFile(path,video);}
});
test('capacity is atomic across concurrent stores; exact replay at full capacity works',async()=>{
 const r=await call('/v1/demo/auth/register',undefined,'POST',{email:'queue-capacity@example.test',password:'queue-fixture-only-2026'});assert.equal(r.status,201);const user:LoginResult=await r.json(),id=randomUUID();async function* chunks(){yield video;}await media.upload(user.identity.workspaceId,id,video.length,sha,chunks());
 const second=await openQueueStore(config);try{
  const input={workspaceId:user.identity.workspaceId,mediaId:id,mediaSha256:sha,targets:[{platform:'instagram' as const,accountId:'sim-instagram',caption:'capacity',mode:'direct' as const,consentedAt:new Date().toISOString()}]};
  const keys=Array.from({length:204},()=>randomUUID()),result=await Promise.allSettled(keys.map((k,i)=>(i%2?queue:second).create(user.identity,input,k,'success',media)));
  assert.equal(result.filter(v=>v.status==='fulfilled').length,200);assert.equal(result.filter(v=>v.status==='rejected').length,4);assert(result.filter(v=>v.status==='rejected').every(v=>(v as PromiseRejectedResult).reason?.code==='CAPACITY_EXCEEDED'));
  const first=result.findIndex(v=>v.status==='fulfilled');assert.deepEqual(await second.create(user.identity,input,keys[first],'success',media),(result[first] as PromiseFulfilledResult<unknown>).value);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sp_demo_queue_batches WHERE workspace_id=$1',[user.identity.workspaceId])).rows[0].n,200);
 }finally{await second.close();await db.query('DELETE FROM sp_demo_queue_events WHERE workspace_id=$1',[user.identity.workspaceId]);await db.query('DELETE FROM sp_demo_queue_jobs WHERE workspace_id=$1',[user.identity.workspaceId]);await db.query('DELETE FROM sp_demo_queue_batches WHERE workspace_id=$1',[user.identity.workspaceId]);await media.delete(user.identity.workspaceId,id);}
});

test('real claimant process killed after lease; elapsed DB lease never auto-redelivers', {timeout:45000}, async()=>{
 const b=await(await submit(alice,'success',randomUUID(),asset,[{platform:'instagram',caption:'crash fixture'}])).json();
 const fixture=`import {openQueueStore} from './dist/apps/api/src/queue-store.js';import {postgresConfig} from './dist/apps/api/src/postgres-store.js';const q=await openQueueStore(postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_queue_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE}));const c=await q.claim();if(!c)process.exit(2);console.log(JSON.stringify({batch:c.batch_id,leaseUntil:c.lease_until}));setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',fixture],{env:process.env,stdio:['ignore','pipe','ignore']});
 let announced:{batch:string;leaseUntil:string};
 try{announced=await new Promise((resolve,reject)=>{let raw='';const timeout=setTimeout(()=>reject(new Error('Claimant did not start')),8000);child.stdout!.on('data',chunk=>{raw+=chunk.toString();if(raw.includes('\n')){clearTimeout(timeout);try{resolve(JSON.parse(raw.split('\n')[0]));}catch(e){reject(e);}}});child.once('exit',()=>{clearTimeout(timeout);reject(new Error('Claimant exited early'));});});assert.equal(announced.batch,b.id);const exited=once(child,'exit');child.kill('SIGKILL');const [,signal]=await exited;assert.equal(signal,'SIGKILL');
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
 assert.equal((await batch(alice,b.id)).deliveries[0].status,'processing');
 // Wait for the actual database lease, rather than forcing its timestamp in this test.
 await delay(Math.max(0,Date.parse(announced.leaseUntil)-Date.now()+250));
 assert.equal(await queue.claim(),null);const terminal=await batch(alice,b.id);assert.equal(terminal.deliveries[0].status,'uncertain');assert.equal(terminal.deliveries[0].attempts,1);assert.equal(terminal.deliveries[0].errorCode,'LEASE_EXPIRED');
 const trace=(await(await call(route+'/'+b.id+'/events',alice)).json()).events;assert.deepEqual(trace.map((e:any)=>e.kind),['enqueued','claimed','lease_expired']);
});
