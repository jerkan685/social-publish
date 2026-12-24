// Node-only same-origin gateway. No client-controlled upstream, redirects or header forwarding.
import {decodeIdentity} from './auth-contract.ts';
import {readFileSync,statSync} from 'node:fs';
import {decodeHistory,decodePublication,isDemoCursor,isDemoId} from './connected-contract.ts';
const MAX_BODY=32*1024, MAX_RESPONSE=256*1024;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(code:string,status:number)=>json({error:{code}},status);
const hostPattern=/^(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i;
export function trustedBrowser(request:Request):boolean{
 const host=request.headers.get('host')??'',m=hostPattern.exec(host);
 if(!m||(m[1]&&(Number(m[1])<1||Number(m[1])>65535)))return false;
 const forwarded=request.headers.get('x-forwarded-host');
 if(forwarded!==null&&forwarded.toLowerCase()!==host.toLowerCase())return false;
 const site=request.headers.get('sec-fetch-site'),origin=request.headers.get('origin');
 if(site!==null&&!['same-origin','none'].includes(site))return false;
 if(origin!==null&&origin!=='http://'+host)return false;
 if(request.method==='POST'&&origin===null)return false;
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
const COOKIE='socialpublish_demo_session';
const validToken=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function sessionCookie(request:Request):string|undefined{
 const matches=(request.headers.get('cookie')??'').split(';').map(part=>part.trim()).filter(part=>part.startsWith(COOKIE+'='));
 const value=matches.length===1?matches[0].slice(COOKIE.length+1):undefined;
 return validToken(value)?value:undefined;
}
function authEnabled(){const mode=process.env.SOCIAL_AUTH_MODE??'off';if(mode!=='off'&&mode!=='local')throw new Error('Invalid auth mode');return mode==='local';}
function sessionHeaders(request:Request):Record<string,string>{
 if(!authEnabled())return {};
 const token=sessionCookie(request),workspace=request.headers.get('x-social-workspace-view');
 if(!token||!isDemoId(workspace))return {};
 return {'X-Social-Session':token,'X-Social-Workspace-View':workspace};
}
function authCookie(response:Response,token?:string){response.headers.append('Set-Cookie',COOKIE+'='+(token??'')+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(token?28800:0));return response;}
export async function auth(request:Request,action:'session'|'register'|'login'|'logout'){
 if(!trustedBrowser(request))return fail('FORBIDDEN_HOST',403);
 try{
  if(!authEnabled())return action==='session'?json({mode:'off'}):fail('NOT_FOUND',404);
  const config=gatewayConfig(process.env);if(!config)return fail('AUTH_UNAVAILABLE',503);
  const token=sessionCookie(request),headers:Record<string,string>=token?{'X-Social-Session':token}:{};
  if(action==='session'){
   if(!token)return json({mode:'local',identity:null});
   const r=await fetchApi(config,'/v1/demo/auth/session',{headers});
   if(r.status===401)return json({mode:'local',identity:null});
   if(!r.ok)return fail('AUTH_UNAVAILABLE',503);
   return json({mode:'local',identity:decodeIdentity(JSON.parse(await boundedText(r.body,MAX_RESPONSE)))});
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
const knownErrors:Record<number,string[]>={
 400:['INVALID_REQUEST','CONSENT_EXPIRED'],401:['AUTH_REQUIRED'],403:['FORBIDDEN_HOST'],404:['NOT_FOUND'],409:['IDEMPOTENCY_CONFLICT','SESSION_CHANGED'],413:['PAYLOAD_TOO_LARGE'],415:['UNSUPPORTED_MEDIA_TYPE'],503:['CAPACITY_EXCEEDED','STORE_UNAVAILABLE','AUTH_UNAVAILABLE']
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
  return json({mode:'connected_demo',connected:true});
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
