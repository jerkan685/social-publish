import 'reflect-metadata';
import {
  ArgumentsHost, Body, Catch, Controller, Delete, ExceptionFilter, Get, Headers, HttpCode, Put, Req,
  HttpException, Inject, Injectable, Module, OnModuleDestroy, Param, Post, Query
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { Request as ExpressRequest, Response } from 'express';
import {QueueError,type PostgresQueueStore} from './queue-store.ts';
import {MediaError,parseUpload,type LocalMediaStore} from './media-store.ts';
import {OAuthError,type PostgresOAuthStore} from './oauth-store.ts';
import {AuthError,type PostgresAuthStore} from './auth-store.ts';
import {matchesGatewayKey,isLoopback,type GatewayAuth} from './gateway-auth.ts';
import { randomUUID } from 'node:crypto';
import { DomainError, type DomainErrorCode } from '../../../packages/domain/src/errors.ts';
import {
  platforms, type Platform, type Request
} from '../../../packages/domain/src/publication.ts';
import {DEMO_WORKSPACE,MemoryPublicationStore,StoreFailure,decodeCursor,type DemoPublicationStore} from './demo-store.ts';

type ApiErrorCode = 'QUEUE_INVALID' | 'QUEUE_UNAVAILABLE' | 'QUEUE_UNSAFE_RETRY' | 'QUEUE_ASSET_BUSY' | 'QUEUE_REQUIRED' | 'QUEUE_NOT_FOUND' | 'MEDIA_INVALID' | 'MEDIA_TOO_LARGE' | 'MEDIA_MISMATCH' | 'MEDIA_REJECTED' | 'MEDIA_UNAVAILABLE' | 'MEDIA_LIMIT' | 'MEDIA_BUSY' | 'MEDIA_NOT_FOUND' | 'OAUTH_INVALID' | 'OAUTH_STATE_INVALID' | 'OAUTH_UNAVAILABLE' | 'AUTH_INVALID' | 'AUTH_REQUIRED' | 'AUTH_EXISTS' | 'AUTH_LIMIT' | 'AUTH_UNAVAILABLE' | 'SESSION_CHANGED' | 'INVALID_REQUEST' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CAPACITY_EXCEEDED' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'FORBIDDEN_HOST' | 'CONSENT_EXPIRED' | 'STORE_UNAVAILABLE' | 'INTERNAL_ERROR';
const messages: Record<ApiErrorCode, string> = {
  QUEUE_INVALID:'Solicitud de cola inválida.', QUEUE_UNAVAILABLE:'No se pudo consultar la cola.', QUEUE_UNSAFE_RETRY:'Este destino no admite reintento seguro.', QUEUE_ASSET_BUSY:'Un trabajo pendiente usa este video.', QUEUE_REQUIRED:'Usa la cola de publicación habilitada.', QUEUE_NOT_FOUND:'Publicación no encontrada.',
  MEDIA_INVALID:'Solicitud de video inválida.', MEDIA_TOO_LARGE:'El video supera el límite.', MEDIA_MISMATCH:'La huella o tamaño no coincide.', MEDIA_REJECTED:'El video no cumple el perfil de prueba.', MEDIA_UNAVAILABLE:'No se pudo procesar el archivo.', MEDIA_LIMIT:'No hay capacidad de almacenamiento disponible.', MEDIA_BUSY:'Hay una transferencia en curso. Espera e intenta de nuevo.', MEDIA_NOT_FOUND:'Video privado no encontrado o vencido.',
  OAUTH_INVALID:'Solicitud de conexión inválida.', OAUTH_STATE_INVALID:'La autorización venció, cambió o ya fue utilizada.', OAUTH_UNAVAILABLE:'El servicio de conexiones no está disponible.',
  AUTH_INVALID:'Datos de acceso inválidos.', AUTH_REQUIRED:'Inicia sesión para continuar.', AUTH_EXISTS:'No se pudo crear esa cuenta.', AUTH_LIMIT:'Demasiados intentos. Espera antes de continuar.', AUTH_UNAVAILABLE:'El servicio de acceso no está disponible.', SESSION_CHANGED:'La sesión cambió. Vuelve a abrir tu espacio de trabajo.',
  INVALID_REQUEST: 'Revisá los datos, destinos y consentimiento.',
  IDEMPOTENCY_CONFLICT: 'La misma clave ya identifica otra solicitud.',
  NOT_FOUND: 'No se encontró la publicación.',
  CAPACITY_EXCEEDED: 'La capacidad de la demo está completa.',
  PAYLOAD_TOO_LARGE: 'El cuerpo de solicitud supera el límite.',
  UNSUPPORTED_MEDIA_TYPE: 'Usá JSON UTF-8 sin compresión para esta API local.',
  FORBIDDEN_HOST: 'La API de demostración solo admite acceso local.',
  CONSENT_EXPIRED: 'La confirmación venció. Revisá y confirmá nuevamente.',
  STORE_UNAVAILABLE: 'El almacenamiento de la demo no está disponible. Intentá nuevamente con la misma clave.',
  INTERNAL_ERROR: 'No pudimos procesar la solicitud.'
};
class DemoHttpError extends HttpException {
  constructor(readonly code: ApiErrorCode, status: number) { super(messages[code], status); }
}
function invalid(): never { throw new DemoHttpError('INVALID_REQUEST',400); }
function errorForStatus(status:number):ApiErrorCode{
  switch(status){case 404:return 'NOT_FOUND';case 413:return 'PAYLOAD_TOO_LARGE';case 415:return 'UNSUPPORTED_MEDIA_TYPE';default:return status>=400&&status<500?'INVALID_REQUEST':'INTERNAL_ERROR';}
}
function sendError(response:Response,status:number,code:ApiErrorCode){
  if(!response.headersSent)response.status(status).json({error:{code,message:messages[code],requestId:response.getHeader('X-Request-Id')??randomUUID()}});
}
function allowedLocalHost(host:unknown):boolean{
  if(typeof host!=='string')return false;
  const m=/^(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i.exec(host);
  return !!m&&(!m[1]||(Number(m[1])>=1&&Number(m[1])<=65535));
}

@Catch()
class SafeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response=host.switchToHttp().getResponse<Response>();
    let status=500,code:ApiErrorCode='INTERNAL_ERROR';
    if(exception instanceof DemoHttpError){status=exception.getStatus();code=exception.code;}
    else if(exception instanceof QueueError){code=exception.code;status={QUEUE_INVALID:400,QUEUE_UNAVAILABLE:503,QUEUE_UNSAFE_RETRY:409,QUEUE_ASSET_BUSY:409,QUEUE_REQUIRED:409,QUEUE_NOT_FOUND:404}[code];}
    else if(exception instanceof MediaError){code=exception.code;status={MEDIA_INVALID:400,MEDIA_TOO_LARGE:413,MEDIA_MISMATCH:409,MEDIA_REJECTED:422,MEDIA_UNAVAILABLE:503,MEDIA_LIMIT:507,MEDIA_BUSY:409,MEDIA_NOT_FOUND:404}[code];}
    else if(exception instanceof OAuthError){code=exception.code;status={OAUTH_INVALID:400,OAUTH_STATE_INVALID:409,OAUTH_UNAVAILABLE:503}[code];}
    else if(exception instanceof AuthError){code=exception.code;status={AUTH_INVALID:400,AUTH_REQUIRED:401,AUTH_EXISTS:409,AUTH_LIMIT:429,AUTH_UNAVAILABLE:503,SESSION_CHANGED:409}[code];}
    else if(exception instanceof StoreFailure){status=exception.code==='CONSENT_EXPIRED'?400:503;code=exception.code;}
    else if(exception instanceof HttpException){status=exception.getStatus();code=errorForStatus(status);}
    else if(typeof exception==='object'&&exception!==null&&'status' in exception&&
      typeof exception.status==='number'&&[400,413,415].includes(exception.status)){
      status=exception.status;code=errorForStatus(status);
    }
    sendError(response,status,code);
  }
}

