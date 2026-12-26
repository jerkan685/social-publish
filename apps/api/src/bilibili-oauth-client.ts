import {createHash,createHmac,randomBytes} from 'node:crypto';
import {isIP} from 'node:net';
import {authorizationUrl,hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const TOKEN_URL=OAUTH_PROFILES.bilibili.token;
const REFRESH_URL='https://api.bilibili.com/x/account-oauth2/v1/refresh_token';
const ACCOUNT_INFO_URL='https://member.bilibili.com/arcopen/fn/user/account/info';
const MAX_RESPONSE=32*1024,MAX_TOKEN=8192,MAX_LIFETIME=40*24*3600;
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const openIdPattern=/^[A-Za-z0-9_-]{2,64}$/;
const statePattern=/^[a-f0-9]{64}$/;
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;
const seconds=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=MAX_LIFETIME;
const validName=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>=1&&v.length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
export type BilibiliOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'ineligible_account'|'reconnect_required'|'provider_rejected'|'outcome_unknown';
export class BilibiliOAuthError extends Error{constructor(readonly code:BilibiliOAuthFailure){super(code);this.name='BilibiliOAuthError';}}
export type BilibiliCredential=Readonly<{version:1;provider:'bilibili';openId:string;accountName:string;accessToken:string;refreshToken:string;scopes:readonly string[];issuedAt:number;accessExpiresAt:number}>;
type Config=Readonly<{clientId:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
export type BilibiliSignInput=Readonly<{clientId:string;clientSecret:string;accessToken:string;body?:string;timestampSec?:number;nonce?:string}>;

const RECONNECT_CODES=new Set([-101,10002,10003,10004,10005,10006,10007,10008,10009,10010,10011,10012,40001,40002,40003,40004]);
const PERMISSION_CODES=new Set([10013,40005,40006,70001]);
const INELIGIBLE_CODES=new Set([20001,20002,20003,70002]);
const REJECTED_CODES=new Set([-400,-403,10001,40000]);

/** Official Bilibili Open Platform Signature v2.0 (HMAC-SHA256 over canonical sorted x-bili-* headers). */
export function signBilibiliHeaders(input:BilibiliSignInput):Record<string,string>{
 if(!bounded(input.clientId,256)||!bounded(input.clientSecret,512)||!bounded(input.accessToken,MAX_TOKEN))throw new BilibiliOAuthError('invalid_configuration');
 const body=input.body??'';
 if(typeof body!=='string')throw new BilibiliOAuthError('invalid_configuration');
 const ts=input.timestampSec??Math.floor(Date.now()/1000);
 if(!Number.isSafeInteger(ts)||ts<=0)throw new BilibiliOAuthError('invalid_configuration');
 const nonce=input.nonce??randomBytes(16).toString('hex');
 if(!bounded(nonce,128))throw new BilibiliOAuthError('invalid_configuration');
 const contentMd5=createHash('md5').update(body,'utf8').digest('hex');
 const signedEntries:[string,string][]=[
  ['x-bili-accesskeyid',input.clientId],
  ['x-bili-content-md5',contentMd5],
  ['x-bili-signature-method','HMAC-SHA256'],
  ['x-bili-signature-nonce',nonce],
  ['x-bili-signature-version','2.0'],
  ['x-bili-timestamp',String(ts)]
 ];
 const signingPayload=signedEntries.map(([k,v])=>`${k}:${v}`).join('\n');
 const signature=createHmac('sha256',input.clientSecret).update(signingPayload,'utf8').digest('hex');
 return {
  accept:'application/json',
  'content-type':'application/json',
  'access-token':input.accessToken,
  authorization:signature,
  'cache-control':'no-store',
  ...Object.fromEntries(signedEntries)
 };
}

export function validateBilibiliCredential(v:unknown):BilibiliCredential{
 if(!record(v)||Object.keys(v).length!==9||v.version!==1||v.provider!=='bilibili'||typeof v.openId!=='string'||!openIdPattern.test(v.openId)||!validName(v.accountName)||!bounded(v.accessToken,MAX_TOKEN)||!bounded(v.refreshToken,MAX_TOKEN)||!hasRequiredScopes('bilibili',v.scopes)||!epoch(v.issuedAt)||!epoch(v.accessExpiresAt)||v.accessExpiresAt<=v.issuedAt||v.accessExpiresAt-v.issuedAt>MAX_LIFETIME*1000)throw new BilibiliOAuthError('invalid_credential');
 return Object.freeze({version:1,provider:'bilibili',openId:v.openId,accountName:v.accountName,accessToken:v.accessToken,refreshToken:v.refreshToken,scopes:Object.freeze([...(v.scopes as string[])]),issuedAt:v.issuedAt,accessExpiresAt:v.accessExpiresAt});
}

/** Safe account projection for UI. Never includes access/refresh tokens. */
export function bilibiliAccountView(credential:BilibiliCredential){
 const c=validateBilibiliCredential(credential);
 return Object.freeze({provider:c.provider,openId:c.openId,accountName:c.accountName,scopes:c.scopes,accessExpiresAt:c.accessExpiresAt});
}

function configValue(c:Config):Config{
 try{
  const u=new URL(c.redirectUri);
  if(u.username.length!==0||u.password.length!==0||c.redirectUri.length>=512||u.href!==c.redirectUri||u.port)throw new Error();
  if(isIP(u.hostname.replace(/^\[|\]$/g,''))||!u.hostname.includes('.')||u.hostname.endsWith('.')||/\.(local|internal|localhost)$/i.test(u.hostname))throw new Error();
  if(!bounded(c.clientSecret,512))throw new Error();
  authorizationUrl('bilibili',c.clientId,c.redirectUri,'0'.repeat(64));
  return Object.freeze({clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri});
 }catch{throw new BilibiliOAuthError('invalid_configuration');}
}

async function boundedBody(response:Response):Promise<string>{
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_RESPONSE)){await response.body?.cancel().catch(()=>{});throw new BilibiliOAuthError('outcome_unknown');}
 if(!response.body)return '';
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_RESPONSE)throw new BilibiliOAuthError('outcome_unknown');
   chunks.push(value);
  }
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

