import {createHash,randomBytes} from 'node:crypto';
import {isIP} from 'node:net';
import {authorizationUrl,hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const TOKEN_URL=OAUTH_PROFILES.youtube.token;
const REVOKE_URL='https://oauth2.googleapis.com/revoke';
const CHANNELS_URL='https://www.googleapis.com/youtube/v3/channels';
const MAX_RESPONSE=32*1024,MAX_TOKEN=8192,MAX_LIFETIME=24*3600;
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const channelIdPattern=/^[A-Za-z0-9_-]{2,64}$/;
const verifierPattern=/^[A-Za-z0-9._~-]{43,128}$/;
const statePattern=/^[a-f0-9]{64}$/;
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;
const seconds=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=MAX_LIFETIME;
const validTitle=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>=1&&v.length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
export type YouTubeOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'ineligible_account'|'reconnect_required'|'provider_rejected'|'outcome_unknown';
export class YouTubeOAuthError extends Error{constructor(readonly code:YouTubeOAuthFailure){super(code);this.name='YouTubeOAuthError';}}
export type YouTubeCredential=Readonly<{version:1;provider:'youtube';channelId:string;channelTitle:string;accessToken:string;refreshToken:string;scopes:readonly string[];issuedAt:number;accessExpiresAt:number}>;
type Config=Readonly<{clientId:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;

export function generatePkceVerifier():string{return randomBytes(48).toString('base64url');}
export function pkceChallenge(verifier:string):string{
 if(!verifierPattern.test(verifier))throw new YouTubeOAuthError('invalid_callback');
 return createHash('sha256').update(verifier,'ascii').digest('base64url');
}
export function validateYouTubeCredential(v:unknown):YouTubeCredential{
 if(!record(v)||Object.keys(v).length!==9||v.version!==1||v.provider!=='youtube'||typeof v.channelId!=='string'||!channelIdPattern.test(v.channelId)||!validTitle(v.channelTitle)||!bounded(v.accessToken,MAX_TOKEN)||!bounded(v.refreshToken,MAX_TOKEN)||!hasRequiredScopes('youtube',v.scopes)||!epoch(v.issuedAt)||!epoch(v.accessExpiresAt)||v.accessExpiresAt<=v.issuedAt||v.accessExpiresAt-v.issuedAt>MAX_LIFETIME*1000)throw new YouTubeOAuthError('invalid_credential');
 return Object.freeze({version:1,provider:'youtube',channelId:v.channelId,channelTitle:v.channelTitle,accessToken:v.accessToken,refreshToken:v.refreshToken,scopes:Object.freeze([...(v.scopes as string[])]),issuedAt:v.issuedAt,accessExpiresAt:v.accessExpiresAt});
}
/** Safe account projection for UI. Never includes access/refresh tokens. */
export function youtubeAccountView(credential:YouTubeCredential){const c=validateYouTubeCredential(credential);return Object.freeze({provider:c.provider,channelId:c.channelId,channelTitle:c.channelTitle,scopes:c.scopes,accessExpiresAt:c.accessExpiresAt});}
function configValue(c:Config):Config{
 try{
  const u=new URL(c.redirectUri);
  if(u.username.length!==0||u.password.length!==0||c.redirectUri.length>=512||u.href!==c.redirectUri||u.port)throw new Error();
  if(isIP(u.hostname.replace(/^\[|\]$/g,''))||!u.hostname.includes('.')||u.hostname.endsWith('.')||/\.(local|internal|localhost)$/i.test(u.hostname))throw new Error();
  if(!bounded(c.clientSecret,512))throw new Error();
  authorizationUrl('youtube',c.clientId,c.redirectUri,'0'.repeat(64));
  return Object.freeze({clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri});
 }catch{throw new YouTubeOAuthError('invalid_configuration');}
}
async function boundedBody(response:Response):Promise<string>{
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_RESPONSE)){await response.body?.cancel().catch(()=>{});throw new YouTubeOAuthError('outcome_unknown');}
 if(!response.body)return '';
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE)throw new YouTubeOAuthError('outcome_unknown');chunks.push(value);}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parseToken(value:unknown,start:number,existingRefresh?:string){
 if(!record(value)||!bounded(value.access_token,MAX_TOKEN)||!seconds(value.expires_in)||typeof value.token_type!=='string'||value.token_type.toLowerCase()!=='bearer')throw new YouTubeOAuthError('outcome_unknown');
 const refreshToken=value.refresh_token===undefined?existingRefresh:value.refresh_token;
 if(!bounded(refreshToken,MAX_TOKEN))throw new YouTubeOAuthError('reconnect_required');
 if(typeof value.scope==='string'&&value.scope.length<=1024){
  const scopes=value.scope.trim().split(/\s+/).filter(Boolean);
  if(!hasRequiredScopes('youtube',scopes))throw new YouTubeOAuthError('missing_permissions');
 }else if(!existingRefresh){
  throw new YouTubeOAuthError('missing_permissions');
 }
 return {accessToken:value.access_token,refreshToken,issuedAt:start,accessExpiresAt:start+value.expires_in*1000};
}
function parseChannel(value:unknown){
 if(!record(value))throw new YouTubeOAuthError('outcome_unknown');
 if(!Array.isArray(value.items)||value.items.length===0)throw new YouTubeOAuthError('ineligible_account');
 const item=value.items[0];
 if(!record(item)||typeof item.id!=='string'||!channelIdPattern.test(item.id)||!record(item.snippet)||!validTitle(item.snippet.title))throw new YouTubeOAuthError('outcome_unknown');
 return {channelId:item.id,channelTitle:item.snippet.title.trim()};
}
/** Server-only Google OAuth 2.0 + PKCE client for personal or brand YouTube channels. */
export class YouTubeOAuthClient{
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configValue(config);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)throw new YouTubeOAuthError('invalid_configuration');
 }
 registeredRedirectUri():string{return this.#config.redirectUri;}
 configurationFingerprint():string{return createHash('sha256').update(JSON.stringify(['youtube',this.#config.clientId,this.#config.redirectUri]),'utf8').digest('hex');}
 authorization(state:string,codeVerifier:string):URL{
  if(!statePattern.test(state)||!verifierPattern.test(codeVerifier))throw new YouTubeOAuthError('invalid_callback');
  const url=authorizationUrl('youtube',this.#config.clientId,this.#config.redirectUri,state);
  url.searchParams.set('code_challenge',pkceChallenge(codeVerifier));
  url.searchParams.set('code_challenge_method','S256');
  return url;
 }
 #clock(){const now=this.now();if(!epoch(now))throw new YouTubeOAuthError('invalid_configuration');return now;}
 async #postForm(endpoint:typeof TOKEN_URL|typeof REVOKE_URL,params:Record<string,string>,allowEmpty=false):Promise<unknown>{
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const response=await this.send(endpoint,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json','cache-control':'no-store'},body:new URLSearchParams(params),redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(response.status>=500||response.status===429||response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});throw new YouTubeOAuthError('outcome_unknown');}
   const raw=await boundedBody(response);
   const ok=response.status===200||(allowEmpty&&response.status===204);
   if(allowEmpty&&ok&&raw.trim()==='')return {};
   if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw new YouTubeOAuthError('outcome_unknown');
   const result:unknown=JSON.parse(raw);
   if(record(result)&&Object.hasOwn(result,'error')){
    if(typeof result.error!=='string')throw new YouTubeOAuthError('outcome_unknown');
    if(['invalid_grant','access_denied','invalid_token'].includes(result.error))throw new YouTubeOAuthError('reconnect_required');
    if(['invalid_request','invalid_client','unauthorized_client','unsupported_grant_type','invalid_scope'].includes(result.error))throw new YouTubeOAuthError('provider_rejected');
    throw new YouTubeOAuthError('outcome_unknown');
   }
   if(!ok)throw new YouTubeOAuthError('outcome_unknown');
   return result;
  }catch(e){if(e instanceof YouTubeOAuthError)throw e;throw new YouTubeOAuthError('outcome_unknown');}
 }
 async #fetchChannel(accessToken:string){
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const url=CHANNELS_URL+'?part=snippet&mine=true';
   const response=await this.send(url,{method:'GET',headers:{authorization:'Bearer '+accessToken,accept:'application/json','cache-control':'no-store'},redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(response.status===401)throw new YouTubeOAuthError('reconnect_required');
   if(response.status===403)throw new YouTubeOAuthError('missing_permissions');
   if(response.status>=500||response.status===429||response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});throw new YouTubeOAuthError('outcome_unknown');}
   const raw=await boundedBody(response);
   if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw new YouTubeOAuthError('outcome_unknown');
   const data:unknown=JSON.parse(raw);
   if(response.status!==200)throw new YouTubeOAuthError('outcome_unknown');
   return parseChannel(data);
  }catch(e){if(e instanceof YouTubeOAuthError)throw e;throw new YouTubeOAuthError('outcome_unknown');}
 }
 #checked(value:YouTubeCredential){const observed=this.#clock();if(observed<value.issuedAt||observed>=value.accessExpiresAt)throw new YouTubeOAuthError('outcome_unknown');return value;}
 async exchange(code:string,codeVerifier:string):Promise<YouTubeCredential>{
  if(!bounded(code,MAX_TOKEN)||!verifierPattern.test(codeVerifier))throw new YouTubeOAuthError('invalid_callback');
  const start=this.#clock();
  const token=parseToken(await this.#postForm(TOKEN_URL,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,code,code_verifier:codeVerifier,redirect_uri:this.#config.redirectUri,grant_type:'authorization_code'}),start);
  const channel=await this.#fetchChannel(token.accessToken);
  return this.#checked(validateYouTubeCredential({version:1,provider:'youtube',...channel,...token,scopes:[...OAUTH_PROFILES.youtube.required]}));
 }
 async refresh(previous:YouTubeCredential):Promise<YouTubeCredential>{
  const current=validateYouTubeCredential(previous),start=this.#clock();
  const token=parseToken(await this.#postForm(TOKEN_URL,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,refresh_token:current.refreshToken,grant_type:'refresh_token'}),start,current.refreshToken);
  const channel=await this.#fetchChannel(token.accessToken);
  if(channel.channelId!==current.channelId)throw new YouTubeOAuthError('outcome_unknown');
  return this.#checked(validateYouTubeCredential({version:1,provider:'youtube',...channel,...token,scopes:current.scopes}));
 }
 async revoke(credential:YouTubeCredential):Promise<void>{
  const current=validateYouTubeCredential(credential);
  const result=await this.#postForm(REVOKE_URL,{token:current.refreshToken},true);
  if(!record(result)||Object.keys(result).length!==0)throw new YouTubeOAuthError('outcome_unknown');
 }
}
/** consumeState must atomically validate and consume state and return its bound PKCE code_verifier. */
export async function completeYouTubeCallback(query:string,consumeState:(state:string)=>Promise<string|null>,client:YouTubeOAuthClient):Promise<{outcome:'denied'}|{outcome:'connected';credential:YouTubeCredential}>{
 if(typeof query!=='string'||query.length>16_384)throw new YouTubeOAuthError('invalid_callback');
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{throw new YouTubeOAuthError('invalid_callback');}
 const params=new URLSearchParams(query),keys=[...params.keys()],allowed=['state','code','scope','error'];
 if(keys.some(k=>!allowed.includes(k))||new Set(keys).size!==keys.length)throw new YouTubeOAuthError('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||!statePattern.test(state)||(error!==null?error!=='access_denied'||code!==null||params.has('scope'):!bounded(code,MAX_TOKEN)))throw new YouTubeOAuthError('invalid_callback');
 let verifier:string|null=null;
 try{verifier=await consumeState(state);}catch{throw new YouTubeOAuthError('state_invalid');}
 if(!verifier||!verifierPattern.test(verifier))throw new YouTubeOAuthError('state_invalid');
 if(error!==null)return {outcome:'denied'};
 // Never trust callback scope parameter; token endpoint response is authoritative.
 return {outcome:'connected',credential:await client.exchange(code!,verifier)};
}
