import test,{before,after} from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {spawn,execFileSync} from 'node:child_process';import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import {randomBytes} from 'node:crypto';import {tmpdir} from 'node:os';import {join} from 'node:path';import {chromium} from 'playwright';
import {createMvpHttpsServer} from '../../api/dist/apps/api/src/mvp-https.js';
import {AuthError} from '../../api/dist/apps/api/src/auth-store.js';
const origin='https://app.example.test',token=randomBytes(32).toString('hex'),gateway=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex'),identity={userId:'32165498-1234-4321-8123-123456789abc',workspaceId:'12345678-1234-4321-8123-123456789abc',email:'fixture@example.test'};
let api,web,edge,temp,browser,loggedIn=false;
const auth={session:async(v)=>{if(!loggedIn||v!==token)throw new AuthError('AUTH_REQUIRED');return identity;}};
const meta={registeredRedirectUri:p=>origin+'/oauth/callback/'+p,inspect:async(_w,_t,p)=>p==='instagram'?{provider:p,state:'active',account:{id:'42',displayName:'fixture.creator'}}:{provider:p,state:'disconnected'}};
const tiktok={registeredRedirectUri:()=>origin+'/oauth/callback/tiktok',inspect:async()=>({provider:'tiktok',state:'disconnected'})};
const stop=p=>new Promise(r=>{if(!p||p.exitCode!==null||p.signalCode!==null)return r();p.once('exit',r);p.kill();});
const close=s=>new Promise(r=>{if(!s)return r();s.closeAllConnections();s.close(r);});
before(async()=>{
 temp=await mkdtemp(join(tmpdir(),'sp-mvp-panel-'));const key=join(temp,'key.pem'),cert=join(temp,'cert.pem'),file=join(temp,'gateway');await writeFile(file,gateway,{mode:0o600});
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=app.example.test','-addext','subjectAltName=DNS:app.example.test','-keyout',key,'-out',cert],{stdio:'ignore'});
 api=createServer((req,res)=>{const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};if(req.headers['x-social-demo-key']!==gateway)return send(403,{});
  if(req.url==='/v1/demo/auth/login'&&req.method==='POST'){let body='';req.on('data',b=>body+=b);req.on('end',()=>{assert.deepEqual(JSON.parse(body),{email:identity.email,password});loggedIn=true;send(200,{identity,token,expiresAt:new Date(Date.now()+3600000).toISOString()});});return;}
  if(req.url==='/v1/demo/auth/session'&&req.headers['x-social-session']===token&&loggedIn)return send(200,identity);
  if(req.url==='/v1/demo/auth/logout'&&req.headers['x-social-session']===token){loggedIn=false;return send(200,{ok:true});}
  if(req.url==='/v1/health')return send(200,{status:'ok',mode:'simulation',integrationsEnabled:false});if(req.url==='/v1/demo/publications?limit=1'&&loggedIn)return send(200,{items:[],nextCursor:null});
  return send(401,{error:{code:'AUTH_REQUIRED'}});
 });await new Promise(r=>api.listen(3001,'127.0.0.1',r));
 const env={...process.env,SOCIAL_MVP_MODE:'connections',SOCIAL_MVP_ORIGIN:origin,SOCIAL_AUTH_MODE:'local',SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:file,SOCIAL_QUEUE_MODE:'off',SOCIAL_MEDIA_MODE:'off',NEXT_TELEMETRY_DISABLED:'1'};
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4328'],{env,stdio:'inherit'});
 for(let attempt=0;;attempt++){try{if((await fetch('http://127.0.0.1:4328/')).ok)break;}catch{}if(attempt>100||web.exitCode!==null)throw new Error('Next unavailable');await new Promise(r=>setTimeout(r,100));}
 edge=createMvpHttpsServer({key:await readFile(key),cert:await readFile(cert)},origin,auth,{meta,enabled:['instagram','facebook'],tiktok},4328);await new Promise(r=>edge.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP app.example.test 127.0.0.1:'+edge.address().port]});
});
after(async()=>{await browser?.close();await close(edge);await stop(web);await close(api);if(temp)await rm(temp,{recursive:true,force:true});});
test('actual Next panel over TLS logs in, issues Strict Secure cookie, shows isolated provider states and disables simulated publishing',async()=>{
 const ctx=await browser.newContext({ignoreHTTPSErrors:true}),page=await ctx.newPage(),errors=[],external=[];page.on('pageerror',e=>errors.push(String(e)));
 try{await ctx.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external.push(route.request().url());return route.abort();});await page.goto(origin);await page.getByRole('button',{name:'Iniciar sesión',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Crear una cuenta de demo'}).count(),0);await page.getByLabel('Correo electrónico').fill(identity.email);await page.getByLabel('Contraseña').fill(password);const response=page.waitForResponse(r=>r.url().endsWith('/api/demo/auth/login')&&r.request().method()==='POST');await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();assert.equal((await response).status(),200);
 await page.getByText('fixture.creator',{exact:true}).waitFor();await page.getByRole('link',{name:'Conectar Facebook'}).waitFor();await page.getByRole('link',{name:'Conectar TikTok'}).waitFor();
 const cookies=await ctx.cookies();const session=cookies.find(c=>c.name==='__Host-sp-session');assert(session?.secure&&session.httpOnly&&session.sameSite==='Strict');assert.equal(cookies.some(c=>c.name==='socialpublish_demo_session'),false);
 assert.equal(await page.getByRole('button',{name:'Nueva publicación'}).count(),0);assert.equal(await page.getByText('Conectada',{exact:true}).count(),1);
 await page.getByRole('link',{name:'Conectar TikTok'}).click();await page.getByRole('button',{name:'Conectar TikTok'}).waitFor();await page.getByRole('link',{name:'Volver al panel'}).click();await page.getByText('fixture.creator',{exact:true}).waitFor();await page.getByRole('button',{name:'Cerrar sesión'}).click();await page.getByRole('button',{name:'Iniciar sesión',exact:true}).waitFor();assert.equal((await ctx.cookies()).some(c=>c.name==='__Host-sp-session'),false);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 }finally{await ctx.close();}
});

