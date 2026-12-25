import {createServer,type ServerOptions} from 'node:https';
import {TLSSocket} from 'node:tls';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {AuthError,validToken,type PostgresAuthStore} from './auth-store.ts';
import {DurableOAuthError,type TikTokOAuthStore} from './tiktok-oauth-store.ts';

// These are independent cookies. The Strict session cookie is issued by the
// authenticated HTTPS ingress, never by the OAuth return. The Lax ticket is
// only understood by the exact callback route; it cannot authorize other routes.
export const HTTPS_SESSION_COOKIE='__Host-sp-session';
export const TIKTOK_RETURN_COOKIE='__Host-sp-tiktok-return';
const CALLBACK='/oauth/callback/tiktok',BEGIN='/oauth/tiktok/begin',STATUS='/oauth/tiktok/status',REVOKE='/oauth/tiktok/revoke',CONNECT='/oauth/tiktok/connect',RESULT='/oauth/tiktok/result';
const MAX_QUERY=16_384,MAX_FORM=512,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const header=(req:IncomingMessage,name:string):string|undefined=>{const value=req.headersDistinct[name];return value?.length===1?value[0]:undefined;};
function cookie(req:IncomingMessage,name:string){
 const raw=header(req,'cookie');if(!raw||raw.length>4096)return undefined;
 const matches=raw.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));const value=matches.length===1?matches[0].slice(name.length+1):undefined;
 return validToken(value)?value:undefined;
}
const safeHeaders=(res:ServerResponse)=>{res.setHeader('Cache-Control','no-store, private');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");res.setHeader('Strict-Transport-Security','max-age=31536000');};
function json(res:ServerResponse,status:number,value:unknown){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
function redirect(res:ServerResponse,where:string){res.writeHead(303,{Location:where,'Content-Length':'0'});res.end();}
function reject(res:ServerResponse,status:number,code:string){json(res,status,{error:{code}});}
const style=':root{color-scheme:light dark;font:16px system-ui}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121722;color:#f2f5ff;padding:20px;box-sizing:border-box}main{width:min(100%,520px);background:#1e2636;border:1px solid #344358;border-radius:20px;padding:32px;box-sizing:border-box}h1{margin:0 0 12px;font-size:28px}p{color:#b9c5d6;line-height:1.5}button,a{display:inline-flex;align-items:center;justify-content:center;padding:12px 18px;background:#79f2ce;color:#14201c;border:0;border-radius:12px;font:600 15px system-ui;text-decoration:none;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid white;outline-offset:3px}small{display:block;color:#a7b5c8;margin-top:18px}';
const statusLabel={disconnected:'Sin conectar',active:'Autorización activa',refreshing:'Renovando permisos',revoking:'Revocación en curso',uncertain:'Resultado incierto; revisa tu autorización antes de continuar',reconnect_required:'Requiere autorización nueva',authorizing:'Autorización en curso'} as const;
function html(res:ServerResponse,content:string,connectPage=false){
 // The connection form must transmit Origin on the same-site POST, but does not
 // contain codes or state. The callback and return page still use no-referrer.
 res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; form-action 'self' https://www.tiktok.com");
 if(connectPage)res.setHeader('Referrer-Policy','same-origin');
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SocialPublish · TikTok</title><style>'+style+'</style><main>'+content+'</main></html>');
}

function sameOrigin(req:IncomingMessage,origin:string,write:boolean){
 const site=header(req,'sec-fetch-site');if(req.headersDistinct['sec-fetch-site']&&!site)return false;
 const from=header(req,'origin');if(req.headersDistinct.origin&&!from)return false;
 if(site!==undefined&&site!=='same-origin'&&(write||site!=='none'))return false;
 return write?from===origin:(from===undefined||from===origin);
}
function topLevelReturn(req:IncomingMessage){return header(req,'sec-fetch-mode')==='navigate'&&header(req,'sec-fetch-dest')==='document'&&['same-origin','cross-site','none','same-site'].includes(header(req,'sec-fetch-site')??'');}
async function workspaceForm(req:IncomingMessage,action:'begin'|'revoke'){
 const type=header(req,'content-type'),length=header(req,'content-length');
 if(!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(type??'')||req.headersDistinct['content-encoding']||length!==undefined&&(!/^\d+$/.test(length)||Number(length)>MAX_FORM))return null;
 const chunks:Buffer[]=[];let size=0;
 for await(const value of req){const chunk=Buffer.from(value);size+=chunk.length;if(size>MAX_FORM)return null;chunks.push(chunk);}
 let form:URLSearchParams;try{const s=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));decodeURIComponent(s.replace(/\+/g,' '));form=new URLSearchParams(s);}catch{return null;}
 const expected=action==='begin'?['workspace']:['workspace','confirm'];const keys=[...form.keys()];
 if(keys.length!==expected.length||expected.some(k=>form.getAll(k).length!==1)||action==='revoke'&&form.get('confirm')!=='yes')return null;
 const workspace=form.get('workspace');return workspace&&uuid.test(workspace)?workspace:null;
}
/** Deliberate composition boundary: only mount at a TLS ingress with a real session issuer.
 * Demo HTTP bootstrap never constructs this handler. Unknown host and spoofed forwarding headers fail closed.
 */
