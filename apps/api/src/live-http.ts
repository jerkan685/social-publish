import type {IncomingMessage,ServerResponse} from 'node:http';
import {AuthError,validToken,type PostgresAuthStore} from './auth-store.ts';
import type {Quota} from './ingress-rate-limit.ts';
import {LiveQueueError,type LiveQueueStore} from './live-queue-store.ts';
import type {MetaOAuthStore} from './meta-oauth-store.ts';import type {TikTokOAuthStore} from './tiktok-oauth-store.ts';import type {YouTubeOAuthStore} from './youtube-oauth-store.ts';import type {BilibiliOAuthStore} from './bilibili-oauth-store.ts';import type {LocalMediaStore} from './media-store.ts';
const header=(r:IncomingMessage,n:string)=>r.headersDistinct[n]?.length===1?r.headersDistinct[n][0]:undefined;
function sid(req:IncomingMessage){const raw=header(req,'cookie');if(!raw||raw.length>4096)return null;const matches=raw.split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-sp-session='));const token=matches.length===1?matches[0].slice('__Host-sp-session='.length):null;return validToken(token)?token:null;}
const json=(res:ServerResponse,status:number,body:unknown)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'});res.end(JSON.stringify(body));};
async function body(req:IncomingMessage){if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(header(req,'content-type')??'')||req.headersDistinct['content-encoding'])throw new LiveQueueError('LIVE_INVALID');const chunks:Buffer[]=[];let n=0;for await(const value of req){const bytes=Buffer.from(value);n+=bytes.length;if(n>32*1024)throw new LiveQueueError('LIVE_INVALID');chunks.push(bytes);}try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new LiveQueueError('LIVE_INVALID');}}
export type LiveHttpDependencies={auth:Pick<PostgresAuthStore,'session'>;queue:LiveQueueStore;media:LocalMediaStore;meta:MetaOAuthStore;tiktok:TikTokOAuthStore;youtube?:YouTubeOAuthStore;bilibili?:BilibiliOAuthStore;quota?:Quota};
/** Must be mounted only behind the direct TLS origin gate. All writes require
 * active secure session, exact workspace-view header, Origin and Fetch Metadata. */
export function createLiveHttp(origin:string,{auth,queue,media,meta,tiktok,youtube,bilibili,quota}:LiveHttpDependencies){
 return async(req:IncomingMessage,res:ServerResponse)=>{
  const path=req.url??'',method=req.method,match=/^\/api\/live\/jobs\/([a-f0-9-]{36})$/i.exec(path),read=method==='GET',byKey=/^\/api\/live\/requests\/([A-Za-z0-9_-]{1,100})$/.exec(path);
  if(!((path==='/api/live/connections'||path==='/api/live/jobs'||match||byKey)&&read||path==='/api/live/jobs'&&method==='POST'))return json(res,404,{error:{code:'NOT_FOUND'}});
  if(header(req,'sec-fetch-site')!=='same-origin'||req.headersDistinct.origin&&!header(req,'origin')||header(req,'origin')!==undefined&&header(req,'origin')!==origin||!read&&header(req,'origin')!==origin)return json(res,403,{error:{code:'ORIGIN_REQUIRED'}});
  try{
   const token=sid(req);if(!token)throw new AuthError('AUTH_REQUIRED');const who=await auth.session(token);
   if(header(req,'x-social-workspace-view')!==who.workspaceId)return json(res,409,{error:{code:'SESSION_CHANGED'}});
   if(path==='/api/live/connections'){const checks=[meta.deliveryView(who,token,'instagram'),meta.deliveryView(who,token,'facebook'),meta.deliveryView(who,token,'threads'),tiktok.deliveryView(who,token),...(youtube?[youtube.deliveryView(who,token)]:[]),...(bilibili?[bilibili.deliveryView(who,token)]:[])];const result=await Promise.allSettled(checks);return json(res,200,{simulation:false,connections:result.filter(v=>v.status==='fulfilled').map(v=>v.value)});}
   if(path==='/api/live/jobs'&&read)return json(res,200,{simulation:false,items:await queue.list(who)});
   if(byKey)return json(res,200,await queue.byKey(who,byKey[1]));
   if(match)return json(res,200,await queue.get(who,match[1]));
   const key=header(req,'idempotency-key');if(!key)throw new LiveQueueError('LIVE_INVALID');
   if(quota){
    try{const result=await quota.admit('workspace_publish',who.workspaceId);
     if(!result.allowed){res.setHeader('Retry-After',String(result.retryAfter));return json(res,429,{error:{code:'RATE_LIMITED'}});}
    }catch{return json(res,503,{error:{code:'RATE_LIMIT_UNAVAILABLE'}});}
   }
   const raw=await body(req);return json(res,202,await queue.create(who,key,raw,media));
  }catch(e){if(e instanceof AuthError)return json(res,401,{error:{code:'AUTH_REQUIRED'}});if(e instanceof LiveQueueError)return json(res,e.code==='LIVE_INVALID'?400:e.code==='LIVE_NOT_FOUND'?404:e.code==='LIVE_CONFLICT'||e.code==='LIVE_CONNECTION_CHANGED'?409:503,{error:{code:e.code}});return json(res,503,{error:{code:'LIVE_UNAVAILABLE'}});}
 };
}
