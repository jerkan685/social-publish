// Internal disposable service QA: real PostgreSQL / Nest / Next, no provider accounts.
import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const args=['compose','-f','compose.yaml','-f','compose.persistence.yaml','-f','compose.connected.yaml','-f','compose.auth.yaml'];
const compose=(...a)=>execFileSync('docker',[...args,...a],{encoding:'utf8',timeout:180_000}).trim();
const base='http://127.0.0.1:'+(process.env.SOCIAL_WEB_PORT??'3000');
const http=(path,init={})=>fetch(base+path,{...init,headers:{...init.headers,Connection:'close'}});
const api='/api/demo',pass='docker-test-only-2026';let checks=0;
const check=async(name,fn)=>{await fn();checks++;console.log('PASS '+name);};
let a,b,view;
const sessionHeaders=user=>({Cookie:user.cookie,'X-Social-Workspace-View':user.identity.workspaceId});
async function create(email){
 const r=await http(api+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({email,password:pass})});assert.equal(r.status,201);
 const body=await r.json(),cookie=r.headers.get('set-cookie');assert(cookie?.includes('HttpOnly')&&cookie.includes('SameSite=Strict'));assert(!('token'in body));return {identity:body.identity,cookie:cookie.split(';')[0]};
}
await check('anonymous access blocked; auth route confirms local signed-out mode',async()=>{assert.equal((await http(api+'/publications')).status,401);assert.deepEqual(await (await http(api+'/auth/session')).json(),{mode:'local',identity:null});});
await check('two independent accounts and HttpOnly session cookies',async()=>{a=await create('docker-a-'+crypto.randomUUID()+'@example.test');b=await create('docker-b-'+crypto.randomUUID()+'@example.test');assert.notEqual(a.identity.workspaceId,b.identity.workspaceId);assert.notEqual(a.cookie,b.cookie);});
const payload={assetId:'docker-auth',assetSha256:'a'.repeat(64),confirmed:true,consentedAt:new Date().toISOString(),targets:[{platform:'tiktok',caption:'demo'}]};const key=crypto.randomUUID();
const submit=()=>http(api+'/publications',{method:'POST',headers:{...sessionHeaders(a),'Content-Type':'application/json',Origin:base,'Idempotency-Key':key},body:JSON.stringify(payload)});
await check('only session owner can create/read; foreign UUID and forged workspace rejected',async()=>{const r=await submit();assert.equal(r.status,200);view=await r.json();assert.equal((await http(api+'/publications/'+view.id,{headers:sessionHeaders(b)})).status,404);assert.equal((await http(api+'/publications',{headers:{...sessionHeaders(b),'X-Social-Workspace-View':a.identity.workspaceId}})).status,409);assert.equal((await (await http(api+'/publications',{headers:sessionHeaders(b)})).json()).items.length,0);});
compose('stop','web','api');compose('restart','db');compose('up','-d','--wait','--wait-timeout','180');
await check('live session and publication preserved across all service restarts',async()=>{assert.deepEqual(await(await http(api+'/auth/session',{headers:sessionHeaders(a)})).json(),{mode:'local',identity:a.identity});assert.deepEqual(await(await submit()).json(),view);});
await check('logout revokes token without affecting other workspace',async()=>{const r=await http(api+'/auth/logout',{method:'POST',headers:{...sessionHeaders(a),'Content-Type':'application/json',Origin:base},body:'{}'});assert.equal(r.status,200);assert(r.headers.get('set-cookie')?.includes('Max-Age=0'));assert.equal((await http(api+'/publications',{headers:sessionHeaders(a)})).status,401);assert.equal((await http(api+'/publications',{headers:sessionHeaders(b)})).status,200);});
console.log(`Auth Docker smoke: ${checks}/${checks} PASS. Simulation only.`);
