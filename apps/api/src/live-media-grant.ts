import type {IncomingMessage,ServerResponse} from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {LiveQueueStore} from './live-queue-store.ts';
import type {LocalMediaStore} from './media-store.ts';
function fail(res:ServerResponse,status:number){if(res.headersSent){res.destroy();return;}res.writeHead(status,{'Cache-Control':'no-store','Content-Length':'0'});res.end();}
export function parseMediaRange(value:string|undefined,size:number):{start:number;end:number;partial:boolean}{
 if(value===undefined)return {start:0,end:size-1,partial:false};
 const m=/^bytes=(\d{1,9})-(\d{0,9})$/.exec(value);if(!m)throw new Error('Invalid range');
 const start=Number(m[1]),end=m[2]?Number(m[2]):size-1;
 if(start<0||start>=size||end<start||end>=size)throw new Error('Invalid range');return {start,end,partial:true};
}
/** Provider receives the consent-bound, short-lived opaque grant only. */
export function createLiveMediaGrant(queue:Pick<LiveQueueStore,'grant'>,media:Pick<LocalMediaStore,'withVerifiedFile'>){
 return async(req:IncomingMessage,res:ServerResponse)=>{
  const token=/^\/provider-media\/([a-f0-9]{64})$/.exec(req.url??'')?.[1];if(!token||!['GET','HEAD'].includes(req.method??''))return fail(res,404);
  try{
   const key=await queue.grant(token);
   await media.withVerifiedFile(key.workspace_id,key.media_id,key.media_sha256,async file=>{
    if(file.receipt.bytes!==key.media_bytes||file.receipt.info.container!=='mp4-mov'||file.receipt.info.codec!=='h264')return fail(res,404);
    let r;try{if(req.headersDistinct.range&&req.headersDistinct.range.length!==1)throw new Error();r=parseMediaRange(req.headers.range,file.receipt.bytes);}catch{res.setHeader('Content-Range','bytes */'+file.receipt.bytes);return fail(res,416);}
    res.writeHead(r.partial?206:200,{'Content-Type':'video/mp4','Content-Length':String(r.end-r.start+1),'Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(r.partial?{'Content-Range':'bytes '+r.start+'-'+r.end+'/'+file.receipt.bytes}:{})});
    if(req.method==='HEAD'){res.end();return;}
    await pipeline(Readable.fromWeb(file.stream(r.start,r.end) as never),res);
   });
  }catch{fail(res,404);}
 };
}
