import {createHmac} from 'node:crypto';
import {validateInstagramCredential,type InstagramCredential} from './instagram-oauth-client.ts';
import {validateFacebookPageCredential,type FacebookPageCredential} from './facebook-oauth-client.ts';
import {mvpOrigin} from './mvp-https.ts';
const ig='https://graph.instagram.com/v27.0',fb='https://graph.facebook.com/v27.0',uploadBase='https://rupload.facebook.com/video-upload/v27.0/';
const validId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,32}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const validCaption=(v:unknown):v is string=>typeof v==='string'&&[...v].length<=2200&&!(v as string).includes('\0');
type Transport=(url:string,options:RequestInit)=>Promise<Response>;
export type ReelFailure='invalid_input'|'authorization_required'|'quota'|'rejected'|'uncertain';
export class ReelError extends Error{constructor(readonly code:ReelFailure){super(code);this.name='ReelError';}}
async function json(res:Response){
 if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||!res.body){await res.body?.cancel().catch(()=>{});throw new ReelError('uncertain');}
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>32*1024)throw new ReelError('uncertain');chunks.push(next.value);}const v:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));if(!record(v))throw new ReelError('uncertain');return v;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function call(send:Transport,url:string,init:RequestInit){
 try{
  const r=await send(url,{...init,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(init.method==='POST'&&init.body instanceof ReadableStream?120_000:20_000)});
  if(r.status>=500||r.status>=300&&r.status<400){await r.body?.cancel().catch(()=>{});throw new ReelError('uncertain');}
  const v=await json(r);
  if(record(v.error)){const code=v.error.code;if(code===190||code===200)throw new ReelError('authorization_required');if(code===4||code===17||code===613||r.status===429)throw new ReelError('quota');if(code===100||code===368)throw new ReelError('rejected');throw new ReelError('uncertain');}
  if(r.status!==200)throw new ReelError('uncertain');return v;
 }catch(e){if(e instanceof ReelError)throw e;throw new ReelError('uncertain');}
}
function graphBody(body:unknown){return {method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(body)};}
function validatedId(id:unknown){if(!validId(id))throw new ReelError('invalid_input');return id;}
function resultId(data:Record<string,unknown>,key='id'){if(!validId(data[key]))throw new ReelError('uncertain');return data[key];}
function verifiedSignedMedia(origin:string,raw:string){
 // Instagram Login does not support the resumable upload variant. Only an opaque
 // grant at the configured SocialPublish origin may be supplied, never a user URL.
 let u:URL;try{u=new URL(raw);}catch{throw new ReelError('invalid_input');}
 if(u.origin!==origin||u.username||u.password||u.hash||u.search||!/^\/provider-media\/[a-f0-9]{64}$/.test(u.pathname)||u.href!==raw)throw new ReelError('invalid_input');
 return u.href;
}
/** Instagram Login protocol, not the Facebook Login variant. Media grants must
 * be issued by the future controlled private-media service, never the UI. */
