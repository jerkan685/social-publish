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
async function newPage(width,height) {
  const context=await browser.newContext({viewport:{width,height}});
  await context.route('**/*',route=>route.request().url().startsWith(baseUrl)||route.request().url().startsWith('blob:')?route.continue():route.abort());
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(baseUrl);
  await page.getByRole('heading',{name:'Nueva publicación.'}).waitFor();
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
