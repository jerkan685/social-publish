import {createHash,randomUUID} from 'node:crypto';
import {mkdir,chmod,readdir,lstat,open,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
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
export function parseUpload(bytes:unknown,sha:unknown,contentType:unknown,encoding:unknown,contentLength:unknown){
 if(typeof contentType!=='string'||contentType.toLowerCase()!=='application/octet-stream'||(encoding!==undefined&&encoding!=='identity')||typeof sha!=='string'||!SHA256.test(sha)||typeof bytes!=='string'||!/^\d{1,9}$/.test(bytes)||Number(bytes)<1)throw new MediaError('MEDIA_INVALID');
 const size=Number(bytes);if(size>MAX_MEDIA_BYTES)throw new MediaError('MEDIA_TOO_LARGE');
 if(contentLength!==undefined&&(typeof contentLength!=='string'||!/^\d+$/.test(contentLength)||Number(contentLength)!==size))throw new MediaError('MEDIA_MISMATCH');return {size,sha};
}
/** Single-instance local adapter. Immutable directory promotion keeps metadata and bytes together. */
export class LocalMediaStore{
 private busy=false;private sweepTimer?:ReturnType<typeof setInterval>;
 readonly incoming:string;readonly ready:string;
 constructor(private readonly root:string,private readonly now=()=>Date.now(),private readonly probeTimeout=25000){
  this.incoming=join(root,'incoming');this.ready=join(root,'ready');
 }
 private async directory(path:string,mode=0o700){await mkdir(path,{recursive:true,mode});if(!(await lstat(path)).isDirectory())throw new MediaError('MEDIA_UNAVAILABLE');}
 async init(){try{await this.directory(this.root,0o710);await this.directory(this.incoming,0o750);await this.directory(this.ready);await this.sweep();this.sweepTimer=setInterval(()=>{void this.sweep().catch(()=>{});},60_000);this.sweepTimer.unref();}catch{throw new MediaError('MEDIA_UNAVAILABLE');}}
 private workspace(w:string){return join(this.ready,id(w));}
 private path(w:string,a:string){return join(this.workspace(w),id(a));}
 private async read(w:string,a:string,allowExpired=false):Promise<MediaReceipt|null>{
  const parent=await exists(this.workspace(w));if(!parent)return null;if(!parent.isDirectory())throw new MediaError('MEDIA_UNAVAILABLE');
  const path=this.path(w,a);const dir=await exists(path);if(!dir)return null;if(!dir.isDirectory())throw new MediaError('MEDIA_UNAVAILABLE');
  const meta=await lstat(join(path,'metadata.json')),file=await lstat(join(path,'video.bin'));if(!meta.isFile()||meta.size>4096||!file.isFile())throw new MediaError('MEDIA_UNAVAILABLE');
  const receipt=validateMediaReceipt(JSON.parse(await readFile(join(path,'metadata.json'),'utf8')));
  if(receipt.id!==a||receipt.bytes!==file.size)throw new MediaError('MEDIA_UNAVAILABLE');
  return allowExpired||Date.parse(receipt.expiresAt)>this.now()?receipt:null;
 }
 private async all(){
  const rows:{workspace:string;receipt:MediaReceipt}[]=[];
  for(const w of await readdir(this.ready,{withFileTypes:true})){
   if(!w.isDirectory()||!MEDIA_UUID.test(w.name))throw new MediaError('MEDIA_UNAVAILABLE');
   for(const a of await readdir(this.workspace(w.name),{withFileTypes:true})){
    if(!a.isDirectory()||!MEDIA_UUID.test(a.name)||rows.length>=100)throw new MediaError('MEDIA_UNAVAILABLE');
    const receipt=await this.read(w.name,a.name,true);if(receipt)rows.push({workspace:w.name,receipt});
   }
  }return rows;
 }
 async close(){if(this.sweepTimer)clearInterval(this.sweepTimer);}
 private async sweep(){if(this.busy)return;this.busy=true;try{for(const row of await this.all())if(Date.parse(row.receipt.expiresAt)<=this.now())await rm(this.path(row.workspace,row.receipt.id),{recursive:true});for(const entry of await readdir(this.incoming,{withFileTypes:true})){if(!entry.isDirectory()||!MEDIA_UUID.test(entry.name))throw new MediaError('MEDIA_UNAVAILABLE');const p=join(this.incoming,entry.name);if(this.now()-(await lstat(p)).mtimeMs>60*60_000)await rm(p,{recursive:true});}}finally{this.busy=false;}}
 private async quota(workspace:string,size:number){
  const rows=await this.all();let total=0,own=0,count=0,active=0;
  for(const row of rows){if(Date.parse(row.receipt.expiresAt)<=this.now()){await rm(this.path(row.workspace,row.receipt.id),{recursive:true});continue;}active++;total+=row.receipt.bytes;if(row.workspace===workspace){own+=row.receipt.bytes;count++;}}
  // Crash leftovers only; normal failed uploads are removed in finally.
  for(const entry of await readdir(this.incoming,{withFileTypes:true})){if(!entry.isDirectory()||!MEDIA_UUID.test(entry.name))throw new MediaError('MEDIA_UNAVAILABLE');const p=join(this.incoming,entry.name),st=await lstat(p);if(this.now()-st.mtimeMs>60*60_000)await rm(p,{recursive:true});else{const f=await exists(join(p,'video.bin'));if(f?.isFile())total+=f.size;}}
  if(total+size>MAX_TOTAL||own+size>MAX_WORKSPACE||count>=10||active>=100)throw new MediaError('MEDIA_LIMIT');
 }
 private async report(dir:string){
  const deadline=Date.now()+this.probeTimeout,path=join(dir,'report.json');
  while(Date.now()<deadline){const st=await exists(path);if(st){if(!st.isFile()||st.size>4096)throw new MediaError('MEDIA_UNAVAILABLE');const raw=JSON.parse(await readFile(path,'utf8'));if(raw?.ok!==true)throw new MediaError('MEDIA_REJECTED');return validateMediaInfo(raw.info);}await delay(125);}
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
   await this.quota(workspace,size);await this.directory(this.workspace(workspace));job=join(this.incoming,randomUUID());await mkdir(job,{mode:0o770});await chmod(job,0o1770);
   const file=await open(join(job,'video.bin'),'wx',0o640);const h=createHash('sha256');let total=0;
   try{for await(const chunk of stream){if(signal?.aborted)throw new MediaError('MEDIA_UNAVAILABLE');total+=chunk.byteLength;if(total>size||total>MAX_MEDIA_BYTES)throw new MediaError('MEDIA_MISMATCH');h.update(chunk);let offset=0;while(offset<chunk.byteLength){const result=await file.write(chunk,offset,chunk.byteLength-offset);if(!result.bytesWritten)throw new MediaError('MEDIA_UNAVAILABLE');offset+=result.bytesWritten;}}await file.sync();}finally{await file.close();}
   if(total!==size||h.digest('hex')!==sha)throw new MediaError('MEDIA_MISMATCH');
   await writeFile(join(job,'input.ready'),'ready',{mode:0o640,flag:'wx'});
   const info=await this.report(job);if(signal?.aborted)throw new MediaError('MEDIA_UNAVAILABLE');
   const created=this.now(),receipt:MediaReceipt={id:asset,sha256:sha,bytes:size,createdAt:new Date(created).toISOString(),expiresAt:new Date(created+ttl).toISOString(),info};
   // Keep incoming marker/report until promotion so the validator cannot reprocess the job.
   await writeFile(join(job,'metadata.json'),JSON.stringify(receipt),{mode:0o600,flag:'wx'});
   await rename(job,this.path(workspace,asset));job=undefined;
   return receipt;
  }catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}finally{if(job)await rm(job,{recursive:true,force:true}).catch(()=>{});this.busy=false;}
 }
 async get(workspace:string,asset:string){try{const receipt=await this.read(workspace,asset);if(!receipt)throw new MediaError('MEDIA_NOT_FOUND');return receipt;}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}}
 async list(workspace:string){try{const parent=await exists(this.workspace(workspace));if(!parent)return [];if(!parent.isDirectory())throw new MediaError('MEDIA_UNAVAILABLE');const rows:MediaReceipt[]=[];for(const item of await readdir(this.workspace(workspace),{withFileTypes:true})){if(!item.isDirectory()||!MEDIA_UUID.test(item.name))throw new MediaError('MEDIA_UNAVAILABLE');const row=await this.read(workspace,item.name);if(row)rows.push(row);}return rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}}
 async delete(workspace:string,asset:string){if(this.busy)throw new MediaError('MEDIA_BUSY');this.busy=true;try{if(!await this.read(workspace,asset,true))throw new MediaError('MEDIA_NOT_FOUND');await rm(this.path(workspace,asset),{recursive:true});return {ok:true};}catch(e){if(e instanceof MediaError)throw e;throw new MediaError('MEDIA_UNAVAILABLE');}finally{this.busy=false;}}
 async assertReady(workspace:string,asset:string,sha:string){const file=await this.get(workspace,asset);if(file.sha256!==sha)throw new MediaError('MEDIA_MISMATCH');}
}
