import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {TikTokOAuthClient,TikTokOAuthError,completeTikTokCallback,validateTikTokCredential,type TikTokCredential,type TikTokOAuthFailure} from '../src/tiktok-oauth-client.ts';
import {ProviderCredentialVault} from '../src/provider-credential-vault.ts';

const NOW=Date.UTC(2026,11,24),cfg={clientKey:'fixture-key',clientSecret:randomBytes(32).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/tiktok'};
const state=randomBytes(32).toString('hex'),code='fixture+code/=?';
const token=()=>({open_id:'fixture-user',access_token:randomUUID(),refresh_token:randomUUID(),scope:'user.info.basic,video.upload',token_type:'Bearer',expires_in:7200,refresh_expires_in:15552000});
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8'}});
type RequestRecord={url:string;options:RequestInit;form:URLSearchParams};
function setup(handler:(request:RequestRecord)=>Response|Promise<Response>,clock=()=>NOW,timeoutMs=1000){
 const calls:RequestRecord[]=[];
 const client=new TikTokOAuthClient(cfg,async(url,options)=>{
  assert(options.body instanceof URLSearchParams);
  const request={url,options,form:options.body};calls.push(request);return handler(request);
 },clock,timeoutMs);
 return {client,calls};
}
const error=(kind:TikTokOAuthFailure)=>(e:unknown)=>e instanceof TikTokOAuthError&&e.code===kind&&e.message===kind&&e.cause===undefined;
const credential=(overrides:Partial<TikTokCredential>={}):TikTokCredential=>({openId:'fixture-user',accessToken:randomUUID(),refreshToken:randomUUID(),scopes:['user.info.basic','video.upload'],accessExpiresAt:NOW+7200000,refreshExpiresAt:NOW+15552000000,...overrides});
const callback=(params:Record<string,string>)=>new URLSearchParams(params).toString();

test('AUTH-03 registered HTTPS URL has only public client ID, requested draft scopes and state',()=>{
 const {client,calls}=setup(()=>{throw new Error('unexpected');});
 const url=client.authorization(state);assert.equal(url.origin,'https://www.tiktok.com');assert.equal(url.pathname,'/v2/auth/authorize/');assert.equal(url.searchParams.get('redirect_uri'),cfg.redirectUri);
 assert.equal(url.searchParams.get('scope'),'user.info.basic,video.upload');assert.equal(url.searchParams.get('state'),state);assert(!url.href.includes(cfg.clientSecret));assert.equal(calls.length,0);
});
test('AUTH-03 rejects callback config with insecure, IP, private suffix, credentials, query or fragment',()=>{
 for(const redirectUri of ['http://app.example.test/oauth/callback/tiktok','https://127.0.0.1/oauth/callback/tiktok','https://[::1]/oauth/callback/tiktok','https://host.internal/oauth/callback/tiktok','https://user@app.example.test/oauth/callback/tiktok',cfg.redirectUri+'?a=1',cfg.redirectUri+'#x','https://app.example.test/oauth/callback/facebook','https://app.example.test:444/oauth/callback/tiktok'])assert.throws(()=>new TikTokOAuthClient({...cfg,redirectUri}),error('invalid_configuration'));
});
test('AUTH-03 authorization code sent exactly once, form encoded, no URL secrets or redirects',async()=>{
 const response=token(),{client,calls}=setup(()=>json(response));
 const next=await client.exchange(code),r=calls[0];assert.equal(calls.length,1);assert.equal(r.url,'https://open.tiktokapis.com/v2/oauth/token/');
 assert.deepEqual(Object.fromEntries(r.form),{client_key:cfg.clientKey,client_secret:cfg.clientSecret,grant_type:'authorization_code',code,redirect_uri:cfg.redirectUri});
 assert.equal(r.options.method,'POST');assert.equal(r.options.redirect,'error');assert.equal(r.options.credentials,'omit');assert.equal(r.options.cache,'no-store');
 assert.equal((r.options.headers as Record<string,string>)['content-type'],'application/x-www-form-urlencoded');
 assert.equal(next.accessToken,response.access_token);assert.equal(next.refreshToken,response.refresh_token);assert.equal(next.accessExpiresAt,NOW+7200000);assert.equal(next.refreshExpiresAt,NOW+15552000000);assert(Object.isFrozen(next));assert(Object.isFrozen(next.scopes));
});
test('AUTH-03 token response, not callback scope claim, is authoritative',async()=>{
 const {client,calls}=setup(()=>json({...token(),scope:'video.upload'}));
 await assert.rejects(completeTikTokCallback(callback({state,code,scopes:'user.info.basic,video.upload'}),async()=>true,client),error('missing_permissions'));assert.equal(calls.length,1);
});
test('AUTH-03 concurrent callback replay consumes state once and sends one exchange',async()=>{
 const {client,calls}=setup(()=>json(token()));const used=new Set<string>();
 const consume=async(s:string)=>{if(s!==state||used.has(s))return false;used.add(s);return true;};
 const results=await Promise.allSettled(Array.from({length:16},()=>completeTikTokCallback(callback({state,code}),consume,client)));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls.length,1);
 for(const result of results)if(result.status==='rejected')assert(error('state_invalid')(result.reason));
});
test('AUTH-03 malformed duplicates, missing state or mixed code/error fail before consumption',async()=>{
 const {client,calls}=setup(()=>json(token()));let count=0;const consume=async()=>{count++;return true;};
 for(const q of ['code=abc','state=wrong&code=x',callback({state,code})+'&code=two',callback({state,code,error:'denied'}),callback({state,code,error_description:'injected'}),callback({state,code,redirect_uri:'https://elsewhere.test'}),callback({state,code:'x'.repeat(8193)})])await assert.rejects(completeTikTokCallback(q,consume,client),error('invalid_callback'));
 assert.equal(count,0);assert.equal(calls.length,0);
});
test('AUTH-03 invalid/unavailable state and denial never exchange',async()=>{
 const {client,calls}=setup(()=>json(token()));const q=callback({state,code});
 await assert.rejects(completeTikTokCallback(q,async()=>false,client),error('state_invalid'));
 await assert.rejects(completeTikTokCallback(q,async()=>{throw new Error(cfg.clientSecret);},client),error('state_invalid'));
 let consumed=0;const result=await completeTikTokCallback(callback({state,error:'access_denied',error_description:'fixture'}),async()=>{consumed++;return true;},client);
 assert.deepEqual(result,{outcome:'denied'});assert.equal(consumed,1);assert.equal(calls.length,0);
});
for(const [name,change] of Object.entries({
 'missing access token':{access_token:undefined},'invalid seconds':{expires_in:-1},'fractional seconds':{expires_in:1.5},'string seconds':{expires_in:'7200'},'oversized lifetime':{refresh_expires_in:99999999999},'non bearer type':{token_type:'Basic'},'invalid open ID':{open_id:'a b'},'token with control character':{access_token:'a\nb'},'oversized token':{refresh_token:'x'.repeat(8193)},'missing refresh token':{refresh_token:undefined}
})){
 test('AUTH-04 invalid response: '+name,async()=>{const {client,calls}=setup(()=>json({...token(),...change}));await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);});
}
for(const scope of ['user.info.basic','user.info.basic,video.upload,video.publish','user.info.basic,video.upload,video.upload']){
 test('AUTH-04 insufficient/overbroad/duplicate grant rejected: '+scope,async()=>{const {client}=setup(()=>json({...token(),scope}));await assert.rejects(client.exchange(code),error('missing_permissions'));});
}
test('AUTH-04 refresh preserves account and uses newly returned token on next request',async()=>{
 const first=credential(),v1=token(),v2=token();let n=0;const {client,calls}=setup(()=>json(n++===0?v1:v2));
 const next=await client.refresh(first),latest=await client.refresh(next);
 assert.equal(calls[0].form.get('refresh_token'),first.refreshToken);assert.equal(calls[1].form.get('refresh_token'),v1.refresh_token);
 assert.equal(calls[0].form.get('grant_type'),'refresh_token');assert(!calls[0].form.has('code'));assert(!calls[0].form.has('redirect_uri'));assert.equal(latest.refreshToken,v2.refresh_token);assert.equal(latest.openId,first.openId);
});
test('AUTH-04 expired refresh and invalid stored credential produce zero external requests',async()=>{
 const {client,calls}=setup(()=>json(token()));await assert.rejects(client.refresh(credential({refreshExpiresAt:NOW})),error('reconnect_required'));await assert.rejects(client.refresh(credential({accessToken:''})),error('invalid_credential'));assert.equal(calls.length,0);
});
test('AUTH-04 account switch on refresh is uncertain and never silently accepted',async()=>{
 const {client,calls}=setup(()=>json({...token(),open_id:'other'}));await assert.rejects(client.refresh(credential()),error('outcome_unknown'));assert.equal(calls.length,1);
});
test('AUTH-04 definite invalid grant and explicit client rejection are sanitized',async()=>{
 for(const [remote,expected] of [['invalid_grant','reconnect_required'],['invalid_token','reconnect_required'],['invalid_client','provider_rejected'],['invalid_request','provider_rejected']] as const){
  const {client,calls}=setup(()=>json({error:remote,error_description:cfg.clientSecret,log_id:code},400));
  await assert.rejects(client.refresh(credential()),error(expected));assert.equal(calls.length,1);
 }
});
test('AUTH-04 302/429/500 and unrecognized response never retry rotating grant',async()=>{
 for(const status of [302,429,500,503]){const {client,calls}=setup(()=>new Response('fixture',{status,headers:{location:'https://evil.example.test'}}));await assert.rejects(client.refresh(credential()),error('outcome_unknown'));assert.equal(calls.length,1);}
});
test('AUTH-04 lost response or broken network errors are uncertain and do not include raw secret',async()=>{
 const {client,calls}=setup(()=>{throw new Error(cfg.clientSecret);});await assert.rejects(client.refresh(credential()),error('outcome_unknown'));assert.equal(calls.length,1);
});
test('AUTH-04 timeout aborts without second request',async()=>{
 const {client,calls}=setup(({options})=>new Promise((_,reject)=>{options.signal!.addEventListener('abort',()=>reject(new Error('fixture abort')),{once:true});}),()=>NOW,15);
 // AbortSignal timeout is unref'ed; retain a short fixture timer while awaiting it.
 const hold=setTimeout(()=>{},100);try{await assert.rejects(client.refresh(credential()),error('outcome_unknown'));assert.equal(calls.length,1);}finally{clearTimeout(hold);}
});
test('AUTH-04 oversized declared and chunked response, malformed JSON and HTML fail closed',async()=>{
 const fixtures=[
  ()=>new Response('x',{headers:{'content-length':'33000','content-type':'application/json'}}),
  ()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(17000));c.enqueue(new Uint8Array(17000));c.close();}}),{headers:{'content-type':'application/json'}}),
  ()=>new Response('{broken',{headers:{'content-type':'application/json'}}),
  ()=>new Response('<html>not token</html>',{headers:{'content-type':'text/html'}}),
 ];
 for(const f of fixtures){const {client,calls}=setup(f);await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);}
});
test('AUTH-04 revocation sends exact access token, accepts empty body or JSON empty object only',async()=>{
 const current=credential();let i=0;const {client,calls}=setup(()=>i++===0?new Response(null,{status:204}):json({}));
 await client.revoke(current);await client.revoke(current);
 for(const call of calls){assert.equal(call.url,'https://open.tiktokapis.com/v2/oauth/revoke/');assert.equal(call.form.get('token'),current.accessToken);assert(!call.form.has('refresh_token'));}
 const bad=setup(()=>json({arbitrary:'unknown'}));await assert.rejects(bad.client.revoke(current),error('outcome_unknown'));assert.equal(bad.calls.length,1);
});
test('AUTH-04 vault roundtrip uses fresh nonce and never stores plaintext',()=>{
 const vault=new ProviderCredentialVault(new Map([[1,randomBytes(32)]]),1),binding={workspaceId:randomUUID(),connectionId:randomUUID(),revision:1},value=credential();
 const a=vault.seal(binding,value),b=vault.seal(binding,value);assert.notEqual(a.nonce,b.nonce);assert.notEqual(a.ciphertext,b.ciphertext);assert(!JSON.stringify(a).includes(value.accessToken));assert(!JSON.stringify(a).includes(value.refreshToken));
 assert.deepEqual(vault.open(binding,a),value);
});
test('AUTH-04 vault rejects cross-workspace, cross-connection, stale revision and tampering',()=>{
 const vault=new ProviderCredentialVault(new Map([[1,randomBytes(32)]]),1),binding={workspaceId:randomUUID(),connectionId:randomUUID(),revision:3},env=vault.seal(binding,credential());
 for(const changed of [{...binding,workspaceId:randomUUID()},{...binding,connectionId:randomUUID()},{...binding,revision:2}])assert.throws(()=>vault.open(changed,env),error('invalid_credential'));
 for(const changed of [{...env,tag:'0'.repeat(32)},{...env,nonce:'0'.repeat(24)},{...env,ciphertext:'AAAA'},{...env,version:2}])assert.throws(()=>vault.open(binding,changed),error('invalid_credential'));
});
test('AUTH-04 key version rotation reads old and rewrites active key; retired key fails closed',()=>{
 const keys=new Map([[1,randomBytes(32)],[2,randomBytes(32)]]),oldVault=new ProviderCredentialVault(keys,1),newVault=new ProviderCredentialVault(keys,2),binding={workspaceId:randomUUID(),connectionId:randomUUID(),revision:1},value=credential(),old=oldVault.seal(binding,value);
 const next=newVault.rotate(binding,old);assert.equal(next.version,2);assert.notEqual(next.nonce,old.nonce);const retired=new ProviderCredentialVault(new Map([[2,keys.get(2)!]]),2);
 assert.deepEqual(retired.open(binding,next),value);assert.throws(()=>retired.open(binding,old),error('invalid_credential'));
});
test('AUTH-04 vault defensive key copy and shape validation reject unsafe input',()=>{
 const key=randomBytes(32),vault=new ProviderCredentialVault(new Map([[1,key]]),1),binding={workspaceId:randomUUID(),connectionId:randomUUID(),revision:1},value=credential(),encrypted=vault.seal(binding,value);key.fill(0);
 assert.deepEqual(vault.open(binding,encrypted),value);assert.throws(()=>new ProviderCredentialVault(new Map([[1,Buffer.alloc(16)]]),1),error('invalid_configuration'));
 assert.throws(()=>validateTikTokCredential({...value,unexpected:cfg.clientSecret}),error('invalid_credential'));
});
test('AUTH-03 malformed URL encoding and non-ASCII opaque grants are rejected before state consumption',async()=>{
 const {client,calls}=setup(()=>json(token()));let used=0;
 for(const q of ['state='+state+'&code=%GG','state='+state+'&code=%C0%AF','state='+state+'&code=%E2%80%AEevil'])await assert.rejects(completeTikTokCallback(q,async()=>{used++;return true;},client),error('invalid_callback'));
 assert.equal(used,0);assert.equal(calls.length,0);
});
test('AUTH-04 non-ASCII provider material cannot create an unreadable vault envelope',async()=>{
 const {client}=setup(()=>json({...token(),access_token:'é'.repeat(6000),refresh_token:'é'.repeat(6000)}));
 await assert.rejects(client.exchange(code),error('outcome_unknown'));
});
test('AUTH-04 vault round trips the maximum accepted opaque tokens including JSON escaping',()=>{
 const value=credential({accessToken:'"'.repeat(8192),refreshToken:'\\'.repeat(8192)});
 const vault=new ProviderCredentialVault(new Map([[1,randomBytes(32)]]),1),binding={workspaceId:randomUUID(),connectionId:randomUUID(),revision:1};
 assert.deepEqual(vault.open(binding,vault.seal(binding,value)),value);
});
test('AUTH-04 HTTP accepted is not completed revocation or exchange',async()=>{
 const pending=setup(()=>json({},202));
 await assert.rejects(pending.client.revoke(credential()),error('outcome_unknown'));
 const accepted=setup(()=>json(token(),202));
 await assert.rejects(accepted.client.exchange(code),error('outcome_unknown'));
 assert.equal(pending.calls.length,1);assert.equal(accepted.calls.length,1);
});
test('AUTH-04 very short-lived grant expired while response was in flight is not returned',async()=>{
 let now=NOW;
 const {client,calls}=setup(()=>{now+=2000;return json({...token(),expires_in:1});},()=>now);
 await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);
});

// SEC-01: configuration fingerprint is an identity of public app configuration, not a password hash.
test('configuration fingerprint uses only canonical public client identity; secret rotation leaves it unchanged',()=>{
 const fake=()=>{throw Error('no network');},expected=createHash('sha256').update(JSON.stringify([cfg.clientKey,cfg.redirectUri]),'utf8').digest('hex');
 const first=new TikTokOAuthClient(cfg,fake);assert.equal(first.configurationFingerprint(),expected);
 assert.equal(new TikTokOAuthClient({...cfg,clientSecret:randomBytes(32).toString('hex')},fake).configurationFingerprint(),expected);
 assert.notEqual(new TikTokOAuthClient({...cfg,clientKey:'other-fixture'},fake).configurationFingerprint(),expected);
 assert.notEqual(new TikTokOAuthClient({...cfg,redirectUri:'https://other.example.test/oauth/callback/tiktok'},fake).configurationFingerprint(),expected);
});
