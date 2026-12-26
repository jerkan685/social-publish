// Node-only same-origin gateway. No client-controlled upstream, redirects or header forwarding.
import {decodeQueue,decodeQueuePage,decodeQueueEvents} from './queue-contract.ts';
import {privateReceipt,mediaList,MAX_PRIVATE_BYTES} from './private-media.ts';
import {decodeIdentity} from './auth-contract.ts';
import {readFileSync,statSync} from 'node:fs';
import {isIP} from 'node:net';
import {decodeHistory,decodePublication,isDemoCursor,isDemoId} from './connected-contract.ts';
const MAX_BODY=32*1024, MAX_RESPONSE=256*1024;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(code:string,status:number)=>json({error:{code}},status);
function mvpOrigin(){
 if(!['connections','publish_trial'].includes(process.env.SOCIAL_MVP_MODE??''))return null;
 const raw=process.env.SOCIAL_MVP_ORIGIN??'',u=new URL(raw);
 if(u.protocol!=='https:'||u.origin!==raw||u.port||u.username||u.password||isIP(u.hostname)||!u.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(u.hostname))throw new Error('Invalid MVP origin');
 return raw;
}
const hostPattern=/^(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i;
export function trustedBrowser(request:Request):boolean{
 const host=request.headers.get('host')??'',m=hostPattern.exec(host);
 let secure:string|null;try{secure=mvpOrigin();}catch{return false;}
 if(secure?host!==new URL(secure).host:!m||(m[1]&&(Number(m[1])<1||Number(m[1])>65535)))return false;
 const forwarded=request.headers.get('x-forwarded-host');
 if(forwarded!==null&&forwarded.toLowerCase()!==host.toLowerCase())return false;
 const site=request.headers.get('sec-fetch-site'),origin=request.headers.get('origin');
 if(site!==null&&!['same-origin','none'].includes(site))return false;
 if(origin!==null&&origin!==(secure??'http://'+host))return false;
 if(['POST','PUT','DELETE'].includes(request.method)&&origin===null)return false;
 return true;
}
type Config={base:'http://127.0.0.1:3001'|'http://api:3001';key:string};
export function gatewayConfig(env:NodeJS.ProcessEnv):Config|null{
 const mode=env.SOCIAL_DEMO_GATEWAY_MODE;if(mode===undefined||mode==='off')return null;
 if(mode!=='local'&&mode!=='container')throw new Error('Invalid mode');
 const file=env.SOCIAL_DEMO_KEY_FILE;if(!file||!statSync(file).isFile()||statSync(file).size>128)throw new Error('Gateway key unavailable');
 const key=readFileSync(file,'utf8').trim();if(!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid gateway key');
 return {base:mode==='local'?'http://127.0.0.1:3001':'http://api:3001',key};
}
async function boundedText(body:ReadableStream<Uint8Array>|null,max:number){
 if(!body)throw new Error('Empty body');
 const reader=body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,result='';
 try{while(true){const {value,done}=await reader.read();if(done)return result+decoder.decode();size+=value.byteLength;if(size>max)throw new Error('Body too large');result+=decoder.decode(value,{stream:true});}}
 catch(e){void reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
}
async function fetchApi(config:Config,path:string,init:RequestInit={}){
 return fetch(config.base+path,{...init,headers:{'X-Social-Demo-Key':config.key,...init.headers},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
}
const cookieName=()=>mvpOrigin()?'__Host-sp-session':'socialpublish_demo_session';
const validToken=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function sessionCookie(request:Request):string|undefined{
 const COOKIE=cookieName();
 const matches=(request.headers.get('cookie')??'').split(';').map(part=>part.trim()).filter(part=>part.startsWith(COOKIE+'='));
 const value=matches.length===1?matches[0].slice(COOKIE.length+1):undefined;
 return validToken(value)?value:undefined;
}
function authEnabled(){const mode=process.env.SOCIAL_AUTH_MODE??'off';if(mode!=='off'&&mode!=='local')throw new Error('Invalid auth mode');return mode==='local';}
function accountSecurityEnabled(){
 const mode=process.env.SOCIAL_ACCOUNT_SECURITY_MODE??'off';
 if(mode==='off')return false;
 if(mode!=='verified'||!authEnabled())throw new Error('Invalid account security mode');
 return true;
}
function sessionHeaders(request:Request):Record<string,string>{
 if(!authEnabled())return {};
 const token=sessionCookie(request),workspace=request.headers.get('x-social-workspace-view');
 if(!token||!isDemoId(workspace))return {};
 return {'X-Social-Session':token,'X-Social-Workspace-View':workspace};
}
function authCookie(response:Response,token?:string){response.headers.append('Set-Cookie',cookieName()+'='+(token??'')+'; Path=/; HttpOnly; SameSite=Strict; '+(mvpOrigin()?'Secure; ':'')+'Max-Age='+(token?28800:0));return response;}
export async function auth(request:Request,action:'session'|'register'|'login'|'logout'){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  if(!authEnabled())return action==='session'&&!mvpOrigin()?json({mode:'off'}):fail('NOT_FOUND',404);
  if((mvpOrigin()||accountSecurityEnabled())&&action==='register')return fail('NOT_FOUND',404);
  const config=gatewayConfig(process.env);if(!config)return fail('AUTH_UNAVAILABLE',503);
  const token=sessionCookie(request),headers:Record<string,string>=token?{'X-Social-Session':token}:{};
  if(action==='session'){
   let securityView={};
   if(accountSecurityEnabled()){
    const security=await fetchApi(config,'/v1/demo/auth/config');
    if(!security.ok||JSON.parse(await boundedText(security.body,MAX_RESPONSE))?.accountSecurity!==true)return fail('AUTH_UNAVAILABLE',503);
    securityView={accountSecurity:true};
   }
   if(!token)return json({mode:'local',identity:null,...(mvpOrigin()?{realConnections:true}:{}),...securityView});
   const r=await fetchApi(config,'/v1/demo/auth/session',{headers});
   if(r.status===401)return json({mode:'local',identity:null,...(mvpOrigin()?{realConnections:true}:{}),...securityView});
   if(!r.ok)return fail('AUTH_UNAVAILABLE',503);
   return json({mode:'local',identity:decodeIdentity(JSON.parse(await boundedText(r.body,MAX_RESPONSE))),...(mvpOrigin()?{realConnections:true}:{}),...securityView});
  }
  if(action==='logout'){const workspace=request.headers.get('x-social-workspace-view');if(!token||!isDemoId(workspace))return fail('AUTH_REQUIRED',401);headers['X-Social-Workspace-View']=workspace;}
  const type=request.headers.get('content-type')??'',encoding=request.headers.get('content-encoding');
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)||(encoding!==null&&encoding.toLowerCase()!=='identity'))return fail('UNSUPPORTED_MEDIA_TYPE',415);
  let body:string;try{body=await boundedText(request.body,4096);}catch{return fail('PAYLOAD_TOO_LARGE',413);}
  try{JSON.parse(body);}catch{return fail('AUTH_INVALID',400);}
  const r=await fetchApi(config,action==='login'?'/v1/demo/auth/login':action==='register'?'/v1/demo/auth/register':'/v1/demo/auth/logout',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:action==='logout'?'{}':body});
  const raw=JSON.parse(await boundedText(r.body,MAX_RESPONSE));
  if(!r.ok){const status=r.status,code=raw?.error?.code;
   if((status===400&&code==='AUTH_INVALID')||(status===401&&code==='AUTH_REQUIRED')||(status===409&&(code==='AUTH_EXISTS'||code==='SESSION_CHANGED'))||(status===429&&code==='AUTH_LIMIT'))return fail(code,status);
   return fail('AUTH_UNAVAILABLE',503);
  }
  if(action==='logout'){if(raw?.ok!==true)return fail('AUTH_UNAVAILABLE',503);return authCookie(json({ok:true}));}
  if(!validToken(raw?.token)||typeof raw.expiresAt!=='string'||!Number.isFinite(Date.parse(raw.expiresAt)))return fail('AUTH_UNAVAILABLE',503);
  return authCookie(json({mode:'local',identity:decodeIdentity(raw.identity)},action==='register'?201:200),raw.token);
 }catch{return fail('AUTH_UNAVAILABLE',503);}
}
const accountActions=['account-register','verification-request','password-request','verify-email','reset-password'] as const;
export function accountActionKind(value:unknown):value is typeof accountActions[number]{return typeof value==='string'&&accountActions.includes(value as typeof accountActions[number]);}
export async function accountAction(request:Request,action:unknown){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  if(!accountSecurityEnabled()||!accountActionKind(action)||(action==='account-register'&&mvpOrigin()))return fail('NOT_FOUND',404);
  const config=gatewayConfig(process.env);if(!config)return fail('AUTH_UNAVAILABLE',503);
  if(request.method!=='POST'||new URL(request.url).search)return fail('AUTH_INVALID',400);
  const type=request.headers.get('content-type')??'',encoding=request.headers.get('content-encoding');
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)||(encoding!==null&&encoding.toLowerCase()!=='identity'))return fail('UNSUPPORTED_MEDIA_TYPE',415);
  const declared=request.headers.get('content-length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>4096))return fail('PAYLOAD_TOO_LARGE',413);
  let body:string;try{body=await boundedText(request.body,4096);}catch{return fail('PAYLOAD_TOO_LARGE',413);}
  try{JSON.parse(body);}catch{return fail('AUTH_INVALID',400);}
  const response=await fetchApi(config,'/v1/demo/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body});
  const raw=JSON.parse(await boundedText(response.body,MAX_RESPONSE));
  if(!response.ok){
   const code=raw?.error?.code;
   if((response.status===400&&code==='AUTH_INVALID')||(response.status===429&&code==='AUTH_LIMIT'))return fail(code,response.status);
   return fail('AUTH_UNAVAILABLE',503);
  }
  if(raw?.ok!==true)return fail('AUTH_UNAVAILABLE',503);
  const status=action.endsWith('request')||action==='account-register'?202:200;
  const result=json({ok:true},status);
  // Reset revokes the target account's sessions at the DB. Drop the browser's
  // current cookie too, so a subsequent login always begins with a new token.
  return action==='reset-password'?authCookie(result):result;
 }catch{return fail('AUTH_UNAVAILABLE',503);}
}
const knownErrors:Record<number,string[]>={
 400:['INVALID_REQUEST','CONSENT_EXPIRED','MEDIA_INVALID','QUEUE_INVALID'],401:['AUTH_REQUIRED'],403:['FORBIDDEN_HOST'],404:['NOT_FOUND','MEDIA_NOT_FOUND','QUEUE_NOT_FOUND'],409:['IDEMPOTENCY_CONFLICT','SESSION_CHANGED','MEDIA_MISMATCH','MEDIA_BUSY','QUEUE_UNSAFE_RETRY','QUEUE_ASSET_BUSY','QUEUE_REQUIRED'],413:['PAYLOAD_TOO_LARGE','MEDIA_TOO_LARGE'],415:['UNSUPPORTED_MEDIA_TYPE'],422:['MEDIA_REJECTED'],507:['MEDIA_LIMIT'],503:['CAPACITY_EXCEEDED','STORE_UNAVAILABLE','AUTH_UNAVAILABLE','MEDIA_UNAVAILABLE','QUEUE_UNAVAILABLE']
};
async function upstreamResponse(response:Response,kind:'publication'|'history'){
 if(!response.headers.get('content-type')?.startsWith('application/json'))throw new Error('Invalid API type');
 const raw=JSON.parse(await boundedText(response.body,MAX_RESPONSE));
 if(!response.ok){const code=raw?.error?.code;if(typeof code==='string'&&knownErrors[response.status]?.includes(code))return fail(code,response.status);throw new Error('Invalid API error');}
 return json(kind==='history'?decodeHistory(raw):decodePublication(raw));
}
export async function connection(request:Request){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  const config=gatewayConfig(process.env);if(!config){if(authEnabled())return fail('AUTH_UNAVAILABLE',503);return json({mode:'local_simulation',connected:false});}
  const response=await fetchApi(config,'/v1/health');
  const raw=JSON.parse(await boundedText(response.body,MAX_RESPONSE));
  if(!response.ok||raw?.status!=='ok'||raw.mode!=='simulation'||raw.integrationsEnabled!==false)throw new Error('Unavailable');
  // Health alone intentionally permits local probes. Verify actual authenticated access.
  const headers=sessionHeaders(request);if(authEnabled()&&!headers['X-Social-Session'])return fail('AUTH_REQUIRED',401);
  const check=await fetchApi(config,'/v1/demo/publications?limit=1',{headers});
  if(check.status===401)return fail('AUTH_REQUIRED',401);if(check.status===409)return fail('SESSION_CHANGED',409);if(!check.ok)throw new Error('Unauthorized');decodeHistory(JSON.parse(await boundedText(check.body,MAX_RESPONSE)));
  const mediaMode=process.env.SOCIAL_MEDIA_MODE??'off';if(!['off','local'].includes(mediaMode)||(mediaMode==='local')!==(raw.mediaMode==='private_local')||(mediaMode==='local'&&!authEnabled()))throw new Error('Media configuration mismatch');
  const queueMode=process.env.SOCIAL_QUEUE_MODE??'off';if(!['off','local'].includes(queueMode)||(queueMode==='local')!==(raw.queueMode==='durable_local')||(queueMode==='local'&&mediaMode!=='local'))throw new Error('Queue configuration mismatch');
  if(queueMode==='local'&&!mvpOrigin()){const queued=await fetchApi(config,'/v1/demo/queue/publications?limit=1',{headers});if(!queued.ok)throw new Error('Queue unavailable');decodeQueuePage(JSON.parse(await boundedText(queued.body,MAX_RESPONSE)));}
  return json({mode:'connected_demo',connected:true,...(mediaMode==='local'?{mediaMode:'private_local'}:{}),...(queueMode==='local'?{queueMode:'durable_local'}:{})});
 }catch{return json({mode:'connected_demo',connected:false},503);}
}
export async function publications(request:Request,id?:string){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  const config=gatewayConfig(process.env);if(!config)return fail('CONNECTED_DEMO_DISABLED',404);
  const headers=sessionHeaders(request);if(authEnabled()&&!headers['X-Social-Session'])return fail('AUTH_REQUIRED',401);
  if(request.method==='GET'){
   const query=new URL(request.url).searchParams;
   if(id!==undefined){
    if(!isDemoId(id)||query.size)return fail('INVALID_REQUEST',400);
    return await upstreamResponse(await fetchApi(config,'/v1/demo/publications/'+id,{headers}),'publication');
   }
   if([...query.keys()].some(k=>k!=='limit'&&k!=='cursor')||query.getAll('limit').length>1||query.getAll('cursor').length>1)return fail('INVALID_REQUEST',400);
   const limit=query.get('limit')??'20',cursor=query.get('cursor');
   if(!/^([1-9]|[1-4][0-9]|50)$/.test(limit)||(cursor!==null&&!isDemoCursor(cursor)))return fail('INVALID_REQUEST',400);
   const params=new URLSearchParams({limit});if(cursor!==null)params.set('cursor',cursor);
   return await upstreamResponse(await fetchApi(config,'/v1/demo/publications?'+params,{headers}),'history');
  }
  if(request.method!=='POST'||id!==undefined||new URL(request.url).search)return fail('INVALID_REQUEST',400);
  const type=request.headers.get('content-type')??'',encoding=request.headers.get('content-encoding');
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)||(encoding!==null&&encoding.toLowerCase()!=='identity'))return fail('UNSUPPORTED_MEDIA_TYPE',415);
  const key=request.headers.get('idempotency-key')??'';
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key))return fail('INVALID_REQUEST',400);
  const declaredLength=request.headers.get('content-length');
  if(declaredLength!==null&&(!/^\d+$/.test(declaredLength)||Number(declaredLength)>MAX_BODY))return fail('PAYLOAD_TOO_LARGE',413);
  let body:string;try{body=await boundedText(request.body,MAX_BODY);}catch{return fail('PAYLOAD_TOO_LARGE',413);}
  try{JSON.parse(body);}catch{return fail('INVALID_REQUEST',400);}
  return await upstreamResponse(await fetchApi(config,'/v1/demo/publications',{method:'POST',headers:{...headers,'Content-Type':'application/json','Idempotency-Key':key},body}),'publication');
 }catch{return fail('GATEWAY_UNAVAILABLE',503);}
}

