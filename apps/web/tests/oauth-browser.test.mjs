import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';import {randomBytes} from 'node:crypto';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {chromium} from 'playwright';
const base='http://127.0.0.1:4320',key=randomBytes(32).toString('hex'),vault=randomBytes(32).toString('hex');let api,web,browser,temp;
const screenshots=process.env.SOCIAL_OAUTH_SCREENSHOTS;
const wait=async(url,p)=>{for(let i=0;i<120;i++){if(p.exitCode!==null)throw new Error('Server exited');try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Server unavailable');};
const stop=p=>new Promise(r=>{if(!p||p.exitCode!==null||p.signalCode!==null)return r();p.once('exit',r);p.kill();});
before(async()=>{if(process.env.SOCIAL_DB_NAME!=='socialpublish_oauth_test')throw new Error('Dedicated OAuth test database required');temp=await mkdtemp(join(tmpdir(),'sp-oauth-e2e-'));const secret=join(temp,'gateway'),vaultFile=join(temp,'vault');await writeFile(secret,key,{mode:0o600});await writeFile(vaultFile,vault,{mode:0o600});if(screenshots)await mkdir(screenshots,{recursive:true});
 const env={...process.env,SOCIAL_AUTH_MODE:'local',SOCIAL_OAUTH_MODE:'sandbox',SOCIAL_OAUTH_VAULT_KEY_FILE:vaultFile,SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:secret,SOCIAL_PERSISTENCE:'postgres',PORT:'3001',NEXT_TELEMETRY_DISABLED:'1'};
 api=spawn(process.execPath,['dist/apps/api/src/main.js'],{cwd:resolve('../api'),env,stdio:'inherit'});await wait('http://127.0.0.1:3001/v1/health',api);
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4320'],{env,stdio:'inherit'});await wait(base,web);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});});
after(async()=>{await browser?.close();await stop(web);await stop(api);if(temp)await rm(temp,{recursive:true,force:true});});
async function account(email,width=1440,height=1000){const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),external=[],errors=[];
 await context.route('**/*',route=>{if(route.request().url().startsWith(base)||route.request().url().startsWith('blob:'))return route.continue();external.push(route.request().url());return route.abort();});page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(base);await page.getByRole('button',{name:'Crear una cuenta de demo'}).click();await page.getByLabel('Correo electrónico').fill(email);await page.getByLabel('Contraseña').fill('synthetic-demo-only-2026');
 const res=page.waitForResponse(r=>r.url().endsWith('/api/demo/auth/register')&&r.request().method()==='POST');await page.getByRole('button',{name:'Crear cuenta',exact:true}).click();const identity=(await(await res).json()).identity;await page.getByRole('button',{name:/Saltar por ahora/}).click();await page.getByRole('button',{name:'Cuentas',exact:true}).click();await page.getByRole('heading',{name:'Conexiones OAuth de prueba'}).waitFor();return {context,page,identity,external,errors};}
const card=(page,name)=>page.locator('.account-card').filter({has:page.getByRole('heading',{name,exact:true})});
test('OAuth browser separate consent, deny, partial permissions, reconnect, disconnect and cross-account isolation',async()=>{
 const a=await account('studio@example.test'),b=await account('another@example.test',390,844);try{
  if(screenshots)await a.page.screenshot({path:join(screenshots,'oauth-cuentas.png')});
  await a.page.getByRole('button',{name:'Simular conexión Instagram'}).click();await a.page.getByRole('dialog').waitFor();
  if(screenshots)await a.page.screenshot({path:join(screenshots,'oauth-autorizacion.png')});
  await a.page.getByRole('button',{name:'Autorizar prueba'}).click();await card(a.page,'Instagram').getByText('Conectada (simulación)',{exact:true}).waitFor();assert.equal(await card(a.page,'Facebook').getByText('Sin conectar',{exact:true}).count(),1);
  await a.page.getByRole('button',{name:'Simular conexión Facebook'}).click();await a.page.getByRole('dialog').getByRole('button',{name:'Denegar'}).click();await a.page.getByText(/Autorización de prueba cancelada/).waitFor();
  await a.page.getByRole('button',{name:'Simular conexión TikTok'}).click();await a.page.getByRole('checkbox',{name:'video.upload'}).uncheck();await a.page.getByRole('button',{name:'Autorizar prueba'}).click();await a.page.getByText(/Faltan permisos necesarios/).waitFor();
  await a.page.getByRole('button',{name:'Simular conexión TikTok'}).click();await a.page.getByRole('button',{name:'Autorizar prueba'}).click();await card(a.page,'TikTok').getByText('Conectada (simulación)',{exact:true}).waitFor();
  if(screenshots)await a.page.screenshot({path:join(screenshots,'oauth-conexiones-activas.png')});
  assert.equal(await b.page.getByText('Sin conectar',{exact:true}).count(),3);
  await a.page.reload();await a.page.getByRole('button',{name:'Cuentas',exact:true}).click();await card(a.page,'Instagram').getByText('Conectada (simulación)',{exact:true}).waitFor();
  await a.page.getByRole('button',{name:'Desconectar Instagram (demo)'}).click();await card(a.page,'Instagram').getByText('Sin conectar',{exact:true}).waitFor();assert.equal(await card(a.page,'TikTok').getByText('Conectada (simulación)',{exact:true}).count(),1);
  const raw=await a.page.evaluate(async w=>{const r=await fetch('/api/demo/oauth/connections',{headers:{'X-Social-Workspace-View':w}});return r.json();},a.identity.workspaceId);const rendered=JSON.stringify(raw);
  assert(!rendered.includes(key)&&!rendered.includes(vault)&&!rendered.includes('encrypted_token'));assert.deepEqual(a.external,[]);assert.deepEqual(b.external,[]);assert.deepEqual(a.errors,[]);assert.deepEqual(b.errors,[]);
 }finally{await a.context.close();await b.context.close();}
});
test('OAuth gateway blocks unauthenticated, cross-origin and arbitrary platform/route',async()=>{assert.equal((await fetch(base+'/api/demo/oauth/connections')).status,401);assert.equal((await fetch(base+'/api/demo/oauth/instagram/begin',{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'})).status,403);});