function object(x: unknown): x is Record<string,unknown> { return typeof x === 'object' && x !== null && !Array.isArray(x); }
function exactKeys(x: Record<string, unknown>, keys:string[]) { if (Object.keys(x).some(k=>!keys.includes(k))) invalid(); }
function identifier(x:unknown): x is string { return typeof x==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x); }
function parseRequest(body: unknown,workspaceId:string): Request {
  if (!object(body)) invalid();
  exactKeys(body,['assetId','assetSha256','targets','confirmed','consentedAt']);
  if (body.confirmed !== true || !identifier(body.assetId) || typeof body.assetSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(body.assetSha256) ||
      typeof body.consentedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(body.consentedAt) ||
      !Number.isFinite(Date.parse(body.consentedAt)) || Date.parse(body.consentedAt) > Date.now() ||
      !Array.isArray(body.targets) || body.targets.length<1 || body.targets.length>platforms.length) invalid();
  const consentedAt = body.consentedAt;
  if(new Date(consentedAt).toISOString()!==(consentedAt.includes('.')?consentedAt:consentedAt.replace(/Z$/,'.000Z')))invalid();
  const seen = new Set<Platform>();
  const targets = body.targets.map((target: unknown) => {
    if (!object(target)) invalid();
    exactKeys(target,['platform','caption']);
    if (!platforms.includes(target.platform as Platform) || typeof target.caption !== 'string' || [...target.caption].length>(target.platform==='threads'?500:2200)) invalid();
    const platform=target.platform as Platform;
    if (seen.has(platform)) invalid();
    seen.add(platform);
    return {platform, accountId: 'sim-'+platform, caption:target.caption, mode:platform==='tiktok'?'draft' as const:'direct' as const, consentedAt};
  });
  return {workspaceId,mediaId:body.assetId,mediaSha256:body.assetSha256,targets};
}
const STORE=Symbol('DEMO_PUBLICATION_STORE'),AUTH=Symbol('DEMO_AUTH_STORE'),OAUTH=Symbol('DEMO_OAUTH_STORE'),MEDIA=Symbol('DEMO_MEDIA_STORE'),QUEUE=Symbol('DEMO_QUEUE_STORE');
@Injectable()
class DemoService implements OnModuleDestroy {
  constructor(@Inject(STORE) private readonly store:DemoPublicationStore,@Inject(AUTH) private readonly auth:PostgresAuthStore|null,@Inject(OAUTH) private readonly oauth:PostgresOAuthStore|null,@Inject(MEDIA) private readonly media:LocalMediaStore|null,@Inject(QUEUE) private readonly queue:PostgresQueueStore|null){}
  async workspace(token:unknown,expected:unknown){if(!this.auth){if(token!==undefined||expected!==undefined)throw new AuthError('AUTH_REQUIRED');return DEMO_WORKSPACE;}const user=await this.auth.session(token);if(expected!==user.workspaceId)throw new AuthError('SESSION_CHANGED');return user.workspaceId;}
  async oauthContext(token:unknown,expected:unknown){if(!this.oauth)throw new DemoHttpError('NOT_FOUND',404);const who=await this.requireAuth().session(token);if(who.workspaceId!==expected)throw new AuthError('SESSION_CHANGED');return {store:this.oauth,who};}
  async queueContext(token:unknown,expected:unknown){if(!this.queue)throw new DemoHttpError('NOT_FOUND',404);const who=await this.requireAuth().session(token);if(who.workspaceId!==expected)throw new AuthError('SESSION_CHANGED');return {store:this.queue,who};}
  async deleteMedia(token:unknown,expected:unknown,id:string){const w=await this.workspace(token,expected);const media=this.requireMedia();return this.queue?this.queue.protectDelete(w,id,()=>media.delete(w,id)):media.delete(w,id);}
  async enqueue(body:unknown,key:unknown,token:unknown,expected:unknown){if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(key)||!object(body))invalid();const {store,who}=await this.queueContext(token,expected);const {scenario,...rest}=body;const request=parseRequest(rest,who.workspaceId);try{return await store.create(who,request,key,scenario,this.requireMedia());}catch(e){if(e instanceof DomainError){if(e.code==='IDEMPOTENCY_CONFLICT')throw new DemoHttpError('IDEMPOTENCY_CONFLICT',409);invalid();}throw e;}}
  requireMedia(){if(!this.media||!this.auth)throw new DemoHttpError('NOT_FOUND',404);return this.media;}
  requireAuth(){if(!this.auth)throw new DemoHttpError('NOT_FOUND',404);return this.auth;}
  requireAccountSecurity(){const auth=this.requireAuth();if(!auth.accountSecurityEnabled)throw new DemoHttpError('NOT_FOUND',404);return auth;}
  async create(body:unknown,key:unknown,token:unknown,expected:unknown){
    if(this.queue){await this.workspace(token,expected);throw new QueueError('QUEUE_REQUIRED');}
    if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(key))invalid();
    const request=parseRequest(body,await this.workspace(token,expected));
    try{return await this.store.create(request,key,this.media?()=>this.media!.assertReady(request.workspaceId,request.mediaId,request.mediaSha256):undefined)}catch(error){
      if(error instanceof DomainError){
        if(error.code==='IDEMPOTENCY_CONFLICT')throw new DemoHttpError('IDEMPOTENCY_CONFLICT',409);
        const inputErrors:DomainErrorCode[]=['INVALID_MEDIA_REFERENCE','INVALID_DESTINATIONS','INVALID_DESTINATION','INVALID_CAPTION','INVALID_CONSENT','DUPLICATE_PLATFORM','UNSUPPORTED_MODE','PRIVACY_REQUIRED','INVALID_PRIVACY','INVALID_IDEMPOTENCY_KEY'];
        if(inputErrors.includes(error.code))throw new DemoHttpError('INVALID_REQUEST',400);
      }
      throw error;
    }
  }
  async find(id:string,token:unknown,expected:unknown){const view=await this.store.find(await this.workspace(token,expected),id);if(!view)throw new DemoHttpError('NOT_FOUND',404);return view;}
  async list(limit:unknown,cursor:unknown,token:unknown,expected:unknown){
    if(limit!==undefined&&(typeof limit!=='string'||!/^([1-9]|[1-4][0-9]|50)$/.test(limit)))invalid();
    try{return await this.store.list(await this.workspace(token,expected),limit===undefined?20:Number(limit),decodeCursor(cursor))}catch(e){if(e instanceof DomainError)invalid();throw e;}
  }
  async health(){await this.store.health();return {status:'ok',mode:'simulation',integrationsEnabled:false,...(this.media?{mediaMode:'private_local'}:{}),...(this.queue?{queueMode:'durable_local'}:{})};}
  async onModuleDestroy(){await this.store.close();await this.auth?.close();await this.oauth?.close();await this.media?.close();await this.queue?.close();}
}

