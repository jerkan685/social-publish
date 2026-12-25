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
