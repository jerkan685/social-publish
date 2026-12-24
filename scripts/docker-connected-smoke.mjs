// True connected local stack: public listener is localhost web only, internal API + PostgreSQL.
import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const args=['compose','-f','compose.yaml','-f','compose.persistence.yaml','-f','compose.connected.yaml'];
const docker=(...a)=>execFileSync('docker',a,{encoding:'utf8',timeout:180_000}).trim();
const compose=(...a)=>docker(...args,...a);
const inspect=name=>JSON.parse(docker('inspect',compose('ps','-q',name)))[0];
const base='http://127.0.0.1:'+(process.env.SOCIAL_WEB_PORT??'3000');
// Avoid reusing a socket opened before Docker restarts a listener.
const http=(path,init={})=>fetch(base+path,{...init,headers:{...init.headers,Connection:'close'}});
let checks=0;const check=async(name,fn)=>{await fn();checks++;console.log('PASS '+name);};
const api=inspect('api'),db=inspect('db'),web=inspect('web');
const networks=o=>Object.keys(o.NetworkSettings.Networks);
await check('exact network segmentation and both private networks are internal',()=>{
 const data=networks(db),gateway=networks(api).filter(n=>!data.includes(n));assert.equal(data.length,1);assert.equal(gateway.length,1);assert(networks(api).includes(data[0]));assert(networks(web).includes(gateway[0]));assert(!networks(web).includes(data[0]));assert(!networks(db).includes(gateway[0]));for(const n of [...data,...gateway])assert.equal(JSON.parse(docker('network','inspect',n))[0].Internal,true);
});
await check('API and DB not published; web binds localhost only',()=>{assert.equal(Object.keys(api.HostConfig.PortBindings??{}).length,0);assert.equal(Object.keys(db.HostConfig.PortBindings??{}).length,0);assert(Object.values(web.HostConfig.PortBindings).flat().every(p=>p.HostIp==='127.0.0.1'));});
await check('least privilege secrets: API key web/API only; database password API/DB only',()=>{
 const has=(o,name)=>o.Mounts.some(m=>m.Destination==='/run/secrets/'+name&&m.RW===false);
 assert(has(web,'demo_api_key')&&has(api,'demo_api_key')&&!has(db,'demo_api_key'));
 assert(has(api,'demo_db_password')&&has(db,'demo_db_password')&&!has(web,'demo_db_password'));
});
await check('internal API cannot be called by an untrusted service without key',()=>{
 const output=compose('exec','-T','web','node','-e',"fetch('http://api:3001/v1/demo/publications').then(r=>console.log(r.status)).catch(()=>process.exit(1))");assert.equal(output,'403');
});
await check('connection through Next confirms authenticated backend',async()=>{const r=await http('/api/demo/connection');assert.equal(r.status,200);assert.deepEqual(await r.json(),{mode:'connected_demo',connected:true});});
const body={assetId:'docker-connected-smoke',assetSha256:'c'.repeat(64),confirmed:true,consentedAt:new Date().toISOString(),targets:[{platform:'instagram',caption:'Synthetic connected fixture'},{platform:'facebook',caption:'Synthetic connected fixture'},{platform:'tiktok',caption:'Synthetic connected fixture'}]};const key='smoke-'+crypto.randomUUID();
const submit=()=>http('/api/demo/publications',{method:'POST',headers:{'content-type':'application/json',origin:base,'idempotency-key':key},body:JSON.stringify(body)});
let first;
await check('same-origin composer saves independent simulated outcomes',async()=>{const r=await submit();assert.equal(r.status,200);first=await r.json();assert(first.simulation);assert.equal(first.deliveries.length,3);assert.equal(first.deliveries.find(d=>d.platform==='tiktok').status,'draft_ready');assert(!JSON.stringify(first).includes(body.targets[0].caption));});
await check('cross-origin write and read refused',async()=>{const r=await http('/api/demo/publications',{method:'POST',headers:{'content-type':'application/json',origin:'http://evil.example','idempotency-key':'cross-origin'},body:JSON.stringify(body)});assert.equal(r.status,403);assert.equal((await http('/api/demo/publications',{headers:{origin:'http://evil.example'}})).status,403);});
await check('server history and detail match saved response',async()=>{const p=await (await http('/api/demo/publications?limit=50')).json();assert(p.items.some(i=>i.publication.id===first.id));assert.deepEqual(await (await http('/api/demo/publications/'+first.id)).json(),first);});
// Stop dependents before restarting the database, then start in Compose health order.
compose('stop','web','api');compose('restart','db');compose('up','-d','--wait','--wait-timeout','180');
await check('same result and exact idempotency after web/API/PostgreSQL restart',async()=>{assert.deepEqual(await (await submit()).json(),first);const p=await (await http('/api/demo/publications?limit=50')).json();assert.equal(p.items.filter(i=>i.publication.id===first.id).length,1);});
console.log(`Connected Docker smoke: ${checks}/${checks} PASS. No provider calls.`);
