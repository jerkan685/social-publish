import test,{before,after} from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import {randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {chromium} from 'playwright';
const base='http://127.0.0.1:4329',pass='fixture-browser-password',changed='better-fixture-password',address='account-browser@example.test';
let api,web,browser,temp,sink;
const wait=async(url,p)=>{for(let i=0;i<150;i++){if(p.exitCode!==null)throw new Error('Server exited');try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Server unavailable');};
const stop=p=>new Promise(r=>{if(!p||p.exitCode!==null||p.signalCode!==null)return r();p.once('exit',r);p.kill();});
const mail=async(purpose,recipient=address)=>{for(let i=0;i<120;i++){const rows=(await readFile(sink,'utf8').catch(()=>''));const m=rows.trim().split('\n').filter(Boolean).map(r=>JSON.parse(r)).filter(x=>x.message.purpose===purpose&&x.message.email===recipient).at(-1);if(m)return m.message.link;await new Promise(r=>setTimeout(r,100));}throw new Error('Fixture mail unavailable');};
before(async()=>{
 if(process.env.SOCIAL_DB_NAME!=='socialpublish_account_browser_test')throw new Error('Dedicated account browser DB required');
 temp=await mkdtemp(join(tmpdir(),'sp-account-e2e-'));sink=join(temp,'messages');const secret=join(temp,'key');await writeFile(secret,randomBytes(32).toString('hex'),{mode:0o600});
 const env={...process.env,SOCIAL_AUTH_MODE:'local',SOCIAL_ACCOUNT_SECURITY_MODE:'verified',SOCIAL_DEMO_GATEWAY_MODE:'local',SOCIAL_DEMO_KEY_FILE:secret,SOCIAL_PERSISTENCE:'postgres',SOCIAL_ACCOUNT_TEST_MAIL_FILE:sink,PORT:'3001',NEXT_TELEMETRY_DISABLED:'1'};
 api=spawn(process.execPath,['dist/apps/api/test/account-browser-fixture.js'],{cwd:resolve('../api'),env,stdio:'inherit'});await wait('http://127.0.0.1:3001/v1/health',api);
 web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','4329'],{env,stdio:'inherit'});await wait(base,web);
});
after(async()=>{await browser?.close();await stop(web);await stop(api);if(temp)await rm(temp,{recursive:true,force:true});});
test('ACCOUNT-13 browser opt-in registration, one-use verification, password reset, session revocation and no external requests',async()=>{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[],external=[];
 const second=await browser.newContext(),other=await second.newPage();
 for(const ctx of [context,second])await ctx.route('**/*',r=>{if(r.request().url().startsWith(base)||r.request().url().startsWith('blob:'))return r.continue();external.push(r.request().url());return r.abort();});
 page.on('pageerror',e=>errors.push(String(e)));
 try{
  await page.goto(base);await page.getByRole('button',{name:'Crear una cuenta',exact:true}).click();await page.getByLabel('Correo electrónico').fill(address);await page.getByLabel('Contraseña',{exact:true}).fill(pass);
  await page.getByRole('button',{name:'Crear cuenta',exact:true}).click();
  await page.getByRole('status').filter({hasText:/Si corresponde a una cuenta/}).waitFor();
  assert.equal((await context.cookies()).some(c=>c.name==='socialpublish_demo_session'),false);
  await page.getByLabel('Correo electrónico').fill(address);await page.getByLabel('Contraseña',{exact:true}).fill(pass);await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();await page.getByRole('alert').filter({hasText:/Revisa tus credenciales/}).waitFor();
  const verification=new URL(await mail('verify'));assert.equal(verification.search,'');
  await page.goto(base+'/'+verification.hash);await page.getByRole('button',{name:'Verificar correo',exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'');
  await page.getByRole('button',{name:'Verificar correo',exact:true}).click();await page.getByRole('status').filter({hasText:/Correo verificado/}).waitFor();
  await page.getByLabel('Correo electrónico').fill(address);await page.getByLabel('Contraseña',{exact:true}).fill(pass);await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
  await page.getByRole('button',{name:/Saltar|Omitir/i}).first().waitFor();const cookie=(await context.cookies()).find(c=>c.name==='socialpublish_demo_session');assert(cookie?.httpOnly);
  await other.goto(base);await other.getByRole('button',{name:'Olvidé mi contraseña',exact:true}).click();await other.getByLabel('Correo electrónico').fill(address);await other.getByRole('button',{name:'Enviar enlace'}).click();
  await other.getByRole('status').filter({hasText:/Si corresponde a una cuenta/}).waitFor();
  const recovery=new URL(await mail('reset'));await other.goto(base+'/'+recovery.hash);await other.getByLabel('Nueva contraseña').fill(changed);assert.equal(new URL(other.url()).hash,'');
  await other.getByRole('button',{name:'Actualizar contraseña',exact:true}).click();await other.getByRole('status').filter({hasText:/Contraseña actualizada/}).waitFor();
  const stale=await fetch(base+'/api/demo/auth/session',{headers:{cookie:'socialpublish_demo_session='+cookie.value}});assert.deepEqual(await stale.json(),{mode:'local',identity:null,accountSecurity:true});
  await other.getByLabel('Correo electrónico').fill(address);await other.getByLabel('Contraseña',{exact:true}).fill(changed);await other.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
  await other.getByRole('button',{name:/Saltar|Omitir/i}).first().waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 }finally{await context.close();await second.close();}
});

test('ACCOUNT-14 real Next gateway + Nest HTTP account contracts, CSRF, one-use tokens and cookie invalidation',async()=>{
 const staff='account-gateway@example.test',pwd='gateway-fixture-password',newPwd='gateway-fixture-rotated-pass';
 const post=(action,value,origin=base)=>fetch(base+'/api/demo/auth/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(value)});
 const request=await fetch(base+'/api/demo/auth/session');assert.deepEqual(await request.json(),{mode:'local',identity:null,accountSecurity:true});
 assert.equal((await post('account-register',{email:staff,password:pwd},'https://foreign.example.test')).status,403);
 const created=await post('account-register',{email:staff,password:pwd});assert.equal(created.status,202);assert.deepEqual(await created.json(),{ok:true});assert.equal(created.headers.get('set-cookie'),null);
 const verifyToken=new URLSearchParams(new URL(await mail('verify',staff)).hash.slice(1)).get('token');
 const verify=await post('verify-email',{token:verifyToken});assert.equal(verify.status,200);assert.equal((await post('verify-email',{token:verifyToken})).status,400);
 const login=await post('login',{email:staff,password:pwd});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];assert(!('token' in await login.json()));
 const valid=await fetch(base+'/api/demo/auth/session',{headers:{Cookie:cookie}});assert.equal((await valid.json()).identity.email,staff);
 const known=await post('password-request',{email:staff}),unknown=await post('password-request',{email:'unknown-gateway@example.test'});assert.equal(known.status,202);assert.equal(unknown.status,202);assert.deepEqual(await known.json(),await unknown.json());
 const resetToken=new URLSearchParams(new URL(await mail('reset',staff)).hash.slice(1)).get('token');
 assert.equal((await post('reset-password',{token:resetToken,password:newPwd})).status,200);
 const stale=await fetch(base+'/api/demo/auth/session',{headers:{Cookie:cookie}});assert.deepEqual(await stale.json(),{mode:'local',identity:null,accountSecurity:true});
 assert.equal((await post('login',{email:staff,password:pwd})).status,401);assert.equal((await post('login',{email:staff,password:newPwd})).status,200);
});