/** Opt-in sandbox: fixed internal operations only; never redirects to social providers. */
export async function oauthRequest(request:Request,provider?:string,action?:string){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  const mode=process.env.SOCIAL_OAUTH_MODE??'off';
  if(mode==='off')return provider===undefined?json({mode:'off'}):fail('NOT_FOUND',404);
  if(mode!=='sandbox'||!authEnabled())return fail('OAUTH_UNAVAILABLE',503);
  const config=gatewayConfig(process.env),headers=sessionHeaders(request);if(!config)return fail('OAUTH_UNAVAILABLE',503);if(!headers['X-Social-Session'])return fail('AUTH_REQUIRED',401);
  const {validPlatform,decodeConnections,decodeFlow,decodeOutcome}=await import('./oauth-contract.ts');
  let path:string,init:RequestInit={headers};
  if(provider===undefined&&action===undefined&&request.method==='GET'){
   if(new URL(request.url).search)return fail('OAUTH_INVALID',400);
   path='/v1/demo/oauth/connections';
  }else{
   if(request.method!=='POST'||!validPlatform(provider)||!['begin','finish','disconnect'].includes(action??'')||new URL(request.url).search)return fail('OAUTH_INVALID',400);
   const type=request.headers.get('content-type')??'',encoding=request.headers.get('content-encoding');
   if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)||(encoding&&encoding.toLowerCase()!=='identity'))return fail('UNSUPPORTED_MEDIA_TYPE',415);
   let body:string;try{body=await boundedText(request.body,4096);}catch{return fail('PAYLOAD_TOO_LARGE',413);}
   try{const parsed=JSON.parse(body);if(action!=='finish'&&(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length))return fail('OAUTH_INVALID',400);}catch{return fail('OAUTH_INVALID',400);}
   path='/v1/demo/oauth/'+provider+'/'+action;init={method:'POST',headers:{...headers,'Content-Type':'application/json'},body};
  }
  const response=await fetchApi(config,path,init),raw=JSON.parse(await boundedText(response.body,MAX_RESPONSE));
  if(!response.ok){const code=raw?.error?.code;
   if((response.status===400&&code==='OAUTH_INVALID')||(response.status===401&&code==='AUTH_REQUIRED')||(response.status===409&&['OAUTH_STATE_INVALID','SESSION_CHANGED'].includes(code)))return fail(code,response.status);
   return fail('OAUTH_UNAVAILABLE',503);
  }
  if(provider===undefined)return json({mode:'sandbox',simulation:true,connections:decodeConnections(raw)});
  if(!validPlatform(provider))return fail('OAUTH_INVALID',400);
  return json(action==='begin'?decodeFlow(raw,provider):decodeOutcome(raw,provider,action==='disconnect'?'disconnect':'finish'));
 }catch{return fail('OAUTH_UNAVAILABLE',503);}
}

