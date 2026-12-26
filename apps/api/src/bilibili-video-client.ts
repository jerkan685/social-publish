import {signBilibiliHeaders,validateBilibiliCredential,type BilibiliCredential} from './bilibili-oauth-client.ts';

const INIT_URL='https://member.bilibili.com/arcopen/fn/archive/video/init';
const UPLOAD_URL='https://openupos.bilivideo.com/video/v2/upload';
const COMPLETE_URL='https://member.bilibili.com/arcopen/fn/archive/video/complete';
const SUBMIT_URL='https://member.bilibili.com/arcopen/fn/archive/add-by-utoken';
const VIEW_URL='https://member.bilibili.com/arcopen/fn/archive/view';
const CHUNK_SIZE=8*1024*1024;
const MAX_VIDEO_BYTES=100*1024*1024;
const DEFAULT_TID=160; // Life / Daily category on Bilibili Open Platform
const uploadTokenPattern=/^[A-Za-z0-9_.-]{8,256}$/;
const resourceIdPattern=/^[A-Za-z0-9_-]{4,64}$/;
const bounded=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
type Transport=(url:string,init:RequestInit)=>Promise<Response>;

const AUTH_CODES=new Set([-101,10002,10003,10004,10005,10006,10007,10008,10009,10010,10011,10012,10013,40001,40002,40003,40004,40005,40006,70001]);
const QUOTA_CODES=new Set([-509,21001,21002,21003,21070]);
const REJECTED_CODES=new Set([-400,21004,21005,21006,21015,21016]);
const PROCESSING_STATES=new Set([-1,-6,-30,-40,-50]);
const FAILED_STATES=new Set([-2,-3,-4,-16,-100]);

export type BilibiliVideoFailure='invalid_input'|'authorization_required'|'quota'|'rejected'|'uncertain';
export class BilibiliVideoError extends Error{constructor(readonly code:BilibiliVideoFailure){super(code);this.name='BilibiliVideoError';}}
export type BilibiliTransfer=Readonly<{uploadToken:string;size:number;chunkSize:number;chunkCount:number}>;

export function bilibiliChunkPlan(size:number):{size:number;chunkSize:number;chunkCount:number}{
 if(!Number.isSafeInteger(size)||size<1||size>MAX_VIDEO_BYTES)throw new BilibiliVideoError('invalid_input');
 if(size<=CHUNK_SIZE)return {size,chunkSize:size,chunkCount:1};
 return {size,chunkSize:CHUNK_SIZE,chunkCount:Math.ceil(size/CHUNK_SIZE)};
}

export function bilibiliChunkRange(size:number,index:number):{start:number;end:number;length:number;last:boolean}{
 const plan=bilibiliChunkPlan(size);
 if(!Number.isSafeInteger(index)||index<0||index>=plan.chunkCount)throw new BilibiliVideoError('invalid_input');
 const start=index*plan.chunkSize,last=index===plan.chunkCount-1,end=last?size-1:start+plan.chunkSize-1;
 return {start,end,length:end-start+1,last};
}

export function bilibiliTitleFromCaption(caption:string):string{
 if(typeof caption!=='string'||caption.includes('\0')||[...caption].length>2000)throw new BilibiliVideoError('invalid_input');
 const firstLine=caption.split(/\r?\n/).map(x=>x.trim()).find(Boolean)??'Video';
 return [...firstLine].slice(0,80).join('').trim()||'Video';
}

export function bilibiliTagFromCaption(caption:string):string{
 if(typeof caption!=='string'||caption.includes('\0')||[...caption].length>2000)throw new BilibiliVideoError('invalid_input');
 const found=new Set<string>();
 for(const match of caption.matchAll(/#([\p{L}\p{N}_-]{1,20})/gu)){
  if(found.size>=10)break;
  found.add(match[1]);
 }
 return found.size?[...found].join(','):'video';
}

async function readJson(res:Response):Promise<Record<string,unknown>>{
 if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||!res.body){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('uncertain');}
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){
   const n=await reader.read();
   if(n.done)break;
   size+=n.value.length;
   if(size>32*1024)throw new BilibiliVideoError('uncertain');
   chunks.push(n.value);
  }
  const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(!record(v))throw new BilibiliVideoError('uncertain');
  return v;
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

function classifyCode(code:number):BilibiliVideoFailure{
 if(AUTH_CODES.has(code))return 'authorization_required';
 if(QUOTA_CODES.has(code))return 'quota';
 if(REJECTED_CODES.has(code))return 'rejected';
 return 'uncertain';
}

async function parseArcOpenResponse(res:Response):Promise<Record<string,unknown>>{
 if(res.status===401||res.status===403){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('authorization_required');}
 if(res.status===429){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('quota');}
 if(res.status>=500||(res.status>=300&&res.status<400)){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('uncertain');}
 if(res.status===400||res.status===422){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('rejected');}
 if(res.status!==200){await res.body?.cancel().catch(()=>{});throw new BilibiliVideoError('uncertain');}
 const body=await readJson(res);
 if(typeof body.code!=='number'||!Number.isSafeInteger(body.code))throw new BilibiliVideoError('uncertain');
 if(body.code!==0)throw new BilibiliVideoError(classifyCode(body.code));
 return body;
}