@Controller('v1')
class DemoController {
  constructor(private readonly service: DemoService) {}
  @Get('health') health(){return this.service.health();}
  @Post('demo/publications') @HttpCode(200) create(@Body() body:unknown,@Headers('idempotency-key') key:unknown,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){return this.service.create(body,key,token,expected);}
  @Get('demo/publications') list(@Query('limit') limit:unknown,@Query('cursor') cursor:unknown,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){return this.service.list(limit,cursor,token,expected);}
  @Get('demo/publications/:id') find(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){return this.service.find(id,token,expected);}
  @Post('demo/auth/register') @HttpCode(201) register(@Body() body:unknown,@Headers('x-social-session') token:unknown){return this.service.requireAuth().register(body,token);}
  @Get('demo/auth/config') accountConfig(){return {accountSecurity:this.service.requireAuth().accountSecurityEnabled};}
  @Post('demo/auth/account-register') @HttpCode(202) accountRegister(@Body() body:unknown){return this.service.requireAccountSecurity().registerVerified(body);}
  @Post('demo/auth/verification-request') @HttpCode(202) verificationRequest(@Body() body:unknown){return this.service.requireAccountSecurity().requestAccountAction(body,'verify');}
  @Post('demo/auth/password-request') @HttpCode(202) passwordRequest(@Body() body:unknown){return this.service.requireAccountSecurity().requestAccountAction(body,'reset');}
  @Post('demo/auth/verify-email') @HttpCode(200) verifyEmail(@Body() body:unknown){return this.service.requireAccountSecurity().consumeAccountAction(body,'verify');}
  @Post('demo/auth/reset-password') @HttpCode(200) resetPassword(@Body() body:unknown){return this.service.requireAccountSecurity().consumeAccountAction(body,'reset');}
  @Post('demo/auth/login') @HttpCode(200) login(@Body() body:unknown,@Headers('x-social-session') token:unknown){return this.service.requireAuth().login(body,token);}
  @Get('demo/auth/session') session(@Headers('x-social-session') token:unknown){return this.service.requireAuth().session(token);}
  @Post('demo/auth/logout') @HttpCode(200) async logout(@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){await this.service.workspace(token,expected);await this.service.requireAuth().logout(token);return {ok:true};}
  @Get('demo/oauth/connections') async connections(@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.oauthContext(token,expected);return {simulation:true,connections:await store.list(who,token)};}
  @Post('demo/oauth/:provider/begin') @HttpCode(200) async begin(@Param('provider') provider:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.oauthContext(token,expected);return store.begin(who,token,provider);}
  @Post('demo/oauth/:provider/finish') @HttpCode(200) async finish(@Param('provider') provider:string,@Body() body:unknown,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.oauthContext(token,expected);return store.finish(who,token,provider,body);}
  @Post('demo/oauth/:provider/disconnect') @HttpCode(200) async disconnect(@Param('provider') provider:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.oauthContext(token,expected);return store.disconnect(who,token,provider);}
  @Get('demo/media') async mediaList(@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const w=await this.service.workspace(token,expected);return {mediaMode:'private_local',items:await this.service.requireMedia().list(w)};}
  @Get('demo/media/:id') async mediaGet(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const w=await this.service.workspace(token,expected);return this.service.requireMedia().get(w,id);}
  @Put('demo/media/:id') @HttpCode(200) async mediaPut(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown,@Req() req:ExpressRequest){const w=await this.service.workspace(token,expected),store=this.service.requireMedia();const {size,sha}=parseUpload(req.headers['x-social-media-size'],req.headers['x-social-media-sha256'],req.headers['content-type'],req.headers['content-encoding'],req.headers['content-length']);const controller=new AbortController();const abort=()=>controller.abort();req.once('aborted',abort);const timeout=setTimeout(()=>{controller.abort();if(!req.complete)req.destroy();},60000);try{return await store.upload(w,id,size,sha,req,controller.signal);}finally{clearTimeout(timeout);req.off('aborted',abort);}}
  @Delete('demo/media/:id') @HttpCode(200) async mediaDelete(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){return this.service.deleteMedia(token,expected,id);}
  @Post('demo/queue/publications') @HttpCode(202) enqueue(@Body() body:unknown,@Headers('idempotency-key') key:unknown,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){return this.service.enqueue(body,key,token,expected);}
  @Get('demo/queue/publications') async queueList(@Query('limit') limit:unknown,@Query('cursor') cursor:unknown,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.queueContext(token,expected);if(limit!==undefined&&(typeof limit!=='string'||!/^([1-9]|[1-4][0-9]|50)$/.test(limit)))invalid();try{return await store.list(who,limit===undefined?20:Number(limit),decodeCursor(cursor));}catch(e){if(e instanceof DomainError)invalid();throw e;}}
  @Get('demo/queue/publications/:id') async queueDetail(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.queueContext(token,expected);return store.get(who,id);}
  @Get('demo/queue/publications/:id/events') async queueEvents(@Param('id') id:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.queueContext(token,expected);return store.events(who,id);}
  @Post('demo/queue/publications/:id/targets/:platform/retry') @HttpCode(200) async queueRetry(@Param('id') id:string,@Param('platform') platform:string,@Headers('x-social-session') token:unknown,@Headers('x-social-workspace-view') expected:unknown){const {store,who}=await this.service.queueContext(token,expected);return store.retryNow(who,id,platform);}
}

