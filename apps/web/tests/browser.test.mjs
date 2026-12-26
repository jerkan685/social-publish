import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile, truncate } from 'node:fs/promises';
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
    assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),5);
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
    assert.equal(await page.getByRole('button',{name:'Pendiente de integración'}).count(),6);
    await noOverflow(page);
    await page.getByRole('button',{name:'Nueva publicación',exact:true}).click();
    for(const platform of ['Facebook','TikTok','Threads','YouTube Shorts','Bilibili']) {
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
    for(const platform of ['Instagram','Facebook','TikTok','Threads','YouTube Shorts','Bilibili']){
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
  for(const p of ['Instagram','Facebook','TikTok','Threads','YouTube Shorts','Bilibili']){
    const cb=page.getByRole('checkbox',{name:'Incluir '+p+' en mi guía'});
    await page.locator('.guide-platform').filter({has:cb}).click();assert.equal(await cb.isChecked(),false);
  }
  await page.getByRole('button',{name:'Continuar',exact:true}).click();await noOverflow(page);
  await page.getByRole('button',{name:'Continuar',exact:true}).click();
  await page.getByRole('heading',{name:'¡Todo listo para empezar!'}).waitFor();await noOverflow(page);
  await page.getByRole('button',{name:'Ir al panel',exact:true}).click();
  for(const p of ['Instagram','Facebook','TikTok','Threads','YouTube Shorts','Bilibili'])assert.equal(await page.getByRole('checkbox',{name:'Seleccionar '+p}).isChecked(),false);
  await page.getByRole('button',{name:'Cuentas',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Pendiente de integración'}).count(),6);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});

async function createDemoPost(page,description=''){
  await selectVideo(page);
  if(description)await page.getByLabel('Descripción').fill(description);
  await confirm(page);
  await page.getByText('Listo con borrador',{exact:true}).waitFor();
}
test('QA-E2E-01 two tabs see both submissions instead of overwriting history',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await createDemoPost(page,'sesión A');await second.getByRole('button',{name:'Historial',exact:true}).click();
  await second.getByText('mi-video.mp4',{exact:true}).waitFor({timeout:2000});
  await second.getByRole('button',{name:'Nueva publicación',exact:true}).click();await createDemoPost(second,'sesión B');
  await page.getByText('mi-video.mp4',{exact:true}).nth(1).waitFor({timeout:2000});
  await second.reload();await second.getByRole('button',{name:'Historial',exact:true}).click();assert.equal(await second.getByText('mi-video.mp4',{exact:true}).count(),2);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-02 clearing shared local history propagates without resurrecting records',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await createDemoPost(page);
  const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('heading',{name:'Nueva publicación.'}).waitFor();await second.getByRole('button',{name:'Historial',exact:true}).click();await second.getByText('mi-video.mp4',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Limpiar historial'}).click();await page.getByRole('button',{name:'Eliminar',exact:true}).click();
  await second.getByRole('heading',{name:'Tu historial empieza aquí'}).waitFor({timeout:2000});
  await second.getByRole('navigation',{name:'Navegación principal'}).getByRole('button',{name:'Nueva publicación',exact:true}).click();await createDemoPost(second);
  assert.equal(await second.getByText('mi-video.mp4',{exact:true}).count(),1);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-03 storage write failure keeps result in memory and warns user',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='socialpublish.demo.history.v1')throw new DOMException('quota','QuotaExceededError');return original.call(this,k,v);};});
  await createDemoPost(page);
  await page.getByRole('alert').getByText(/solo.*esta pestaña/i).waitFor({timeout:2000});
  assert.equal(await page.getByText('mi-video.mp4',{exact:true}).count(),1);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-04 storage read failure must not erase existing hidden history',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await createDemoPost(page);
  const old=await page.evaluate(()=>localStorage.getItem('socialpublish.demo.history.v1'));
  assert.ok(old?.includes('mi-video.mp4'));
  await context.addInitScript(()=>{const read=Storage.prototype.getItem;window.__readStorageForTest=(key)=>read.call(localStorage,key);Storage.prototype.getItem=function(k){if(k==='socialpublish.demo.history.v1')throw new DOMException('denied','SecurityError');return read.call(this,k);};});
  await page.reload();await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await page.getByRole('alert').getByText(/No pudimos leer el historial/i).waitFor();
  const persisted=await page.evaluate(()=>window.__readStorageForTest('socialpublish.demo.history.v1'));
  assert.equal(persisted,old);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-05 onboarding storage write failure is visible instead of silently losing progress',async()=>{
 const {page,context,errors}=await newPage(390,844,true);
 try{
  await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='socialpublish.demo.onboarding.v1')throw new DOMException('quota','QuotaExceededError');return original.call(this,k,v);};});
  await page.getByRole('button',{name:'Comenzar',exact:true}).click();
  await page.getByRole('heading',{name:'Conecta a tu ritmo.'}).waitFor();
  await page.getByRole('alert').getByText(/guardar.*guía/i).waitFor({timeout:2000});assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-06 rapid double confirmation produces one batch only',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await selectVideo(page);await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
  const dialog=page.getByRole('dialog');await dialog.getByRole('checkbox',{name:/He revisado/}).check();
  const button=dialog.getByRole('button',{name:'Simular publicación',exact:true});
  await button.evaluate(el=>{el.click();el.click();});
  await page.getByRole('heading',{name:'Historial de publicaciones.'}).waitFor();
  await page.getByText('Listo con borrador',{exact:true}).waitFor();
  assert.equal(await page.getByText('mi-video.mp4',{exact:true}).count(),1);
  assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),5);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-07 clear while simulation is pending never resurrects the deleted batch',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await selectVideo(page);await confirm(page);
  await page.getByRole('button',{name:'Limpiar historial'}).click();await page.getByRole('button',{name:'Eliminar',exact:true}).click();
  await page.getByRole('heading',{name:'Tu historial empieza aquí'}).waitFor();
  // Wait past all six simulated receipt timers (550..2300ms).
  await page.waitForTimeout(2800);
  assert.equal(await page.getByText('mi-video.mp4',{exact:true}).count(),0);
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('socialpublish.demo.history.v1')||'[]'));assert.deepEqual(stored,[]);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-08 empty and corrupt video cannot be approved; a valid retry works',async()=>{
 const {page,context,errors}=await newPage(390,844);
 try{
  const input=page.getByLabel('Seleccionar archivo de video');
  await input.setInputFiles({name:'vacio.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(0)});
  await page.getByRole('alert').getByText(/archivo está vacío/i).waitFor();
  await input.setInputFiles({name:'corrupto.mp4',mimeType:'video/mp4',buffer:Buffer.from('this is not a video')});
  await page.getByRole('alert').getByText(/no puede previsualizar|no pudimos abrir|tardó demasiado/i).waitFor({timeout:12000});
  assert.equal(await page.locator('video').count(),0);
  await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
  assert.equal(await page.getByRole('dialog').count(),0);
  await selectVideo(page);assert.equal(await page.getByText('Listo para revisión',{exact:true}).count(),1);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-09 keyboard stays inside review and restores focus on Escape',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await selectVideo(page);const review=page.getByRole('button',{name:'Revisar publicación',exact:true});await review.click();
  const modal=page.getByRole('dialog');await modal.waitFor();
  await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'Volver');
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Cerrar revisión');
  await modal.getByRole('checkbox',{name:/He revisado/}).check();
  await modal.getByRole('button',{name:'Simular publicación'}).focus();await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Cerrar revisión');
  await page.keyboard.press('Escape');assert.equal(await modal.count(),0);
  assert.equal(await review.evaluate(el=>document.activeElement===el),true);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-10 oversized caption blocks approval and corrected text works on mobile',async()=>{
 const {page,context,errors}=await newPage(320,720);
 try{
  await selectVideo(page);const caption=page.getByLabel('Descripción');await caption.fill('X'.repeat(2201));
  await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
  await page.getByText(/texto de Instagram supera el límite/).waitFor();assert.equal(await page.getByRole('dialog').count(),0);
  for(const platform of ['Threads','Bilibili']){const cb=page.getByRole('checkbox',{name:'Seleccionar '+platform});await page.locator('.destination').filter({has:cb}).click();}
  await caption.fill('X'.repeat(2200));await noOverflow(page);await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
  await page.getByRole('dialog').waitFor();await noOverflow(page);
  await page.getByRole('button',{name:'Volver',exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-11 two simultaneous tabs serialize edits and retain both batches',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await Promise.all([selectVideo(page),selectVideo(second)]);
  await Promise.all([confirm(page),confirm(second)]);
  await page.getByText('mi-video.mp4',{exact:true}).nth(1).waitFor({timeout:5000});
  await second.getByText('mi-video.mp4',{exact:true}).nth(1).waitFor({timeout:5000});
  await page.waitForFunction(()=>{const x=JSON.parse(localStorage.getItem('socialpublish.demo.history.v1')||'[]');return x.length===2&&x.every(b=>b.targets.every(t=>t.status==='published'||t.status==='draft_ready'));});
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('socialpublish.demo.history.v1')||'[]'));
  assert.equal(stored.length,2);assert.equal(new Set(stored.map(b=>b.id)).size,2);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-12 another tab can observe pending safely without rewriting or re-sending it',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await page.evaluate(()=>localStorage.setItem('socialpublish.demo.history.v1',JSON.stringify([{id:'pending-cross-tab',title:'cross-tab.mp4',when:'2026-12-24T14:00:00Z',scenario:'success',targets:[{platform:'instagram',caption:'',mode:'reel',status:'processing',attempts:1}]}])));
  const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await second.getByRole('button',{name:'Historial',exact:true}).click();await second.getByText('cross-tab.mp4',{exact:true}).click();
  await second.getByText('Resultado incierto (demo)',{exact:true}).waitFor();assert.equal(await second.getByRole('button',{name:/Reintentar/}).count(),0);
  const preserved=await second.evaluate(()=>JSON.parse(localStorage.getItem('socialpublish.demo.history.v1'))[0].targets[0].status);assert.equal(preserved,'processing');
  await page.evaluate(()=>{const x=JSON.parse(localStorage.getItem('socialpublish.demo.history.v1'));x[0].targets[0].status='published';localStorage.setItem('socialpublish.demo.history.v1',JSON.stringify(x));});
  await second.getByText('Publicado (demo)',{exact:true}).waitFor();assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-13 responsive dashboard remains usable with long caption at 768 and 1024',async()=>{
 const {page,context,errors}=await newPage(768,1024);
 try{
  await noOverflow(page);await selectVideo(page);const th=page.getByRole('checkbox',{name:'Seleccionar Threads'});await page.locator('.destination').filter({has:th}).click();await page.getByLabel('Descripción').fill('X'.repeat(1000));await noOverflow(page);
  await page.setViewportSize({width:1024,height:768});await noOverflow(page);
  await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();await page.getByRole('dialog').waitFor();await noOverflow(page);
  await page.getByRole('button',{name:'Volver',exact:true}).click();await confirm(page);await page.getByText('Listo con borrador',{exact:true}).waitFor();await noOverflow(page);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-14 sparse video exceeding 100 MB is rejected before decoding',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  const large=join(fixtureDir,'oversized.mp4');await writeFile(large,Buffer.alloc(0));await truncate(large,100*1024*1024+1);
  await page.getByLabel('Seleccionar archivo de video').setInputFiles(large);
  await page.getByRole('alert').getByText(/hasta 100 MB/i).waitFor();
  assert.equal(await page.locator('video').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-15 real media metadata enforces the 180 second demo boundary',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  const tooLong=join(fixtureDir,'181-segundos.mp4'),boundary=join(fixtureDir,'180-segundos.mp4');
  for(const [file,duration] of [[tooLong,181],[boundary,180]])execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x6857D7:size=32x32:rate=1','-t',String(duration),'-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);
  const input=page.getByLabel('Seleccionar archivo de video');await input.setInputFiles(tooLong);
  await page.getByRole('alert').getByText(/hasta 3 minutos/i).waitFor({timeout:12000});assert.equal(await page.locator('video').count(),0);
  await input.setInputFiles(boundary);await page.getByText('Listo para revisión',{exact:true}).waitFor({timeout:12000});
  assert.equal(await page.locator('video').count(),1);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-16 caption is rendered as text and no provider network call is attempted',async()=>{
 const {page,context,errors}=await newPage(1280,900);const external=[];let dialogCount=0;
 try{
  page.on('request',r=>{if(!r.url().startsWith(baseUrl)&&!r.url().startsWith('blob:')&&!r.url().startsWith('data:'))external.push(r.url());});
  page.on('dialog',async d=>{dialogCount++;await d.dismiss();});
  await selectVideo(page);const payload='<img src=https://example.invalid/demo onerror=alert(1)> 💅';
  await page.getByLabel('Descripción').fill(payload);await page.getByRole('button',{name:'Revisar publicación',exact:true}).click();
  const modal=page.getByRole('dialog');await modal.getByText(payload,{exact:true}).first().waitFor();assert.equal(await modal.locator('img').count(),0);
  await modal.getByRole('checkbox',{name:/He revisado/}).check();await modal.getByRole('button',{name:'Simular publicación'}).click();
  await page.getByText('Borrador listo (demo)',{exact:true}).waitFor();
  assert.equal(dialogCount,0);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-17 double-click retry only increments the failed Facebook destination once',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await selectVideo(page);await page.getByLabel('Escenario de prueba').selectOption('partial');await confirm(page);
  await page.getByText('Error temporal (demo)',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Reintentar Facebook'}).evaluate(el=>{el.click();el.click();});
  await page.getByText('Listo con borrador',{exact:true}).waitFor();assert.equal(await page.getByText(/intento 2/).count(),1);
  assert.equal(await page.getByText(/intento 3/).count(),0);assert.equal(await page.getByText('mi-video.mp4',{exact:true}).count(),1);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-18 TikTok-only stays draft even with an Instagram failure scenario selected',async()=>{
 const {page,context,errors}=await newPage(390,844);
 try{
  for(const name of ['Instagram','Facebook','Threads','YouTube Shorts','Bilibili']){const checkbox=page.getByRole('checkbox',{name:'Seleccionar '+name});await page.locator('.destination').filter({has:checkbox}).click();}
  await selectVideo(page);await page.getByLabel('Escenario de prueba').selectOption('uncertain');await confirm(page);
  await page.getByText('Borrador listo (demo)',{exact:true}).waitFor();assert.equal(await page.getByText('Publicado (demo)',{exact:true}).count(),0);
  assert.equal(await page.getByText('Resultado incierto (demo)',{exact:true}).count(),0);assert.equal(await page.getByText('Listo con borrador',{exact:true}).count(),1);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-19 corrupt onboarding recovery supports keyboard-only selection',async()=>{
 const {page,context,errors}=await newPage(390,844,true);
 try{
  await page.evaluate(()=>localStorage.setItem('socialpublish.demo.onboarding.v1','{"version":1,"step":99,"status":"completed","destinations":["invalid"]}'));
  await page.reload();await page.getByRole('heading',{name:/Un video.*Muchas posibilidades/s}).waitFor();
  await page.getByRole('button',{name:'Comenzar',exact:true}).press('Enter');
  const ig=page.getByRole('checkbox',{name:'Incluir Instagram en mi guía'});await ig.focus();await page.keyboard.press('Space');assert.equal(await ig.isChecked(),false);
  assert.equal(await page.getByRole('checkbox',{name:'Incluir Facebook en mi guía'}).isChecked(),true);
  await page.getByRole('button',{name:'Continuar',exact:true}).press('Enter');await page.getByRole('heading',{name:/Crea una vez/}).waitFor();assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-E2E-20 without Web Locks, sequential cross-tab history remains synchronized',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await context.addInitScript(()=>Object.defineProperty(Navigator.prototype,'locks',{get:()=>undefined,configurable:true}));
  await page.reload();await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  await createDemoPost(page);await second.getByRole('button',{name:'Historial',exact:true}).click();await second.getByText('mi-video.mp4',{exact:true}).waitFor();
  await second.getByRole('navigation',{name:'Navegación principal'}).getByRole('button',{name:'Nueva publicación',exact:true}).click();
  await createDemoPost(second);await page.getByText('mi-video.mp4',{exact:true}).nth(1).waitFor();assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-SEC-01 browser response has clickjacking and privacy headers',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  const response=await page.reload();await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
  const headers=response?.headers()||{};
  assert.equal(headers['x-frame-options'],'DENY');
  assert.equal(headers['x-content-type-options'],'nosniff');
  assert.equal(headers['referrer-policy'],'no-referrer');
  assert.match(headers['permissions-policy']||'',/camera=\(\)/);
  assert.match(headers['content-security-policy']||'',/frame-ancestors 'none'/);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-SEC-02 the dashboard cannot be embedded in an attacker-controlled iframe',async()=>{
 const {page,context}=await newPage(1280,900);
 try{
  await page.route(baseUrl+'/embedding-fixture',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body><iframe title="embedding-attempt" src="/"></iframe></body></html>'}));
  const enforcement=page.waitForEvent('console',{predicate:m=>m.type()==='error'&&/frame-ancestors|X-Frame-Options|refused to frame/i.test(m.text()),timeout:3000});
  const [,message]=await Promise.all([page.goto(baseUrl+'/embedding-fixture'),enforcement]);
  await page.locator('iframe[title=embedding-attempt]').waitFor();
  assert.match(message.text(),/frame-ancestors|X-Frame-Options|refused to frame/i);
 }finally{await context.close();}
});
test('QA-SEC-03 preview rejects a non-blob URL even if the URL factory is corrupted',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await page.evaluate(()=>{URL.createObjectURL=()=> 'javascript:alert(31337)';});
  await page.getByLabel('Seleccionar archivo de video').setInputFiles(video);
  await page.getByRole('alert').getByText(/vista previa local segura/).waitFor({timeout:2000});
  assert.equal(await page.locator('video').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-SEC-04 legitimate preview source is a same-origin blob and can be removed',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await selectVideo(page);const src=await page.locator('video').getAttribute('src');
  assert.ok(src?.startsWith('blob:'+baseUrl+'/'));assert.match(src||'',/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
  await page.getByRole('button',{name:'Quitar video'}).click();assert.equal(await page.locator('video').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});
test('QA-SEC-05 object URL creation failure gives a safe error without leaking browser exceptions',async()=>{
 const {page,context,errors}=await newPage(1280,900);
 try{
  await page.evaluate(()=>{URL.createObjectURL=()=>{throw new DOMException('INTERNAL_PREVIEW_SENTINEL','SecurityError');};});
  await page.getByLabel('Seleccionar archivo de video').setInputFiles(video);
  await page.getByRole('alert').getByText(/vista previa local segura/).waitFor();
  assert.equal(await page.getByText('INTERNAL_PREVIEW_SENTINEL',{exact:false}).count(),0);
  assert.equal(await page.locator('video').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close();}
});

// QA-SEC-04: avoid exposing an unused image processing endpoint in self-hosted mode.
test('unused image optimizer is disabled and app remains available',async()=>{
  assert.equal((await fetch(baseUrl)).status,200);
  assert.equal((await fetch(baseUrl+'/_next/image')).status,404);
});

// MET-01–06: analytics explicitly separates samples from browser-local simulations.
test('MET-01 empty analytics never fabricates provider metrics',async()=>{
 const {page,context,errors}=await newPage(1440,1000);try{
  await page.getByRole('button',{name:'Métricas',exact:true}).click();await page.getByRole('heading',{name:'Métricas.'}).waitFor();
  await page.getByText('Sin datos reales conectados',{exact:true}).waitFor();assert.equal(await page.getByTestId('metric-views').count(),0);
  await page.getByRole('button',{name:'Ver conexiones',exact:true}).click();await page.getByRole('heading',{name:'Cuentas y conexiones.'}).waitFor();assert.deepEqual(errors,[]);
 }finally{await context.close()}
});
test('MET-02 example numbers, platform filters, partial totals and access to daily values',async()=>{
 const {page,context,errors}=await newPage(1440,1000);try{
  await page.getByRole('button',{name:'Métricas',exact:true}).click();await page.getByRole('button',{name:'Ver ejemplo de métricas'}).click();
  await page.getByText('Ejemplo con datos ficticios',{exact:true}).waitFor();assert.equal(await page.getByTestId('metric-views').innerText(),'55.470');
  await page.getByRole('group',{name:'Filtrar red social'}).getByRole('button',{name:'Facebook'}).click();assert.equal(await page.getByTestId('metric-views').innerText(),'5.230');
  await page.getByRole('group',{name:'Filtrar red social'}).getByRole('button',{name:'Todas'}).click();await page.getByLabel('Video de ejemplo').selectOption('example-behind-scenes');
  assert.equal(await page.getByTestId('metric-shares').innerText(),'58');await page.getByText('Parcial · 2/6 redes con dato',{exact:true}).waitFor();
  await page.getByText('Ver valores diarios',{exact:true}).click();assert.equal(await page.locator('.analytics-data tbody tr').count(),7);assert.deepEqual(errors,[]);
  if(screenshots)await page.screenshot({path:join(screenshots,'metricas-desktop.png'),fullPage:true});
 }finally{await context.close()}
});
test('MET-03 simulated history links to metrics but never shows fabricated views',async()=>{
 const {page,context,errors}=await newPage(1440,1000);try{
  await selectVideo(page);await confirm(page);await page.getByText('Listo con borrador',{exact:true}).waitFor();await page.getByRole('button',{name:'Ver métricas',exact:true}).click();
  await page.getByText('Sin datos reales conectados',{exact:true}).waitFor();await page.getByText('Borrador demo; no hay publicación real',{exact:true}).waitFor();assert.equal(await page.getByText('Confirmación simulada; sin métricas reales',{exact:true}).count(),5);assert.equal(await page.getByLabel('Reproducciones: sin datos',{exact:true}).count(),6);assert.equal(await page.getByTestId('metric-views').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close()}
});
test('MET-04 navigation preserves composer draft and sample leaves history untouched',async()=>{
 const {page,context,errors}=await newPage(768,1024);try{
  await page.getByLabel('Descripción',{exact:true}).fill('Mi borrador intacto');await page.getByRole('button',{name:'Métricas',exact:true}).click();await page.getByRole('button',{name:'Ver ejemplo de métricas'}).click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('socialpublish.demo.history.v1')),null);
  await page.getByRole('button',{name:'Volver a mis publicaciones'}).click();assert.equal(await page.getByTestId('metric-views').count(),0);
  await page.getByRole('navigation',{name:'Navegación principal'}).getByRole('button',{name:'Nueva publicación',exact:true}).click();assert.equal(await page.getByLabel('Descripción',{exact:true}).inputValue(),'Mi borrador intacto');assert.deepEqual(errors,[]);
 }finally{await context.close()}
});
for(const width of [320,390,768,1440])test(`MET-05 responsive metrics at ${width}px`,async()=>{
 const {page,context,errors}=await newPage(width,900);try{
  await page.getByRole('button',{name:'Métricas',exact:true}).click();await page.getByRole('button',{name:'Ver ejemplo de métricas'}).click();await page.getByTestId('metric-views').waitFor();
  const dimensions=await page.evaluate(()=>({page:document.documentElement.scrollWidth,viewport:window.innerWidth}));assert(dimensions.page<=dimensions.viewport+1,`horizontal overflow ${dimensions.page} > ${dimensions.viewport}`);
  if(width<=390)await page.waitForFunction(()=>{const svg=document.querySelector('.analytics-chart svg');return svg&&svg.viewBox.baseVal.width<=window.innerWidth});
  await page.getByRole('group',{name:'Filtrar red social'}).getByRole('button',{name:'TikTok'}).click();assert.equal(await page.getByTestId('metric-views').innerText(),'18.420');assert.deepEqual(errors,[]);
  if(screenshots&&[390,1440].includes(width)){await page.getByRole('group',{name:'Filtrar red social'}).getByRole('button',{name:'Todas'}).click();await page.screenshot({path:join(screenshots,`metricas-${width}.png`),fullPage:true})}
 }finally{await context.close()}
});
test('MET-06 analytics filters and example never request providers',async()=>{
 const {page,context,errors}=await newPage(1440,1000);try{const external=[];page.on('request',r=>{if(!r.url().startsWith(baseUrl)&&!r.url().startsWith('blob:'))external.push(r.url())});await page.getByRole('button',{name:'Métricas',exact:true}).click();await page.getByRole('button',{name:'Ver ejemplo de métricas'}).click();await page.getByLabel('Video de ejemplo').selectOption('example-behind-scenes');await page.getByRole('group',{name:'Filtrar red social'}).getByRole('button',{name:'Instagram'}).click();await page.getByText('Ver valores diarios',{exact:true}).click();assert.deepEqual(external,[]);assert.deepEqual(errors,[])}finally{await context.close()}
});
test('MET-07 removing local history in another tab clears selected metrics without orphan data',async()=>{
 const {page,context,errors}=await newPage(1440,1000);try{
  await selectVideo(page);await confirm(page);await page.getByText('Borrador listo (demo)',{exact:true}).waitFor();const second=await context.newPage();await second.goto(baseUrl);await second.getByRole('button',{name:'Métricas',exact:true}).click();await second.getByLabel('Publicación local').waitFor();
  await page.getByRole('button',{name:'Limpiar historial'}).click();await page.getByRole('button',{name:'Eliminar',exact:true}).click();await second.getByText('Todavía no hay publicaciones reales',{exact:true}).waitFor();assert.equal(await second.getByLabel('Publicación local').count(),0);assert.equal(await second.getByTestId('metric-views').count(),0);assert.deepEqual(errors,[]);
 }finally{await context.close()}
});