/** Official Bilibili Open Platform ArcOpen video submission client. */
export class BilibiliVideoClient{
 readonly #clientId:string;
 readonly #clientSecret:string;
 constructor(config:Readonly<{clientId:string;clientSecret:string}>,private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){
  if(!bounded(config.clientId,256)||!bounded(config.clientSecret,512))throw new BilibiliVideoError('invalid_input');
  this.#clientId=config.clientId;
  this.#clientSecret=config.clientSecret;
 }
 #credential(raw:BilibiliCredential){
  try{const c=validateBilibiliCredential(raw);if(c.accessExpiresAt<=this.now())throw new Error();return c;}
  catch{throw new BilibiliVideoError('authorization_required');}
 }
 #sign(accessToken:string,body:string){
  return signBilibiliHeaders({clientId:this.#clientId,clientSecret:this.#clientSecret,accessToken,body,timestampSec:Math.floor(this.now()/1000)});
 }
 async initialize(raw:BilibiliCredential,size:number):Promise<BilibiliTransfer>{
  const c=this.#credential(raw),plan=bilibiliChunkPlan(size);
  const body=JSON.stringify({name:'video.mp4',utype:'0'});
  let res:Response;
  try{
   res=await this.send(INIT_URL,{method:'POST',headers:this.#sign(c.accessToken,body),body,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new BilibiliVideoError('uncertain');}
  const parsed=await parseArcOpenResponse(res);
  if(!record(parsed.data)||typeof parsed.data.upload_token!=='string'||!uploadTokenPattern.test(parsed.data.upload_token))throw new BilibiliVideoError('uncertain');
  return Object.freeze({uploadToken:parsed.data.upload_token,...plan});
 }
 /** Raw binary upload to Bilibili CDN. Never sends access-token or ArcOpen signature headers. */
 async uploadChunk(transfer:BilibiliTransfer,index:number,bytes:Uint8Array):Promise<{uploadedBytes:number;transferComplete:boolean}>{
  if(!transfer||typeof transfer.uploadToken!=='string'||!uploadTokenPattern.test(transfer.uploadToken))throw new BilibiliVideoError('invalid_input');
  const range=bilibiliChunkRange(transfer.size,index);
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==range.length)throw new BilibiliVideoError('invalid_input');
  const url=`${UPLOAD_URL}?upload_token=${encodeURIComponent(transfer.uploadToken)}&part_number=${index+1}`;
  let res:Response;
  try{
   res=await this.send(url,{method:'POST',headers:{'content-type':'application/octet-stream','content-length':String(bytes.byteLength),accept:'application/json','cache-control':'no-store'},body:new Uint8Array(bytes),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(60_000)});
  }catch{throw new BilibiliVideoError('uncertain');}
  await parseArcOpenResponse(res);
  return {uploadedBytes:range.end+1,transferComplete:range.last};
 }
 async completeUpload(raw:BilibiliCredential,transfer:BilibiliTransfer):Promise<void>{
  const c=this.#credential(raw);
  if(!transfer||typeof transfer.uploadToken!=='string'||!uploadTokenPattern.test(transfer.uploadToken))throw new BilibiliVideoError('invalid_input');
  const url=`${COMPLETE_URL}?upload_token=${encodeURIComponent(transfer.uploadToken)}`;
  const body='{}';
  let res:Response;
  try{
   res=await this.send(url,{method:'POST',headers:this.#sign(c.accessToken,body),body,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new BilibiliVideoError('uncertain');}
  await parseArcOpenResponse(res);
 }
 async submit(raw:BilibiliCredential,transfer:BilibiliTransfer,title:string,description:string,tag:string,tid=DEFAULT_TID):Promise<{resourceId:string}>{
  const c=this.#credential(raw);
  if(!transfer||typeof transfer.uploadToken!=='string'||!uploadTokenPattern.test(transfer.uploadToken))throw new BilibiliVideoError('invalid_input');
  if(typeof title!=='string'||title.trim().length<1||[...title].length>80||title.includes('\0'))throw new BilibiliVideoError('invalid_input');
  if(typeof description!=='string'||[...description].length>2000||description.includes('\0'))throw new BilibiliVideoError('invalid_input');
  if(typeof tag!=='string'||tag.trim().length<1||[...tag].length>200||tag.includes('\0'))throw new BilibiliVideoError('invalid_input');
  if(!Number.isSafeInteger(tid)||tid<1||tid>9999)throw new BilibiliVideoError('invalid_input');
  const url=`${SUBMIT_URL}?upload_token=${encodeURIComponent(transfer.uploadToken)}`;
  const body=JSON.stringify({title:title.trim(),desc:description,tag:tag.trim(),tid,copyright:1});
  let res:Response;
  try{
   res=await this.send(url,{method:'POST',headers:this.#sign(c.accessToken,body),body,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new BilibiliVideoError('uncertain');}
  const parsed=await parseArcOpenResponse(res);
  if(!record(parsed.data)||typeof parsed.data.resource_id!=='string'||!resourceIdPattern.test(parsed.data.resource_id))throw new BilibiliVideoError('uncertain');
  return {resourceId:parsed.data.resource_id};
 }
 async status(raw:BilibiliCredential,resourceId:string):Promise<{state:'processing'|'published'|'failed'}>{
  const c=this.#credential(raw);
  if(typeof resourceId!=='string'||!resourceIdPattern.test(resourceId))throw new BilibiliVideoError('invalid_input');
  const url=`${VIEW_URL}?resource_id=${encodeURIComponent(resourceId)}`;
  let res:Response;
  try{
   res=await this.send(url,{method:'GET',headers:this.#sign(c.accessToken,''),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new BilibiliVideoError('uncertain');}
  const parsed=await parseArcOpenResponse(res);
  if(!record(parsed.data)||!record(parsed.data.video_info)||typeof parsed.data.video_info.state!=='number'||!Number.isSafeInteger(parsed.data.video_info.state))throw new BilibiliVideoError('uncertain');
  const state=parsed.data.video_info.state;
  if(state===0)return {state:'published'};
  if(PROCESSING_STATES.has(state))return {state:'processing'};
  if(FAILED_STATES.has(state))return {state:'failed'};
  throw new BilibiliVideoError('uncertain');
 }
}