function classifyProviderCode(code:number):BilibiliOAuthFailure{
 if(RECONNECT_CODES.has(code))return 'reconnect_required';
 if(PERMISSION_CODES.has(code))return 'missing_permissions';
 if(INELIGIBLE_CODES.has(code))return 'ineligible_account';
 if(REJECTED_CODES.has(code))return 'provider_rejected';
 return 'outcome_unknown';
}

function unwrapEnvelope(value:unknown):Record<string,unknown>{
 if(!record(value)||typeof value.code!=='number'||!Number.isSafeInteger(value.code))throw new BilibiliOAuthError('outcome_unknown');
 if(value.code!==0)throw new BilibiliOAuthError(classifyProviderCode(value.code));
 if(!record(value.data))throw new BilibiliOAuthError('outcome_unknown');
 return value.data;
}

function parseScopes(raw:unknown):string[]|null{
 if(Array.isArray(raw)&&raw.every(x=>typeof x==='string'))return raw.map(x=>x.trim()).filter(Boolean);
 if(typeof raw==='string'&&raw.length<=1024)return raw.split(/[,\s]+/).map(x=>x.trim()).filter(Boolean);
 return null;
}

function parseToken(value:unknown,start:number,existingRefresh?:string){
 const data=unwrapEnvelope(value);
 if(!bounded(data.access_token,MAX_TOKEN)||!seconds(data.expires_in))throw new BilibiliOAuthError('outcome_unknown');
 const refreshToken=data.refresh_token===undefined?existingRefresh:data.refresh_token;
 if(!bounded(refreshToken,MAX_TOKEN))throw new BilibiliOAuthError('reconnect_required');
 const openId=typeof data.openid==='string'&&openIdPattern.test(data.openid)?data.openid:null;
 if(!existingRefresh&&!openId)throw new BilibiliOAuthError('outcome_unknown');
 const scopes=parseScopes(data.scopes??data.scope);
 if(scopes){
  if(!hasRequiredScopes('bilibili',scopes))throw new BilibiliOAuthError('missing_permissions');
 }else if(!existingRefresh){
  throw new BilibiliOAuthError('missing_permissions');
 }
 return {openId,accessToken:data.access_token,refreshToken,issuedAt:start,accessExpiresAt:start+data.expires_in*1000};
}

function parseAccountInfo(value:unknown){
 const data=unwrapEnvelope(value);
 if(typeof data.openid!=='string'||!openIdPattern.test(data.openid)||!validName(data.name))throw new BilibiliOAuthError('outcome_unknown');
 return {openId:data.openid,accountName:data.name.trim()};
}

