import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const baseUrl = 'http://127.0.0.1:4317';
let server, browser, fixtureDir, video;
const screenshots = process.env.SOCIAL_SCREENSHOTS;
async function waitForServer(){
  for (let i=0;i<100;i++) {
    if(server.exitCode!==null)throw new Error('Next.js server exited');
    try {const result=await fetch(baseUrl);if(result.ok)return;} catch {}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('Next.js server did not become ready');
}
before(async()=>{
  fixtureDir=await mkdtemp(join(tmpdir(),'socialpublish-e2e-'));
  video=join(fixtureDir,'mi-video.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x6554D9:size=360x640:rate=24','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',video]);
  if(screenshots)await mkdir(screenshots,{recursive:true});
  server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4317'],{stdio:'inherit'});
  await waitForServer();
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
});
after(async()=>{
  await browser?.close();
  server?.kill();
  if(fixtureDir)await rm(fixtureDir,{force:true,recursive:true});
});
async function newPage(width,height,freshGuide=false) {
  const context=await browser.newContext({viewport:{width,height}});
  await context.route('**/*',route=>route.request().url().startsWith(baseUrl)||route.request().url().startsWith('blob:')?route.continue():route.abort());
  const page=await context.newPage();
  if(!freshGuide)await context.addInitScript(()=>{if(!localStorage.getItem('socialpublish.demo.onboarding.v1'))localStorage.setItem('socialpublish.demo.onboarding.v1',JSON.stringify({version:1,step:0,status:'skipped',destinations:['instagram','facebook','tiktok']}));});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(baseUrl);
  await page.getByRole('heading',{name:freshGuide?/Un video.*Muchas posibilidades/s:'Nueva publicación.'}).waitFor();
  return {page,context,errors};
}
async function selectVideo(page) {
  await page.getByLabel('Seleccionar archivo de video').setInputFiles(video);
  await page.getByText('Listo para revisión',{exact:true}).waitFor();
  assert.equal(await page.locator('video').count(),1);
}
async function confirm(page){
  await page.getByRole('button',{name:'Revisar publicación'}).click();
  const modal=page.getByRole('dialog');
  await modal.waitFor();
  assert.equal(await modal.getByRole('button',{name:'Simular publicación'}).isEnabled(),false);
  await modal.getByRole('checkbox',{name:/He revisado/}).check();
  await modal.getByRole('button',{name:'Simular publicación'}).click();
  await page.getByRole('heading',{name:'Historial de publicaciones.'}).waitFor();
}
async function noOverflow(page){
  const dimensions=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));
  assert.ok(dimensions.scroll<=dimensions.client+1,JSON.stringify(dimensions));
}
test('desktop: validation, real local media, consent, distinct outcomes and retained history',async()=>{
  const {page,context,errors}=await newPage(1440,1000);
  try {
    await noOverflow(page);
    if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Compositor_Desktop.png'),fullPage:true});
    await page.getByRole('button',{name:'Revisar publicación'}).click();
    await page.getByText('Selecciona un video válido.',{exact:true}).waitFor();
    await page.getByLabel('Seleccionar archivo de video').setInputFiles({name:'archivo.txt',mimeType:'text/plain',buffer:Buffer.from('not video')});
    await page.getByText(/Formato no compatible/).waitFor();
    await selectVideo(page);
    await page.getByLabel('Descripción').fill('Una publicación para todas las redes');
    await page.getByRole('button',{name:'Instagram',exact:true}).click();
    await page.getByLabel('Descripción').fill('Texto exclusivo de Instagram');
    await page.getByRole('button',{name:'Revisar publicación'}).click();
    await page.getByRole('dialog').getByText('Texto exclusivo de Instagram',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(),0);
    await confirm(page);
    await page.getByText('Borrador listo (demo)',{exact:true}).waitFor();
    await page.getByText('Listo con borrador',{exact:true}).waitFor();
    assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),2);
    if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Historial_Desktop.png'),fullPage:true});
    await page.reload();
    await page.getByRole('button',{name:'Historial',exact:true}).click();
    await page.getByText('mi-video.mp4',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
test('desktop: partial failure retries only a single target, uncertain outcome is blocked',async()=>{
  const {page,context,errors}=await newPage(1280,900);
  try {
    await selectVideo(page);
    await page.getByLabel('Escenario de prueba').selectOption('partial');
    await confirm(page);
    await page.getByText('Resultado parcial',{exact:true}).waitFor();
    await page.getByText('Error temporal (demo)',{exact:true}).waitFor();
    const retry=page.getByRole('button',{name:'Reintentar Facebook'});
    await retry.click();
    await page.getByText('Listo con borrador',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Reintentar Facebook'}).count(),0);
    assert.equal(await page.getByText(/intento 2/).count(),1);
    await page.getByRole('button',{name:'Nueva publicación',exact:true}).click();
    await selectVideo(page);
    await page.getByLabel('Escenario de prueba').selectOption('uncertain');
    await confirm(page);
    await page.getByText('Resultado incierto (demo)',{exact:true}).waitFor();
    await page.getByText(/No reintentar: sería necesario verificar/).waitFor();
    assert.equal(await page.getByRole('button',{name:/Reintentar Instagram/}).count(),0);
    await page.getByRole('button',{name:'Limpiar historial'}).click();
    await page.getByRole('button',{name:'Cancelar',exact:true}).click();
    assert.equal(await page.getByText('mi-video.mp4',{exact:true}).count(),2);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
test('mobile 390px: no horizontal scrolling, navigation, destination selection and real consent flow',async()=>{
  const {page,context,errors}=await newPage(390,844);
  try {
    await noOverflow(page);
    if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Compositor_Mobile.png'),fullPage:false});
    await page.getByRole('button',{name:'Cuentas',exact:true}).click();
    await page.getByRole('heading',{name:'Cuentas y conexiones.'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Pendiente de integración'}).count(),3);
    await noOverflow(page);
    await page.getByRole('button',{name:'Nueva publicación',exact:true}).click();
    for(const platform of ['Facebook','TikTok']) {
      const checkbox=page.getByRole('checkbox',{name:'Seleccionar '+platform});
      await page.locator('.destination').filter({has:checkbox}).click();
      assert.equal(await checkbox.isChecked(),false);
    }
    await selectVideo(page);
    await confirm(page);
    await page.getByText('Completado',{exact:true}).waitFor();
    assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),1);
    assert.equal(await page.getByText('Borrador listo (demo)',{exact:true}).count(),0);
    await noOverflow(page);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
test('post-merge QA: broken historical TikTok result must not claim public success',async()=>{
  const {page,context,errors}=await newPage(1280,900);
  try {
    await page.evaluate(()=>{
      localStorage.setItem('socialpublish.demo.history.v1',JSON.stringify([{id:'bad-batch',title:'estado-corrupto.mp4',when:'2026-12-24T14:00:00Z',scenario:'success',targets:[{platform:'tiktok',caption:'dato de prueba',mode:'draft',status:'published',attempts:1}]}]));
    });
    await page.reload();await page.getByRole('button',{name:'Historial',exact:true}).click();
    await page.getByRole('heading',{name:'Historial de publicaciones.'}).waitFor();
    assert.equal(await page.getByText('estado-corrupto.mp4',{exact:true}).count(),0);
    await page.getByRole('heading',{name:'Tu historial empieza aquí'}).waitFor();
    await page.getByRole('alert').getByText(/Se descartaron registros locales dañados/).waitFor();
    assert.deepEqual(errors,[]);
  } finally{await context.close();}
});
test('post-merge QA: replace and remove video without stale previews or approval',async()=>{
  const {page,context,errors}=await newPage(1280,900);
  try {
    await page.getByLabel('Seleccionar archivo de video').setInputFiles({name:'falso.mp4',mimeType:'video/mp4',buffer:Buffer.from('not a video')});
    // Replacing a selection before the asynchronous metadata callback completes
    // must not invalidate the newer valid selection.
    await selectVideo(page);
    await page.getByRole('button',{name:'Quitar video'}).click();
    assert.equal(await page.locator('video').count(),0);
    await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
    await page.getByText('Selecciona un video válido.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    await selectVideo(page);
    await confirm(page);
    await page.getByText('Borrador listo (demo)',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
test('post-merge QA: cancel confirmation and deselect all destinations at 320px',async()=>{
  const {page,context,errors}=await newPage(320,720);
  try {
    await noOverflow(page);
    await selectVideo(page);
    await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('checkbox',{name:/He revisado/}).check();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button',{name:'Simular publicación'}).isEnabled(),false);
    await dialog.getByRole('button',{name:'Volver'}).click();
    for(const platform of ['Instagram','Facebook','TikTok']){
      const checkbox=page.getByRole('checkbox',{name:'Seleccionar '+platform});
      await page.locator('.destination').filter({has:checkbox}).click();assert.equal(await checkbox.isChecked(),false);
    }
    await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
    await page.getByText('Selecciona al menos una red.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    await noOverflow(page);
    await page.getByRole('button',{name:'Historial',exact:true}).click();
    await page.getByRole('heading',{name:'Tu historial empieza aquí'}).waitFor();
    assert.deepEqual(errors,[]);
  } finally{await context.close();}
});
test('post-merge QA: restored pending outcome cannot be re-sent after reload',async()=>{
  const {page,context,errors}=await newPage(390,844);
  try{
    await page.evaluate(()=>localStorage.setItem('socialpublish.demo.history.v1',JSON.stringify([{id:'pending-batch',title:'pendiente.mp4',when:'2026-12-24T14:00:00Z',scenario:'success',targets:[{platform:'instagram',caption:'',mode:'reel',status:'processing',attempts:1}]}])));
    await page.reload();await page.getByRole('button',{name:'Historial',exact:true}).click();
    await page.getByText('pendiente.mp4',{exact:true}).click();
    await page.getByText('Resultado incierto (demo)',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:/Reintentar/}).count(),0);
    assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
});
test('onboarding desktop: welcome, separate destinations, resume then complete',async()=>{
 const {page,context,errors}=await newPage(1440,1000,true);
 try{
  await noOverflow(page);
  if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Onboarding_Bienvenida.png'),fullPage:true});
  await page.getByRole('button',{name:'Comenzar',exact:true}).click();
  await page.getByRole('heading',{name:'Conecta a tu ritmo.'}).waitFor();
  if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Onboarding_Redes.png'),fullPage:true});
  const fb=page.getByRole('checkbox',{name:'Incluir Facebook en mi guía'});
  await page.locator('.guide-platform').filter({has:fb}).click();assert.equal(await fb.isChecked(),false);
  assert.equal(await page.getByRole('checkbox',{name:'Incluir Instagram en mi guía'}).isChecked(),true);
  assert.equal(await page.getByRole('checkbox',{name:'Incluir TikTok en mi guía'}).isChecked(),true);
  await page.reload();await page.getByRole('heading',{name:'Conecta a tu ritmo.'}).waitFor();assert.equal(await fb.isChecked(),false);
  await page.getByRole('button',{name:'Continuar',exact:true}).click();
  await page.getByRole('heading',{name:/Crea una vez/}).waitFor();
  await page.getByRole('button',{name:'Continuar',exact:true}).click();
  await page.getByRole('heading',{name:'¡Todo listo para empezar!'}).waitFor();
  await page.getByRole('button',{name:'Ir al panel',exact:true}).click();
  await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Seleccionar Facebook'}).isChecked(),false);
  assert.equal(await page.getByRole('checkbox',{name:'Seleccionar TikTok'}).isChecked(),true);
  await page.reload();await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Seleccionar Facebook'}).isChecked(),false);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('onboarding mobile: skip, resume from panel, preserve existing composer',async()=>{
 const {page,context,errors}=await newPage(320,720,true);
 try{
  await noOverflow(page);
  if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Onboarding_Movil.png'),fullPage:false});
  await page.getByRole('button',{name:'Saltar por ahora'}).click();
  await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await selectVideo(page);await page.getByLabel('Descripción').fill('Borrador preservado');
  await page.getByRole('button',{name:'Abrir guía de inicio'}).click();
  await page.getByRole('heading',{name:/Un video.*Muchas posibilidades/s}).waitFor();
  await page.getByRole('button',{name:'Comenzar',exact:true}).click();
  await page.getByRole('heading',{name:'Conecta a tu ritmo.'}).waitFor();await noOverflow(page);
  const ig=page.getByRole('checkbox',{name:'Incluir Instagram en mi guía'});
  await page.locator('.guide-platform').filter({has:ig}).click();assert.equal(await ig.isChecked(),false);
  await page.getByRole('button',{name:'Volver al panel'}).click();
  await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  assert.equal(await page.getByLabel('Descripción').inputValue(),'Borrador preservado');
  assert.equal(await page.locator('video').count(),1);
  assert.equal(await page.getByRole('checkbox',{name:'Seleccionar Instagram'}).isChecked(),true);
  await page.reload();await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();await noOverflow(page);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('onboarding mobile: can finish without selecting a network and nothing is connected',async()=>{
 const {page,context,errors}=await newPage(390,844,true);
 try{
  await page.getByRole('button',{name:'Comenzar',exact:true}).click();
  await page.getByRole('heading',{name:'Conecta a tu ritmo.'}).waitFor();
  if(screenshots)await page.screenshot({path:join(screenshots,'SocialPublish_Onboarding_Redes_Movil.png'),fullPage:true});
  for(const p of ['Instagram','Facebook','TikTok']){
    const cb=page.getByRole('checkbox',{name:'Incluir '+p+' en mi guía'});
    await page.locator('.guide-platform').filter({has:cb}).click();assert.equal(await cb.isChecked(),false);
  }
  await page.getByRole('button',{name:'Continuar',exact:true}).click();await noOverflow(page);
  await page.getByRole('button',{name:'Continuar',exact:true}).click();
  await page.getByRole('heading',{name:'¡Todo listo para empezar!'}).waitFor();await noOverflow(page);
  await page.getByRole('button',{name:'Ir al panel',exact:true}).click();
  for(const p of ['Instagram','Facebook','TikTok'])assert.equal(await page.getByRole('checkbox',{name:'Seleccionar '+p}).isChecked(),false);
  await page.getByRole('button',{name:'Cuentas',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Pendiente de integración'}).count(),3);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
