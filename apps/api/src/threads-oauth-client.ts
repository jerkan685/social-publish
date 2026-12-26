import {isIP} from 'node:net';
import {metaConfigurationIdentity} from './meta-config-identity.ts';
import {hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const AUTH='https://threads.net/oauth/authorize',SHORT='https://graph.threads.net/oauth/access_token',LONG='https://graph.threads.net/access_token',REFRESH='https://graph.threads.net/refresh_access_token',GRAPH='https://graph.threads.net/v1.0';
const MAX_RESPONSE=32*1024,MAX_TOKEN=8192,MAX_LIFETIME=60*86400,MIN_REFRESH_AGE=24*3600_000;
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[1-9][0-9]{0,31}$/.test(v);
const name=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.]{1,30}$/.test(v);
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;
const statePattern=/^[a-f0-9]{64}$/;
export type ThreadsOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'refresh_too_early'|'reconnect_required'|'provider_rejected'|'outcome_unknown';
export class ThreadsOAuthError extends Error{constructor(readonly code:ThreadsOAuthFailure){super(code);this.name='ThreadsOAuthError';}}
export type ThreadsCredential=Readonly<{version:1;provider:'threads';userId:string;username:string;accessToken:string;scopes:readonly string[];issuedAt:number;accessExpiresAt:number}>;
type Config=Readonly<{clientId:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
export function validateThreadsCredential(v:unknown):ThreadsCredential{
 if(!record(v)||Object.keys(v).length!==8||v.version!==1||v.provider!=='threads'||!id(v.userId)||!name(v.username)||!bounded(v.accessToken,MAX_TOKEN)||!hasRequiredScopes('threads',v.scopes)||!epoch(v.issuedAt)||!epoch(v.accessExpiresAt)||v.accessExpiresAt<=v.issuedAt||v.accessExpiresAt-v.issuedAt>MAX_LIFETIME*1000)throw new ThreadsOAuthError('invalid_credential');
 return Object.freeze({version:1,provider:'threads',userId:v.userId,username:v.username,accessToken:v.accessToken,scopes:Object.freeze([...(v.scopes as string[])]),issuedAt:v.issuedAt,accessExpiresAt:v.accessExpiresAt});
}
/** Explicit safe projection. Never send the credential itself over HTTP. */
export function threadsAccountView(credential:ThreadsCredential){const c=validateThreadsCredential(credential);return Object.freeze({provider:c.provider,userId:c.userId,username:c.username,scopes:c.scopes,accessExpiresAt:c.accessExpiresAt});}
function configValue(c:Config):Config{
 try{const url=new URL(c.redirectUri);
  if(url.username.length!==0||url.password.length!==0)throw new Error();
  if(!id(c.clientId)||!bounded(c.clientSecret,512)||c.redirectUri.length>=512||url.href!==c.redirectUri)throw new Error();
  if(url.protocol!=='https:'||url.port||url.pathname!=='/oauth/callback/threads'||url.search||url.hash)throw new Error();
  if(isIP(url.hostname.replace(/^\[|\]$/g,''))||!url.hostname.includes('.')||url.hostname.endsWith('.')||/\.(local|internal|localhost)$/i.test(url.hostname))throw new Error();
  metaConfigurationIdentity('threads',c.clientId,c.redirectUri);
  return Object.freeze({clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri});
 }catch{throw new ThreadsOAuthError('invalid_configuration');}
}
async function boundedBody(response:Response){
 const declared=response.headers.get('content-length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_RESPONSE)){await response.body?.cancel().catch(()=>{});throw new ThreadsOAuthError('outcome_unknown');}
 if(!response.body)throw new ThreadsOAuthError('outcome_unknown');
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE)throw new ThreadsOAuthError('outcome_unknown');chunks.push(value);}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parseLosslessJson(raw:string):unknown{
 return JSON.parse(raw,(key,value,ctx?:{source?:string})=>{
  if(key==='user_id'&&typeof value==='number'){
   const src=ctx?.source;
   if(src&&/^[1-9][0-9]{0,31}$/.test(src))return src;
   return null;
  }
  return value;
 });
}
function shortGrant(value:unknown){
 if(!record(value)||!bounded(value.access_token,MAX_TOKEN)||!id(value.user_id))throw new ThreadsOAuthError('outcome_unknown');
 if(Object.hasOwn(value,'permissions')){
  const scopes=typeof value.permissions==='string'&&value.permissions.length<=512?value.permissions.split(','):value.permissions;
  if(!hasRequiredScopes('threads',scopes))throw new ThreadsOAuthError('missing_permissions');
 }
 return {userId:value.user_id,accessToken:value.access_token};
}
function longGrant(value:unknown,start:number){
 if(!record(value)||!bounded(value.access_token,MAX_TOKEN)||typeof value.token_type!=='string'||value.token_type.toLowerCase()!=='bearer'||typeof value.expires_in!=='number'||!Number.isSafeInteger(value.expires_in)||value.expires_in<1||value.expires_in>MAX_LIFETIME||!epoch(start+value.expires_in*1000))throw new ThreadsOAuthError('outcome_unknown');
 return {accessToken:value.access_token,issuedAt:start,accessExpiresAt:start+value.expires_in*1000};
}
function profile(value:unknown,expected:string){
 if(!record(value)||!id(value.id)||value.id!==expected||!name(value.username))throw new ThreadsOAuthError('outcome_unknown');
 return {userId:value.id,username:value.username};
}
function publishingLimit(value:unknown){
 if(!record(value)||!Array.isArray(value.data)||value.data.length<1||!record(value.data[0]))throw new ThreadsOAuthError('outcome_unknown');
 const item=value.data[0];
 if(typeof item.quota_usage!=='number'||!Number.isSafeInteger(item.quota_usage)||item.quota_usage<0)throw new ThreadsOAuthError('outcome_unknown');
}
/** Independent server-only Threads OAuth protocol. Supports standard personal and creator accounts. */
export class ThreadsOAuthClient{
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configValue(config);if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)throw new ThreadsOAuthError('invalid_configuration');
 }
 configurationIdentity():string{return metaConfigurationIdentity('threads',this.#config.clientId,this.#config.redirectUri);}
 registeredRedirectUri(){return this.#config.redirectUri;}
 authorization(state:string):URL{
  if(!statePattern.test(state))throw new ThreadsOAuthError('invalid_callback');
  const url=new URL(AUTH);url.search=new URLSearchParams({client_id:this.#config.clientId,redirect_uri:this.#config.redirectUri,response_type:'code',scope:OAUTH_PROFILES.threads.required.join(','),state}).toString();return url;
 }
 #clock(){const now=this.now();if(!epoch(now))throw new ThreadsOAuthError('invalid_configuration');return now;}
 async #call(endpoint:string,params:Record<string,string>,post=false,bearer?:string):Promise<unknown>{
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const url=new URL(endpoint);
   const form=post?new FormData():undefined;if(form)for(const [k,v] of Object.entries(params))form.set(k,v);else url.search=new URLSearchParams(params).toString();
   const headers:Record<string,string>={accept:'application/json','cache-control':'no-store',...(bearer?{authorization:'Bearer '+bearer}:{})};
   const res=await this.send(url.toString(),{method:post?'POST':'GET',headers,...(post?{body:form}:{}),redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(res.status>=500||res.status===429||res.status>=300&&res.status<400){await res.body?.cancel().catch(()=>{});throw new ThreadsOAuthError('outcome_unknown');}
   const raw=await boundedBody(res);
   if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??''))throw new ThreadsOAuthError('outcome_unknown');
   const result:unknown=parseLosslessJson(raw);
   if(record(result)&&['error','error_type','error_message'].some(x=>Object.hasOwn(result,x))){
    if(record(result.error)){
     if(result.error.code===190)throw new ThreadsOAuthError('reconnect_required');
     if(result.error.code===10||result.error.code===200)throw new ThreadsOAuthError('missing_permissions');
    }
    if(res.status>=400&&res.status<500)throw new ThreadsOAuthError('provider_rejected');
    throw new ThreadsOAuthError('outcome_unknown');
   }
   if(res.status!==200)throw new ThreadsOAuthError('outcome_unknown');
   return result;
  }catch(e){if(e instanceof ThreadsOAuthError)throw e;throw new ThreadsOAuthError('outcome_unknown');}
 }
 #checked(value:ThreadsCredential){const observed=this.#clock();if(observed<value.issuedAt||observed>=value.accessExpiresAt)throw new ThreadsOAuthError('outcome_unknown');return value;}
 async exchange(code:string):Promise<ThreadsCredential>{
  if(!bounded(code,MAX_TOKEN)||code.includes('#'))throw new ThreadsOAuthError('invalid_callback');
  const short=shortGrant(await this.#call(SHORT,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,grant_type:'authorization_code',redirect_uri:this.#config.redirectUri,code},true));
  const start=this.#clock(),long=longGrant(await this.#call(LONG,{grant_type:'th_exchange_token',client_secret:this.#config.clientSecret,access_token:short.accessToken}),start);
  const account=profile(await this.#call(GRAPH+'/me',{fields:'id,username'},false,long.accessToken),short.userId);
  // Proves threads_content_publish is granted before activating the connection.
  publishingLimit(await this.#call(GRAPH+'/'+account.userId+'/threads_publishing_limit',{fields:'quota_usage,config'},false,long.accessToken));
  return this.#checked(validateThreadsCredential({version:1,provider:'threads',...account,...long,scopes:[...OAUTH_PROFILES.threads.required]}));
 }
 async refresh(previous:ThreadsCredential):Promise<ThreadsCredential>{
  const current=validateThreadsCredential(previous),start=this.#clock();
  if(start>=current.accessExpiresAt||start<current.issuedAt)throw new ThreadsOAuthError('reconnect_required');
  if(start-current.issuedAt<MIN_REFRESH_AGE)throw new ThreadsOAuthError('refresh_too_early');
  const long=longGrant(await this.#call(REFRESH,{grant_type:'th_refresh_token',access_token:current.accessToken}),start);
  const account=profile(await this.#call(GRAPH+'/me',{fields:'id,username'},false,long.accessToken),current.userId);
  if(account.userId!==current.userId)throw new ThreadsOAuthError('outcome_unknown');
  return this.#checked(validateThreadsCredential({version:1,provider:'threads',...account,...long,scopes:current.scopes}));
 }
}
/** consumeState must atomically verify the bound provider/session/workspace/redirect/expiry. */
export async function completeThreadsCallback(query:string,consumeState:(state:string)=>Promise<boolean>,client:ThreadsOAuthClient):Promise<{outcome:'denied'}|{outcome:'connected';credential:ThreadsCredential}>{
 if(typeof query!=='string'||query.length>16_384)throw new ThreadsOAuthError('invalid_callback');
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{throw new ThreadsOAuthError('invalid_callback');}
 const params=new URLSearchParams(query),keys=[...params.keys()],allowed=['state','code','error','error_reason','error_description'];
 if(keys.some(k=>!allowed.includes(k))||new Set(keys).size!==keys.length)throw new ThreadsOAuthError('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||!statePattern.test(state)||(error!==null?error!=='access_denied'||code!==null||params.get('error_reason')!==null&&params.get('error_reason')!=='user_denied':!bounded(code,MAX_TOKEN)||code.includes('#')||params.has('error_reason')||params.has('error_description')))throw new ThreadsOAuthError('invalid_callback');
 let consumed=false;try{consumed=await consumeState(state);}catch{throw new ThreadsOAuthError('state_invalid');}
 if(consumed!==true)throw new ThreadsOAuthError('state_invalid');
 if(error!==null)return {outcome:'denied'};
 return {outcome:'connected',credential:await client.exchange(code!)};
}
