import {createServer,type ServerOptions} from 'node:https';
import {request as httpRequest,type IncomingMessage,type ServerResponse} from 'node:http';
import {isIP} from 'node:net';
import {TLSSocket} from 'node:tls';
import {createTikTokHttpsHandler} from './tiktok-https.ts';
import {createMetaHttpsHandler} from './meta-https.ts';
import {createYouTubeHttpsHandler} from './youtube-https.ts';
import {createBilibiliHttpsHandler} from './bilibili-https.ts';
import type {PostgresAuthStore} from './auth-store.ts';
import type {MetaOAuthStore,MetaProvider} from './meta-oauth-store.ts';
import type {TikTokOAuthStore} from './tiktok-oauth-store.ts';
import type {YouTubeOAuthStore} from './youtube-oauth-store.ts';
import type {BilibiliOAuthStore} from './bilibili-oauth-store.ts';
import {ingressCategory,type Quota} from './ingress-rate-limit.ts';

export function mvpOrigin(value:string){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.origin!==value||u.port||u.username||u.password||isIP(u.hostname)||!u.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(u.hostname))throw new Error('Invalid MVP origin');
 return u.origin;
}
type LiveHandlers={api:(req:IncomingMessage,res:ServerResponse)=>Promise<unknown>;grant:(req:IncomingMessage,res:ServerResponse)=>Promise<unknown>};
type OAuth={meta?:MetaOAuthStore;enabled:readonly MetaProvider[];tiktok?:TikTokOAuthStore;youtube?:YouTubeOAuthStore;bilibili?:BilibiliOAuthStore};
const reject=(res:ServerResponse,status:number,code:string)=>{if(res.headersSent){res.destroy();return;}res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:{code}}));};
const requestHeaders=['accept','accept-language','accept-encoding','content-type','content-length','cookie','origin','sec-fetch-site','sec-fetch-mode','sec-fetch-dest','sec-fetch-user','x-social-workspace-view','x-social-media-size','x-social-media-sha256','idempotency-key','range','if-none-match','if-modified-since'] as const;
const responseHeaders=['content-type','content-length','content-encoding','cache-control','vary','etag','last-modified','accept-ranges','content-range','set-cookie','x-content-type-options','x-frame-options','referrer-policy','permissions-policy','x-dns-prefetch-control','content-security-policy'] as const;
/** TLS terminates here, not at an arbitrary caller-supplied forwarded header.
 * The Next server is a fixed private loopback destination; OAuth receives the
 * original TLS request and never traverses the HTTP proxy. */
