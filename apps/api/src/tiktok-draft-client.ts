import {validateTikTokCredential,type TikTokCredential} from './tiktok-oauth-client.ts';
const initUrl='https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',statusUrl='https://open.tiktokapis.com/v2/post/publish/status/fetch/';
const maxBytes=100*1024*1024,chunkBytes=10_000_000,maxReply=32*1024;
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_.~-]{1,256}$/.test(x);
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
type Transport=(url:string,options:RequestInit)=>Promise<Response>;
export type DraftFailure='invalid_input'|'authorization_required'|'quota'|'rejected'|'uncertain';
export class DraftError extends Error{constructor(readonly code:DraftFailure){super(code);this.name='DraftError';}}
export type DraftTransfer=Readonly<{publishId:string;uploadUrl:string;size:number;chunkSize:number;chunkCount:number}>;
export type DraftProgress=Readonly<{state:'processing'|'draft_ready'|'published_by_user'|'failed';uploadedBytes?:number}>;
export function draftChunkPlan(size:number){
 if(!Number.isSafeInteger(size)||size<1||size>maxBytes)throw new DraftError('invalid_input');
 const chunkSize=size<=64_000_000?size:chunkBytes;
 const chunkCount=Math.floor(size/chunkSize);
 return {size,chunkSize,chunkCount};
}
export function draftChunkRange(size:number,index:number){
 const p=draftChunkPlan(size);if(!Number.isSafeInteger(index)||index<0||index>=p.chunkCount)throw new DraftError('invalid_input');
 const start=index*p.chunkSize,end=index===p.chunkCount-1?size-1:start+p.chunkSize-1;
 return {start,end,length:end-start+1,last:index===p.chunkCount-1};
}
function uploadEndpoint(value:unknown){
 if(typeof value!=='string'||value.length>4096)throw new DraftError('uncertain');
 let u:URL;try{u=new URL(value);}catch{throw new DraftError('uncertain');}
 if(u.origin!=='https://open-upload.tiktokapis.com'||u.pathname!=='/video/'||u.username||u.password||u.hash||!u.search)throw new DraftError('uncertain');
 return u.href;
}
function checkedTransfer(t:DraftTransfer){
 const p=draftChunkPlan(t.size);
 if(!id(t.publishId)||t.chunkSize!==p.chunkSize||t.chunkCount!==p.chunkCount)throw new DraftError('invalid_input');
 return uploadEndpoint(t.uploadUrl);
}
async function boundedJSON(res:Response){
 if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??''))throw new DraftError('uncertain');
 const reader=res.body?.getReader();if(!reader)throw new DraftError('uncertain');
 const chunks:Uint8Array[]=[];let size=0;try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>maxReply)throw new DraftError('uncertain');chunks.push(next.value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))) as unknown;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
/** Explicit provider operations. Caller must persist init identity and every transfer checkpoint
 * before advancing and never retry an ambiguous initialization. No browser/worker mounting. */
export class TikTokDraftClient{
 constructor(private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){}
 async #json(endpoint:typeof initUrl|typeof statusUrl,credential:TikTokCredential,body:unknown){
  const c=validateTikTokCredential(credential);if(c.accessExpiresAt<=this.now()||!c.scopes.includes('video.upload'))throw new DraftError('authorization_required');
  try{
   const r=await this.send(endpoint,{method:'POST',headers:{authorization:'Bearer '+c.accessToken,'content-type':'application/json; charset=UTF-8',accept:'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(15000)});
   if(r.status>=500||r.status>=300&&r.status<400){await r.body?.cancel().catch(()=>{});throw new DraftError('uncertain');}
   const raw=await boundedJSON(r);
   if(!obj(raw)||!obj(raw.error)||typeof raw.error.code!=='string')throw new DraftError('uncertain');
   const code=raw.error.code;
   if(code==='access_token_invalid'||code==='scope_not_authorized')throw new DraftError('authorization_required');
   if(code==='rate_limit_exceeded'||code==='spam_risk_too_many_pending_share')throw new DraftError('quota');
   if(code==='invalid_param'||code==='invalid_publish_id'||code==='token_not_authorized_for_specified_publish_id'||code==='spam_risk_user_banned_from_posting')throw new DraftError('rejected');
   if(r.status!==200||code!=='ok'||!obj(raw.data))throw new DraftError('uncertain');
   return raw.data;
  }catch(e){if(e instanceof DraftError)throw e;throw new DraftError('uncertain');}
 }
 async initialize(credential:TikTokCredential,size:number):Promise<DraftTransfer>{
  const p=draftChunkPlan(size),data=await this.#json(initUrl,credential,{source_info:{source:'FILE_UPLOAD',video_size:p.size,chunk_size:p.chunkSize,total_chunk_count:p.chunkCount}});
  if(!id(data.publish_id))throw new DraftError('uncertain');
  return Object.freeze({publishId:data.publish_id,uploadUrl:uploadEndpoint(data.upload_url),...p});
 }
 async uploadChunk(transfer:DraftTransfer,index:number,bytes:Uint8Array,mime:'video/mp4'|'video/quicktime'|'video/webm'){
  const endpoint=checkedTransfer(transfer),range=draftChunkRange(transfer.size,index);
  if(!['video/mp4','video/quicktime','video/webm'].includes(mime)||!(bytes instanceof Uint8Array)||bytes.byteLength!==range.length)throw new DraftError('invalid_input');
  try{
   const r=await this.send(endpoint,{method:'PUT',headers:{'content-type':mime,'content-length':String(range.length),'content-range':'bytes '+range.start+'-'+range.end+'/'+transfer.size},body:Buffer.from(bytes),redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(60_000)});
   await r.body?.cancel().catch(()=>{});
   if(r.status!== (range.last?201:206))throw new DraftError('uncertain');
   // Do not advance if the provider's acknowledged offset cannot be proven.
   if(r.headers.get('content-range')!=='bytes 0-'+range.end+'/'+transfer.size)throw new DraftError('uncertain');
   return {uploadedBytes:range.end+1,transferComplete:range.last};
  }catch(e){if(e instanceof DraftError)throw e;throw new DraftError('uncertain');}
 }
 async status(credential:TikTokCredential,publishId:string,size:number):Promise<DraftProgress>{
  if(!id(publishId))throw new DraftError('invalid_input');draftChunkPlan(size);
  const data=await this.#json(statusUrl,credential,{publish_id:publishId}),uploadedBytes=data.uploaded_bytes;
  if(uploadedBytes!==undefined&&(typeof uploadedBytes!=='number'||!Number.isSafeInteger(uploadedBytes)||uploadedBytes<0||uploadedBytes>size))throw new DraftError('uncertain');
  const state=data.status==='PROCESSING_UPLOAD'?'processing':data.status==='SEND_TO_USER_INBOX'?'draft_ready':data.status==='PUBLISH_COMPLETE'?'published_by_user':data.status==='FAILED'?'failed':null;
  if(!state)throw new DraftError('uncertain');return {state,...(typeof uploadedBytes==='number'?{uploadedBytes}:{})};
 }
}
