import 'reflect-metadata';
import {
  ArgumentsHost, Body, Catch, Controller, ExceptionFilter, Get, Headers, HttpCode,
  HttpException, Inject, Injectable, Module, OnModuleDestroy, Param, Post, Query
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { Request as ExpressRequest, Response } from 'express';
import {matchesGatewayKey,isLoopback,type GatewayAuth} from './gateway-auth.ts';
import { randomUUID } from 'node:crypto';
import { DomainError, type DomainErrorCode } from '../../../packages/domain/src/errors.ts';
import {
  platforms, type Platform, type Request
} from '../../../packages/domain/src/publication.ts';
import {DEMO_WORKSPACE,MemoryPublicationStore,StoreFailure,decodeCursor,type DemoPublicationStore} from './demo-store.ts';

type ApiErrorCode = 'INVALID_REQUEST' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CAPACITY_EXCEEDED' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'FORBIDDEN_HOST' | 'CONSENT_EXPIRED' | 'STORE_UNAVAILABLE' | 'INTERNAL_ERROR';
const messages: Record<ApiErrorCode, string> = {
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
function parseRequest(body: unknown): Request {
  if (!object(body)) invalid();
  exactKeys(body,['assetId','assetSha256','targets','confirmed','consentedAt']);
  if (body.confirmed !== true || !identifier(body.assetId) || typeof body.assetSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(body.assetSha256) ||
      typeof body.consentedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(body.consentedAt) ||
      !Number.isFinite(Date.parse(body.consentedAt)) || Date.parse(body.consentedAt) > Date.now() ||
      !Array.isArray(body.targets) || body.targets.length<1 || body.targets.length>3) invalid();
  const consentedAt = body.consentedAt;
  if(new Date(consentedAt).toISOString()!==(consentedAt.includes('.')?consentedAt:consentedAt.replace(/Z$/,'.000Z')))invalid();
  const seen = new Set<Platform>();
  const targets = body.targets.map((target: unknown) => {
    if (!object(target)) invalid();
    exactKeys(target,['platform','caption']);
    if (!platforms.includes(target.platform as Platform) || typeof target.caption !== 'string' || target.caption.length>2200) invalid();
    const platform=target.platform as Platform;
    if (seen.has(platform)) invalid();
    seen.add(platform);
    return {platform, accountId: 'sim-'+platform, caption:target.caption, mode:platform==='tiktok'?'draft' as const:'direct' as const, consentedAt};
  });
  return {workspaceId:DEMO_WORKSPACE,mediaId:body.assetId,mediaSha256:body.assetSha256,targets};
}
const STORE=Symbol('DEMO_PUBLICATION_STORE');
@Injectable()
class DemoService implements OnModuleDestroy {
  constructor(@Inject(STORE) private readonly store:DemoPublicationStore){}
  async create(body:unknown,key:unknown){
    if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(key))invalid();
    const request=parseRequest(body);
    try{return await this.store.create(request,key)}catch(error){
      if(error instanceof DomainError){
        if(error.code==='IDEMPOTENCY_CONFLICT')throw new DemoHttpError('IDEMPOTENCY_CONFLICT',409);
        const inputErrors:DomainErrorCode[]=['INVALID_MEDIA_REFERENCE','INVALID_DESTINATIONS','INVALID_DESTINATION','INVALID_CAPTION','INVALID_CONSENT','DUPLICATE_PLATFORM','UNSUPPORTED_MODE','PRIVACY_REQUIRED','INVALID_PRIVACY','INVALID_IDEMPOTENCY_KEY'];
        if(inputErrors.includes(error.code))throw new DemoHttpError('INVALID_REQUEST',400);
      }
      throw error;
    }
  }
  async find(id:string){const view=await this.store.find(DEMO_WORKSPACE,id);if(!view)throw new DemoHttpError('NOT_FOUND',404);return view;}
  async list(limit:unknown,cursor:unknown){
    if(limit!==undefined&&(typeof limit!=='string'||!/^([1-9]|[1-4][0-9]|50)$/.test(limit)))invalid();
    try{return await this.store.list(DEMO_WORKSPACE,limit===undefined?20:Number(limit),decodeCursor(cursor))}catch(e){if(e instanceof DomainError)invalid();throw e;}
  }
  async health(){await this.store.health();return {status:'ok',mode:'simulation',integrationsEnabled:false};}
  async onModuleDestroy(){await this.store.close();}
}

@Controller('v1')
class DemoController {
  constructor(private readonly service: DemoService) {}
  @Get('health') health(){return this.service.health();}
  @Post('demo/publications') @HttpCode(200) create(@Body() body:unknown,@Headers('idempotency-key') key:unknown){return this.service.create(body,key);}
  @Get('demo/publications') list(@Query('limit') limit:unknown,@Query('cursor') cursor:unknown){return this.service.list(limit,cursor);}
  @Get('demo/publications/:id') find(@Param('id') id:string){return this.service.find(id);}
}

@Module({controllers:[DemoController]})
class AppModule {}

export async function createApplication(store:DemoPublicationStore=new MemoryPublicationStore(),gateway?:GatewayAuth){
  const app=await NestFactory.create({module:AppModule,providers:[DemoService,{provide:STORE,useValue:store}]},{logger:false,bodyParser:false,abortOnError:false});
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