export class InstagramReelClient{
 private readonly origin:string;
 constructor(origin:string,private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){this.origin=mvpOrigin(origin);}
 #credential(raw:InstagramCredential){try{const c=validateInstagramCredential(raw);if(c.accessExpiresAt<=this.now())throw new Error();return c;}catch{throw new ReelError('authorization_required');}}
 #graph(c:InstagramCredential,path:string,init:RequestInit={}){return call(this.send,ig+path,{...init,headers:{...init.headers,authorization:'Bearer '+c.accessToken,accept:'application/json'}});}
 async create(raw:InstagramCredential,mediaGrant:string,caption:string,isAiGenerated:boolean){
  const c=this.#credential(raw);if(!validCaption(caption)||typeof isAiGenerated!=='boolean')throw new ReelError('invalid_input');
  const grant=verifiedSignedMedia(this.origin,mediaGrant);
  const r=await this.#graph(c,'/'+c.accountId+'/media',graphBody({media_type:'REELS',video_url:grant,caption,is_ai_generated:isAiGenerated}));
  return {containerId:resultId(r)};
 }
 async status(raw:InstagramCredential,containerId:string){
  const c=this.#credential(raw),id=validatedId(containerId),r=await this.#graph(c,'/'+id+'?fields=status_code');
  if(r.id!==id||!['IN_PROGRESS','FINISHED','ERROR','EXPIRED','PUBLISHED'].includes(String(r.status_code)))throw new ReelError('uncertain');
  return {status:r.status_code as 'IN_PROGRESS'|'FINISHED'|'ERROR'|'EXPIRED'|'PUBLISHED'};
 }
 async publish(raw:InstagramCredential,containerId:string){
  const c=this.#credential(raw),id=validatedId(containerId);
  // No mutation if the exact container isn't ready; this read also blocks repeats
  // on an already-published container. Caller persists attempt before invoking.
  if((await this.status(c,id)).status!=='FINISHED')throw new ReelError('rejected');
  const r=await this.#graph(c,'/'+c.accountId+'/media_publish',graphBody({creation_id:id}));
  return {mediaId:resultId(r)};
 }
 async verifyMedia(raw:InstagramCredential,mediaId:string){
  const c=this.#credential(raw),id=validatedId(mediaId),r=await this.#graph(c,'/'+id+'?fields=id,media_product_type');
  if(r.id!==id||r.media_product_type!=='REELS')throw new ReelError('uncertain');return {mediaId:id,state:'published' as const};
 }
}
function boundedBody(input:ReadableStream<Uint8Array>,size:number){
 let count=0;return input.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){count+=chunk.byteLength;if(count>size)throw new ReelError('uncertain');controller.enqueue(chunk);},flush(){if(count!==size)throw new ReelError('uncertain');}}));
}
/** Facebook Page only. Binary transfer avoids publishing a public media URL. */
export class FacebookReelClient{
 constructor(private readonly applicationSecret:string,private readonly send:Transport=fetch,private readonly now:()=>number=Date.now){if(!/^[\x21-\x7e]{1,512}$/.test(applicationSecret))throw new ReelError('invalid_input');}
 #credential(raw:FacebookPageCredential){try{const c=validateFacebookPageCredential(raw);if(c.expiresAt&&c.expiresAt<=this.now()||c.dataAccessExpiresAt&&c.dataAccessExpiresAt<=this.now())throw new Error();return c;}catch{throw new ReelError('authorization_required');}}
 #graph(c:FacebookPageCredential,path:string,init:RequestInit={}){
  const proof=createHmac('sha256',this.applicationSecret).update(c.pageAccessToken).digest('hex');
  const endpoint=fb+path+(path.includes('?')?'&':'?')+'appsecret_proof='+proof;
  return call(this.send,endpoint,{...init,headers:{...init.headers,authorization:'Bearer '+c.pageAccessToken,accept:'application/json'}});
 }
 async start(raw:FacebookPageCredential){
  const c=this.#credential(raw),r=await this.#graph(c,'/'+c.pageId+'/video_reels',graphBody({upload_phase:'START'})),videoId=resultId(r,'video_id');
  // Never trust a response-supplied alternate transfer host or account path.
  if(r.upload_url!==uploadBase+videoId)throw new ReelError('uncertain');
  return {videoId};
 }
 async upload(raw:FacebookPageCredential,videoId:string,stream:ReadableStream<Uint8Array>,size:number){
  const c=this.#credential(raw),id=validatedId(videoId);
  if(!(stream instanceof ReadableStream)||!Number.isSafeInteger(size)||size<1||size>100*1024*1024)throw new ReelError('invalid_input');
  const init:RequestInit&{duplex:'half'}={method:'POST',headers:{authorization:'OAuth '+c.pageAccessToken,offset:'0',file_size:String(size),'content-length':String(size),'content-type':'application/octet-stream'},body:boundedBody(stream,size),duplex:'half'};
  const r=await call(this.send,uploadBase+id,init);
  if(r.success!==true)throw new ReelError('uncertain');return {transferred:true as const};
 }
 async status(raw:FacebookPageCredential,videoId:string){
  const c=this.#credential(raw),id=validatedId(videoId),r=await this.#graph(c,'/'+id+'?fields=status');
  if(r.id!==id||!record(r.status))throw new ReelError('uncertain');const s=r.status;
  const phase=(key:string)=>record(s[key])?s[key].status:undefined;
  const uploading=phase('uploading_phase'),processing=phase('processing_phase'),publishing=phase('publishing_phase');
  if(![uploading,processing,publishing].every(x=>typeof x==='string'))throw new ReelError('uncertain');
  if([uploading,processing,publishing].includes('error')||s.video_status==='error')return {state:'failed' as const};
  if(s.video_status==='ready'&&publishing==='complete')return {state:'published' as const};
  if(uploading==='complete'&&publishing==='not_started')return {state:'ready_to_finish' as const};
  return {state:'processing' as const};
 }
 async finish(raw:FacebookPageCredential,videoId:string,description:string,isAiGenerated:boolean){
  const c=this.#credential(raw),id=validatedId(videoId);if(!validCaption(description)||typeof isAiGenerated!=='boolean')throw new ReelError('invalid_input');
  if((await this.status(c,id)).state!=='ready_to_finish')throw new ReelError('rejected');
  const r=await this.#graph(c,'/'+c.pageId+'/video_reels',graphBody({upload_phase:'FINISH',video_id:id,video_state:'PUBLISHED',description,is_ai_generated:isAiGenerated}));
  if(r.success!==true)throw new ReelError('uncertain');
  return {submitted:true as const,...(r.post_id===undefined?{}:{postId:resultId(r,'post_id')})};
 }
}
