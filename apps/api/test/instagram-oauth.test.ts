import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {InstagramOAuthClient,InstagramOAuthError,completeInstagramCallback,instagramAccountView,validateInstagramCredential,type InstagramCredential,type InstagramOAuthFailure} from '../src/instagram-oauth-client.ts';

const NOW=Date.UTC(2026,11,24),DAY=86400000,cfg={clientId:'1234567890123456',clientSecret:randomBytes(32).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/instagram'};
const state=randomBytes(32).toString('hex'),code='fixture+code/=?',appId='17841400000123456',accountId='12345678901234567',scopes=['instagram_business_basic','instagram_business_content_publish'];
const short={data:[{access_token:'fixture-short',user_id:appId,permissions:scopes.join(',')}]};
const long={access_token:'fixture-long',token_type:'bearer',expires_in:60*86400};
const profile={data:[{id:appId,user_id:accountId,username:'fixture.creator',account_type:'MEDIA_CREATOR'}]};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8'}});
type Call={url:URL;options:RequestInit};
function setup(responses:((call:Call,index:number)=>Response|Promise<Response>)|unknown[]=[short,long,profile],clock=()=>NOW,timeout=1000){
 const calls:Call[]=[];
 const client=new InstagramOAuthClient(cfg,async(url,options)=>{
  const call={url:new URL(url),options};calls.push(call);
  return typeof responses==='function'?responses(call,calls.length-1):json(responses[calls.length-1]);
 },clock,timeout);
 return {client,calls};
}
const error=(kind:InstagramOAuthFailure)=>(e:unknown)=>e instanceof InstagramOAuthError&&e.code===kind&&e.message===kind&&e.cause===undefined;
const cb=(values:Record<string,string>)=>new URLSearchParams(values).toString();
const credential=(overrides:Partial<InstagramCredential>={}):InstagramCredential=>({version:1,provider:'instagram',appScopedUserId:appId,accountId,username:'fixture.creator',accountType:'media_creator',accessToken:'fixture-existing',scopes,issuedAt:NOW-DAY,accessExpiresAt:NOW+DAY,...overrides});

test('Instagram authorization is separate from Facebook, minimal scopes, registered HTTPS',()=>{
 const {client,calls}=setup();const url=client.authorization(state);
 assert.equal(url.origin,'https://www.instagram.com');assert.equal(url.pathname,'/oauth/authorize');
 assert.deepEqual(Object.fromEntries(url.searchParams),{client_id:cfg.clientId,redirect_uri:cfg.redirectUri,response_type:'code',scope:scopes.join(','),state,enable_fb_login:'false'});
 assert.equal(client.registeredRedirectUri(),cfg.redirectUri);
 assert(!url.href.includes(cfg.clientSecret));assert.equal(calls.length,0);
 assert.equal(client.configurationIdentity(),'instagram:'+cfg.clientId+':app.example.test');
 assert.notEqual(client.configurationIdentity(),new InstagramOAuthClient({...cfg,clientId:'22222'}).configurationIdentity());
 for(const redirectUri of ['http://app.example.test/oauth/callback/instagram','https://127.0.0.1/oauth/callback/instagram','https://[::1]/oauth/callback/instagram','https://host.internal/oauth/callback/instagram','https://user@app.example.test/oauth/callback/instagram',cfg.redirectUri+'?a=1',cfg.redirectUri+'#x','https://app.example.test/oauth/callback/facebook','https://app.example.test:444/oauth/callback/instagram','https://app.example.test./oauth/callback/instagram'])assert.throws(()=>new InstagramOAuthClient({...cfg,redirectUri}),error('invalid_configuration'));
});
test('Instagram server verifies short grant, long token and same account with exact endpoint and parameters',async()=>{
 const {client,calls}=setup();const c=await client.exchange(code);
 assert.equal(calls.length,3);
 const [s,l,p]=calls;assert.equal(s.url.href,'https://api.instagram.com/oauth/access_token');assert.equal(s.options.method,'POST');assert(s.options.body instanceof FormData);
 assert.deepEqual(Object.fromEntries(s.options.body),{client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'authorization_code',redirect_uri:cfg.redirectUri,code});
 assert.equal(l.url.origin+l.url.pathname,'https://graph.instagram.com/access_token');assert.deepEqual(Object.fromEntries(l.url.searchParams),{grant_type:'ig_exchange_token',client_secret:cfg.clientSecret,access_token:'fixture-short'});
 assert.equal(p.url.origin+p.url.pathname,'https://graph.instagram.com/v27.0/me');assert.deepEqual(Object.fromEntries(p.url.searchParams),{fields:'id,user_id,username,account_type',access_token:'fixture-long'});
 for(const call of calls){assert.equal(call.options.redirect,'error');assert.equal(call.options.credentials,'omit');assert.equal(call.options.cache,'no-store');assert(call.options.signal);}
 assert.deepEqual(c,credential({accessToken:'fixture-long',issuedAt:NOW,accessExpiresAt:NOW+60*DAY}));
 assert(Object.isFrozen(c));assert(Object.isFrozen(c.scopes));
 assert(!JSON.stringify(instagramAccountView(c)).includes('fixture-long'));
 assert(!Object.hasOwn(instagramAccountView(c),'appScopedUserId'));
});
test('Missing, duplicate, unexpected, legacy, or callback-only permissions cannot authorize',async()=>{
 for(const permissions of [undefined,'instagram_business_basic','instagram_business_basic,instagram_business_basic',scopes.join(',')+',instagram_business_manage_messages','business_basic,business_content_publish',['instagram_business_basic',2]]){
  const {client,calls}=setup([{data:[{...short.data[0],permissions}]}]);
  await assert.rejects(client.exchange(code),error('missing_permissions'));assert.equal(calls.length,1);
 }
 const {client,calls}=setup();let consumed=0;
 await assert.rejects(completeInstagramCallback(cb({state,code,scopes:scopes.join(',')}),async()=>{consumed++;return true;},client),error('invalid_callback'));
 assert.equal(consumed,0);assert.equal(calls.length,0);
});
test('Invalid short/long/profile shapes and account mismatch fail closed',async()=>{
 for(const response of [{data:[]},{data:[short.data[0],short.data[0]]},{data:[{...short.data[0],user_id:Number(appId)}]},{data:[{...short.data[0],user_id:'0'}]}]){
  const {client,calls}=setup([response]);await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);
 }
 for(const update of [{expires_in:0},{expires_in:60*86400+1},{expires_in:'5184000'},{token_type:'mac'},{access_token:''}]){
  const {client,calls}=setup([short,{...long,...update}]);await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,2);
 }
 for(const update of [{id:'22222'},{user_id:12345},{username:'unsafe name'}]){
  const {client}=setup([short,long,{...profile.data[0],...update}]);await assert.rejects(client.exchange(code),error('outcome_unknown'));
 }
 const {client}=setup([short,long,{...profile.data[0],account_type:'PERSONAL'}]);await assert.rejects(client.exchange(code),error('ineligible_account'));
});
test('Concurrent replay consumes state once before exchange; denial consumes without request',async()=>{
 const {client,calls}=setup();const used=new Set<string>();
 const consume=async(s:string)=>{if(s!==state||used.has(s))return false;used.add(s);return true;};
 const all=await Promise.allSettled(Array.from({length:16},()=>completeInstagramCallback(cb({state,code}),consume,client)));
 assert.equal(all.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls.length,3);
 for(const result of all)if(result.status==='rejected')assert(error('state_invalid')(result.reason));
 used.clear();assert.deepEqual(await completeInstagramCallback(cb({state,error:'access_denied',error_reason:'user_denied',error_description:'fixture secret'}),consume,client),{outcome:'denied'});assert.equal(calls.length,3);
});
test('Malformed callback and state-store failure cause no remote request',async()=>{
 const {client,calls}=setup();let consumed=0;const consume=async()=>{consumed++;return true;};
 for(const q of ['code=x','state=wrong&code=x',cb({state,code})+'&code=two',cb({state,code,error:'access_denied'}),cb({state,code,error_description:'injected'}),cb({state,code,redirect_uri:'https://elsewhere.test'}),cb({state,code:'x'.repeat(8193)}),cb({state,code:'abc#_' }),cb({state,code})+'%FF',cb({state,error:'server_error'})])await assert.rejects(completeInstagramCallback(q,consume,client),error('invalid_callback'));
 assert.equal(consumed,0);
 await assert.rejects(completeInstagramCallback(cb({state,code}),async()=>{throw new Error(cfg.clientSecret);},client),error('state_invalid'));assert.equal(calls.length,0);
});
test('Refresh requires valid previous credential at least 24 hours old, verifies identity and retains prior grants',async()=>{
 const {client,calls}=setup([long,{...profile.data[0],username:'renamed.creator'}]);const c=await client.refresh(credential());
 assert.equal(calls.length,2);assert.equal(calls[0].url.origin+calls[0].url.pathname,'https://graph.instagram.com/refresh_access_token');
 assert.deepEqual(Object.fromEntries(calls[0].url.searchParams),{grant_type:'ig_refresh_token',access_token:'fixture-existing'});
 assert.equal(c.username,'renamed.creator');assert.deepEqual(c.scopes,scopes);assert.equal(c.issuedAt,NOW);
 for(const [old,kind] of [[credential({issuedAt:NOW-DAY+1}),'refresh_too_early'],[credential({accessExpiresAt:NOW}),'reconnect_required'],[credential({issuedAt:NOW+1}),'reconnect_required']] as const){
  const {client,calls}=setup();await assert.rejects(client.refresh(old),error(kind));assert.equal(calls.length,0);
 }
 const mismatch=setup([long,{...profile.data[0],user_id:'99999'}]);await assert.rejects(mismatch.client.refresh(credential()),error('outcome_unknown'));assert.equal(mismatch.calls.length,2);
});
test('Provider failures are sanitized and never retried by client',async()=>{
 for(const [response,kind] of [
  [()=>json({error:{code:190,message:cfg.clientSecret}},400),'reconnect_required'],
  [()=>json({error_type:'OAuthException',error_message:cfg.clientSecret},400),'provider_rejected'],
  [()=>json({error:{message:cfg.clientSecret}},429),'outcome_unknown'],
  [()=>json({error:{message:cfg.clientSecret}},503),'outcome_unknown'],
  [()=>new Response(null,{status:302,headers:{location:'https://elsewhere.test'}}),'outcome_unknown'],
  [()=>new Response('not-json',{headers:{'content-type':'application/json'}}),'outcome_unknown'],
  [()=>new Response('x'.repeat(32769),{headers:{'content-type':'application/json'}}),'outcome_unknown'],
  [()=>new Response('{}',{headers:{'content-type':'application/json','content-length':'32769'}}),'outcome_unknown'],
  [()=>new Response('{}',{headers:{'content-type':'text/plain'}}),'outcome_unknown'],
  [()=>{throw new Error(cfg.clientSecret);},'outcome_unknown']
 ] as const){const {client,calls}=setup(response);await assert.rejects(client.exchange(code),error(kind));assert.equal(calls.length,1);}
});
test('Transport signal times out and discards sensitive rejection',async()=>{
 const {client,calls}=setup(({options})=>new Promise((_,reject)=>{const signal=options.signal!;signal.addEventListener('abort',()=>reject(new Error(cfg.clientSecret)),{once:true});setTimeout(()=>reject(new Error('fixture guard')),40);}),()=>NOW,5);
 await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);assert(calls[0].options.signal?.aborted);
});
test('Versioned credential exact schema, numeric IDs as strings and scope/expiry invariants',()=>{
 const input=credential();assert.deepEqual(validateInstagramCredential(input),input);
 for(const bad of [{...input,extra:'bad'},{...input,version:2},{...input,provider:'facebook'},{...input,appScopedUserId:123},{...input,accountType:'personal'},{...input,scopes:['instagram_business_basic']},{...input,accessExpiresAt:input.issuedAt},{...input,accessExpiresAt:input.issuedAt+60*DAY+1}]){
  assert.throws(()=>validateInstagramCredential(bad),error('invalid_credential'));
 }
});

test('registered redirect never accepts embedded user information, even when path and host are otherwise correct',()=>{
 const {client}=setup();assert.equal(client.registeredRedirectUri(),cfg.redirectUri);
 for(const prefix of ['user@','user:pass@',':pass@','encoded%40user:encoded%2Fpass@']){const uri='https://'+prefix+'app.example.test/oauth/callback/instagram';assert.throws(()=>new InstagramOAuthClient({...cfg,redirectUri:uri}),error('invalid_configuration'));}
});