@Module({controllers:[DemoController]})
class AppModule {}

export async function createApplication(store:DemoPublicationStore=new MemoryPublicationStore(),gateway?:GatewayAuth,auth:PostgresAuthStore|null=null,oauth:PostgresOAuthStore|null=null,media:LocalMediaStore|null=null,queue:PostgresQueueStore|null=null){
  if(queue&&(!auth||!media))throw new Error('Queue requires authenticated media');
  if(media&&!auth)throw new Error('Private media requires authenticated mode');
  if(oauth&&!auth)throw new Error('OAuth demo requires authenticated mode');
  if(auth&&!gateway)throw new Error('Authenticated demo requires private gateway');
  const app=await NestFactory.create({module:AppModule,providers:[DemoService,{provide:STORE,useValue:store},{provide:AUTH,useValue:auth},{provide:OAUTH,useValue:oauth},{provide:MEDIA,useValue:media},{provide:QUEUE,useValue:queue}]},{logger:false,bodyParser:false,abortOnError:false});
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // This development-only API defaults to loopback; keyed container mode remains private. It stores only simulation results,
  // uses no social credentials, and accepts no user-defined hosts/account IDs.
  app.use((req:ExpressRequest,res:Response,next:()=>void)=>{
    res.setHeader('X-Request-Id',randomUUID());
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    // Local-only prototype: verify authority, reject cross-site browser requests,
    // including reads. A production deployment still needs user authentication.
    const local=allowedLocalHost(req.headers.host)&&isLoopback(req.socket.remoteAddress);
    const internal=gateway?.mode==='container'&&req.headers.host==='api:3001';
    if(!local&&!internal){sendError(res,403,'FORBIDDEN_HOST');return;}
    const health=local&&req.method==='GET'&&req.originalUrl==='/v1/health';
    if(gateway&&!health&&!matchesGatewayKey(req.headers['x-social-demo-key'],gateway.key)){sendError(res,403,'FORBIDDEN_HOST');return;}
    if(req.headers.origin!==undefined||req.headers['sec-fetch-site']==='cross-site'){sendError(res,400,'INVALID_REQUEST');return;}
    if(req.method==='POST') {
      const media=req.headers['content-type'],encoding=req.headers['content-encoding'];
      if(typeof media!=='string'||!/^application\/json(?:\s*;|$)/i.test(media)||
         (encoding!==undefined&&encoding.toLowerCase()!=='identity')) {sendError(res,415,'UNSUPPORTED_MEDIA_TYPE');return;}
    }
    next();
  });
  app.use(json({limit:'32kb',strict:true}));
  app.useGlobalFilters(new SafeFilter());
  return app;
}