export function createTikTokHttpsHandler(auth:Pick<PostgresAuthStore,'session'>,store:TikTokOAuthStore){
 const configured=new URL(store.registeredRedirectUri());if(configured.protocol!=='https:'||configured.pathname!==CALLBACK||configured.port||configured.username||configured.password||configured.search||configured.hash)throw new Error('Invalid HTTPS callback configuration');
 const origin=configured.origin,host=configured.host;
 return async(req:IncomingMessage,res:ServerResponse)=>{
  safeHeaders(res);
  try{
   const target=req.url??'',index=target.indexOf('?'),path=index<0?target:target.slice(0,index),query=index<0?'':target.slice(index+1);
   if(!(req.socket instanceof TLSSocket)||!req.socket.encrypted||header(req,'host')!==host||req.headersDistinct['x-forwarded-host']||req.headersDistinct['x-forwarded-proto']||req.headersDistinct.forwarded){reject(res,403,'HTTPS_ORIGIN_REQUIRED');return;}
   if(path===CALLBACK){
    if(req.method!=='GET'||!topLevelReturn(req)||!query||query.length>MAX_QUERY||req.headersDistinct['transfer-encoding']||req.headersDistinct['content-length']){reject(res,400,'CALLBACK_INVALID');return;}
    const ticket=cookie(req,TIKTOK_RETURN_COOKIE);
    if(!ticket){redirect(res,RESULT+'?result=retry');return;}
    // Never clear a newer tab's cookie from a delayed callback. The DB consumes
    // the ticket and the browser expires it in five minutes. It has no other use.
    try{await store.callbackBrowser(ticket,query);redirect(res,RESULT+'?result=returned');}
    catch{redirect(res,RESULT+'?result=retry');}
    return;
   }
   if(path===RESULT){if(req.method!=='GET'||!['result=returned','result=retry'].includes(query)){reject(res,400,'OAUTH_INVALID');return;}html(res,query==='result=returned'?'<h1>Regresaste de TikTok</h1><p>Revisa el estado de la autorización en tu cuenta.</p><a href="/oauth/tiktok/connect">Ver conexión</a>':'<h1>No se pudo confirmar la autorización</h1><p>Revisa el estado antes de abrir una nueva conexión.</p><a href="/oauth/tiktok/connect">Volver a conexión</a>');return;}
   if(![BEGIN,STATUS,REVOKE,CONNECT].includes(path)){reject(res,404,'NOT_FOUND');return;}
   if(query||index>=0||req.method!==([STATUS,CONNECT].includes(path)?'GET':'POST')||!sameOrigin(req,origin,![STATUS,CONNECT].includes(path))){reject(res,403,'ORIGIN_REQUIRED');return;}
   const token=cookie(req,HTTPS_SESSION_COOKIE);if(!token){reject(res,401,'AUTH_REQUIRED');return;}
   const who=await auth.session(token);
   if(path===STATUS){json(res,200,await store.inspect(who,token));return;}
   if(path===CONNECT){const current=await store.inspect(who,token);if(!uuid.test(who.workspaceId))throw new DurableOAuthError('unavailable');
    html(res,'<h1>Conexión de TikTok</h1><p>'+statusLabel[current.state]+'</p><p>Autoriza tu cuenta mediante el proceso oficial. La conexión no publica videos automáticamente.</p><form method="post" action="/oauth/tiktok/begin"><input type="hidden" name="workspace" value="'+who.workspaceId+'"><button>Conectar TikTok</button></form><small>Permisos de cuenta y carga como borrador. No incluye Direct Post público.</small><p><a href="/?section=accounts">Volver al panel</a></p>',true);return;}

   const workspace=await workspaceForm(req,path===BEGIN?'begin':'revoke');if(!workspace){reject(res,400,'OAUTH_INVALID');return;}
   if(workspace!==who.workspaceId){reject(res,409,'SESSION_CHANGED');return;}
   if(path===REVOKE){json(res,200,await store.revoke(who,token));return;}
   const result=await store.beginBrowser(who,token),official=new URL(result.url);
   if(official.origin!=='https://www.tiktok.com'||official.pathname!=='/v2/auth/authorize/'||official.username||official.password||official.hash||!validToken(result.ticket))throw new DurableOAuthError('unavailable');
   res.setHeader('Set-Cookie',TIKTOK_RETURN_COOKIE+'='+result.ticket+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300');
   redirect(res,official.href);
  }catch(e){if(res.headersSent){res.end();return;}if(e instanceof AuthError)reject(res,401,'AUTH_REQUIRED');else if(e instanceof DurableOAuthError&&e.code==='busy')reject(res,409,'OAUTH_BUSY');else reject(res,503,'OAUTH_UNAVAILABLE');}
 };
}
/** Integration-ready TLS host; deliberately no executable bootstrap or provider configuration enabled. */
export function createTikTokHttpsServer(tls:ServerOptions,auth:Pick<PostgresAuthStore,'session'>,store:TikTokOAuthStore){
 const handler=createTikTokHttpsHandler(auth,store);
 return createServer({...tls,minVersion:'TLSv1.2',maxHeaderSize:32*1024,requestTimeout:15_000,headersTimeout:10_000},(req,res)=>void handler(req,res));
}
