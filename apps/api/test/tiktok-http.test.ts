import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import {TikTokOAuthClient,TikTokOAuthError} from '../src/tiktok-oauth-client.ts';

const config={clientKey:'local-fixture-key',clientSecret:randomBytes(32).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/tiktok'};
async function fixture(work:(req:IncomingMessage,res:ServerResponse)=>void|Promise<void>,run:(origin:string)=>Promise<void>){
 const server=createServer((req,res)=>{void Promise.resolve(work(req,res)).catch(()=>{res.destroy();});});
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const address=server.address();assert(address&&typeof address!=='string');
 try{await run('http://127.0.0.1:'+address.port);}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}
const fresh=()=>({open_id:'test-user',access_token:randomUUID(),refresh_token:randomUUID(),scope:'user.info.basic,video.upload',token_type:'Bearer',expires_in:7200,refresh_expires_in:15552000});
const uncertain=(e:unknown)=>e instanceof TikTokOAuthError&&e.code==='outcome_unknown';
test('AUTH-03 actual Node HTTP transport: fixture receives form, no query credentials, correct response',async()=>{
 const response=fresh();let seen=0;
 await fixture(async(req,res)=>{
  seen++;assert.equal(req.method,'POST');assert.equal(req.url,'/v2/oauth/token/');assert.match(req.headers['content-type']??'',/^application\/x-www-form-urlencoded/);const chunks:Buffer[]=[];for await(const c of req)chunks.push(c);
  const form=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));assert.equal(form.get('client_secret'),config.clientSecret);assert.equal(form.get('code'),'fixture+code/=');
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(response));
 },async origin=>{
  const client=new TikTokOAuthClient(config,(url,init)=>{assert.equal(new URL(url).origin,'https://open.tiktokapis.com');return fetch(origin+new URL(url).pathname,init);});
  assert.equal((await client.exchange('fixture+code/=')).accessToken,response.access_token);
 });
 assert.equal(seen,1);
});
test('AUTH-04 actual Node HTTP transport: redirect does not send secrets to another path',async()=>{
 let exchanges=0,redirects=0;
 await fixture((req,res)=>{
  if(req.url==='/trap'){redirects++;res.end('unexpected');return;}
  exchanges++;res.writeHead(307,{location:'/trap'}).end();
 },async origin=>{
  const client=new TikTokOAuthClient(config,(url,init)=>fetch(origin+new URL(url).pathname,init));
  await assert.rejects(client.exchange('fixture-code'),uncertain);
 });
 assert.equal(exchanges,1);assert.equal(redirects,0);
});
test('AUTH-04 actual Node HTTP transport: response body stalls after headers, aborts without retry',async()=>{
 let exchanges=0;
 await fixture((_req,res)=>{exchanges++;res.writeHead(200,{'content-type':'application/json'}).write('{"access_token":');},async origin=>{
  const client=new TikTokOAuthClient(config,(url,init)=>fetch(origin+new URL(url).pathname,init),Date.now,150);
  await assert.rejects(client.exchange('fixture-code'),uncertain);
 });
 assert.equal(exchanges,1);
});
