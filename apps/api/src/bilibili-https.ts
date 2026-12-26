import {createServer,type ServerOptions} from 'node:https';
import {TLSSocket} from 'node:tls';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {AuthError,validToken,type PostgresAuthStore} from './auth-store.ts';
import {BilibiliStoreError,type BilibiliOAuthStore,type BilibiliView} from './bilibili-oauth-store.ts';

export const BILIBILI_RETURN_COOKIE='__Host-sp-bilibili-return';
const SESSION='__Host-sp-session';
const CALLBACK='/oauth/callback/bilibili',BEGIN='/oauth/bilibili/begin',STATUS='/oauth/bilibili/status',DISCONNECT='/oauth/bilibili/disconnect',CONNECT='/oauth/bilibili/connect',RESULT='/oauth/bilibili/result';
const MAX_QUERY=16_384,MAX_FORM=512,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const header=(req:IncomingMessage,name:string):string|undefined=>{const value=req.headersDistinct[name];return value?.length===1?value[0]:undefined;};
function cookie(req:IncomingMessage,name:string){
 const raw=header(req,'cookie');if(!raw||raw.length>4096)return undefined;
 const matches=raw.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));const value=matches.length===1?matches[0].slice(name.length+1):undefined;
 return validToken(value)?value:undefined;
}
const safeHeaders=(res:ServerResponse)=>{res.setHeader('Cache-Control','no-store, private');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");res.setHeader('Strict-Transport-Security','max-age=31536000');};
const json=(res:ServerResponse,status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const redirect=(res:ServerResponse,where:string)=>{res.writeHead(303,{Location:where,'Content-Length':'0'});res.end();};
const reject=(res:ServerResponse,status:number,code:string)=>json(res,status,{error:{code}});
const htmlEscape=(s:string)=>s.replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]!));
const style=':root{color-scheme:light dark;font:16px system-ui}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121722;color:#f2f5ff;padding:20px;box-sizing:border-box}main{width:min(100%,520px);background:#1e2636;border:1px solid #344358;border-radius:20px;padding:32px;box-sizing:border-box}h1{margin:0 0 12px;font-size:28px}p{color:#b9c5d6;line-height:1.5}form{margin:16px 0}button,a{display:inline-flex;align-items:center;justify-content:center;padding:12px 18px;background:#79f2ce;color:#14201c;border:0;border-radius:12px;font:600 15px system-ui;text-decoration:none;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid white;outline-offset:3px}small{display:block;color:#a7b5c8;margin-top:18px}label{display:block;padding:8px 0}';
const statusLabel:Record<BilibiliView['state'],string>={disconnected:'Sin conectar',active:'Autorización activa',refreshing:'Renovando permisos',uncertain:'Resultado incierto; revisa tu autorización antes de continuar',reconnect_required:'Requiere autorización nueva',authorizing:'Autorización en curso'};
function html(res:ServerResponse,content:string,connectPage=false){
 res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; form-action 'self' https://account.bilibili.com");
 if(connectPage)res.setHeader('Referrer-Policy','same-origin');
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SocialPublish · Bilibili</title><style>'+style+'</style><main>'+content+'</main></html>');
}
function sameOrigin(req:IncomingMessage,origin:string,write:boolean){
 const site=header(req,'sec-fetch-site');if(req.headersDistinct['sec-fetch-site']&&!site)return false;
 const from=header(req,'origin');if(req.headersDistinct.origin&&!from)return false;
 if(site!==undefined&&site!=='same-origin'&&(write||site!=='none'))return false;
 return write?from===origin:(from===undefined||from===origin);
}
function topLevelReturn(req:IncomingMessage){return header(req,'sec-fetch-mode')==='navigate'&&header(req,'sec-fetch-dest')==='document'&&['same-origin','cross-site','none','same-site'].includes(header(req,'sec-fetch-site')??'');}
async function workspaceForm(req:IncomingMessage,action:'begin'|'disconnect'){
 const type=header(req,'content-type'),length=header(req,'content-length');
 if(!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(type??'')||req.headersDistinct['content-encoding']||(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>MAX_FORM)))return null;
 const chunks:Buffer[]=[];let size=0;
 for await(const value of req){const chunk=Buffer.from(value);size+=chunk.length;if(size>MAX_FORM)return null;chunks.push(chunk);}
 let form:URLSearchParams;try{const s=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));decodeURIComponent(s.replace(/\+/g,' '));form=new URLSearchParams(s);}catch{return null;}
 const expected=action==='begin'?['workspace']:['workspace','confirm'];const keys=[...form.keys()];
 if(keys.length!==expected.length||expected.some(k=>form.getAll(k).length!==1)||(action==='disconnect'&&form.get('confirm')!=='yes'))return null;
 const workspace=form.get('workspace');return workspace&&uuid.test(workspace)?workspace:null;
}
/** Independent HTTPS handler for Bilibili Open Platform OAuth 2.0. */
export function createBilibiliHttpsHandler(auth:Pick<PostgresAuthStore,'session'>,store:BilibiliOAuthStore){
 const configured=new URL(store.registeredRedirectUri());if(configured.protocol!=='https:'||configured.pathname!==CALLBACK||configured.port||configured.username||configured.password||configured.search||configured.hash)throw new Error('Invalid HTTPS callback configuration');
 const origin=configured.origin,host=configured.host;
 return async(req:IncomingMessage,res:ServerResponse)=>{
  safeHeaders(res);
  try{
   const target=req.url??'',index=target.indexOf('?'),path=index<0?target:target.slice(0,index),query=index<0?'':target.slice(index+1);
   if(!(req.socket instanceof TLSSocket)||!req.socket.encrypted||header(req,'host')!==host||req.headersDistinct['x-forwarded-host']||req.headersDistinct['x-forwarded-proto']||req.headersDistinct.forwarded){reject(res,403,'HTTPS_ORIGIN_REQUIRED');return;}
   if(path===CALLBACK){
    if(req.method!=='GET'||!topLevelReturn(req)||!query||query.length>MAX_QUERY||req.headersDistinct['transfer-encoding']||req.headersDistinct['content-length']){reject(res,400,'CALLBACK_INVALID');return;}
    const ticket=cookie(req,BILIBILI_RETURN_COOKIE);
    if(!ticket){redirect(res,RESULT+'?result=retry');return;}
    try{await store.callbackBrowser(ticket,query);redirect(res,RESULT+'?result=returned');}
    catch{redirect(res,RESULT+'?result=retry');}
    return;
   }
   if(path===RESULT){if(req.method!=='GET'||!['result=returned','result=retry'].includes(query)){reject(res,400,'OAUTH_INVALID');return;}html(res,query==='result=returned'?'<h1>Regresaste de Bilibili</h1><p>Revisa el estado de la autorización en tu cuenta.</p><a href="/oauth/bilibili/connect">Ver conexión</a>':'<h1>No se pudo confirmar la autorización</h1><p>Revisa el estado antes de iniciar una nueva conexión.</p><a href="/oauth/bilibili/connect">Volver a conexión</a>');return;}
   if(![BEGIN,STATUS,DISCONNECT,CONNECT].includes(path)){reject(res,404,'NOT_FOUND');return;}
   if(query||index>=0||req.method!==([STATUS,CONNECT].includes(path)?'GET':'POST')||!sameOrigin(req,origin,![STATUS,CONNECT].includes(path))){reject(res,403,'ORIGIN_REQUIRED');return;}
   const token=cookie(req,SESSION);if(!token){reject(res,401,'AUTH_REQUIRED');return;}
   const who=await auth.session(token);
   if(path===STATUS){json(res,200,await store.inspect(who,token));return;}
   if(path===CONNECT){
    const current=await store.inspect(who,token);if(!uuid.test(who.workspaceId))throw new BilibiliStoreError('unavailable');
    const ws='<input type="hidden" name="workspace" value="'+htmlEscape(who.workspaceId)+'">';
    let body='<h1>Conexión de Bilibili</h1><p>'+statusLabel[current.state]+'</p>';
    if(current.account)body+='<p>Cuenta: '+htmlEscape(current.account.displayName)+'</p>';
    body+='<form method="post" action="/oauth/bilibili/begin">'+ws+'<button>Conectar Bilibili</button></form><small>Requiere app aprobada en Bilibili Open Platform (openhome.bilibili.com). La conexión no publica videos automáticamente.</small><p><a href="/?section=accounts">Volver al panel</a></p>';
    if(current.state!=='disconnected')body+='<form method="post" action="/oauth/bilibili/disconnect">'+ws+'<label><input type="checkbox" name="confirm" value="yes" required> Quitar credenciales locales de Bilibili de SocialPublish (puedes revocar la app desde tu cuenta en Bilibili)</label><button>Desconectar localmente</button></form>';
    html(res,body,true);return;
   }
   const workspace=await workspaceForm(req,path===BEGIN?'begin':'disconnect');if(!workspace){reject(res,400,'OAUTH_INVALID');return;}
   if(workspace!==who.workspaceId){reject(res,409,'SESSION_CHANGED');return;}
   if(path===DISCONNECT){await store.disconnectLocal(who,token);redirect(res,CONNECT);return;}
   const started=await store.beginBrowser(who,token),authUrl=new URL(started.url);
   if(authUrl.origin!=='https://account.bilibili.com'||authUrl.pathname!=='/pc/account-zn/auth'||authUrl.username||authUrl.password||authUrl.hash||!validToken(started.ticket))throw new BilibiliStoreError('unavailable');
   res.setHeader('Set-Cookie',BILIBILI_RETURN_COOKIE+'='+started.ticket+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300');
   redirect(res,authUrl.href);
  }catch(e){
   if(res.headersSent){res.end();return;}
   if(e instanceof AuthError){reject(res,401,'AUTH_REQUIRED');return;}
   if(e instanceof BilibiliStoreError&&['busy','stale_claim'].includes(e.code)){reject(res,409,'OAUTH_STATE_CHANGED');return;}
   reject(res,503,'OAUTH_UNAVAILABLE');
  }
 };
}
export function createBilibiliHttpsServer(tls:ServerOptions,auth:Pick<PostgresAuthStore,'session'>,store:BilibiliOAuthStore){const run=createBilibiliHttpsHandler(auth,store);return createServer({...tls,minVersion:'TLSv1.2',maxHeaderSize:32*1024,requestTimeout:15_000,headersTimeout:10_000},(req,res)=>void run(req,res));}