test('publish-trial panel uploads a video, explicit independent consent and exact draft/reel modes, renders real-status contract',async()=>{
 const ctx=await browser.newContext({ignoreHTTPSErrors:true}),page=await ctx.newPage(),external=[];let submitted=null,uploads=0,submitCount=0,firstAttempt=null;
 const accounts=[{provider:'instagram',id:'32165498-1234-4321-8123-123456789abc',revision:1,account:'fixture.creator'},{provider:'facebook',id:'32165498-1234-4321-8123-123456789abd',revision:2,account:'Fixture Page'},{provider:'tiktok',id:'32165498-1234-4321-8123-123456789abe',revision:1,account:'Fixture TikTok'}];
 const batch={id:'12345678-1234-4321-8123-123456789abc',simulation:false,consentedAt:new Date().toISOString(),jobs:accounts.map((a,i)=>({id:a.id,platform:a.provider,stage:'completed',outcome:i===2?'draft_ready':'published'}))};
 try{
  await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin){external.push(u.origin);return route.abort();}if(u.pathname==='/oauth/config')return route.fulfill({json:{mode:'live_connections',providers:['instagram','facebook','tiktok'],publicationEnabled:true}});
   if(u.pathname==='/api/live/connections')return route.fulfill({json:{simulation:false,connections:accounts}});
   if(u.pathname==='/api/live/jobs'&&route.request().method()==='GET')return route.fulfill({json:{simulation:false,items:submitted?[batch]:[]}});
   if(u.pathname.startsWith('/api/live/requests/'))return route.fulfill({status:submitted?200:404,json:submitted?batch:{error:{code:'LIVE_NOT_FOUND'}}});
   if(u.pathname==='/api/live/jobs'&&route.request().method()==='POST'){submitCount++;const attempt={body:route.request().postDataJSON(),key:route.request().headers()['idempotency-key']};assert(attempt.key);
    if(submitCount===1){firstAttempt=attempt;return route.fulfill({status:429,headers:{'Retry-After':'17'},json:{error:{code:'RATE_LIMITED'}}});}
    assert.deepEqual(attempt,firstAttempt);submitted=attempt.body;return route.fulfill({status:202,json:batch});}
   if(u.pathname.startsWith('/api/demo/media/')&&route.request().method()==='PUT'){uploads++;return route.fulfill({json:{id:u.pathname.split('/').pop(),sha256:route.request().headers()['x-social-media-sha256'],bytes:Number(route.request().headers()['x-social-media-size']),createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),info:{durationMs:4000,width:160,height:240,codec:'h264',container:'mp4-mov'}}});}
   return route.continue();
  });
  await page.goto(origin);await page.getByRole('button',{name:'Iniciar sesión',exact:true}).waitFor();await page.getByLabel('Correo electrónico').fill(identity.email);await page.getByLabel('Contraseña').fill(password);await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
  await page.getByText('Sube un video y elige los destinos').waitFor();const button=page.getByRole('button',{name:'Enviar a destinos seleccionados'});
  assert.equal(await button.isEnabled(),false);await page.getByLabel('Video MP4 H.264, hasta 100 MB').setInputFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer:Buffer.from('synthetic bytes (browser contract only)')});await page.getByText(/Archivo privado verificado/).waitFor();assert.equal(uploads,1);
  await page.getByRole('checkbox',{name:'Instagram · fixture.creator'}).check();await page.getByRole('checkbox',{name:'Facebook · Fixture Page'}).check();await page.getByRole('checkbox',{name:'TikTok · Fixture TikTok'}).check();
  await page.getByLabel('Descripción instagram').fill('Texto Instagram');await page.getByLabel('Descripción facebook').fill('Texto Facebook');assert.equal(await button.isEnabled(),false);
  await page.getByRole('checkbox',{name:/Revisé este video/}).check();await button.click();
  await page.getByText(/Demasiadas solicitudes. Espera 17 s/).waitFor();assert.equal(submitCount,1);assert.equal(await button.isEnabled(),false);await page.getByRole('button',{name:'Reintentar la misma solicitud'}).click();
  await page.getByText(/TikTok: Borrador listo/).waitFor();assert.equal(submitCount,2);assert.equal(submitted.confirmed,true);assert.deepEqual(submitted.targets.map(t=>[t.platform,t.mode,t.caption]),[['instagram','reel','Texto Instagram'],['facebook','reel','Texto Facebook'],['tiktok','draft','']]);assert.deepEqual(external,[]);
 }finally{await ctx.close();}
});
