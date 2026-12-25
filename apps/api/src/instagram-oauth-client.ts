import {isIP} from 'node:net';
import {metaConfigurationIdentity} from './meta-config-identity.ts';
import {hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const AUTH='https://www.instagram.com/oauth/authorize',SHORT='https://api.instagram.com/oauth/access_token',LONG='https://graph.instagram.com/access_token',REFRESH='https://graph.instagram.com/refresh_access_token',ME='https://graph.instagram.com/v27.0/me';
const MAX_RESPONSE=32*1024,MAX_TOKEN=8192,MAX_LIFETIME=60*86400,MIN_REFRESH_AGE=24*3600_000;
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[1-9][0-9]{0,31}$/.test(v);
const name=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.]{1,30}$/.test(v);
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;
const statePattern=/^[a-f0-9]{64}$/;
export type InstagramOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'ineligible_account'|'refresh_too_early'|'reconnect_required'|'provider_rejected'|'outcome_unknown';
export class InstagramOAuthError extends Error{constructor(readonly code:InstagramOAuthFailure){super(code);this.name='InstagramOAuthError';}}
export type InstagramCredential=Readonly<{version:1;provider:'instagram';appScopedUserId:string;accountId:string;username:string;accountType:'business'|'media_creator';accessToken:string;scopes:readonly string[];issuedAt:number;accessExpiresAt:number}>;
type Config=Readonly<{clientId:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
export function validateInstagramCredential(v:unknown):InstagramCredential{
 if(!record(v)||Object.keys(v).length!==10||v.version!==1||v.provider!=='instagram'||!id(v.appScopedUserId)||!id(v.accountId)||!name(v.username)||!(v.accountType==='business'||v.accountType==='media_creator')||!bounded(v.accessToken,MAX_TOKEN)||!hasRequiredScopes('instagram',v.scopes)||!epoch(v.issuedAt)||!epoch(v.accessExpiresAt)||v.accessExpiresAt<=v.issuedAt||v.accessExpiresAt-v.issuedAt>MAX_LIFETIME*1000)throw new InstagramOAuthError('invalid_credential');
 return Object.freeze({version:1,provider:'instagram',appScopedUserId:v.appScopedUserId,accountId:v.accountId,username:v.username,accountType:v.accountType,accessToken:v.accessToken,scopes:Object.freeze([...(v.scopes as string[])]),issuedAt:v.issuedAt,accessExpiresAt:v.accessExpiresAt});
}
/** Explicit safe projection. Never send the credential itself over HTTP. */
export function instagramAccountView(credential:InstagramCredential){const c=validateInstagramCredential(credential);return Object.freeze({provider:c.provider,accountId:c.accountId,username:c.username,accountType:c.accountType,scopes:c.scopes,accessExpiresAt:c.accessExpiresAt});}
function configValue(c:Config):Config{
 try{const url=new URL(c.redirectUri);
  // Reject user information in a registered callback, independently of path checks.
  if(url.username.length!==0||url.password.length!==0)throw new Error();
  if(!id(c.clientId)||!bounded(c.clientSecret,512)||c.redirectUri.length>=512||url.href!==c.redirectUri)throw new Error();
  if(url.protocol!=='https:'||url.port||url.pathname!=='/oauth/callback/instagram'||url.search||url.hash)throw new Error();
  if(isIP(url.hostname.replace(/^\[|\]$/g,''))||!url.hostname.includes('.')||url.hostname.endsWith('.')||/\.(local|internal|localhost)$/i.test(url.hostname))throw new Error();
  metaConfigurationIdentity('instagram',c.clientId,c.redirectUri);
  return Object.freeze({clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri});
 }catch{throw new InstagramOAuthError('invalid_configuration');}
}
async function boundedBody(response:Response){
 const declared=response.headers.get('content-length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_RESPONSE)){await response.body?.cancel().catch(()=>{});throw new InstagramOAuthError('outcome_unknown');}
 if(!response.body)throw new InstagramOAuthError('outcome_unknown');
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE)throw new InstagramOAuthError('outcome_unknown');chunks.push(value);}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
/** Documented short grant is a data array of one result. Also accept direct object of the same fields. */
function single(value:unknown):Record<string,unknown>{
 if(!record(value))throw new InstagramOAuthError('outcome_unknown');
 if(Object.hasOwn(value,'data')){if(!Array.isArray(value.data)||value.data.length!==1||!record(value.data[0]))throw new InstagramOAuthError('outcome_unknown');return value.data[0];}
 return value;
}
function shortGrant(value:unknown){
 const v=single(value);
 if(!bounded(v.access_token,MAX_TOKEN)||!id(v.user_id))throw new InstagramOAuthError('outcome_unknown');
 const scopes=typeof v.permissions==='string'&&v.permissions.length<=512?v.permissions.split(','):v.permissions;
 if(!hasRequiredScopes('instagram',scopes))throw new InstagramOAuthError('missing_permissions');
 return {appScopedUserId:v.user_id,accessToken:v.access_token,scopes:scopes as string[]};
}
function longGrant(value:unknown,start:number){
 if(!record(value)||!bounded(value.access_token,MAX_TOKEN)||typeof value.token_type!=='string'||value.token_type.toLowerCase()!=='bearer'||typeof value.expires_in!=='number'||!Number.isSafeInteger(value.expires_in)||value.expires_in<1||value.expires_in>MAX_LIFETIME||!epoch(start+value.expires_in*1000))throw new InstagramOAuthError('outcome_unknown');
 return {accessToken:value.access_token,issuedAt:start,accessExpiresAt:start+value.expires_in*1000};
}
function professional(value:unknown,expected:string){
 const v=single(value);
 if(!id(v.id)||v.id!==expected||!id(v.user_id)||!name(v.username))throw new InstagramOAuthError('outcome_unknown');
 const type=typeof v.account_type==='string'?v.account_type.toLowerCase():'';
 if(type!=='business'&&type!=='media_creator')throw new InstagramOAuthError('ineligible_account');
 return {appScopedUserId:v.id,accountId:v.user_id,username:v.username,accountType:type as 'business'|'media_creator'};
}
/** Server-only protocol. This deliberately is not enabled in app bootstrap. */
export class InstagramOAuthClient{
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configValue(config);if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)throw new InstagramOAuthError('invalid_configuration');
 }
 configurationIdentity():string{return metaConfigurationIdentity('instagram',this.#config.clientId,this.#config.redirectUri);}
 registeredRedirectUri(){return this.#config.redirectUri;}
 authorization(state:string):URL{
  if(!statePattern.test(state))throw new InstagramOAuthError('invalid_callback');
  const url=new URL(AUTH);url.search=new URLSearchParams({client_id:this.#config.clientId,redirect_uri:this.#config.redirectUri,response_type:'code',scope:OAUTH_PROFILES.instagram.required.join(','),state,enable_fb_login:'false'}).toString();return url;
 }
 #clock(){const now=this.now();if(!epoch(now))throw new InstagramOAuthError('invalid_configuration');return now;}
 async #call(endpoint:typeof SHORT|typeof LONG|typeof REFRESH|typeof ME,params:Record<string,string>):Promise<unknown>{
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const url=new URL(endpoint);
   const post=endpoint===SHORT;
   const form=post?new FormData():undefined;if(form)for(const [k,v] of Object.entries(params))form.set(k,v);else url.search=new URLSearchParams(params).toString();
   // Meta documents secrets/tokens as query fields for these GET endpoints. Never log URLs or errors.
   const res=await this.send(url.toString(),{method:post?'POST':'GET',headers:{accept:'application/json','cache-control':'no-store'},...(post?{body:form}:{}),redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(res.status>=500||res.status===429||res.status>=300&&res.status<400){await res.body?.cancel().catch(()=>{});throw new InstagramOAuthError('outcome_unknown');}
   const raw=await boundedBody(res);
   if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??''))throw new InstagramOAuthError('outcome_unknown');
   const result:unknown=JSON.parse(raw);
   if(record(result)&&['error','error_type','error_message'].some(x=>Object.hasOwn(result,x))){
    if(record(result.error)&&result.error.code===190)throw new InstagramOAuthError('reconnect_required');
    if(res.status>=400&&res.status<500)throw new InstagramOAuthError('provider_rejected');
    throw new InstagramOAuthError('outcome_unknown');
   }
   if(res.status!==200)throw new InstagramOAuthError('outcome_unknown');
   return result;
  }catch(e){if(e instanceof InstagramOAuthError)throw e;throw new InstagramOAuthError('outcome_unknown');}
 }
 #checked(value:InstagramCredential){const observed=this.#clock();if(observed<value.issuedAt||observed>=value.accessExpiresAt)throw new InstagramOAuthError('outcome_unknown');return value;}
 async exchange(code:string):Promise<InstagramCredential>{
  if(!bounded(code,MAX_TOKEN)||code.includes('#'))throw new InstagramOAuthError('invalid_callback');
  const short=shortGrant(await this.#call(SHORT,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,grant_type:'authorization_code',redirect_uri:this.#config.redirectUri,code}));
  const start=this.#clock(),long=longGrant(await this.#call(LONG,{grant_type:'ig_exchange_token',client_secret:this.#config.clientSecret,access_token:short.accessToken}),start);
  const account=professional(await this.#call(ME,{fields:'id,user_id,username,account_type',access_token:long.accessToken}),short.appScopedUserId);
  return this.#checked(validateInstagramCredential({version:1,provider:'instagram',...account,...long,scopes:short.scopes}));
 }
 async refresh(previous:InstagramCredential):Promise<InstagramCredential>{
  const current=validateInstagramCredential(previous),start=this.#clock();
  if(start>=current.accessExpiresAt||start<current.issuedAt)throw new InstagramOAuthError('reconnect_required');
  if(start-current.issuedAt<MIN_REFRESH_AGE)throw new InstagramOAuthError('refresh_too_early');
  const long=longGrant(await this.#call(REFRESH,{grant_type:'ig_refresh_token',access_token:current.accessToken}),start);
  const account=professional(await this.#call(ME,{fields:'id,user_id,username,account_type',access_token:long.accessToken}),current.appScopedUserId);
  if(account.accountId!==current.accountId)throw new InstagramOAuthError('outcome_unknown');
  // Refresh response does not prove new permission grants. Retain only previously proven scopes.
  return this.#checked(validateInstagramCredential({version:1,provider:'instagram',...account,...long,scopes:current.scopes}));
 }
}
/** consumeState must atomically verify the bound provider/session/workspace/redirect/expiry. */
export async function completeInstagramCallback(query:string,consumeState:(state:string)=>Promise<boolean>,client:InstagramOAuthClient):Promise<{outcome:'denied'}|{outcome:'connected';credential:InstagramCredential}>{
 if(typeof query!=='string'||query.length>16_384)throw new InstagramOAuthError('invalid_callback');
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{throw new InstagramOAuthError('invalid_callback');}
 const params=new URLSearchParams(query),keys=[...params.keys()],allowed=['state','code','error','error_reason','error_description'];
 if(keys.some(k=>!allowed.includes(k))||new Set(keys).size!==keys.length)throw new InstagramOAuthError('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||!statePattern.test(state)||(error!==null?error!=='access_denied'||code!==null||params.get('error_reason')!==null&&params.get('error_reason')!=='user_denied':!bounded(code,MAX_TOKEN)||code.includes('#')||params.has('error_reason')||params.has('error_description')))throw new InstagramOAuthError('invalid_callback');
 let consumed=false;try{consumed=await consumeState(state);}catch{throw new InstagramOAuthError('state_invalid');}
 if(consumed!==true)throw new InstagramOAuthError('state_invalid');
 if(error!==null)return {outcome:'denied'};
 return {outcome:'connected',credential:await client.exchange(code!)};
}