/** Server-only Bilibili Open Platform OAuth 2.0 + ArcOpen Signature v2.0 client. */
export class BilibiliOAuthClient{
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configValue(config);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)throw new BilibiliOAuthError('invalid_configuration');
 }
 registeredRedirectUri():string{return this.#config.redirectUri;}
 configurationFingerprint():string{return createHash('sha256').update(JSON.stringify(['bilibili',this.#config.clientId,this.#config.redirectUri]),'utf8').digest('hex');}
 authorization(state:string):URL{
  if(!statePattern.test(state))throw new BilibiliOAuthError('invalid_callback');
  return authorizationUrl('bilibili',this.#config.clientId,this.#config.redirectUri,state);
 }
 #clock(){const now=this.now();if(!epoch(now))throw new BilibiliOAuthError('invalid_configuration');return now;}
 async #postForm(endpoint:typeof TOKEN_URL|typeof REFRESH_URL,params:Record<string,string>):Promise<unknown>{
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const response=await this.send(endpoint,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json','cache-control':'no-store'},body:new URLSearchParams(params),redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(response.status>=500||response.status===429||(response.status>=300&&response.status<400)){await response.body?.cancel().catch(()=>{});throw new BilibiliOAuthError('outcome_unknown');}
   const raw=await boundedBody(response);
   if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw new BilibiliOAuthError('outcome_unknown');
   const result:unknown=JSON.parse(raw);
   if(response.status===401)throw new BilibiliOAuthError('reconnect_required');
   if(response.status===403)throw new BilibiliOAuthError('missing_permissions');
   if(response.status!==200)throw new BilibiliOAuthError('outcome_unknown');
   return result;
  }catch(e){if(e instanceof BilibiliOAuthError)throw e;throw new BilibiliOAuthError('outcome_unknown');}
 }
 async #fetchAccount(accessToken:string,nowMs:number){
  const signal=AbortSignal.timeout(this.timeoutMs);
  try{
   const headers=signBilibiliHeaders({clientId:this.#config.clientId,clientSecret:this.#config.clientSecret,accessToken,body:'',timestampSec:Math.floor(nowMs/1000)});
   const response=await this.send(ACCOUNT_INFO_URL,{method:'GET',headers,redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal});
   if(response.status===401)throw new BilibiliOAuthError('reconnect_required');
   if(response.status===403)throw new BilibiliOAuthError('missing_permissions');
   if(response.status>=500||response.status===429||(response.status>=300&&response.status<400)){await response.body?.cancel().catch(()=>{});throw new BilibiliOAuthError('outcome_unknown');}
   const raw=await boundedBody(response);
   if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw new BilibiliOAuthError('outcome_unknown');
   if(response.status!==200)throw new BilibiliOAuthError('outcome_unknown');
   return parseAccountInfo(JSON.parse(raw));
  }catch(e){if(e instanceof BilibiliOAuthError)throw e;throw new BilibiliOAuthError('outcome_unknown');}
 }
 #checked(value:BilibiliCredential){
  const observed=this.#clock();
  if(observed<value.issuedAt||observed>=value.accessExpiresAt)throw new BilibiliOAuthError('outcome_unknown');
  return value;
 }
 async exchange(code:string):Promise<BilibiliCredential>{
  if(!bounded(code,MAX_TOKEN))throw new BilibiliOAuthError('invalid_callback');
  const start=this.#clock();
  const token=parseToken(await this.#postForm(TOKEN_URL,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,grant_type:'authorization_code',code}),start);
  const account=await this.#fetchAccount(token.accessToken,start);
  if(token.openId&&account.openId!==token.openId)throw new BilibiliOAuthError('outcome_unknown');
  return this.#checked(validateBilibiliCredential({version:1,provider:'bilibili',openId:account.openId,accountName:account.accountName,accessToken:token.accessToken,refreshToken:token.refreshToken,scopes:[...OAUTH_PROFILES.bilibili.required],issuedAt:token.issuedAt,accessExpiresAt:token.accessExpiresAt}));
 }
 async refresh(previous:BilibiliCredential):Promise<BilibiliCredential>{
  const current=validateBilibiliCredential(previous),start=this.#clock();
  const token=parseToken(await this.#postForm(REFRESH_URL,{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,grant_type:'refresh_token',refresh_token:current.refreshToken}),start,current.refreshToken);
  if(token.openId&&token.openId!==current.openId)throw new BilibiliOAuthError('outcome_unknown');
  const account=await this.#fetchAccount(token.accessToken,start);
  if(account.openId!==current.openId)throw new BilibiliOAuthError('outcome_unknown');
  return this.#checked(validateBilibiliCredential({version:1,provider:'bilibili',openId:account.openId,accountName:account.accountName,accessToken:token.accessToken,refreshToken:token.refreshToken,scopes:current.scopes,issuedAt:token.issuedAt,accessExpiresAt:token.accessExpiresAt}));
 }
}

/** consumeState must atomically validate and consume the single-use OAuth state. */
export async function completeBilibiliCallback(query:string,consumeState:(state:string)=>Promise<boolean>,client:BilibiliOAuthClient):Promise<{outcome:'denied'}|{outcome:'connected';credential:BilibiliCredential}>{
 if(typeof query!=='string'||query.length>16_384)throw new BilibiliOAuthError('invalid_callback');
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{throw new BilibiliOAuthError('invalid_callback');}
 const params=new URLSearchParams(query),keys=[...params.keys()],allowed=['state','code','error'];
 if(keys.some(k=>!allowed.includes(k))||new Set(keys).size!==keys.length)throw new BilibiliOAuthError('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||!statePattern.test(state)||(error!==null?error!=='access_denied'||code!==null:!bounded(code,MAX_TOKEN)))throw new BilibiliOAuthError('invalid_callback');
 let consumed=false;
 try{consumed=await consumeState(state);}catch{throw new BilibiliOAuthError('state_invalid');}
 if(!consumed)throw new BilibiliOAuthError('state_invalid');
 if(error!==null)return {outcome:'denied'};
 return {outcome:'connected',credential:await client.exchange(code!)};
}
