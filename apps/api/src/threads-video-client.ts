import {validateThreadsCredential,type ThreadsCredential} from './threads-oauth-client.ts';
import {mvpOrigin} from './mvp-https.ts';

const base='https://graph.threads.net/v1.0';
const validId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,32}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const validText=(v:unknown):v is string=>typeof v==='string'&&[...v].length<=500&&!v.includes('\0');
type Transport=(url:string,options:RequestInit)=>Promise<Response>;
export type ThreadsVideoFailure='invalid_input'|'authorization_required'|'quota'|'rejected'|'uncertain';
export class ThreadsVideoError extends Error{constructor(readonly code:ThreadsVideoFailure){super(code);this.name='ThreadsVideoError';}}
async function json(res:Response){
 if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||!res.body){await res.body?.cancel().catch(()=>{});throw new ThreadsVideoError('uncertain');}
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>32*1024)throw new ThreadsVideoError('uncertain');chunks.push(next.value);}const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));if(!record(v))throw new ThreadsVideoError('uncertain');return v;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function call(send:Transport,url:string,init:RequestInit){
 try{
  const r=await send(url,{...init,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20_000)});
  if(r.status>=500||r.status>=300&&r.status<400){await r.body?.cancel().catch(()=>{});throw new ThreadsVideoError('uncertain');}
  const v=await json(r);
  if(record(v.error)){const code=v.error.code;if(code===190||code===200||code===10)throw new ThreadsVideoError('authorization_required');if(code===4||code===17||code===613||r.status===429)throw new ThreadsVideoError('quota');if(code===100||code===368)throw new ThreadsVideoError('rejected');throw new ThreadsVideoError('uncertain');}
  if(r.status!==200)throw new ThreadsVideoError('uncertain');return v;
 }catch(e){if(e instanceof ThreadsVideoError)throw e;throw new ThreadsVideoError('uncertain');}
}
function graphBody(body:unknown){return {method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(body)};}
function validatedId(id:unknown){if(!validId(id))throw new ThreadsVideoError('invalid_input');return id;}
function resultId(data:Record<string,unknown>,key='id'){if(!validId(data[key]))throw new ThreadsVideoError('uncertain');return data[key];}
function verifiedSignedMedia(origin:string,raw:string){
 let u:URL;try{u=new URL(raw);}catch{throw new ThreadsVideoError('invalid_input');}
 if(u.origin!==origin||u.username||u.password||u.hash||u.search||!/^\/provider-media\/[a-f0-9]{64}$/.test(u.pathname)||u.href!==raw)throw new ThreadsVideoError('invalid_input');
 return u.href;
}
/** Official Threads video container publishing client. Accepts only server-issued opaque media grants. */
export class ThreadsVideoClient{
 private readonly origin:string;
 constructor(origin:string,private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){this.origin=mvpOrigin(origin);}
 #credential(raw:ThreadsCredential){try{const c=validateThreadsCredential(raw);if(c.accessExpiresAt<=this.now())throw new Error();return c;}catch{throw new ThreadsVideoError('authorization_required');}}
 #graph(c:ThreadsCredential,path:string,init:RequestInit={}){return call(this.send,base+path,{...init,headers:{...init.headers,authorization:'Bearer '+c.accessToken,accept:'application/json'}});}
 async create(raw:ThreadsCredential,mediaGrant:string,text:string){
  const c=this.#credential(raw);if(!validText(text))throw new ThreadsVideoError('invalid_input');
  const grant=verifiedSignedMedia(this.origin,mediaGrant);
  const r=await this.#graph(c,'/'+c.userId+'/threads',graphBody({media_type:'VIDEO',video_url:grant,...(text?{text}:{})}));
  return {containerId:resultId(r)};
 }
 async status(raw:ThreadsCredential,containerId:string){
  const c=this.#credential(raw),id=validatedId(containerId),r=await this.#graph(c,'/'+id+'?fields=id,status');
  if(r.id!==id||!['IN_PROGRESS','FINISHED','ERROR','EXPIRED','PUBLISHED'].includes(String(r.status)))throw new ThreadsVideoError('uncertain');
  return {status:r.status as 'IN_PROGRESS'|'FINISHED'|'ERROR'|'EXPIRED'|'PUBLISHED'};
 }
 async publish(raw:ThreadsCredential,containerId:string){
  const c=this.#credential(raw),id=validatedId(containerId);
  if((await this.status(c,id)).status!=='FINISHED')throw new ThreadsVideoError('rejected');
  const r=await this.#graph(c,'/'+c.userId+'/threads_publish',graphBody({creation_id:id}));
  return {mediaId:resultId(r)};
 }
 async verifyMedia(raw:ThreadsCredential,mediaId:string){
  const c=this.#credential(raw),id=validatedId(mediaId),r=await this.#graph(c,'/'+id+'?fields=id,media_type');
  if(r.id!==id||r.media_type!=='VIDEO')throw new ThreadsVideoError('uncertain');
  return {mediaId:id,state:'published' as const};
 }
}