/** Stream only a narrowly allowed private upload; never buffer video bytes in Next. */
export async function mediaRequest(request:Request,id?:string){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  const mode=process.env.SOCIAL_MEDIA_MODE??'off';if(mode==='off')return fail('NOT_FOUND',404);
  if(mode!=='local'||!authEnabled())return fail('MEDIA_UNAVAILABLE',503);
  const config=gatewayConfig(process.env),headers=sessionHeaders(request);
  if(!config)return fail('MEDIA_UNAVAILABLE',503);if(!headers['X-Social-Session'])return fail('AUTH_REQUIRED',401);
  if(new URL(request.url).search||(id!==undefined&&!isDemoId(id)))return fail('MEDIA_INVALID',400);
  const path='/v1/demo/media'+(id?'/'+id:'');let response:Response;
  if(request.method==='GET'){response=await fetchApi(config,path,{headers});}
  else if(request.method==='DELETE'&&id){response=await fetchApi(config,path,{method:'DELETE',headers});}
  else if(request.method==='PUT'&&id){
   const type=request.headers.get('content-type'),encoding=request.headers.get('content-encoding'),sizeRaw=request.headers.get('x-social-media-size'),sha=request.headers.get('x-social-media-sha256'),length=request.headers.get('content-length');
   if(type!=='application/octet-stream'||(encoding&&encoding!=='identity')||!sizeRaw||!/^\d{1,9}$/.test(sizeRaw)||Number(sizeRaw)<1||!sha||!/^[a-f0-9]{64}$/.test(sha)||!request.body)return fail('MEDIA_INVALID',400);
   const size=Number(sizeRaw);if(size>MAX_PRIVATE_BYTES)return fail('MEDIA_TOO_LARGE',413);
   if(length!==null&&(!/^\d+$/.test(length)||Number(length)!==size))return fail('MEDIA_MISMATCH',409);
   let count=0;const stream=request.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){count+=chunk.byteLength;if(count>size)throw new Error('Upload exceeds declared size');controller.enqueue(chunk);},flush(){if(count!==size)throw new Error('Incomplete upload');}}));
   const options:RequestInit&{duplex:'half'}={method:'PUT',headers:{...headers,'X-Social-Demo-Key':config.key,'Content-Type':'application/octet-stream','X-Social-Media-Size':sizeRaw,'X-Social-Media-Sha256':sha},body:stream,duplex:'half',cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(90000)])};
   response=await fetch(config.base+path,options);
  }else return fail('MEDIA_INVALID',400);
  const raw=JSON.parse(await boundedText(response.body,MAX_RESPONSE));
  if(!response.ok){const code=raw?.error?.code;if(typeof code==='string'&&knownErrors[response.status]?.includes(code))return fail(code,response.status);return fail('MEDIA_UNAVAILABLE',503);}
  if(request.method==='DELETE')return raw?.ok===true?json({ok:true}):fail('MEDIA_UNAVAILABLE',503);
  if(id){const receipt=privateReceipt(raw);if(receipt.id!==id)throw new Error('Mismatched asset');return json(receipt);}
  return json({mediaMode:'private_local',items:mediaList(raw)});
 }catch{return fail('MEDIA_UNAVAILABLE',503);}
}

