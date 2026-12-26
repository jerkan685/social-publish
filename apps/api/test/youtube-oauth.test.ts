import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {YouTubeOAuthClient,YouTubeOAuthError,completeYouTubeCallback,generatePkceVerifier,pkceChallenge,validateYouTubeCredential,youtubeAccountView,type YouTubeCredential,type YouTubeOAuthFailure} from '../src/youtube-oauth-client.ts';
import {YouTubeCredentialVault,YouTubeVaultError} from '../src/youtube-credential-vault.ts';

const NOW=Date.UTC(2026,11,26),cfg={clientId:'1234567890-abc.apps.googleusercontent.com',clientSecret:randomBytes(24).toString('hex'),redirectUri:'https://app.example.test/oauth/callback/youtube'};
const state=randomBytes(32).toString('hex'),verifier=generatePkceVerifier(),code='4/0Afixture-code';
const scopes=['https://www.googleapis.com/auth/youtube.readonly','https://www.googleapis.com/auth/youtube.upload'];
const tokenReply={access_token:'ya29.fixture-access',refresh_token:'1//04fixture-refresh',expires_in:3599,token_type:'Bearer',scope:scopes.join(' ')};
const channelReply={items:[{id:'UC_fixture_channel_123',snippet:{title:'Canal Estudio'}}]};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8'}});
type Call={url:URL;options:RequestInit};
function setup(responses:((call:Call,index:number)=>Response|Promise<Response>)|unknown[]=[tokenReply,channelReply],clock=()=>NOW,timeout=1000){
 const calls:Call[]=[];
 const client=new YouTubeOAuthClient(cfg,async(url,options)=>{
  const call={url:new URL(url),options};calls.push(call);
  return typeof responses==='function'?responses(call,calls.length-1):json(responses[calls.length-1]);
 },clock,timeout);
 return {client,calls};
}
const error=(kind:YouTubeOAuthFailure)=>(e:unknown)=>e instanceof YouTubeOAuthError&&e.code===kind&&e.message===kind&&e.cause===undefined;
const cb=(values:Record<string,string>)=>new URLSearchParams(values).toString();
const credential=(overrides:Partial<YouTubeCredential>={}):YouTubeCredential=>({version:1,provider:'youtube',channelId:'UC_fixture_channel_123',channelTitle:'Canal Estudio',accessToken:'ya29.fixture-access',refreshToken:'1//04fixture-refresh',scopes,issuedAt:NOW,accessExpiresAt:NOW+3599_000,...overrides});

test('YouTube authorization uses Google v2 endpoint, offline consent, PKCE S256 and exact HTTPS callback',()=>{
 const {client,calls}=setup();const url=client.authorization(state,verifier);
 assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.pathname,'/o/oauth2/v2/auth');
 assert.equal(url.searchParams.get('client_id'),cfg.clientId);
 assert.equal(url.searchParams.get('redirect_uri'),cfg.redirectUri);
 assert.equal(url.searchParams.get('scope'),scopes.join(' '));
 assert.equal(url.searchParams.get('access_type'),'offline');
 assert.equal(url.searchParams.get('prompt'),'consent');
 assert.equal(url.searchParams.get('include_granted_scopes'),'false');
 assert.equal(url.searchParams.get('code_challenge'),pkceChallenge(verifier));
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert(!url.href.includes(verifier));assert(!url.href.includes(cfg.clientSecret));assert.equal(calls.length,0);
 for(const redirectUri of ['http://app.example.test/oauth/callback/youtube','https://127.0.0.1/oauth/callback/youtube','https://user@app.example.test/oauth/callback/youtube','https://app.example.test/oauth/callback/threads'])assert.throws(()=>new YouTubeOAuthClient({...cfg,redirectUri}),error('invalid_configuration'));
});

test('YouTube exchange sends PKCE verifier, verifies exact scopes and discovers personal channel',async()=>{
 const {client,calls}=setup();const c=await client.exchange(code,verifier);
 assert.equal(calls.length,2);
 const [tok,ch]=calls;
 assert.equal(tok.url.href,'https://oauth2.googleapis.com/token');assert.equal(tok.options.method,'POST');
 const body=tok.options.body as URLSearchParams;
 assert.equal(body.get('code_verifier'),verifier);assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('client_id'),cfg.clientId);assert.equal(body.get('client_secret'),cfg.clientSecret);
 assert.equal(ch.url.href,'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
 assert.equal((ch.options.headers as Record<string,string>).authorization,'Bearer ya29.fixture-access');
 assert.deepEqual(c,credential());
 assert(!JSON.stringify(youtubeAccountView(c)).includes('ya29.fixture-access'));
 assert(!JSON.stringify(youtubeAccountView(c)).includes('1//04fixture-refresh'));
});

