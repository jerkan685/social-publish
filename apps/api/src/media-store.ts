import {createHash,randomUUID} from 'node:crypto';
import {mkdir,chmod,readdir,lstat,open,realpath,writeFile,rename,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {Readable} from 'node:stream';
import {resolve,dirname,sep,isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {MAX_MEDIA_BYTES,MEDIA_UUID,SHA256,validateMediaInfo,validateMediaReceipt,type MediaReceipt} from '../../../packages/domain/src/media.ts';
export type MediaErrorCode='MEDIA_INVALID'|'MEDIA_TOO_LARGE'|'MEDIA_MISMATCH'|'MEDIA_REJECTED'|'MEDIA_UNAVAILABLE'|'MEDIA_LIMIT'|'MEDIA_BUSY'|'MEDIA_NOT_FOUND';
export class MediaError extends Error{constructor(readonly code:MediaErrorCode){super(code);}}
const ttl=24*60*60*1000,MAX_TOTAL=1024*1024*1024,MAX_WORKSPACE=300*1024*1024;
const exists=async(path:string)=>{try{return await lstat(path);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}};
export function mediaConfig(env:NodeJS.ProcessEnv):string|null{
 const mode=env.SOCIAL_MEDIA_MODE??'off';if(mode==='off')return null;
 const root=env.SOCIAL_MEDIA_ROOT;if(mode!=='local'||!root||!isAbsolute(root)||resolve(root)===resolve('/'))throw new MediaError('MEDIA_UNAVAILABLE');return resolve(root);
}
function id(value:unknown):string{if(typeof value!=='string'||!MEDIA_UUID.test(value))throw new MediaError('MEDIA_INVALID');return value;}
// Only resolve one child at a time, with an explicit path separator boundary.
// The UUID allowlist is independent of the normalized containment check.
function child(base:string,name:string):string{
 const path=resolve(base,name);
 if(!path.startsWith(base+sep)||dirname(path)!==base)throw new MediaError('MEDIA_INVALID');
 return path;
}
async function checkedDirectory(path:string,optional=false){
 const stat=await exists(path);if(!stat&&optional)return false;
 if(!stat?.isDirectory()||await realpath(path)!==path)throw new MediaError('MEDIA_UNAVAILABLE');
 return true;
}
// Validate the actual open file descriptor (not a prior path stat). Refuse symlinks and aliases.
async function openPrivateFile(path:string){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const stat=await file.stat();if(!stat.isFile()||stat.nlink!==1)throw new MediaError('MEDIA_UNAVAILABLE');return {file,stat};}
 catch(e){await file.close();throw e;}
}
async function smallJson(path:string):Promise<unknown>{
 const {file,stat}=await openPrivateFile(path);
 try{if(stat.size>4096)throw new MediaError('MEDIA_UNAVAILABLE');const data=Buffer.alloc(4097);let n=0;
  while(n<data.length){const part=await file.read(data,n,data.length-n,n);if(!part.bytesRead)break;n+=part.bytesRead;}
  if(n>4096||n!==stat.size)throw new MediaError('MEDIA_UNAVAILABLE');
  return JSON.parse(data.subarray(0,n).toString('utf8'));
 }finally{await file.close();}
}
export function parseUpload(bytes:unknown,sha:unknown,contentType:unknown,encoding:unknown,contentLength:unknown){
 if(typeof contentType!=='string'||contentType.toLowerCase()!=='application/octet-stream'||(encoding!==undefined&&encoding!=='identity')||typeof sha!=='string'||!SHA256.test(sha)||typeof bytes!=='string'||!/^\d{1,9}$/.test(bytes)||Number(bytes)<1)throw new MediaError('MEDIA_INVALID');
 const size=Number(bytes);if(size>MAX_MEDIA_BYTES)throw new MediaError('MEDIA_TOO_LARGE');
 if(contentLength!==undefined&&(typeof contentLength!=='string'||!/^\d+$/.test(contentLength)||Number(contentLength)!==size))throw new MediaError('MEDIA_MISMATCH');return {size,sha};
}
/** Single-instance local adapter. Immutable directory promotion keeps metadata and bytes together. */
export class LocalMediaStore{
 private busy=false;private sweepTimer?:ReturnType<typeof setInterval>;
 readonly incoming:string;readonly ready:string;
 private readonly root:string;
 constructor(root:string,private readonly now=()=>Date.now(),private readonly probeTimeout=25000){
  if(!isAbsolute(root)||resolve(root)===resolve('/'))throw new MediaError('MEDIA_UNAVAILABLE');
  this.root=resolve(root);this.incoming=child(this.root,'incoming');this.ready=child(this.root,'ready');
 }
 private async directory(path:string,mode=0o700){await mkdir(path,{recursive:true,mode});await checkedDirectory(path);}
 private async readyRoot(){await checkedDirectory(this.root);await checkedDirectory(this.ready);}
 private async incomingRoot(){await checkedDirectory(this.root);await checkedDirectory(this.incoming);}
 async init(){try{await this.directory(this.root,0o710);await this.directory(this.incoming,0o750);await this.directory(this.ready);await this.sweep();this.sweepTimer=setInterval(()=>{void this.sweep().catch(()=>{});},60_000);this.sweepTimer.unref();}catch{throw new MediaError('MEDIA_UNAVAILABLE');}}
 private workspace(w:string){return child(this.ready,id(w));}
 private path(w:string,a:string){return child(this.workspace(w),id(a));}
 private async removeReady(w:string,a:string){await this.readyRoot();const path=this.path(w,a);await checkedDirectory(path);await rm(path,{recursive:true});}
 private async removeIncoming(path:string,force=false){await this.incomingRoot();if(await checkedDirectory(path,true))await rm(path,{recursive:true,force});}
 private async read(w:string,a:string,allowExpired=false):Promise<MediaReceipt|null>{
  await this.readyRoot();const workspace=this.workspace(w);if(!await checkedDirectory(workspace,true))return null;
  const path=this.path(w,a);if(!await checkedDirectory(path,true))return null;
  const receipt=validateMediaReceipt(await smallJson(child(path,'metadata.json')));
  const file=await lstat(child(path,'video.bin'));
  if(!file.isFile()||file.nlink!==1||receipt.id!==a||receipt.bytes!==file.size)throw new MediaError('MEDIA_UNAVAILABLE');
  return allowExpired||Date.parse(receipt.expiresAt)>this.now()?receipt:null;
 }
 private async all(){
  await this.readyRoot();const rows:{workspace:string;receipt:MediaReceipt}[]=[];
  for(const w of await readdir(this.ready,{withFileTypes:true})){
   if(!w.isDirectory()||!MEDIA_UUID.test(w.name))throw new MediaError('MEDIA_UNAVAILABLE');
   const workspace=this.workspace(w.name);await checkedDirectory(workspace);
   for(const a of await readdir(workspace,{withFileTypes:true})){
    if(!a.isDirectory()||!MEDIA_UUID.test(a.name)||rows.length>=100)throw new MediaError('MEDIA_UNAVAILABLE');
    const receipt=await this.read(w.name,a.name,true);if(receipt)rows.push({workspace:w.name,receipt});
   }
  }return rows;
 }
 async close(){if(this.sweepTimer)clearInterval(this.sweepTimer);}
 private async sweep(){if(this.busy)return;this.busy=true;try{for(const row of await this.all())if(Date.parse(row.receipt.expiresAt)<=this.now())await this.removeReady(row.workspace,row.receipt.id);await this.incomingRoot();for(const entry of await readdir(this.incoming,{withFileTypes:true})){if(!entry.isDirectory()||!MEDIA_UUID.test(entry.name))throw new MediaError('MEDIA_UNAVAILABLE');const p=child(this.incoming,id(entry.name));await checkedDirectory(p);if(this.now()-(await lstat(p)).mtimeMs>60*60_000)await this.removeIncoming(p);}}finally{this.busy=false;}}
 private async quota(workspace:string,size:number){
  const rows=await this.all();let total=0,own=0,count=0,active=0;
  for(const row of rows){if(Date.parse(row.receipt.expiresAt)<=this.now()){await this.removeReady(row.workspace,row.receipt.id);continue;}active++;total+=row.receipt.bytes;if(row.workspace===workspace){own+=row.receipt.bytes;count++;}}
  // Crash leftovers only; normal failed uploads are removed in finally.
  await this.incomingRoot();for(const entry of await readdir(this.incoming,{withFileTypes:true})){if(!entry.isDirectory()||!MEDIA_UUID.test(entry.name))throw new MediaError('MEDIA_UNAVAILABLE');const p=child(this.incoming,id(entry.name));await checkedDirectory(p);const st=await lstat(p);if(this.now()-st.mtimeMs>60*60_000)await this.removeIncoming(p);else{const f=await exists(child(p,'video.bin'));if(f?.isFile())total+=f.size;}}
  if(total+size>MAX_TOTAL||own+size>MAX_WORKSPACE||count>=10||active>=100)throw new MediaError('MEDIA_LIMIT');
 }
 private async report(dir:string){
  const deadline=Date.now()+this.probeTimeout,path=child(dir,'report.json');
  while(Date.now()<deadline){const st=await exists(path);if(st){if(!st.isFile()||st.size>4096)throw new MediaError('MEDIA_UNAVAILABLE');await checkedDirectory(dir);const raw=await smallJson(path);if(!raw||typeof raw!=='object'||!('ok' in raw)||raw.ok!==true||!('info' in raw))throw new MediaError('MEDIA_REJECTED');return validateMediaInfo(raw.info);}await delay(125);}
  throw new MediaError('MEDIA_UNAVAILABLE');
 }
 async upload(workspace:string,asset:string,size:number,sha:string,stream:AsyncIterable<Uint8Array>,signal?:AbortSignal):Promise<MediaReceipt>{
  id(workspace);id(asset);if(this.busy)throw new MediaError('MEDIA_BUSY');this.busy=true;let job:string|undefined;
  try{
   if(!Number.isSafeInteger(size)||size<1||size>MAX_MEDIA_BYTES||!SHA256.test(sha))throw new MediaError('MEDIA_INVALID');
   const existing=await this.read(workspace,asset,true);
   if(existing&&Date.parse(existing.expiresAt)>this.now()){
    if(existing.bytes!==size||existing.sha256!==sha)throw new MediaError('MEDIA_MISMATCH');
    // Read and verify replay bytes too, without allocating the file or creating another object.
    const h=createHash('sha256');let n=0;for await(const chunk of stream){if(signal?.aborted)throw new MediaError('MEDIA_UNAVAILABLE');n+=chunk.byteLength;if(n>size)throw new MediaError('MEDIA_MISMATCH');h.update(chunk);}
    if(n!==size||h.digest('hex')!==sha)throw new MediaError('MEDIA_MISMATCH');return existing;
   }
   await this.quota(workspace,size);await this.directory(this.workspace(workspace));job=child(this.incoming,randomUUID());await mkdir(job,{mode:0o770});await chmod(job,0o1770);
   const file=await open(child(job,'video.bin'),'wx',0o640);const h=createHash('sha256');let total=0;
   try{for await(const chunk of stream){if(signal?.aborted)throw new MediaError('MEDIA_UNAVAILABLE');total+=chunk.byteLength;if(total>size||total>MAX_MEDIA_BYTES)throw new MediaError('MEDIA_MISMATCH');h.update(chunk);let offset=0;while(offset<chunk.byteLength){const result=await file.write(chunk,offset,chunk.byteLength-offset);if(!result.bytesWritten)throw new MediaError('MEDIA_UNAVAILABLE');offset+=result.bytesWritten;}}await file.sync();}finally{await file.close();}
   if(total!==size||h.digest('hex')!==sha)throw new MediaError('MEDIA_MISMATCH');
   await this.incomingRoot();await checkedDirectory(job);
   await writeFile(child(job,'input.ready'),'ready',{mode:0o640,flag:'wx'});
   const info=await this.report(job);await this.incomingRoot();await checkedDirectory(job);if(signal?.aborted)throw new MediaError('MEDIA_UNAVAILABLE');
   const created=this.now(),receipt:MediaReceipt={id:asset,sha256:sha,bytes:size,createdAt:new Date(created).toISOString(),expiresAt:new Date(created+ttl).toISOString(),info};
   // Keep incoming marker/report until promotion so the validator cannot reprocess the job.
   await writeFile(child(job,'metadata.json'),JSON.stringify(receipt),{mode:0o600,flag:'wx'});
   await this.readyRoot();await checkedDirectory(this.workspace(workspace));await this.incomingRoot();await checkedDirectory(job);
   await rename(job,this.path(workspace,asset));job=undefined;
   return receipt;
  }catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}finally{if(job)await this.removeIncoming(job,true).catch(()=>{});this.busy=false;}
 }
 async get(workspace:string,asset:string){try{const receipt=await this.read(workspace,asset);if(!receipt)throw new MediaError('MEDIA_NOT_FOUND');return receipt;}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}}
 async list(workspace:string){try{await this.readyRoot();if(!await checkedDirectory(this.workspace(workspace),true))return [];const rows:MediaReceipt[]=[];for(const item of await readdir(this.workspace(workspace),{withFileTypes:true})){if(!item.isDirectory()||!MEDIA_UUID.test(item.name))throw new MediaError('MEDIA_UNAVAILABLE');const row=await this.read(workspace,item.name);if(row)rows.push(row);}return rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}}
 async delete(workspace:string,asset:string){if(this.busy)throw new MediaError('MEDIA_BUSY');this.busy=true;try{if(!await this.read(workspace,asset,true))throw new MediaError('MEDIA_NOT_FOUND');await this.removeReady(workspace,asset);return {ok:true};}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}finally{this.busy=false;}}
 /** Queue worker uses the same checked path and descriptor as the API, not an independent path. */
 async withVerifiedFile<T>(workspace:string,asset:string,sha:string,work:(file:{receipt:MediaReceipt;readRange:(start:number,length:number)=>Promise<Uint8Array>;stream:(start?:number,end?:number)=>ReadableStream<Uint8Array>})=>Promise<T>){
  const receipt=await this.get(workspace,asset);if(receipt.sha256!==sha)throw new MediaError('MEDIA_MISMATCH');
  const path=this.path(workspace,asset);await checkedDirectory(path);
  const {file,stat}=await openPrivateFile(child(path,'video.bin'));
  const range=(start:number,length:number)=>{if(!Number.isSafeInteger(start)||!Number.isSafeInteger(length)||start<0||length<1||start+length>receipt.bytes)throw new MediaError('MEDIA_INVALID');};
  try{if(stat.size!==receipt.bytes)throw new MediaError('MEDIA_MISMATCH');
   const hash=createHash('sha256'),buffer=Buffer.alloc(64*1024);let bytes=0;
   while(bytes<=receipt.bytes){const read=await file.read(buffer,0,Math.min(buffer.length,receipt.bytes+1-bytes),bytes);if(!read.bytesRead)break;bytes+=read.bytesRead;if(bytes>receipt.bytes)throw new MediaError('MEDIA_MISMATCH');hash.update(buffer.subarray(0,read.bytesRead));}
   if(bytes!==receipt.bytes||hash.digest('hex')!==sha)throw new MediaError('MEDIA_MISMATCH');
   return await work({receipt,readRange:async(start,length)=>{range(start,length);const out=Buffer.alloc(length);let n=0;while(n<length){const part=await file.read(out,n,length-n,start+n);if(!part.bytesRead)throw new MediaError('MEDIA_MISMATCH');n+=part.bytesRead;}return out;},stream:(start=0,end=receipt.bytes-1)=>{range(start,end-start+1);return Readable.toWeb(file.createReadStream({start,end,autoClose:false})) as ReadableStream<Uint8Array>;}});
  }finally{await file.close();}
 }
 async verifyContent(workspace:string,asset:string,sha:string){await this.withVerifiedFile(workspace,asset,sha,async()=>{});}
 async assertReady(workspace:string,asset:string,sha:string){const file=await this.get(workspace,asset);if(file.sha256!==sha)throw new MediaError('MEDIA_MISMATCH');}
}
