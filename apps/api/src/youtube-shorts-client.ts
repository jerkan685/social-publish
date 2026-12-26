import {validateYouTubeCredential,type YouTubeCredential} from './youtube-oauth-client.ts';

const UPLOAD_INIT='https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const VIDEOS_URL='https://www.googleapis.com/youtube/v3/videos';
const CHUNK_SIZE=8*1024*1024; // Exact multiple of 256 KiB required by YouTube Resumable Upload API.
const MAX_VIDEO_BYTES=100*1024*1024;
const videoIdPattern=/^[A-Za-z0-9_-]{6,64}$/;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
type Transport=(url:string,init:RequestInit)=>Promise<Response>;

export type YouTubePrivacy='public'|'unlisted'|'private';
export type YouTubeFailure='invalid_input'|'authorization_required'|'quota'|'rejected'|'uncertain';
export class YouTubeError extends Error{constructor(readonly code:YouTubeFailure){super(code);this.name='YouTubeError';}}
export type YouTubeTransfer=Readonly<{uploadUrl:string;size:number;chunkSize:number;chunkCount:number}>;

export function youtubeChunkPlan(size:number):{size:number;chunkSize:number;chunkCount:number}{
 if(!Number.isSafeInteger(size)||size<1||size>MAX_VIDEO_BYTES)throw new YouTubeError('invalid_input');
 if(size<=CHUNK_SIZE)return {size,chunkSize:size,chunkCount:1};
 return {size,chunkSize:CHUNK_SIZE,chunkCount:Math.ceil(size/CHUNK_SIZE)};
}
export function youtubeChunkRange(size:number,index:number):{start:number;end:number;length:number;last:boolean}{
 const plan=youtubeChunkPlan(size);
 if(!Number.isSafeInteger(index)||index<0||index>=plan.chunkCount)throw new YouTubeError('invalid_input');
 const start=index*plan.chunkSize,last=index===plan.chunkCount-1,end=last?size-1:start+plan.chunkSize-1;
 return {start,end,length:end-start+1,last};
}
export function youtubeTitleFromCaption(caption:string):string{
 if(typeof caption!=='string'||caption.includes('\0')||[...caption].length>5000)throw new YouTubeError('invalid_input');
 const firstLine=caption.split(/\r?\n/).map(x=>x.trim()).find(Boolean)??'YouTube Short';
 if(firstLine.includes('<')||firstLine.includes('>'))throw new YouTubeError('invalid_input');
 return [...firstLine].slice(0,100).join('').trim()||'YouTube Short';
}
function validUploadUrl(raw:string|null):string{
 if(!raw||raw.length>2048)throw new YouTubeError('uncertain');
 let u:URL;try{u=new URL(raw);}catch{throw new YouTubeError('uncertain');}
 if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||u.port||u.username||u.password||u.hash||u.pathname!=='/upload/youtube/v3/videos'||!u.search)throw new YouTubeError('uncertain');
 return u.href;
}
async function readJson(res:Response):Promise<Record<string,unknown>>{
 if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||!res.body){await res.body?.cancel().catch(()=>{});throw new YouTubeError('uncertain');}
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const n=await reader.read();if(n.done)break;size+=n.value.length;if(size>32*1024)throw new YouTubeError('uncertain');chunks.push(n.value);}
  const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(!record(v))throw new YouTubeError('uncertain');return v;
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function classifyError(res:Response):Promise<never>{
 if(res.status===401){await res.body?.cancel().catch(()=>{});throw new YouTubeError('authorization_required');}
 if(res.status===429){await res.body?.cancel().catch(()=>{});throw new YouTubeError('quota');}
 if(res.status>=500||(res.status>=300&&res.status<400)){await res.body?.cancel().catch(()=>{});throw new YouTubeError('uncertain');}
 let body:Record<string,unknown>|null=null;try{body=await readJson(res);}catch{}
 const reasons:string[]=[];
 if(body&&record(body.error)&&Array.isArray(body.error.errors)){
  for(const item of body.error.errors)if(record(item)&&typeof item.reason==='string')reasons.push(item.reason);
 }
 if(reasons.some(r=>['quotaExceeded','uploadLimitExceeded','rateLimitExceeded'].includes(r)))throw new YouTubeError('quota');
 if(reasons.some(r=>['authError','insufficientPermissions','forbidden'].includes(r)))throw new YouTubeError('authorization_required');
 if(res.status===400||res.status===422)throw new YouTubeError('rejected');
 if(res.status===403)throw new YouTubeError('authorization_required');
 throw new YouTubeError('uncertain');
}
/** Official YouTube Data API v3 Resumable Upload client for YouTube Shorts. */
export class YouTubeShortsClient{
 constructor(private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){}
 #credential(raw:YouTubeCredential){
  try{const c=validateYouTubeCredential(raw);if(c.accessExpiresAt<=this.now())throw new Error();return c;}
  catch{throw new YouTubeError('authorization_required');}
 }
 async initialize(raw:YouTubeCredential,size:number,title:string,description:string,privacyStatus:YouTubePrivacy='private'):Promise<YouTubeTransfer>{
  const c=this.#credential(raw),plan=youtubeChunkPlan(size);
  if(typeof title!=='string'||title.trim().length<1||[...title].length>100||title.includes('<')||title.includes('>')||title.includes('\0'))throw new YouTubeError('invalid_input');
  if(typeof description!=='string'||[...description].length>5000||description.includes('\0')||!['public','unlisted','private'].includes(privacyStatus))throw new YouTubeError('invalid_input');
  let res:Response;
  try{
   res=await this.send(UPLOAD_INIT,{method:'POST',headers:{authorization:'Bearer '+c.accessToken,'content-type':'application/json; charset=UTF-8',accept:'application/json','x-upload-content-length':String(size),'x-upload-content-type':'video/mp4'},body:JSON.stringify({snippet:{title:title.trim(),description,categoryId:'22'},status:{privacyStatus,selfDeclaredMadeForKids:false}}),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new YouTubeError('uncertain');}
  if(res.status!==200&&res.status!==201)return classifyError(res);
  const uploadUrl=validUploadUrl(res.headers.get('location'));
  await res.body?.cancel().catch(()=>{});
  return Object.freeze({uploadUrl,...plan});
 }
 async uploadChunk(raw:YouTubeCredential,transfer:YouTubeTransfer,index:number,bytes:Uint8Array):Promise<{complete:false;uploadedBytes:number}|{complete:true;videoId:string}>{
  const c=this.#credential(raw),url=validUploadUrl(transfer.uploadUrl),range=youtubeChunkRange(transfer.size,index);
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==range.length)throw new YouTubeError('invalid_input');
  let res:Response;
  try{
   res=await this.send(url,{method:'PUT',headers:{authorization:'Bearer '+c.accessToken,'content-type':'video/mp4','content-length':String(bytes.byteLength),'content-range':`bytes ${range.start}-${range.end}/${transfer.size}`,accept:'application/json'},body:new Uint8Array(bytes),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(60_000)});
  }catch{throw new YouTubeError('uncertain');}
  if(!range.last){
   if(res.status===308){
    const ack=res.headers.get('range');await res.body?.cancel().catch(()=>{});
    const m=/^bytes=0-(\d+)$/.exec(ack??'');
    if(!m||Number(m[1])!==range.end)throw new YouTubeError('uncertain');
    return {complete:false,uploadedBytes:range.end+1};
   }
   return classifyError(res);
  }
  if(res.status!==200&&res.status!==201)return classifyError(res);
  const body=await readJson(res);
  if(typeof body.id!=='string'||!videoIdPattern.test(body.id))throw new YouTubeError('uncertain');
  return {complete:true,videoId:body.id};
 }
 async status(raw:YouTubeCredential,videoId:string):Promise<{state:'processing'|'published'|'failed'}>{
  const c=this.#credential(raw);
  if(typeof videoId!=='string'||!videoIdPattern.test(videoId))throw new YouTubeError('invalid_input');
  let res:Response;
  try{
   res=await this.send(VIDEOS_URL+'?part=status&id='+encodeURIComponent(videoId),{method:'GET',headers:{authorization:'Bearer '+c.accessToken,accept:'application/json'},redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  }catch{throw new YouTubeError('uncertain');}
  if(res.status!==200)return classifyError(res);
  const body=await readJson(res);
  if(!Array.isArray(body.items)||body.items.length!==1||!record(body.items[0])||body.items[0].id!==videoId||!record(body.items[0].status))throw new YouTubeError('uncertain');
  const uploadStatus=String(body.items[0].status.uploadStatus??'');
  if(uploadStatus==='processed')return {state:'published'};
  if(uploadStatus==='uploaded')return {state:'processing'};
  if(['failed','rejected','deleted'].includes(uploadStatus))return {state:'failed'};
  throw new YouTubeError('uncertain');
 }
}