test('Missing channel, missing refresh_token or missing upload scope fail closed',async()=>{
 await assert.rejects(setup([tokenReply,{items:[]}]).client.exchange(code,verifier),error('ineligible_account'));
 await assert.rejects(setup([{...tokenReply,refresh_token:undefined}]).client.exchange(code,verifier),error('reconnect_required'));
 await assert.rejects(setup([{...tokenReply,scope:'https://www.googleapis.com/auth/youtube.readonly'}]).client.exchange(code,verifier),error('missing_permissions'));
});

test('Concurrent callback replay consumes state once; callback scope claim is never trusted',async()=>{
 const {client,calls}=setup();const used=new Set<string>();
 const consume=async(s:string)=>{if(s!==state||used.has(s))return null;used.add(s);return verifier;};
 const all=await Promise.allSettled(Array.from({length:12},()=>completeYouTubeCallback(cb({state,code,scope:'https://www.googleapis.com/auth/youtube.readonly'}),consume,client)));
 assert.equal(all.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls.length,2);
 used.clear();assert.deepEqual(await completeYouTubeCallback(cb({state,error:'access_denied'}),consume,client),{outcome:'denied'});assert.equal(calls.length,2);
});

test('Refresh retains existing refresh_token, checks channel identity and revoke sends refresh token',async()=>{
 const refreshed=setup([{access_token:'ya29.new-access',expires_in:3599,token_type:'Bearer',scope:scopes.join(' ')},channelReply]);
 const next=await refreshed.client.refresh(credential());
 assert.equal(next.accessToken,'ya29.new-access');assert.equal(next.refreshToken,'1//04fixture-refresh');
 const mismatch=setup([{access_token:'ya29.new-access',expires_in:3599,token_type:'Bearer',scope:scopes.join(' ')},{items:[{id:'UC_other',snippet:{title:'Other'}}]}]);
 await assert.rejects(mismatch.client.refresh(credential()),error('outcome_unknown'));
 const rev=setup(()=>new Response('',{status:200}));
 await rev.client.revoke(credential());assert.equal(rev.calls[0].url.href,'https://oauth2.googleapis.com/revoke');
 assert.equal((rev.calls[0].options.body as URLSearchParams).get('token'),'1//04fixture-refresh');
});

test('Provider errors are sanitized without retry and vault binds AAD strictly with key rotation',async()=>{
 for(const [res,kind] of [
  [()=>json({error:'invalid_grant',error_description:cfg.clientSecret},400),'reconnect_required'],
  [()=>json({error:'invalid_client',error_description:cfg.clientSecret},401),'provider_rejected'],
  [()=>json({error:'rate_limit'},429),'outcome_unknown'],
  [()=>json({},503),'outcome_unknown'],
  [()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}),'outcome_unknown']
 ] as const){
  const s=setup(res);await assert.rejects(s.client.exchange(code,verifier),error(kind));assert.equal(s.calls.length,1);
 }
 const k1=randomBytes(32),k2=randomBytes(32),vault=new YouTubeCredentialVault(new Map([[1,k1]]),1);
 const fp=setup().client.configurationFingerprint(),binding={workspaceId:randomUUID(),id:randomUUID(),revision:1,purpose:'youtube_connection' as const,configurationFingerprint:fp};
 const sealed=vault.seal(binding,credential(),validateYouTubeCredential);
 assert(!JSON.stringify(sealed).includes('ya29.fixture-access'));
 assert.deepEqual(vault.open(binding,sealed,validateYouTubeCredential),credential());
 for(const bad of [{...binding,workspaceId:randomUUID()},{...binding,purpose:'youtube_flow_pkce' as const},{...binding,revision:2},{...binding,configurationFingerprint:'0'.repeat(64)}]){
  assert.throws(()=>vault.open(bad,sealed,validateYouTubeCredential),YouTubeVaultError);
 }
 const rotatedVault=new YouTubeCredentialVault(new Map([[1,k1],[2,k2]]),2);
 const rotated=rotatedVault.rotate(binding,sealed,validateYouTubeCredential);
 assert.equal(rotated.version,2);assert.deepEqual(rotatedVault.open(binding,rotated,validateYouTubeCredential),credential());
});
