import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {spawn,execFileSync} from 'node:child_process';import {mkdtemp,writeFile,rm,readFile,mkdir} from 'node:fs/promises';import {randomBytes,createHash} from 'node:crypto';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {chromium} from 'playwright';
const base='http://127.0.0.1:4322',gateway=randomBytes(32).toString('hex');let temp,video,root,api,web,worker,browser;
const wait=async(url,p)=>{for(let i=0;i<120;i++){if(p.exitCode!==null)throw new Error('Server exited');try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Server unavailable');};
const stop=p=>new Promise(r=>{if(!p||p.exitCode!==null||p.signalCode!==null)return r();p.once('exit',r);p.kill();});
before(async()=>{
 if(process.env.SOCIAL_DB_NAME!=='socialpublish_media_test')throw new Error('Dedicated media test DB required');
 temp=await mkdtemp(join(tmpdir(),'sp-media-browser-'));root=join(temp,'store');const keyFile=join(temp,'key');await writeFile(keyFile,gateway,{mode:0o600});
 video=join(temp,'synthetic.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=purple:size=360x640:rate=24','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',video]);
 const env={...process.env,SOCIAL_AUTH_MODE:'local',SOCIAL_MEDIA_MODE:'local',SOCIAL_MEDIA_ROOT:root,SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:keyFile,SOCIAL_PERSISTENCE:'postgres',PORT:'3001',NEXT_TELEMETRY_DISABLED:'1'};
 worker=spawn(process.execPath,[resolve('../../infra/media-validator.mjs')],{env:{PATH:process.env.PATH,SOCIAL_MEDIA_ROOT:root},stdio:'inherit'});
 api=spawn(process.execPath,['dist/apps/api/src/main.js'],{cwd:resolve('../api'),env,stdio:'inherit'});await wait('http://127.0.0.1:3001/v1/health',api);
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4322'],{env,stdio:'inherit'});await wait(base,web);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();await stop(web);await stop(api);await stop(worker);if(temp)await rm(temp,{recursive:true,force:true});});
async function account(email){
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),external=[],errors=[];
 await context.route('**/*',r=>{if(r.request().url().startsWith(base)||r.request().url().startsWith('blob:'))return r.continue();external.push(r.request().url());return r.abort();});page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(base);await page.getByRole('button',{name:'Crear una cuenta de demo'}).click();await page.getByLabel('Correo electrónico').fill(email);await page.getByLabel('Contraseña').fill('media-browser-test-2026');const r=page.waitForResponse(res=>res.url().endsWith('/api/demo/auth/register')&&res.request().method()==='POST');await page.getByRole('button',{name:'Crear cuenta',exact:true}).click();const identity=(await(await r).json()).identity;await page.getByRole('button',{name:/Saltar por ahora/}).click();await page.getByText(/subida privada activa/).waitFor();return {context,page,identity,external,errors};
}
test('browser transfers exactly the selected file to isolated validator before simulated publication, private library and deletion',async()=>{
 const a=await account('media-browser-a@example.test'),b=await account('media-browser-b@example.test');
 try{
  await a.page.getByLabel('Seleccionar archivo de video').setInputFiles(video);await a.page.getByText('Listo para revisión',{exact:true}).waitFor();await a.page.getByRole('button',{name:'Revisar publicación'}).click();await a.page.getByRole('dialog').getByRole('checkbox',{name:/He revisado/}).check();
  const transfer=a.page.waitForResponse(r=>r.url().includes('/api/demo/media/')&&r.request().method()==='PUT').then(r=>({status:r.status(),id:new URL(r.url()).pathname.split('/').at(-1)}));
  const publish=a.page.waitForResponse(r=>r.url().endsWith('/api/demo/publications')&&r.request().method()==='POST').catch(()=>null);
  await a.page.getByRole('dialog').getByRole('button',{name:'Simular publicación'}).click();
  const res=await transfer;assert.equal(res.status,200);const result=await publish;assert(result);assert.equal(result.status(),200);
  await a.page.getByRole('heading',{name:'Historial de publicaciones.'}).waitFor();await a.page.getByText(/Simulación guardada en el servidor/).waitFor();
  const receipt=await a.page.evaluate(async ({id,w})=>fetch('/api/demo/media/'+id,{headers:{'X-Social-Workspace-View':w}}).then(r=>r.json()),{id:res.id,w:a.identity.workspaceId});const bytes=await readFile(video);assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(receipt.bytes,bytes.length);assert.deepEqual(await readFile(join(root,'ready',a.identity.workspaceId,receipt.id,'video.bin')),bytes);
  await a.page.getByRole('button',{name:'Cuentas',exact:true}).click();await a.page.getByText('Video '+receipt.id.slice(0,8),{exact:true}).waitFor();if(process.env.SOCIAL_MEDIA_SCREENSHOTS){await mkdir(process.env.SOCIAL_MEDIA_SCREENSHOTS,{recursive:true});await a.page.getByRole('heading',{name:'Biblioteca de videos'}).scrollIntoViewIfNeeded();await a.page.screenshot({path:join(process.env.SOCIAL_MEDIA_SCREENSHOTS,'media-biblioteca.png')});}
  await b.page.getByRole('button',{name:'Cuentas',exact:true}).click();await b.page.getByText('Aún no hay videos en tu espacio privado.').waitFor();
  const foreign=await b.page.evaluate(async({id,w})=>{const r=await fetch('/api/demo/media/'+id,{headers:{'X-Social-Workspace-View':w}});return r.status;},{id:receipt.id,w:b.identity.workspaceId});assert.equal(foreign,404);
  await a.page.getByRole('button',{name:'Eliminar',exact:true}).click();await a.page.getByRole('button',{name:'Eliminar video',exact:true}).click();await a.page.getByText('Aún no hay videos en tu espacio privado.').waitFor();assert.deepEqual(a.external,[]);assert.deepEqual(b.external,[]);assert.deepEqual(a.errors,[]);
 }finally{await a.context.close();await b.context.close();}
});
test('media gateway refuses anonymous and cross-origin upload/delete',async()=>{assert.equal((await fetch(base+'/api/demo/media')).status,401);const r=await fetch(base+'/api/demo/media/'+crypto.randomUUID(),{method:'PUT',headers:{'content-type':'application/octet-stream',origin:'https://evil.example','x-social-media-size':'1','x-social-media-sha256':'a'.repeat(64)},body:'x'});assert.equal(r.status,403);assert.equal((await fetch(base+'/api/demo/media/'+crypto.randomUUID(),{method:'DELETE',headers:{origin:'https://evil.example'}})).status,403);});
