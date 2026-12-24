// Disposable PostgreSQL/Nest/Next sandbox with synthetic authorization only.
import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const args=['compose','-f','compose.yaml','-f','compose.persistence.yaml','-f','compose.connected.yaml','-f','compose.auth.yaml','-f','compose.oauth.yaml'];
const compose=(...a)=>execFileSync('docker',[...args,...a],{encoding:'utf8',timeout:180_000}).trim();
const inspect=name=>JSON.parse(execFileSync('docker',['inspect',compose('ps','-q',name)],{encoding:'utf8'}))[0];
const base='http://127.0.0.1:'+(process.env.SOCIAL_WEB_PORT??'3000'),path='/api/demo/oauth';
const http=(p,init={})=>fetch(base+p,{...init,headers:{...init.headers,Connection:'close'}});
let checks=0;const check=async(name,fn)=>{await fn();checks++;console.log('PASS '+name);};
let cookie,workspace,flow;const currentHeaders=()=>({Cookie:cookie,'X-Social-Workspace-View':workspace});
const call=(route,body)=>http(path+route,{method:body===undefined?'GET':'POST',headers:{...currentHeaders(),...(body===undefined?{}:{'Content-Type':'application/json',Origin:base})},...(body===undefined?{}:{body:JSON.stringify(body)})});
await check('vault key mounted in API only, no public backend ports',()=>{const has=o=>o.Mounts.some(m=>m.Destination==='/run/secrets/demo_oauth_vault_key'&&m.RW===false);assert(has(inspect('api'))&&!has(inspect('web'))&&!has(inspect('db')));assert.equal(Object.keys(inspect('api').HostConfig.PortBindings??{}).length,0);});
await check('anonymous request blocked and authenticated workspace created',async()=>{
 assert.equal((await http(path+'/connections')).status,401);const r=await http('/api/demo/auth/register',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({email:'oauth-docker-'+crypto.randomUUID()+'@example.test',password:crypto.randomUUID()})});assert.equal(r.status,201);cookie=r.headers.get('set-cookie').split(';')[0];workspace=(await r.json()).identity.workspaceId;assert.equal((await (await call('/connections')).json()).connections.length,3);
});
await check('one-time simulated authorization; no tokens in result; cross-provider isolation',async()=>{
 const r=await call('/instagram/begin',{});assert.equal(r.status,200);flow=await r.json();assert.equal(flow.simulation,true);const finish={state:flow.state,decision:'approve',grantedScopes:flow.requiredScopes};
 assert.equal((await call('/instagram/finish',finish)).status,200);assert.equal((await call('/instagram/finish',finish)).status,409);
 const views=await (await call('/connections')).json();assert.equal(views.connections.filter(x=>x.status==='connected_simulated').length,1);assert(!JSON.stringify(views).includes('encrypted_token'));
});
compose('stop','web','api');compose('restart','db');compose('up','-d','--wait','--wait-timeout','180');
await check('connection persists across all services restarting without external contact',async()=>{const views=await (await call('/connections')).json();assert.equal(views.connections.find(x=>x.platform==='instagram').status,'connected_simulated');});
await check('disconnect invalidates pending state for selected network',async()=>{const again=await (await call('/instagram/begin',{})).json();assert.equal((await call('/instagram/disconnect',{})).status,200);assert.equal((await call('/instagram/finish',{state:again.state,decision:'approve',grantedScopes:again.requiredScopes})).status,409);assert((await (await call('/connections')).json()).connections.every(x=>x.status==='disconnected'));});
console.log(`OAuth Docker smoke: ${checks}/${checks} PASS. Simulation only.`);
