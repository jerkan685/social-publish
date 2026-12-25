import {isIP} from 'node:net';
import {createHmac} from 'node:crypto';
import {metaConfigurationIdentity,validMetaConfigurationIdentity} from './meta-config-identity.ts';
import {authorizationUrl,hasRequiredScopes,OAUTH_PROFILES} from '../../../packages/domain/src/oauth.ts';

const BASE='https://graph.facebook.com/v27.0';
const REQUIRED=OAUTH_PROFILES.facebook.required;
const MAX_RESPONSE=256*1024, MAX_TOKEN=8192, MAX_PAGES=10, PAGE_SIZE=50;
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const ascii=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,32}$/.test(v);
const epoch=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=8_640_000_000_000_000;
const fingerprint=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=256&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
export type FacebookOAuthFailure='invalid_configuration'|'invalid_callback'|'state_invalid'|'invalid_credential'|'missing_permissions'|'reconnect_required'|'provider_rejected'|'outcome_unknown'|'page_unavailable';
export class FacebookOAuthError extends Error{constructor(readonly code:FacebookOAuthFailure){super(code);this.name='FacebookOAuthError';}}
type GranularScope=Readonly<{scope:string;targetIds?:readonly string[]}>;
export type FacebookGrant=Readonly<{version:1;provider:'facebook';userId:string;userAccessToken:string;scopes:readonly string[];expiresAt:number;dataAccessExpiresAt:number;granularScopes:readonly GranularScope[];configurationIdentity:string}>;
export type FacebookPageCredential=Readonly<{version:1;provider:'facebook';userId:string;pageId:string;pageAccessToken:string;scopes:readonly string[];expiresAt:number;dataAccessExpiresAt:number;configurationIdentity:string}>;
export type FacebookPageView=Readonly<{id:string;name:string}>;
type DiscoveredPage=FacebookPageView&{token:string};
type Config=Readonly<{clientId:string;clientSecret:string;redirectUri:string}>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
const fail=(code:FacebookOAuthFailure):never=>{throw new FacebookOAuthError(code);};
function granules(value:unknown,wire:boolean):readonly GranularScope[]{
 if(!Array.isArray(value)||value.length>64) return fail(wire?'outcome_unknown':'invalid_credential');
 const seen=new Set<string>(), result:GranularScope[]=[];
 for(const entry of value){
  if(!record(entry)||!ascii(entry.scope,128)||seen.has(entry.scope))return fail(wire?'outcome_unknown':'invalid_credential');
  seen.add(entry.scope);
  const raw=entry[wire?'target_ids':'targetIds'];
  let targets:string[]|undefined;
  if(raw!==undefined){
   if(!Array.isArray(raw)||raw.length>1000)return fail(wire?'outcome_unknown':'invalid_credential');
   // Meta's reference lists integer target IDs; its examples also use digit strings.
   // Reject JSON numbers outside the exact safe integer range rather than rounding identity.
   targets=raw.map(value=>id(value)?value:wire&&typeof value==='number'&&Number.isSafeInteger(value)&&value>0?String(value):fail(wire?'outcome_unknown':'invalid_credential'));
   if(new Set(targets).size!==targets.length)return fail(wire?'outcome_unknown':'invalid_credential');
  }
  if(REQUIRED.includes(entry.scope)) result.push(Object.freeze({scope:entry.scope,...(targets!==undefined?{targetIds:Object.freeze(targets)}:{})}));
 }
 return Object.freeze(result);
}
export function validateFacebookGrant(value:unknown):FacebookGrant{
 if(!record(value)||Object.keys(value).length!==9||value.version!==1||value.provider!=='facebook'||!id(value.userId)||!ascii(value.userAccessToken,MAX_TOKEN)||!hasRequiredScopes('facebook',value.scopes)||!epoch(value.expiresAt)||!epoch(value.dataAccessExpiresAt)||!validMetaConfigurationIdentity(value.configurationIdentity,'facebook'))return fail('invalid_credential');
 return Object.freeze({version:1,provider:'facebook',userId:value.userId,userAccessToken:value.userAccessToken,scopes:Object.freeze([...REQUIRED]),expiresAt:value.expiresAt,dataAccessExpiresAt:value.dataAccessExpiresAt,granularScopes:granules(value.granularScopes,false),configurationIdentity:value.configurationIdentity});
}
export function validateFacebookPageCredential(value:unknown):FacebookPageCredential{
 if(!record(value)||Object.keys(value).length!==9||value.version!==1||value.provider!=='facebook'||!id(value.userId)||!id(value.pageId)||value.pageId===value.userId||!ascii(value.pageAccessToken,MAX_TOKEN)||!hasRequiredScopes('facebook',value.scopes)||!epoch(value.expiresAt)||!epoch(value.dataAccessExpiresAt)||!validMetaConfigurationIdentity(value.configurationIdentity,'facebook'))return fail('invalid_credential');
 return Object.freeze({version:1,provider:'facebook',userId:value.userId,pageId:value.pageId,pageAccessToken:value.pageAccessToken,scopes:Object.freeze([...REQUIRED]),expiresAt:value.expiresAt,dataAccessExpiresAt:value.dataAccessExpiresAt,configurationIdentity:value.configurationIdentity});
}
function configuration(config:Config):Config{
 try{
  const u=new URL(config.redirectUri);
  if(!id(config.clientId)||!ascii(config.clientSecret,512)||config.redirectUri.length>=512||u.href!==config.redirectUri||u.port||isIP(u.hostname.replace(/^\[|\]$/g,''))||!u.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(u.hostname))throw new Error();
  authorizationUrl('facebook',config.clientId,config.redirectUri,'0'.repeat(64));
  metaConfigurationIdentity('facebook',config.clientId,config.redirectUri);
  return Object.freeze({clientId:config.clientId,clientSecret:config.clientSecret,redirectUri:config.redirectUri});
 }catch{return fail('invalid_configuration');}
}
async function boundedJSON(response:Response):Promise<unknown>{
 const length=response.headers.get('content-length');
 if((length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_RESPONSE))||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||!response.body){await response.body?.cancel().catch(()=>{});return fail('outcome_unknown');}
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>MAX_RESPONSE)return fail('outcome_unknown');chunks.push(chunk.value);}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function deadline(value:unknown,now:number,cap?:number):number{
 if(value===0&&cap!==undefined)return cap;
 if(typeof value!=='number'||!Number.isSafeInteger(value)||!epoch(value*1000))return fail('outcome_unknown');
 const result=Math.min(value*1000,cap??Infinity);
 if(result<=now)return fail('reconnect_required');
 return result;
}
function allowed(pageId:string,grants:readonly GranularScope[]):boolean{
 return grants.every(scope=>scope.targetIds===undefined||scope.targetIds.includes(pageId));
}
/** Server-only. Provider URLs, codes and tokens never appear in returned errors. */
export class FacebookOAuthClient{
 readonly #config:Config;
 constructor(config:Config,private readonly send:Fetcher=fetch,private readonly now:()=>number=Date.now,private readonly timeoutMs=10_000){
  this.#config=configuration(config);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30_000)fail('invalid_configuration');
 }
 registeredRedirectUri(){return this.#config.redirectUri;}
 configurationIdentity(){return metaConfigurationIdentity('facebook',this.#config.clientId,this.#config.redirectUri);}
 authorization(state:string):URL{try{return authorizationUrl('facebook',this.#config.clientId,this.#config.redirectUri,state);}catch{return fail('invalid_callback');}}
 #time(){const value=this.now();if(!epoch(value))return fail('invalid_configuration');return value;}
 #proof(token:string){return createHmac('sha256',this.#config.clientSecret).update(token).digest('hex');}
 async #get(path:'/oauth/access_token'|'/debug_token'|`/${string}/accounts`|'/me',params:Record<string,string>):Promise<unknown>{
  // Path is constructed solely by the private methods; account path is a validated numeric ID.
  const url=BASE+path+'?'+new URLSearchParams(params).toString();
  try{
   const response=await this.send(url,{method:'GET',headers:{accept:'application/json','cache-control':'no-store'},redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(this.timeoutMs)});
   if(response.status>=500||response.status===429||response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});return fail('outcome_unknown');}
   const result=await boundedJSON(response);
   if(record(result)&&Object.hasOwn(result,'error')){
    if(record(result.error)&&result.error.code===190)return fail('reconnect_required');
    if(record(result.error)&&[10,200,2500].includes(Number(result.error.code)))return fail('missing_permissions');
    return fail('provider_rejected');
   }
   if(response.status!==200)return fail('outcome_unknown');
   return result;
  }catch(error){if(error instanceof FacebookOAuthError)throw error;return fail('outcome_unknown');}
 }
 async #debug(token:string){
  const appToken=this.#config.clientId+'|'+this.#config.clientSecret;
  const value=await this.#get('/debug_token',{input_token:token,access_token:appToken,appsecret_proof:this.#proof(appToken)});
  if(!record(value)||!record(value.data))return fail('outcome_unknown');
  const data=value.data;
  if(data.is_valid===false)return fail('reconnect_required');
  if(data.is_valid!==true||String(data.app_id)!==this.#config.clientId)return fail('invalid_credential');
  if(!Array.isArray(data.scopes)||data.scopes.length>128||!data.scopes.every(scope=>ascii(scope,128)))return fail('outcome_unknown');
  // pages_show_list is required for user discovery; Page tokens may not carry that user-level scope.
  return {data,scopes:data.scopes as string[],granularScopes:granules(data.granular_scopes??[],true)};
 }
 async #userGrant(token:string,cap?:FacebookGrant,tokenExpiry?:number):Promise<FacebookGrant>{
  const {data,scopes,granularScopes}=await this.#debug(token);
  if(data.type!=='USER'||!id(data.user_id)||data.profile_id!==undefined||(cap&&data.user_id!==cap.userId))return fail('invalid_credential');
  if(!REQUIRED.every(scope=>scopes.includes(scope)))return fail('missing_permissions');
  const now=this.#time(), expiresAt=deadline(data.expires_at,now,undefined), dataAccessExpiresAt=deadline(data.data_access_expires_at,now,undefined);
  const expiry=Math.min(expiresAt,cap?.expiresAt??Infinity,tokenExpiry??Infinity),dataExpiry=Math.min(dataAccessExpiresAt,cap?.dataAccessExpiresAt??Infinity);
  if(expiry<=now||dataExpiry<=now)return fail('reconnect_required');
  return validateFacebookGrant({version:1,provider:'facebook',userId:data.user_id,userAccessToken:token,expiresAt:expiry,dataAccessExpiresAt:dataExpiry,scopes:[...REQUIRED],granularScopes,configurationIdentity:this.configurationIdentity()});
 }
 async exchange(code:string):Promise<FacebookGrant>{
  if(!ascii(code,MAX_TOKEN))return fail('invalid_callback');
  const start=this.#time();
  const value=await this.#get('/oauth/access_token',{client_id:this.#config.clientId,client_secret:this.#config.clientSecret,redirect_uri:this.#config.redirectUri,code});
  if(!record(value)||!ascii(value.access_token,MAX_TOKEN)||typeof value.token_type!=='string'||value.token_type.toLowerCase()!=='bearer'||typeof value.expires_in!=='number'||!Number.isSafeInteger(value.expires_in)||value.expires_in<=0||value.expires_in>366*24*3600)return fail('outcome_unknown');
  return this.#userGrant(value.access_token,undefined,start+value.expires_in*1000);
 }
 /** Documented server-to-server conversion; never keeps the short grant if conversion is uncertain. */
 async exchangeLongLived(code:string):Promise<FacebookGrant>{
  const prior=await this.exchange(code),start=this.#time();if(prior.expiresAt<=start)return fail('reconnect_required');
  const result=await this.#get('/oauth/access_token',{grant_type:'fb_exchange_token',client_id:this.#config.clientId,client_secret:this.#config.clientSecret,fb_exchange_token:prior.userAccessToken});
  if(!record(result)||!ascii(result.access_token,MAX_TOKEN)||typeof result.token_type!=='string'||result.token_type.toLowerCase()!=='bearer'||typeof result.expires_in!=='number'||!Number.isSafeInteger(result.expires_in)||result.expires_in<=0||result.expires_in>60*24*3600)return fail('outcome_unknown');
  const fresh=await this.#userGrant(result.access_token,undefined,start+result.expires_in*1000);if(fresh.userId!==prior.userId)return fail('invalid_credential');
  // Keep the intersection of prior and new target restrictions; long lifetime is
  // independently proven by debug_token, never extended based on the short token.
  return this.#restrict(prior,{...fresh,dataAccessExpiresAt:Math.min(fresh.dataAccessExpiresAt,prior.dataAccessExpiresAt)});
 }
 async #fresh(previous:FacebookGrant):Promise<FacebookGrant>{
  const grant=validateFacebookGrant(previous),now=this.#time();
  if(grant.configurationIdentity!==this.configurationIdentity()||grant.expiresAt<=now||grant.dataAccessExpiresAt<=now)return fail('reconnect_required');
  const current=await this.#userGrant(grant.userAccessToken,grant);return this.#restrict(grant,current);
 }
 #restrict(grant:FacebookGrant,current:FacebookGrant){
  // Never expand authorization past the originally stored grant.
  const restrictions=[...grant.granularScopes,...current.granularScopes];
  const merged=REQUIRED.flatMap(scope=>{
   const items=restrictions.filter(g=>g.scope===scope&&g.targetIds!==undefined);
   return items.length?[{scope,targetIds:items[0].targetIds!.filter(target=>items.every(i=>i.targetIds!.includes(target)))}]:[];
  });
  return validateFacebookGrant({...current,granularScopes:merged});
 }
 async #pages(grant:FacebookGrant):Promise<readonly DiscoveredPage[]>{
  const pages:DiscoveredPage[]=[],seen=new Set<string>(),cursors=new Set<string>();let after:string|undefined;
  for(let request=0;request<MAX_PAGES;request++){
   const value=await this.#get(`/${grant.userId}/accounts`,{fields:'id,name,access_token,tasks',limit:String(PAGE_SIZE),access_token:grant.userAccessToken,appsecret_proof:this.#proof(grant.userAccessToken),...(after?{after}:{})});
   if(!record(value)||!Array.isArray(value.data)||value.data.length>PAGE_SIZE)return fail('outcome_unknown');
   for(const page of value.data){
    if(!record(page)||!id(page.id)||page.id===grant.userId||seen.has(page.id)||!label(page.name)||!Array.isArray(page.tasks)||page.tasks.length>64||!page.tasks.every(task=>ascii(task,128)))return fail('outcome_unknown');
    seen.add(page.id);
    if(!page.tasks.some(task=>task==='CREATE_CONTENT'||task==='PROFILE_PLUS_CREATE_CONTENT')||!allowed(page.id,grant.granularScopes))continue;
    if(!ascii(page.access_token,MAX_TOKEN))continue;
    pages.push({id:page.id,name:page.name,token:page.access_token});
   }
   if(value.paging===undefined)return pages;
   if(!record(value.paging))return fail('outcome_unknown');
   if(value.paging.next===undefined)return pages;
   // Provider next URL may include secrets/attacker URL. Never parse, follow, transmit or return it.
   if(typeof value.paging.next!=='string'||!record(value.paging.cursors)||!ascii(value.paging.cursors.after,2048)||cursors.has(value.paging.cursors.after))return fail('outcome_unknown');
   after=value.paging.cursors.after;cursors.add(after);
  }
  return fail('outcome_unknown');
 }
 async listPages(previous:FacebookGrant):Promise<readonly FacebookPageView[]>{
  return Object.freeze((await this.#pages(await this.#fresh(previous))).map(({id,name})=>Object.freeze({id,name})));
 }
 async selectPage(previous:FacebookGrant,selectedPageId:string):Promise<FacebookPageCredential>{
  if(!id(selectedPageId))return fail('page_unavailable');
  const grant=await this.#fresh(previous), pages=await this.#pages(grant), page=pages.find(v=>v.id===selectedPageId);
  if(!page)return fail('page_unavailable');
  const {data,scopes,granularScopes}=await this.#debug(page.token);
  if(data.profile_id!==page.id||(data.user_id!==undefined&&data.user_id!==grant.userId)||data.type==='USER')return fail('invalid_credential');
  if(!['pages_read_engagement','pages_manage_posts'].every(scope=>scopes.includes(scope))||!allowed(page.id,granularScopes))return fail('missing_permissions');
  const now=this.#time();
  const expiresAt=deadline(data.expires_at,now,grant.expiresAt),dataAccessExpiresAt=deadline(data.data_access_expires_at,now,grant.dataAccessExpiresAt);
  // The selected Page token must independently resolve to the chosen managed Page.
  const identity=await this.#get('/me',{fields:'id',access_token:page.token,appsecret_proof:this.#proof(page.token)});
  if(!record(identity)||identity.id!==page.id)return fail('invalid_credential');
  if(Math.min(expiresAt,dataAccessExpiresAt)<=this.#time())return fail('reconnect_required');
  return validateFacebookPageCredential({version:1,provider:'facebook',userId:grant.userId,pageId:page.id,pageAccessToken:page.token,scopes:[...REQUIRED],expiresAt,dataAccessExpiresAt,configurationIdentity:this.configurationIdentity()});
 }
}
/** Consume state atomically (tenant/session/provider/config/expiry bound) before code exchange. */
export async function completeFacebookCallback(query:string,consumeState:(state:string)=>Promise<boolean>,client:FacebookOAuthClient,lifetime:'short'|'long'='short'):Promise<{outcome:'denied'}|{outcome:'connected';grant:FacebookGrant}>{
 if(typeof query!=='string'||query.length>16_384)return fail('invalid_callback');
 try{decodeURIComponent(query.replace(/\+/g,' '));}catch{return fail('invalid_callback');}
 const params=new URLSearchParams(query),keys=[...params.keys()];
 if(new Set(keys).size!==keys.length||keys.some(key=>!['state','code','error','error_reason','error_description','error_code'].includes(key)))return fail('invalid_callback');
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!fingerprint(state)||(error!==null?(!ascii(error,128)||code!==null):(!ascii(code,MAX_TOKEN)||keys.some(key=>key.startsWith('error')))))return fail('invalid_callback');
 let consumed=false;try{consumed=await consumeState(state);}catch{return fail('state_invalid');}
 if(consumed!==true)return fail('state_invalid');
 if(error!==null)return {outcome:'denied'};
 return {outcome:'connected',grant:await (lifetime==='long'?client.exchangeLongLived(code!):client.exchange(code!))};
}
