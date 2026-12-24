import test,{before,after} from 'node:test';import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {randomBytes} from 'node:crypto';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {chromium} from 'playwright';
const base='http://127.0.0.1:4319',key=randomBytes(32).toString('hex'),pass='browser-fixture-2026';let api,web,browser,temp,video;
const wait=async(url,p)=>{for(let i=0;i<120;i++){if(p.exitCode!==null)throw new Error('Server exited');try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Server unavailable');};
const stop=p=>new Promise(r=>{if(!p||p.exitCode!==null||p.signalCode!==null)return r();p.once('exit',r);p.kill();});
before(async()=>{
 if(process.env.SOCIAL_DB_NAME!=='socialpublish_auth_test')throw new Error('Dedicated test database required');
 temp=await mkdtemp(join(tmpdir(),'sp-auth-e2e-'));const secret=join(temp,'key');await writeFile(secret,key,{mode:0o600});video=join(temp,'fixture.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x6554D9:size=360x640:rate=24','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',video]);
 const env={...process.env,SOCIAL_AUTH_MODE:'local',SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:secret,SOCIAL_PERSISTENCE:'postgres',PORT:'3001',NEXT_TELEMETRY_DISABLED:'1'};
 api=spawn(process.execPath,['dist/apps/api/src/main.js'],{cwd:resolve('../api'),env,stdio:'inherit'});await wait('http://127.0.0.1:3001/v1/health',api);
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4319'],{env,stdio:'inherit'});await wait(base,web);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();await stop(web);await stop(api);if(temp)await rm(temp,{recursive:true,force:true});});
async function account(email){
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[],external=[];
 await context.route('**/*',r=>{if(r.request().url().startsWith(base)||r.request().url().startsWith('blob:'))return r.continue();external.push(r.request().url());return r.abort();});
 page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(base);await page.getByRole('button',{name:'Crear una cuenta de demo'}).click();await page.getByLabel('Correo electrónico').fill(email);await page.getByLabel('Contraseña').fill(pass);
 const resPromise=page.waitForResponse(r=>r.url().endsWith('/api/demo/auth/register')&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Crear cuenta',exact:true}).click();const response=await resPromise;assert.equal(response.status(),201);
 const json=await response.json();assert(!('token' in json)&&!('token' in json.identity));const cookies=await context.cookies();const cookie=cookies.find(c=>c.name==='socialpublish_demo_session');assert(cookie?.httpOnly);assert.equal(cookie.sameSite,'Strict');assert.equal((await page.evaluate(()=>document.cookie)).includes(cookie.value),false);
 const skip=page.getByRole('button',{name:/Saltar|Omitir/i});await skip.first().click();await page.getByText(/Demo conectada · historial/).waitFor();
 return {context,page,identity:json.identity,cookie,errors,external};
}
async function composePost(page){await page.getByLabel('Seleccionar archivo de video').setInputFiles(video);await page.getByText('Listo para revisión',{exact:true}).waitFor();await page.getByLabel('Descripción').fill('Solo mi workspace');await page.getByRole('button',{name:'Revisar publicación'}).click();await page.getByRole('dialog').getByRole('checkbox',{name:/He revisado/}).check();const p=page.waitForResponse(r=>r.url().endsWith('/api/demo/publications')&&r.request().method()==='POST');await page.getByRole('dialog').getByRole('button',{name:'Simular publicación'}).click();const res=await p;assert.equal(res.status(),200);const result=await res.json();await page.getByText('Simulación '+result.id.slice(0,8),{exact:true}).waitFor();return result;}
test('auth browser: two users, server-backed history, no session exposure, foreign ID denied and stale tab protected',async()=>{
 const a=await account('browser-alice@example.test'),b=await account('browser-bob@example.test');
 try{
  assert.notEqual(a.identity.workspaceId,b.identity.workspaceId);const result=await composePost(a.page);
  await b.page.getByRole('button',{name:'Historial',exact:true}).click();await b.page.getByText('Tu historial del servidor empieza aquí').waitFor();
  const get=(path,workspace)=>b.page.evaluate(async({path,workspace})=>{const r=await fetch(path,{headers:{'X-Social-Workspace-View':workspace}});return r.status;},{path,workspace});
  assert.equal(await get('/api/demo/publications/'+result.id,b.identity.workspaceId),404);assert.equal(await get('/api/demo/publications',a.identity.workspaceId),409);
  assert.equal((await b.page.evaluate(()=>fetch('/api/demo/publications',{headers:{'X-Social-Session':'a'.repeat(64)}}).then(r=>r.status))),401);
  await a.page.reload();await a.page.getByRole('button',{name:'Historial',exact:true}).click();await a.page.getByText('Simulación '+result.id.slice(0,8),{exact:true}).waitFor();
  await a.page.getByRole('button',{name:'Cerrar sesión',exact:true}).click();await a.page.getByRole('button',{name:'Iniciar sesión',exact:true}).waitFor();assert.equal((await a.context.cookies()).some(c=>c.name==='socialpublish_demo_session'),false);
  const stale=await fetch(base+'/api/demo/auth/session',{headers:{cookie:'socialpublish_demo_session='+a.cookie.value}});assert.deepEqual(await stale.json(),{mode:'local',identity:null});
  assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);assert.deepEqual(a.external,[]);assert.deepEqual(b.external,[]);
 }finally{await a.context.close();await b.context.close();}
});
test('auth browser: anonymous and cross-origin auth requests fail without leaking credentials',async()=>{
 const r=await fetch(base+'/api/demo/publications');assert.equal(r.status,401);
 const forbidden=await fetch(base+'/api/demo/auth/register',{method:'POST',headers:{'content-type':'application/json',origin:'https://evil.example'},body:JSON.stringify({email:'evil@example.test',password:pass})});assert.equal(forbidden.status,403);assert(!JSON.stringify(await forbidden.json()).includes(pass));
});
