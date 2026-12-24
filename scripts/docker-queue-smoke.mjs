// Durable synthetic queue, actual PostgreSQL and network-restricted worker; no provider calls.
import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';
const args=['compose','-f','compose.yaml','-f','compose.persistence.yaml','-f','compose.connected.yaml','-f','compose.auth.yaml','-f','compose.oauth.yaml','-f','compose.media.yaml','-f','compose.queue.yaml'];
const docker=(...a)=>execFileSync('docker',a,{encoding:'utf8',timeout:180_000}).trim(),compose=(...a)=>docker(...args,...a);
const inspect=name=>JSON.parse(docker('inspect',compose('ps','-q',name)))[0];const base='http://127.0.0.1:'+(process.env.SOCIAL_WEB_PORT??'3000'),route='/api/demo/queue/publications';
const http=(p,init={})=>fetch(base+p,{...init,headers:{...init.headers,Connection:'close'}});
let checks=0;const check=async(n,work)=>{await work();checks++;console.log('PASS '+n);};
let a,b,asset=randomUUID(),first,second;const gateway=inspect('api'),worker=inspect('publication-worker'),db=inspect('db');
await check('worker has only internal DB network and DB credential, private media read-only',()=>{
 const networks=Object.keys(worker.NetworkSettings.Networks);assert.equal(networks.length,1);assert.deepEqual(networks,Object.keys(db.NetworkSettings.Networks));assert(JSON.parse(docker('network','inspect',networks[0]))[0].Internal);
 assert(worker.Mounts.some(m=>m.Destination==='/run/secrets/demo_db_password'));assert(worker.Mounts.some(m=>m.Destination==='/app/media'&&!m.RW));assert(!worker.Mounts.some(m=>['/run/secrets/demo_api_key','/run/secrets/demo_oauth_vault_key'].includes(m.Destination)));assert.equal(Object.keys(worker.HostConfig.PortBindings??{}).length,0);
});
const account=async()=>{const r=await http('/api/demo/auth/register',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({email:'queue-docker-'+randomUUID()+'@example.test',password:randomUUID()})});assert.equal(r.status,201);return {cookie:r.headers.get('set-cookie').split(';')[0],workspace:(await r.json()).identity.workspaceId};};
const headers=u=>({Cookie:u.cookie,'X-Social-Workspace-View':u.workspace});
compose('stop','publication-worker');
await check('queue persists in PostgreSQL even while worker stopped; auth required',async()=>{
 assert.equal((await http(route)).status,401);a=await account();b=await account();assert.equal((await(await http('/api/demo/connection',{headers:headers(a)})).json()).queueMode,'durable_local');
});
compose('exec','-T','media-validator','ffmpeg','-v','error','-f','lavfi','-i','color=size=160x240:rate=5','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart','/tmp/queue.mp4');
const bytes=execFileSync('docker',[...args,'exec','-T','media-validator','cat','/tmp/queue.mp4']),sha=createHash('sha256').update(bytes).digest('hex');
const consentedAt=new Date().toISOString(),key=randomUUID();
const upload=()=>http('/api/demo/media/'+asset,{method:'PUT',headers:{...headers(a),Origin:base,'Content-Type':'application/octet-stream','X-Social-Media-Size':String(bytes.length),'X-Social-Media-Sha256':sha},body:bytes});
const submit=(scenario,idem)=>http(route,{method:'POST',headers:{...headers(a),Origin:base,'Content-Type':'application/json','Idempotency-Key':idem},body:JSON.stringify({assetId:asset,assetSha256:sha,confirmed:true,consentedAt,targets:[{platform:'instagram',caption:'Demo'},{platform:'facebook',caption:'Demo'},{platform:'tiktok',caption:'Demo'}],scenario})});
const get=async id=>{const r=await http(route+'/'+id,{headers:headers(a)});assert.equal(r.status,200);return r.json();};
const waitStatus=async(id,status)=>{for(let n=0;n<60;n++){const b=await get(id);if(b.status===status)return b;await new Promise(r=>setTimeout(r,500));}throw new Error('Queue status never reached '+status);};
await check('actual private video, three queued jobs and exact idempotency while worker down',async()=>{assert.equal((await upload()).status,200);const r=await submit('transient_fb',key);assert.equal(r.status,202);first=await r.json();assert(first.deliveries.every(j=>j.status==='queued'&&j.attempts===0));assert.deepEqual(await(await submit('transient_fb',key)).json(),first);assert.equal((await http(route+'/'+first.id,{headers:headers(b)})).status,404);assert.equal((await http('/api/demo/media/'+asset,{method:'DELETE',headers:{...headers(a),Origin:base}})).status,409);});
compose('up','-d','--wait','--wait-timeout','120','publication-worker');
await check('real worker recovers and retries only definite Facebook rejection',async()=>{const done=await waitStatus(first.id,'completed_with_drafts');assert.equal(done.deliveries.find(j=>j.platform==='facebook').attempts,2);assert.equal(done.deliveries.find(j=>j.platform==='instagram').attempts,1);assert.equal(done.deliveries.find(j=>j.platform==='tiktok').status,'draft_ready');const audit=await(await http(route+'/'+first.id+'/events',{headers:headers(a)})).json();assert(audit.events.some(e=>e.kind==='retry_wait'&&e.platform==='facebook'));});
compose('stop','publication-worker');
await check('second batch queued during downtime and never reuses previous id',async()=>{const r=await submit('uncertain_ig',randomUUID());assert.equal(r.status,202);second=await r.json();assert.notEqual(second.id,first.id);assert(second.deliveries.every(j=>j.status==='queued'));});
compose('up','-d','--wait','--wait-timeout','120','publication-worker');
await check('unknown result locks retry and leaves siblings successful',async()=>{const result=await waitStatus(second.id,'attention_required');assert.equal(result.deliveries.find(j=>j.platform==='instagram').status,'uncertain');assert.equal(result.deliveries.find(j=>j.platform==='facebook').status,'published');assert.equal((await http(route+'/'+second.id+'/targets/instagram/retry',{method:'POST',headers:{...headers(a),Origin:base,'Content-Type':'application/json'},body:'{}'})).status,409);});
compose('stop','web','api','publication-worker','media-validator');compose('restart','db');compose('up','-d','--wait','--wait-timeout','180');
await check('all service restart retains outcomes and audit, terminal media can be removed',async()=>{assert.equal((await get(first.id)).status,'completed_with_drafts');assert.equal((await get(second.id)).status,'attention_required');const events=await(await http(route+'/'+second.id+'/events',{headers:headers(a)})).json();assert(events.events.some(e=>e.kind==='uncertain'));assert.equal((await http('/api/demo/media/'+asset,{method:'DELETE',headers:{...headers(a),Origin:base}})).status,200);});
console.log(`Queue Docker smoke: ${checks}/${checks} PASS. Simulation only.`);
