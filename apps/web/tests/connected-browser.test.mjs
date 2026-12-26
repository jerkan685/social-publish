import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import {request} from 'node:http';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const base='http://127.0.0.1:4318',apiBase='http://127.0.0.1:3001';
const key=randomBytes(32).toString('hex');
let temp,video,api,web,browser;
async function wait(url,process){for(let i=0;i<120;i++){if(process.exitCode!==null)throw new Error('Server exited');try{if((await fetch(url)).ok)return;}catch{} await new Promise(r=>setTimeout(r,100));}throw new Error('Server not ready');}
function stop(proc){return new Promise(r=>{if(!proc||proc.exitCode!==null||proc.signalCode!==null)return r();proc.once('exit',r);proc.kill();});}
before(async()=>{
 temp=await mkdtemp(join(tmpdir(),'sp-connected-e2e-'));const keyFile=join(temp,'secret');await writeFile(keyFile,key,{mode:0o600});
 video=join(temp,'synthetic.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x6554D9:size=360x640:rate=24','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',video]);
 if(process.env.SOCIAL_CONNECTED_TEST_POSTGRES==='1'&&process.env.SOCIAL_DB_NAME!=='socialpublish_connected_test')throw new Error('Requires dedicated socialpublish_connected_test database');
 const env={...process.env,SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:keyFile,SOCIAL_PERSISTENCE:process.env.SOCIAL_CONNECTED_TEST_POSTGRES==='1'?'postgres':'memory',PORT:'3001',NEXT_TELEMETRY_DISABLED:'1'};
 api=spawn(process.execPath,['dist/apps/api/src/main.js'],{cwd:resolve('../api'),env,stdio:'inherit'});await wait(apiBase+'/v1/health',api);
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4318'],{env,stdio:'inherit'});await wait(base,web);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();await stop(web);await stop(api);if(temp)await rm(temp,{recursive:true,force:true});});
async function newPage(){
 const context=await browser.newContext({viewport:{width:390,height:844}});
 const external=[],leaked=[],errors=[];
 await context.route('**/*',route=>{const req=route.request();if(Object.values(req.headers()).some(v=>v.includes(key))||req.postData()?.includes(key))leaked.push(req.url());if(req.url().startsWith(base)||req.url().startsWith('blob:'))return route.continue();external.push(req.url());return route.abort();});
 await context.addInitScript(()=>localStorage.setItem('socialpublish.demo.onboarding.v1',JSON.stringify({version:1,step:0,status:'skipped',destinations:['instagram','facebook','tiktok']})));
 const page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto(base);
 await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();return {context,page,external,leaked,errors};
}
async function review(page,caption='Texto de integración'){
 await page.getByText(/Demo conectada · historial/).waitFor();
 await page.getByLabel('Seleccionar archivo de video').setInputFiles(video);
 await page.getByText('Listo para revisión',{exact:true}).waitFor();
 await page.getByLabel('Descripción').fill(caption);
 await page.getByRole('button',{name:'Revisar publicación'}).click();
 await page.getByRole('dialog').getByRole('checkbox',{name:/He revisado/}).check();
}
const confirm=page=>page.getByRole('dialog').getByRole('button',{name:'Simular publicación'}).click();
const list=async()=>{const r=await fetch(base+'/api/demo/publications');assert.equal(r.status,200);return r.json();};
const directHeader={'x-social-demo-key':key};
test('connected health and history require gateway key internally and return only simulation metadata',async()=>{
 assert.deepEqual(await (await fetch(base+'/api/demo/connection')).json(),{mode:'connected_demo',connected:true});
 assert.equal((await fetch(apiBase+'/v1/demo/publications')).status,403);assert.equal((await fetch(apiBase+'/v1/demo/publications',{headers:directHeader})).status,200);
 assert.equal((await fetch(base+'/api/demo/publications')).headers.get('cache-control'),'no-store');
});
test('gateway blocks cross-origin, invalid query, malformed ID, missing consent, oversized body and unknown routes',async()=>{
 for(const path of ['?limit=0','?limit=1&limit=2','?url=http://example.com','?cursor=','/not-a-uuid'])assert.equal((await fetch(base+'/api/demo/publications'+path)).status,400,path);
 const send=(origin,body,other={})=>fetch(base+'/api/demo/publications',{method:'POST',headers:{'content-type':'application/json','idempotency-key':'probe',...(origin?{origin}:{}),...other},body});
 assert.equal((await send(null,'{}')).status,403);assert.equal((await send('http://evil.example','{}')).status,403);assert.equal((await send(base,'{}')).status,400);
 assert.equal((await send(base,'x'.repeat(33000))).status,413);assert.equal((await send(base,'{}',{'content-type':'text/plain'})).status,415);
 assert.equal((await fetch(base+'/api/demo/publications',{headers:{origin:'http://evil.example'}})).status,403);
 const forged=await new Promise((res,rej)=>{const r=request(base+'/api/demo/publications',{headers:{Host:'evil.example','X-Forwarded-Host':'127.0.0.1:4318'}},x=>{x.resume();x.on('end',()=>res(x.statusCode));});r.on('error',rej);r.end();});assert.equal(forged,403);
 assert.equal((await list()).items.length,0);
});
test('browser sends exact fingerprint and captions, no file bytes/key, history reload and second browser',async()=>{
 const {context,page,external,leaked,errors}=await newPage();
 try{
  await review(page);assert.equal(await page.getByLabel('Escenario de prueba').count(),0);
  const requestPromise=page.waitForRequest(r=>r.url()===base+'/api/demo/publications'&&r.method()==='POST');
  await confirm(page);const outbound=await requestPromise;const payload=outbound.postDataJSON();assert.equal(payload.assetSha256,createHash('sha256').update(await readFile(video)).digest('hex'));assert.equal(payload.targets.length,6);assert(payload.targets.every(t=>t.caption==='Texto de integración'));assert.equal(payload.confirmed,true);assert(!outbound.postData().includes('synthetic.mp4'));assert(!JSON.stringify(outbound.headers()).includes(key));assert(Object.keys(payload).length===5);
  await page.getByText('Publicaciones guardadas',{exact:true}).waitFor();await page.getByRole('button',{name:/Simulación [a-f0-9]{8}/}).click();assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),5);assert.equal(await page.getByText('Borrador listo (demo)',{exact:true}).count(),1);
  const pageData=await list();assert.equal(pageData.items.length,1);const id=pageData.items[0].publication.id;
  assert.deepEqual(await (await fetch(base+'/api/demo/publications/'+id)).json(),pageData.items[0].publication);
  assert(!JSON.stringify(pageData).includes('Texto de integración')&&!JSON.stringify(pageData).includes(key));
  await page.reload();await page.getByRole('button',{name:'Historial',exact:true}).click();await page.getByText('Simulación '+id.slice(0,8),{exact:true}).waitFor();
  const second=await newPage();try{await second.page.getByRole('button',{name:'Historial',exact:true}).click();await second.page.getByText('Simulación '+id.slice(0,8),{exact:true}).waitFor();}finally{await second.context.close();}
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1);assert.equal(overflow,false);assert.deepEqual(external,[]);assert.deepEqual(leaked,[]);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('browser response loss after backend commit replays exact request, no second history entry',async()=>{
 const {context,page}=await newPage();try{
  await review(page,'Prueba de respuesta perdida');let count=0;const calls=[];
  await page.route(base+'/api/demo/publications',async route=>{if(route.request().method()!=='POST')return route.continue();calls.push({body:route.request().postData(),key:route.request().headers()['idempotency-key']});if(++count===1){const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');}else await route.continue();});
  await confirm(page);await page.getByText(/Resultado incierto del servidor/).waitFor();assert.equal((await list()).items.length,2);
  await page.getByRole('button',{name:'Reintentar misma solicitud'}).click();await page.getByText('Publicaciones guardadas',{exact:true}).waitFor();await page.getByText(/Simulación guardada en el servidor/).waitFor();assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal((await list()).items.length,2);
 }finally{await context.close();}
});
test('gateway pagination preserves stable results and excludes duplicate records',async()=>{
 const first=await (await fetch(base+'/api/demo/publications?limit=1')).json();assert.equal(first.items.length,1);assert(first.nextCursor);
 const second=await (await fetch(base+'/api/demo/publications?limit=1&cursor='+encodeURIComponent(first.nextCursor))).json();
 assert.equal(second.items.length,1);assert.notEqual(first.items[0].publication.id,second.items[0].publication.id);assert.equal(second.nextCursor,null);
});
test('explicit backend rejection keeps original form for correction, does not report success',async()=>{
 const {context,page}=await newPage();try{
  await review(page,'Conservar el texto');await page.route(base+'/api/demo/publications',async route=>route.request().method()==='POST'?route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{code:'INVALID_REQUEST'}})}):route.continue());
  await confirm(page);await page.getByText(/El servidor rechazó la solicitud/).waitFor();assert.equal(await page.getByLabel('Descripción').inputValue(),'Conservar el texto');assert.equal(await page.getByText('Listo para revisión',{exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Reintentar misma solicitud'}).count(),0);assert.equal((await list()).items.length,2);
 }finally{await context.close();}
});
test('backend outage does not fall back to local history or allow confirmation',async()=>{
 await stop(api);const {context,page}=await newPage();try{
  await page.getByText(/El backend no está disponible/).waitFor();assert.equal(await page.getByRole('button',{name:'Revisar publicación'}).isEnabled(),false);await page.getByRole('button',{name:'Historial',exact:true}).click();await page.getByText(/No se pudo consultar el historial del servidor/).waitFor();assert.equal(await page.getByText('Tu historial empieza aquí',{exact:true}).count(),0);
 }finally{await context.close();}
});
