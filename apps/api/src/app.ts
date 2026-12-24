import 'reflect-metadata';
import {
  ArgumentsHost, Body, Catch, Controller, ExceptionFilter, Get, Headers, HttpCode,
  HttpException, Injectable, Module, Param, Post
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import type { Request as ExpressRequest, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { DomainError, type DomainErrorCode } from '../../../packages/domain/src/errors.ts';
import {
  DemoStore, runBatch, summarize, platforms,
  type Batch, type Platform, type Publisher, type Request
} from '../../../packages/domain/src/publication.ts';

type ApiErrorCode = 'INVALID_REQUEST' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CAPACITY_EXCEEDED' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'FORBIDDEN_HOST' | 'CONSENT_EXPIRED' | 'INTERNAL_ERROR';
const messages: Record<ApiErrorCode, string> = {
  INVALID_REQUEST: 'Revisá los datos, destinos y consentimiento.',
  IDEMPOTENCY_CONFLICT: 'La misma clave ya identifica otra solicitud.',
  NOT_FOUND: 'No se encontró la publicación.',
  CAPACITY_EXCEEDED: 'La capacidad de la demo está completa. Reiniciá la demo.',
  PAYLOAD_TOO_LARGE: 'El cuerpo de solicitud supera el límite.',
  UNSUPPORTED_MEDIA_TYPE: 'Usá JSON UTF-8 sin compresión para esta API local.',
  FORBIDDEN_HOST: 'La API de demostración solo admite acceso local.',
  CONSENT_EXPIRED: 'La confirmación venció. Revisá y confirmá nuevamente.',
  INTERNAL_ERROR: 'No pudimos procesar la solicitud.'
};
class DemoHttpError extends HttpException {
  constructor(readonly code: ApiErrorCode, status: number) { super(messages[code], status); }
}
function invalid(): never { throw new DemoHttpError('INVALID_REQUEST',400); }
const CONSENT_MAX_AGE_MS=15*60_000;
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
  return {workspaceId:'local-demo',mediaId:body.assetId,mediaSha256:body.assetSha256,targets};
}
const simulated: Publisher = {
  async submit({deliveryId,target}) { return {kind:target.mode==='draft'?'draft_ready':'published', externalId:'SIMULATED-'+deliveryId}; }
};

@Injectable()
class DemoService {
  #store = new DemoStore();
  #batches = new Map<string,Batch>();
  #keys = new Set<string>();
  async create(body: unknown, key: unknown) {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(key)) invalid();
    const request = parseRequest(body);
    // A new simulation needs fresh explicit consent. Replays of the same key and
    // canonical payload remain idempotent even after the confirmation window expires.
    if (!this.#keys.has(key)) {
      if(Date.now()-Date.parse(request.targets[0].consentedAt)>CONSENT_MAX_AGE_MS)throw new DemoHttpError('CONSENT_EXPIRED',400);
      if(this.#keys.size>=200)throw new DemoHttpError('CAPACITY_EXCEEDED',503);
    }
    let batch: Batch;
    try { batch=this.#store.create(request,key); } catch (error) {
      // Only known safe classifications cross the HTTP boundary; raw errors never do.
      if (error instanceof DomainError) {
        if (error.code==='IDEMPOTENCY_CONFLICT') throw new DemoHttpError('IDEMPOTENCY_CONFLICT',409);
        const inputErrors: DomainErrorCode[] = ['INVALID_MEDIA_REFERENCE','INVALID_DESTINATIONS','INVALID_DESTINATION','INVALID_CAPTION','INVALID_CONSENT','DUPLICATE_PLATFORM','UNSUPPORTED_MODE','PRIVACY_REQUIRED','INVALID_PRIVACY','INVALID_IDEMPOTENCY_KEY'];
        if (inputErrors.includes(error.code)) throw new DemoHttpError('INVALID_REQUEST',400);
      }
      throw error;
    }
    this.#keys.add(key);
    this.#batches.set(batch.id,batch);
    await runBatch(batch,{instagram:simulated,facebook:simulated,tiktok:simulated});
    return this.view(batch);
  }
  find(id: string) { const batch=this.#batches.get(id); if(!batch) throw new DemoHttpError('NOT_FOUND',404); return this.view(batch); }
  private view(batch:Batch) {
    return { simulation: true, id:batch.id, status:summarize(batch), deliveries:batch.deliveries.map(d=>({
      id:d.id, platform:d.target.platform, mode:d.target.mode, status:d.status, attempts:d.attempts,
      simulatedRemoteId:d.externalId ?? null, errorCode:d.errorCode ?? null
    }))};
  }
}

@Controller('v1')
class DemoController {
  constructor(private readonly service: DemoService) {}
  @Get('health') health(){ return {status:'ok', mode:'simulation', integrationsEnabled:false}; }
  @Post('demo/publications') @HttpCode(200) create(@Body() body:unknown,@Headers('idempotency-key') key:unknown){return this.service.create(body,key);}
  @Get('demo/publications/:id') find(@Param('id') id:string){return this.service.find(id);}
}

@Module({controllers:[DemoController],providers:[DemoService]})
class AppModule {}

export async function createApplication(){
  const app=await NestFactory.create(AppModule,{logger:false,bodyParser:false,abortOnError:false});
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // This development-only API intentionally binds loopback, stores memory-only,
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
    // including reads. A future authenticated deployment needs its own gateway.
    if(!allowedLocalHost(req.headers.host)){sendError(res,403,'FORBIDDEN_HOST');return;}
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
