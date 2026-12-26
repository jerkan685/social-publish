import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {BilibiliOAuthClient,BilibiliOAuthError,completeBilibiliCallback,signBilibiliHeaders,validateBilibiliCredential,bilibiliAccountView,type BilibiliCredential,type BilibiliOAuthFailure} from '../src/bilibili-oauth-client.ts';
import {BilibiliCredentialVault,BilibiliVaultError} from '../src/bilibili-credential-vault.ts';

const NOW=Date.UTC(2026,11,26),cfg={clientId:'bili_app_key_fixture',clientSecret:randomBytes(24).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/bilibili'};
const state=randomBytes(32).toString('hex'),code='bili-auth-code-fixture';
const scopes=['USER_INFO','ARC_BASE'];
const tokenReply={code:0,message:'0',data:{access_token:'bili_access_fixture',refresh_token:'bili_refresh_fixture',expires_in:2592000,openid:'bili_open_12345',scopes}};
const accountReply={code:0,message:'0',data:{openid:'bili_open_12345',name:'Creador Bilibili'}};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8'}});
type Call={url:URL;options:RequestInit};
function setup(responses:((call:Call,index:number)=>Response|Promise<Response>)|unknown[]=[tokenReply,accountReply],clock=()=>NOW,timeout=1000){
 const calls:Call[]=[];
 const client=new BilibiliOAuthClient(cfg,async(url,options)=>{
  const call={url:new URL(url),options};calls.push(call);
  return typeof responses==='function'?responses(call,calls.length-1):json(responses[calls.length-1]);
 },clock,timeout);
 return {client,calls};
}
const error=(kind:BilibiliOAuthFailure)=>(e:unknown)=>e instanceof BilibiliOAuthError&&e.code===kind&&e.message===kind&&e.cause===undefined;
const cb=(values:Record<string,string>)=>new URLSearchParams(values).toString();
const credential=(overrides:Partial<BilibiliCredential>={}):BilibiliCredential=>({version:1,provider:'bilibili',openId:'bili_open_12345',accountName:'Creador Bilibili',accessToken:'bili_access_fixture',refreshToken:'bili_refresh_fixture',scopes,issuedAt:NOW,accessExpiresAt:NOW+2592000_000,...overrides});

test('Bilibili authorization uses official Open Platform endpoint and exact HTTPS callback',()=>{
 const {client,calls}=setup();const url=client.authorization(state);
 assert.equal(url.origin,'https://account.bilibili.com');
 assert.equal(url.pathname,'/pc/account-zn/auth');
 assert.equal(url.searchParams.get('client_id'),cfg.clientId);
 assert.equal(url.searchParams.get('response_type'),'code');
 assert.equal(url.searchParams.get('redirect_uri'),cfg.redirectUri);
 assert.equal(url.searchParams.get('scope'),'USER_INFO,ARC_BASE');
 assert.equal(url.searchParams.get('state'),state);
 assert(!url.href.includes(cfg.clientSecret));assert.equal(calls.length,0);
 for(const redirectUri of ['http://app.example.test/oauth/callback/bilibili','https://127.0.0.1/oauth/callback/bilibili','https://user@app.example.test/oauth/callback/bilibili','https://app.example.test/oauth/callback/youtube'])assert.throws(()=>new BilibiliOAuthClient({...cfg,redirectUri}),error('invalid_configuration'));
});

test('signBilibiliHeaders computes exact ArcOpen Signature v2.0 HMAC-SHA256 over sorted x-bili headers',()=>{
 const body=JSON.stringify({name:'video.mp4',utype:'0'});
 const headers=signBilibiliHeaders({clientId:'app-key-1',clientSecret:'secret-key-1',accessToken:'tok-1',body,timestampSec:1798243200,nonce:'nonce-fixed-01'});
 const md5=createHash('md5').update(body,'utf8').digest('hex');
 assert.equal(headers['x-bili-accesskeyid'],'app-key-1');
 assert.equal(headers['x-bili-content-md5'],md5);
 assert.equal(headers['x-bili-signature-method'],'HMAC-SHA256');
 assert.equal(headers['x-bili-signature-nonce'],'nonce-fixed-01');
 assert.equal(headers['x-bili-signature-version'],'2.0');
 assert.equal(headers['x-bili-timestamp'],'1798243200');
 assert.equal(headers['access-token'],'tok-1');
 const expectedPayload=[
  'x-bili-accesskeyid:app-key-1',
  `x-bili-content-md5:${md5}`,
  'x-bili-signature-method:HMAC-SHA256',
  'x-bili-signature-nonce:nonce-fixed-01',
  'x-bili-signature-version:2.0',
  'x-bili-timestamp:1798243200'
 ].join('\n');
 const expectedSig=createHmac('sha256','secret-key-1').update(expectedPayload,'utf8').digest('hex');
 assert.equal(headers.authorization,expectedSig);
});

test('Bilibili exchange verifies token, signs account info request and redacts tokens in account view',async()=>{
 const {client,calls}=setup();const c=await client.exchange(code);
 assert.equal(calls.length,2);
 const [tok,acc]=calls;
 assert.equal(tok.url.href,'https://api.bilibili.com/x/account-oauth2/v1/token');
 assert.equal(tok.options.method,'POST');
 const body=tok.options.body as URLSearchParams;
 assert.equal(body.get('grant_type'),'authorization_code');
 assert.equal(body.get('client_id'),cfg.clientId);
 assert.equal(body.get('client_secret'),cfg.clientSecret);
 assert.equal(body.get('code'),code);
 assert.equal(acc.url.href,'https://member.bilibili.com/arcopen/fn/user/account/info');
 const headers=acc.options.headers as Record<string,string>;
 assert.equal(headers['access-token'],'bili_access_fixture');
 assert.equal(headers['x-bili-accesskeyid'],cfg.clientId);
 assert.equal(headers['x-bili-signature-version'],'2.0');
 assert.equal(headers['x-bili-content-md5'],createHash('md5').update('','utf8').digest('hex'));
 assert.deepEqual(c,credential());
 assert(!JSON.stringify(bilibiliAccountView(c)).includes('bili_access_fixture'));
 assert(!JSON.stringify(bilibiliAccountView(c)).includes('bili_refresh_fixture'));
 // Also accepts comma-separated string scopes from token response
 const csvSetup=setup([{...tokenReply,data:{...tokenReply.data,scopes:'USER_INFO,ARC_BASE'}},accountReply]);
 assert.deepEqual(await csvSetup.client.exchange(code),credential());
});

test('Missing scopes, openid mismatch, missing refresh token or ineligible account fail closed',async()=>{
 await assert.rejects(setup([{...tokenReply,data:{...tokenReply.data,scopes:['USER_INFO']}},accountReply]).client.exchange(code),error('missing_permissions'));
 await assert.rejects(setup([tokenReply,{code:0,data:{openid:'different_open_id',name:'Other'}}]).client.exchange(code),error('outcome_unknown'));
 await assert.rejects(setup([{...tokenReply,data:{...tokenReply.data,refresh_token:undefined}},accountReply]).client.exchange(code),error('reconnect_required'));
 await assert.rejects(setup([tokenReply,{code:20001,message:'real-name KYC required'}]).client.exchange(code),error('ineligible_account'));
});

test('Concurrent callback replay consumes state once and access_denied returns denied without token call',async()=>{
 const {client,calls}=setup();const used=new Set<string>();
 const consume=async(s:string)=>{if(s!==state||used.has(s))return false;used.add(s);return true;};
 const all=await Promise.allSettled(Array.from({length:12},()=>completeBilibiliCallback(cb({state,code}),consume,client)));
 assert.equal(all.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls.length,2);
 used.clear();assert.deepEqual(await completeBilibiliCallback(cb({state,error:'access_denied'}),consume,client),{outcome:'denied'});assert.equal(calls.length,2);
});

test('Refresh uses refresh_token endpoint, retains refresh_token and enforces openid identity',async()=>{
 const refreshed=setup([{code:0,data:{access_token:'bili_new_access',expires_in:2592000,openid:'bili_open_12345',scopes}},accountReply]);
 const next=await refreshed.client.refresh(credential());
 assert.equal(refreshed.calls[0].url.href,'https://api.bilibili.com/x/account-oauth2/v1/refresh_token');
 assert.equal(next.accessToken,'bili_new_access');assert.equal(next.refreshToken,'bili_refresh_fixture');
 const mismatch=setup([{code:0,data:{access_token:'bili_new_access',expires_in:2592000,openid:'bili_open_12345',scopes}},{code:0,data:{openid:'other_open',name:'Other'}}]);
 await assert.rejects(mismatch.client.refresh(credential()),error('outcome_unknown'));
});

test('Provider errors are sanitized without retry and Bilibili vault binds AAD with key rotation',async()=>{
 for(const [res,kind] of [
  [()=>json({code:10004,message:cfg.clientSecret},200),'reconnect_required'],
  [()=>json({code:10013,message:cfg.clientSecret},200),'missing_permissions'],
  [()=>json({code:10001,message:cfg.clientSecret},200),'provider_rejected'],
  [()=>json({code:-509},429),'outcome_unknown'],
  [()=>json({},503),'outcome_unknown'],
  [()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}),'outcome_unknown']
 ] as const){
  const s=setup(res);await assert.rejects(s.client.exchange(code),error(kind));assert.equal(s.calls.length,1);
 }
 const k1=randomBytes(32),k2=randomBytes(32),vault=new BilibiliCredentialVault(new Map([[1,k1]]),1);
 const fp=setup().client.configurationFingerprint(),binding={workspaceId:randomUUID(),id:randomUUID(),revision:1,purpose:'bilibili_connection' as const,configurationFingerprint:fp};
 const sealed=vault.seal(binding,credential(),validateBilibiliCredential);
 assert(!JSON.stringify(sealed).includes('bili_access_fixture'));
 assert.deepEqual(vault.open(binding,sealed,validateBilibiliCredential),credential());
 for(const bad of [{...binding,workspaceId:randomUUID()},{...binding,revision:2},{...binding,configurationFingerprint:'0'.repeat(64)}]){
  assert.throws(()=>vault.open(bad,sealed,validateBilibiliCredential),BilibiliVaultError);
 }
 const rotatedVault=new BilibiliCredentialVault(new Map([[1,k1],[2,k2]]),2);
 const rotated=rotatedVault.rotate(binding,sealed,validateBilibiliCredential);
 assert.equal(rotated.version,2);assert.deepEqual(rotatedVault.open(binding,rotated,validateBilibiliCredential),credential());
});
