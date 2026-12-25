import {isIP} from 'node:net';
import {createHash} from 'node:crypto';
import {authorizationUrl,hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const TOKEN_URL=OAUTH_PROFILES.tiktok.token;
const REVOKE_URL='https://open.tiktokapis.com/v2/oauth/revoke/';
const MAX_RESPONSE=32*1024, MAX_TOKEN=8192, MAX_LIFETIME=366*24*3600;
const bounded=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length>0&&value.length<=max&&/^[\x21-\x7e]+$/.test(value);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const seconds=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=MAX_LIFETIME;
const statePattern=/^[a-f0-9]{64}$/;
export type TikTokOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'reconnect_required'|'provider_rejected'|'outcome_unknown';
/** Deliberately omit provider response bodies, request headers, codes, URLs and secrets. */
export class TikTokOAuthError extends Error {
 constructor(readonly code:TikTokOAuthFailure){super(code);this.name='TikTokOAuthError';}
}
export type TikTokCredential=Readonly<{openId:string;accessToken:string;refreshToken:string;scopes:readonly string[];accessExpiresAt:number;refreshExpiresAt:number}>;
type Config=Readonly<{clientKey:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
function validEpoch(v:unknown):v is number{return typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;}
export function validateTikTokCredential(v:unknown):TikTokCredential {
 if(!record(v)||Object.keys(v).length!==6||!bounded(v.openId,256)||!bounded(v.accessToken,MAX_TOKEN)||!bounded(v.refreshToken,MAX_TOKEN)||!hasRequiredScopes('tiktok',v.scopes)||!validEpoch(v.accessExpiresAt)||!validEpoch(v.refreshExpiresAt))throw new TikTokOAuthError('invalid_credential');
 // Return only the known schema, never arbitrary fields, and avoid mutable scope aliases.
 return Object.freeze({openId:v.openId,accessToken:v.accessToken,refreshToken:v.refreshToken,scopes:Object.freeze([...(v.scopes as string[])]),accessExpiresAt:v.accessExpiresAt,refreshExpiresAt:v.refreshExpiresAt});
}
function configValue(config:Config):Config{
 try {
  const u=new URL(config.redirectUri);
  if(config.redirectUri.length>=512||u.href!==config.redirectUri||u.port||isIP(u.hostname.replace(/^\[|\]$/g,''))||!u.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(u.hostname)||!bounded(config.clientSecret,512))throw new Error();
  authorizationUrl('tiktok',config.clientKey,config.redirectUri,'0'.repeat(64));
  return Object.freeze({clientKey:config.clientKey,clientSecret:config.clientSecret,redirectUri:config.redirectUri});
 }catch{throw new TikTokOAuthError('invalid_configuration');}
}
async function boundedBody(response:Response):Promise<string>{
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_RESPONSE)){await response.body?.cancel().catch(()=>{});throw new TikTokOAuthError('outcome_unknown');}
 if(!response.body)return '';
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE)throw new TikTokOAuthError('outcome_unknown');chunks.push(value);}
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parseToken(value:unknown,start:number):TikTokCredential{
 if(!record(value)||!bounded(value.access_token,MAX_TOKEN)||!bounded(value.refresh_token,MAX_TOKEN)||!bounded(value.open_id,256)||!seconds(value.expires_in)||!seconds(value.refresh_expires_in)||value.token_type!=='Bearer'||typeof value.scope!=='string'||value.scope.length>512)throw new TikTokOAuthError('outcome_unknown');
 const scopes=value.scope.split(',');
 if(!hasRequiredScopes('tiktok',scopes))throw new TikTokOAuthError('missing_permissions');
 return validateTikTokCredential({openId:value.open_id,accessToken:value.access_token,refreshToken:value.refresh_token,scopes,accessExpiresAt:start+value.expires_in*1000,refreshExpiresAt:start+value.refresh_expires_in*1000});
}
/**
 * Explicitly constructed server-only connector. No route/worker invokes it today.
 * Every call may rotate/revoke a credential: no built-in retries or redirects.
 */
