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

type ApiErrorCode = 'INVALID_REQUEST' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CAPACITY_EXCEEDED' | 'PAYLOAD_TOO_LARGE' | 'INTERNAL_ERROR';
const messages: Record<ApiErrorCode, string> = {
  INVALID_REQUEST: 'Revisá los datos, destinos y consentimiento.',
  IDEMPOTENCY_CONFLICT: 'La misma clave ya identifica otra solicitud.',
  NOT_FOUND: 'No se encontró la publicación.',
  CAPACITY_EXCEEDED: 'La capacidad de la demo está completa. Reiniciá la demo.',
  PAYLOAD_TOO_LARGE: 'El cuerpo de solicitud supera el límite.',
  INTERNAL_ERROR: 'No pudimos procesar la solicitud.'
};
class DemoHttpError extends HttpException {
  constructor(readonly code: ApiErrorCode, status: number) { super(messages[code], status); }
}
function invalid(): never { throw new DemoHttpError('INVALID_REQUEST',400); }

@Catch()
class SafeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp(), request = ctx.getRequest<ExpressRequest>(), response = ctx.getResponse<Response>();
    let status = 500, code: ApiErrorCode = 'INTERNAL_ERROR';
    if (exception instanceof DemoHttpError) { status = exception.getStatus(); code = exception.code; }
    else if (exception instanceof HttpException) {
      status = exception.getStatus();
      if (status === 400) code = 'INVALID_REQUEST';
      if (status === 404) code = 'NOT_FOUND';
      if (status === 413) code = 'PAYLOAD_TOO_LARGE';
    } else if (typeof exception === 'object' && exception !== null && 'status' in exception && exception.status === 413) {
      status = 413; code = 'PAYLOAD_TOO_LARGE';
    }
    if (!response.headersSent) response.status(status).json({ error: { code, message: messages[code], requestId: request.res?.getHeader('X-Request-Id') ?? randomUUID() }});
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
    if (!this.#keys.has(key) && this.#keys.size>=200) throw new DemoHttpError('CAPACITY_EXCEEDED',503);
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
  // This development-only API intentionally binds loopback, stores memory-only,
  // uses no social credentials, and accepts no user-defined hosts/account IDs.
  app.use((req:ExpressRequest,res:Response,next:()=>void)=>{
    res.setHeader('X-Request-Id',randomUUID());
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    // Reject cross-origin and browser form submissions in local demo API.
    if (req.method==='POST' && (req.headers.origin || !req.is('application/json'))) {
      res.status(400).json({error:{code:'INVALID_REQUEST',message:messages.INVALID_REQUEST,requestId:res.getHeader('X-Request-Id')}}); return;
    }
    next();
  });
  app.use(json({limit:'32kb',strict:true}));
  app.useGlobalFilters(new SafeFilter());
  return app;
}