export async function queueRequest(request:Request,id?:string,platform?:string,events=false){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  const mode=process.env.SOCIAL_QUEUE_MODE??'off';if(mode==='off')return fail('NOT_FOUND',404);if(mode!=='local'||!authEnabled()||process.env.SOCIAL_MEDIA_MODE!=='local')return fail('QUEUE_UNAVAILABLE',503);
  const config=gatewayConfig(process.env),headers=sessionHeaders(request);if(!config)return fail('QUEUE_UNAVAILABLE',503);if(!headers['X-Social-Session'])return fail('AUTH_REQUIRED',401);
  if((id!==undefined&&!isDemoId(id))||(platform!==undefined&&(!id||!['instagram','facebook','tiktok','threads','youtube','bilibili'].includes(platform))))return fail('QUEUE_INVALID',400);
  let path='/v1/demo/queue/publications'+(id?'/'+id:''),init:RequestInit={headers},kind:'list'|'detail'|'retry'|'events'='detail';
  const query=new URL(request.url).searchParams;
  if(request.method==='GET'&&platform===undefined){if(id){if(query.size)return fail('QUEUE_INVALID',400);if(events){path+='/events';kind='events';}}else{
   if([...query.keys()].some(k=>k!=='limit'&&k!=='cursor')||query.getAll('limit').length>1||query.getAll('cursor').length>1)return fail('QUEUE_INVALID',400);
   const limit=query.get('limit')??'20',cursor=query.get('cursor');if(!/^([1-9]|[1-4][0-9]|50)$/.test(limit)||(cursor!==null&&!isDemoCursor(cursor)))return fail('QUEUE_INVALID',400);
   const params=new URLSearchParams({limit});if(cursor)params.set('cursor',cursor);path+='?'+params;kind='list';
  }}else if(request.method==='POST'&&!query.size){
   const type=request.headers.get('content-type')??'',encoding=request.headers.get('content-encoding');if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)||(encoding&&encoding.toLowerCase()!=='identity'))return fail('UNSUPPORTED_MEDIA_TYPE',415);
   if(id&&platform){path+='/targets/'+platform+'/retry';kind='retry';let body:string;try{body=await boundedText(request.body,1024);const parsed=JSON.parse(body);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length)return fail('QUEUE_INVALID',400);}catch{return fail('QUEUE_INVALID',400);}init={method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'};}
   else if(id===undefined&&platform===undefined){const key=request.headers.get('idempotency-key')??'';if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key))return fail('QUEUE_INVALID',400);let body:string;try{body=await boundedText(request.body,MAX_BODY);}catch{return fail('PAYLOAD_TOO_LARGE',413);}try{JSON.parse(body);}catch{return fail('QUEUE_INVALID',400);}init={method:'POST',headers:{...headers,'Content-Type':'application/json','Idempotency-Key':key},body};}
   else return fail('QUEUE_INVALID',400);
  }else return fail('QUEUE_INVALID',400);
  const r=await fetchApi(config,path,init),raw=JSON.parse(await boundedText(r.body,MAX_RESPONSE));
  if(!r.ok){const code=raw?.error?.code;if(typeof code==='string'&&knownErrors[r.status]?.includes(code))return fail(code,r.status);return fail('QUEUE_UNAVAILABLE',503);}
  if(kind==='retry')return raw?.ok===true?json({ok:true}):fail('QUEUE_UNAVAILABLE',503);
  if(kind==='list')return json({simulation:true,queue:true,...decodeQueuePage(raw)});
  if(kind==='events')return json({simulation:true,queue:true,events:decodeQueueEvents(raw)});
  const view=decodeQueue(raw);if(id&&view.id!==id)throw new Error('Mismatched queue id');return json(view,request.method==='POST'?202:200);
 }catch{return fail('QUEUE_UNAVAILABLE',503);}
}