export class TikTokOAuthClient {
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configValue(config);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)throw new TikTokOAuthError('invalid_configuration');
 }
 /** Identity of public app configuration only; never includes a secret, token or authorization URL. */
 registeredRedirectUri():string{return this.#config.redirectUri;}
 configurationFingerprint():string{
  const {clientKey,redirectUri}=this.#config;
  return createHash('sha256').update(JSON.stringify([clientKey,redirectUri]),'utf8').digest('hex');
 }
 authorization(state:string):URL{
  try{return authorizationUrl('tiktok',this.#config.clientKey,this.#config.redirectUri,state);}catch{throw new TikTokOAuthError('invalid_callback');}
 }
 async #post(endpoint:typeof TOKEN_URL|typeof REVOKE_URL,params:Record<string,string>,allowEmpty=false):Promise<unknown>{
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const response=await this.send(endpoint,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json','cache-control':'no-store'},body:new URLSearchParams({client_key:this.#config.clientKey,client_secret:this.#config.clientSecret,...params}),redirect:'error',cache:'no-store',credentials:'omit',signal});
   // A 5xx/429/redirect may hide an already-processed rotating grant. Do not retry.
   if(response.status>=500||response.status===429||response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});throw new TikTokOAuthError('outcome_unknown');}
   const raw=await boundedBody(response);
   const completed=response.status===200||(allowEmpty&&response.status===204);
   if(allowEmpty&&completed&&raw.trim()==='')return {};
   if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw new TikTokOAuthError('outcome_unknown');
   const result:unknown=JSON.parse(raw);
   if(record(result)&&Object.hasOwn(result,'error')){
    if(typeof result.error!=='string')throw new TikTokOAuthError('outcome_unknown');
    if(['invalid_grant','access_denied','invalid_token'].includes(result.error))throw new TikTokOAuthError('reconnect_required');
    if(['invalid_request','invalid_client','unauthorized_client','unsupported_grant_type','invalid_scope'].includes(result.error))throw new TikTokOAuthError('provider_rejected');
    throw new TikTokOAuthError('outcome_unknown');
   }
   if(!completed)throw new TikTokOAuthError('outcome_unknown');
   return result;
  }catch(e){if(e instanceof TikTokOAuthError)throw e;throw new TikTokOAuthError('outcome_unknown');}
 }
 #fresh(value:TikTokCredential,start:number){
  const observed=this.now();
  if(!validEpoch(observed)||observed<start||value.accessExpiresAt<=observed||value.refreshExpiresAt<=observed)throw new TikTokOAuthError('outcome_unknown');
  return value;
 }
 async exchange(code:string):Promise<TikTokCredential>{
  if(!bounded(code,MAX_TOKEN))throw new TikTokOAuthError('invalid_callback');
  const start=this.now();if(!validEpoch(start))throw new TikTokOAuthError('invalid_configuration');
  return this.#fresh(parseToken(await this.#post(TOKEN_URL,{grant_type:'authorization_code',code,redirect_uri:this.#config.redirectUri}),start),start);
 }
 async refresh(previous:TikTokCredential):Promise<TikTokCredential>{
  const current=validateTikTokCredential(previous),start=this.now();
  if(!validEpoch(start))throw new TikTokOAuthError('invalid_configuration');
  if(current.refreshExpiresAt<=start)throw new TikTokOAuthError('reconnect_required');
  const next=parseToken(await this.#post(TOKEN_URL,{grant_type:'refresh_token',refresh_token:current.refreshToken}),start);
  if(next.openId!==current.openId)throw new TikTokOAuthError('outcome_unknown');
  return this.#fresh(next,start);
 }
 async revoke(credential:TikTokCredential):Promise<void>{
  const current=validateTikTokCredential(credential);
  const value=await this.#post(REVOKE_URL,{token:current.accessToken},true);
  if(!record(value)||Object.keys(value).length!==0)throw new TikTokOAuthError('outcome_unknown');
 }
}
/** Callback data is untrusted; consumeState must atomically verify session/tenant/provider/redirect and expiry. */
export async function completeTikTokCallback(query:string,consumeState:(state:string)=>Promise<boolean>,client:TikTokOAuthClient):Promise<{outcome:'denied'}|{outcome:'connected';credential:TikTokCredential}>{
 if(typeof query!=='string'||query.length>16_384)throw new TikTokOAuthError('invalid_callback');
 // URLSearchParams silently repairs malformed percent escapes/UTF-8; reject before state use.
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{throw new TikTokOAuthError('invalid_callback');}
 const params=new URLSearchParams(query),permitted=['state','code','scopes','error','error_description'];
 const keys=[...params.keys()];
 if(keys.some(k=>!permitted.includes(k))||new Set(keys).size!==keys.length)throw new TikTokOAuthError('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||!statePattern.test(state)||(error!==null&&(!bounded(error,128)||code!==null))||(error===null&&(!bounded(code,MAX_TOKEN)||params.has('error_description'))))throw new TikTokOAuthError('invalid_callback');
 // Consume before any remote effect, including a denial; never trust callback 'scopes' as granted permissions.
 let consumed=false;try{consumed=await consumeState(state);}catch{throw new TikTokOAuthError('state_invalid');}
 if(consumed!==true)throw new TikTokOAuthError('state_invalid');
 if(error!==null)return {outcome:'denied'};
 return {outcome:'connected',credential:await client.exchange(code!)};
}