export function createMvpHttpsServer(tls:ServerOptions,originValue:string,auth:Pick<PostgresAuthStore,'session'>,oauth:OAuth,webPort=3000,live?:LiveHandlers,quota?:Quota){
 const origin=mvpOrigin(originValue),host=new URL(origin).host;
 if(!Number.isInteger(webPort)||webPort<1024||webPort>65535)throw new Error('Invalid private web port');
 if(oauth.enabled.length>0&&!oauth.meta||oauth.meta&&!oauth.enabled.length)throw new Error('Invalid Meta configuration');
 for(const p of oauth.enabled)if(oauth.meta!.registeredRedirectUri(p)!==origin+'/oauth/callback/'+p)throw new Error('Mismatched Meta callback');
 if(oauth.tiktok&&oauth.tiktok.registeredRedirectUri()!==origin+'/oauth/callback/tiktok')throw new Error('Mismatched TikTok callback');
 if(oauth.youtube&&oauth.youtube.registeredRedirectUri()!==origin+'/oauth/callback/youtube')throw new Error('Mismatched YouTube callback');
 if(oauth.bilibili&&oauth.bilibili.registeredRedirectUri()!==origin+'/oauth/callback/bilibili')throw new Error('Mismatched Bilibili callback');
 const meta=oauth.meta?createMetaHttpsHandler(auth,oauth.meta,oauth.enabled):null,tiktok=oauth.tiktok?createTikTokHttpsHandler(auth,oauth.tiktok):null,youtube=oauth.youtube?createYouTubeHttpsHandler(auth,oauth.youtube):null,bilibili=oauth.bilibili?createBilibiliHttpsHandler(auth,oauth.bilibili):null;
 return createServer({...tls,minVersion:'TLSv1.2',maxHeaderSize:32*1024,requestTimeout:120_000,headersTimeout:10_000,keepAliveTimeout:5_000},async(req,res)=>{
  res.setHeader('Strict-Transport-Security','max-age=31536000');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  const target=req.url??'',path=target.split('?')[0];
  if(!(req.socket instanceof TLSSocket)||!req.socket.encrypted||req.headersDistinct.host?.length!==1||req.headers.host!==host||Object.keys(req.headersDistinct).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')))return reject(res,403,'HTTPS_ORIGIN_REQUIRED');
  if(!path.startsWith('/')||path.startsWith('//')||/[\\%]/.test(path)||path.split('/').some(p=>p==='.'||p==='..'))return reject(res,400,'INVALID_PATH');
  if(target.length>8192)return reject(res,414,'INVALID_PATH');
  // Never trust forwarded IP/host or caller-provided session labels for quotas.
  // Reject before streaming bodies or invoking a provider handler.
  const category=ingressCategory(path,req.method??'');
  if(quota&&category){
   try{const result=await quota.admit(category,req.socket.remoteAddress);
    if(!result.allowed){res.setHeader('Retry-After',String(result.retryAfter));return reject(res,429,'RATE_LIMITED');}
   }catch{return reject(res,503,'RATE_LIMIT_UNAVAILABLE');}
   if(req.destroyed||res.destroyed)return;
  }
  if(path==='/oauth/config'){
   if(req.method!=='GET'||target!==path||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))return reject(res,403,'ORIGIN_REQUIRED');
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({mode:'live_connections',providers:[...oauth.enabled,...(tiktok?['tiktok']:[]),...(youtube?['youtube']:[]),...(bilibili?['bilibili']:[])],publicationEnabled:!!live}));return;
  }
  if(path.startsWith('/api/live/')){if(!live)return reject(res,404,'NOT_FOUND');return void live.api(req,res);}
  if(path.startsWith('/provider-media/')){if(!live)return reject(res,404,'NOT_FOUND');return void live.grant(req,res);}
  if(path.startsWith('/oauth/')){
   const provider=/^\/oauth\/(?:callback\/)?(instagram|facebook|tiktok|threads|youtube|bilibili)(?:\/|$)/.exec(path)?.[1];
   if(provider==='tiktok'&&tiktok)return void tiktok(req,res);
   if(provider==='youtube'&&youtube)return void youtube(req,res);
   if(provider==='bilibili'&&bilibili)return void bilibili(req,res);
   if((provider==='instagram'||provider==='facebook'||provider==='threads')&&meta)return void meta(req,res);
   return reject(res,404,'NOT_FOUND');
  }
  if(!['GET','HEAD','POST','PUT','DELETE'].includes(req.method??'')||!(/^\/$|^\/_next\/static\/[A-Za-z0-9_.\/-]+$|^\/api\/demo(?:\/[A-Za-z0-9_-]+)+$/.test(path)))return reject(res,404,'NOT_FOUND');
  // Do not let the OAuth trial accidentally publish synthetic results as real.
  if(path.startsWith('/api/demo/oauth/')||path.startsWith('/api/demo/queue/')||path.startsWith('/api/demo/publications')||['/api/demo/auth/register','/api/demo/auth/account-register'].includes(path))return reject(res,403,'SIMULATION_DISABLED');
  if(live&&path.startsWith('/api/demo/media/')&&req.method==='DELETE')return reject(res,409,'MEDIA_DELETE_DISABLED_WHILE_LIVE');
  if(req.method!=='GET'&&req.method!=='HEAD'&&(req.headersDistinct.origin?.length!==1||req.headers.origin!==origin||req.headers['sec-fetch-site']!=='same-origin'))return reject(res,403,'ORIGIN_REQUIRED');
  const headers:Record<string,string>={host};
  for(const key of requestHeaders){const values=req.headersDistinct[key];if(values?.length!==1){if(values)return reject(res,400,'INVALID_HEADERS');continue;}headers[key]=values[0];}
  const upstream=httpRequest({hostname:'127.0.0.1',port:webPort,method:req.method,path:target,headers,timeout:100_000},incoming=>{
   if((incoming.statusCode??502)>=300&&(incoming.statusCode??502)<400&&incoming.statusCode!==304){incoming.resume();return reject(res,502,'UNEXPECTED_REDIRECT');}
   for(const key of responseHeaders){const value=incoming.headers[key];if(value!==undefined)res.setHeader(key,value);}
   res.statusCode=incoming.statusCode??502;incoming.on('error',()=>res.destroy());incoming.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());upstream.on('error',()=>reject(res,502,'WEB_UNAVAILABLE'));res.on('close',()=>upstream.destroy());req.on('aborted',()=>upstream.destroy());req.pipe(upstream);
 });
}
