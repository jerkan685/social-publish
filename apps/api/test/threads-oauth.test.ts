import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {ThreadsOAuthClient,ThreadsOAuthError,completeThreadsCallback,threadsAccountView,validateThreadsCredential,type ThreadsCredential,type ThreadsOAuthFailure} from '../src/threads-oauth-client.ts';

const NOW=Date.UTC(2026,11,24),DAY=86400000,cfg={clientId:'9876543210987654',clientSecret:randomBytes(32).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/threads'};
const state=randomBytes(32).toString('hex'),code='threads+code/=?',userId='17841405793187218',scopes=['threads_basic','threads_content_publish'];
const shortRaw=`{"access_token":"fixture-short","token_type":"bearer","user_id":${userId}}`;
const long={access_token:'fixture-long',token_type:'bearer',expires_in:60*86400};
const profile={id:userId,username:'creator.threads'};
const limit={data:[{quota_usage:2,config:{quota_total:250,quota_duration:86400}}]};
const json=(body:unknown,status=200)=>new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8'}});
type Call={url:URL;options:RequestInit};
function setup(responses:((call:Call,index:number)=>Response|Promise<Response>)|unknown[]=[shortRaw,long,profile,limit],clock=()=>NOW,timeout=1000){
 const calls:Call[]=[];
 const client=new ThreadsOAuthClient(cfg,async(url,options)=>{
  const call={url:new URL(url),options};calls.push(call);
  return typeof responses==='function'?responses(call,calls.length-1):json(responses[calls.length-1]);
 },clock,timeout);
 return {client,calls};
}
const error=(kind:ThreadsOAuthFailure)=>(e:unknown)=>e instanceof ThreadsOAuthError&&e.code===kind&&e.message===kind&&e.cause===undefined;
const cb=(values:Record<string,string>)=>new URLSearchParams(values).toString();
const credential=(overrides:Partial<ThreadsCredential>={}):ThreadsCredential=>({version:1,provider:'threads',userId,username:'creator.threads',accessToken:'fixture-existing',scopes,issuedAt:NOW-DAY,accessExpiresAt:NOW+DAY,...overrides});

test('Threads authorization is independent, minimal scopes, registered HTTPS',()=>{
 const {client,calls}=setup();const url=client.authorization(state);
 assert.equal(url.origin,'https://threads.net');assert.equal(url.pathname,'/oauth/authorize');
 assert.deepEqual(Object.fromEntries(url.searchParams),{client_id:cfg.clientId,redirect_uri:cfg.redirectUri,response_type:'code',scope:scopes.join(','),state});
 assert.equal(client.registeredRedirectUri(),cfg.redirectUri);
 assert(!url.href.includes(cfg.clientSecret));assert.equal(calls.length,0);
 assert.equal(client.configurationIdentity(),'threads:'+cfg.clientId+':app.example.test');
 for(const redirectUri of ['http://app.example.test/oauth/callback/threads','https://127.0.0.1/oauth/callback/threads','https://host.internal/oauth/callback/threads','https://user@app.example.test/oauth/callback/threads',cfg.redirectUri+'?a=1',cfg.redirectUri+'#x','https://app.example.test/oauth/callback/instagram'])assert.throws(()=>new ThreadsOAuthClient({...cfg,redirectUri}),error('invalid_configuration'));
});
test('Threads server exchanges short token with lossless 64-bit user_id, long token, profile and publish limit',async()=>{
 const {client,calls}=setup();const c=await client.exchange(code);
 assert.equal(calls.length,4);
 const [s,l,p,q]=calls;
 assert.equal(s.url.href,'https://graph.threads.net/oauth/access_token');assert.equal(s.options.method,'POST');assert(s.options.body instanceof FormData);
 assert.deepEqual(Object.fromEntries(s.options.body),{client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'authorization_code',redirect_uri:cfg.redirectUri,code});
 assert.equal(l.url.origin+l.url.pathname,'https://graph.threads.net/access_token');assert.deepEqual(Object.fromEntries(l.url.searchParams),{grant_type:'th_exchange_token',client_secret:cfg.clientSecret,access_token:'fixture-short'});
 assert.equal(p.url.origin+p.url.pathname,'https://graph.threads.net/v1.0/me');assert.equal((p.options.headers as Record<string,string>).authorization,'Bearer fixture-long');assert(!p.url.searchParams.has('access_token'));
 assert.equal(q.url.origin+q.url.pathname,`https://graph.threads.net/v1.0/${userId}/threads_publishing_limit`);assert.equal((q.options.headers as Record<string,string>).authorization,'Bearer fixture-long');
 for(const call of calls){assert.equal(call.options.redirect,'error');assert.equal(call.options.credentials,'omit');assert.equal(call.options.cache,'no-store');assert(call.options.signal);}
 assert.deepEqual(c,credential({accessToken:'fixture-long',issuedAt:NOW,accessExpiresAt:NOW+60*DAY}));
 assert(Object.isFrozen(c));assert(Object.isFrozen(c.scopes));
 assert(!JSON.stringify(threadsAccountView(c)).includes('fixture-long'));
});
test('Missing publish permission fails closed during limit check or explicit permissions field',async()=>{
 const noPublish=setup((_,i)=>i===3?json({error:{code:200,message:cfg.clientSecret}},403):json([shortRaw,long,profile][i]));
 await assert.rejects(noPublish.client.exchange(code),error('missing_permissions'));assert.equal(noPublish.calls.length,4);
 const partial=setup([`{"access_token":"fixture-short","user_id":"${userId}","permissions":"threads_basic"}`]);
 await assert.rejects(partial.client.exchange(code),error('missing_permissions'));assert.equal(partial.calls.length,1);
});
test('Invalid shapes, unsafe numeric user_id or identity mismatch fail closed',async()=>{
 for(const bad of ['{"access_token":"fixture-short","user_id":0}','{"access_token":"fixture-short","user_id":1.5}','{"access_token":"fixture-short","user_id":1e20}']){
  const {client,calls}=setup([bad]);await assert.rejects(client.exchange(code),error('outcome_unknown'));assert.equal(calls.length,1);
 }
 const mismatch=setup([shortRaw,long,{id:'99999',username:'other.user'},limit]);
 await assert.rejects(mismatch.client.exchange(code),error('outcome_unknown'));assert.equal(mismatch.calls.length,3);
});
test('Concurrent callback replay consumes state once; denial makes zero provider calls',async()=>{
 const {client,calls}=setup();const used=new Set<string>();
 const consume=async(s:string)=>{if(s!==state||used.has(s))return false;used.add(s);return true;};
 const all=await Promise.allSettled(Array.from({length:12},()=>completeThreadsCallback(cb({state,code}),consume,client)));
 assert.equal(all.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls.length,4);
 for(const r of all)if(r.status==='rejected')assert(error('state_invalid')(r.reason));
 used.clear();assert.deepEqual(await completeThreadsCallback(cb({state,error:'access_denied',error_reason:'user_denied'}),consume,client),{outcome:'denied'});assert.equal(calls.length,4);
});
test('Malformed callback rejects without touching state store',async()=>{
 const {client,calls}=setup();let consumed=0;
 for(const q of ['code=x','state=bad&code=x',cb({state,code})+'&code=two',cb({state,code:'abc#_'}),cb({state,error:'server_error'})]){
  await assert.rejects(completeThreadsCallback(q,async()=>{consumed++;return true;},client),error('invalid_callback'));
 }
 assert.equal(consumed,0);assert.equal(calls.length,0);
});
test('Refresh requires credential >=24h old, verifies user identity and retains scopes',async()=>{
 const {client,calls}=setup([long,{id:userId,username:'renamed.threads'}]);
 const next=await client.refresh(credential());
 assert.equal(calls.length,2);
 assert.equal(calls[0].url.origin+calls[0].url.pathname,'https://graph.threads.net/refresh_access_token');
 assert.deepEqual(Object.fromEntries(calls[0].url.searchParams),{grant_type:'th_refresh_token',access_token:'fixture-existing'});
 assert.equal(next.username,'renamed.threads');assert.deepEqual(next.scopes,scopes);
 for(const [old,kind] of [[credential({issuedAt:NOW-DAY+1}),'refresh_too_early'],[credential({accessExpiresAt:NOW}),'reconnect_required'],[credential({issuedAt:NOW+1}),'reconnect_required']] as const){
  const s=setup();await assert.rejects(s.client.refresh(old),error(kind));assert.equal(s.calls.length,0);
 }
});
test('Provider errors are sanitized and never retried',async()=>{
 for(const [res,kind] of [
  [()=>json({error:{code:190,message:cfg.clientSecret}},400),'reconnect_required'],
  [()=>json({error_type:'OAuthException',error_message:cfg.clientSecret},400),'provider_rejected'],
  [()=>json({error:{message:cfg.clientSecret}},429),'outcome_unknown'],
  [()=>json({error:{message:cfg.clientSecret}},503),'outcome_unknown'],
  [()=>new Response(null,{status:302,headers:{location:'https://elsewhere.test'}}),'outcome_unknown'],
  [()=>new Response('{}',{headers:{'content-type':'text/plain'}}),'outcome_unknown'],
  [()=>{throw new Error(cfg.clientSecret);},'outcome_unknown']
 ] as const){
  const {client,calls}=setup(res);await assert.rejects(client.exchange(code),error(kind));assert.equal(calls.length,1);
 }
});
test('Credential validation rejects tampered provider, extra fields, missing scope or invalid expiry',()=>{
 const valid=credential();assert.deepEqual(validateThreadsCredential(valid),valid);
 for(const bad of [{...valid,extra:1},{...valid,provider:'instagram'},{...valid,scopes:['threads_basic']},{...valid,accessExpiresAt:valid.issuedAt},{...valid,accessExpiresAt:valid.issuedAt+60*DAY+1}]){
  assert.throws(()=>validateThreadsCredential(bad),error('invalid_credential'));
 }
});
