export const MAX_MEDIA_BYTES=100*1024*1024;
export const MAX_MEDIA_DURATION_MS=180_000;
export const MEDIA_UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const SHA256=/^[a-f0-9]{64}$/;
export type MediaInfo={durationMs:number;width:number;height:number;codec:string;container:'mp4-mov'|'webm-mkv'};
const supported=new Set(['h264','hevc','vp8','vp9','av1','mpeg4']);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function validateMediaInfo(value:unknown):MediaInfo{
 if(!record(value)||!Number.isSafeInteger(value.durationMs)||Number(value.durationMs)<1||Number(value.durationMs)>MAX_MEDIA_DURATION_MS||!Number.isSafeInteger(value.width)||!Number.isSafeInteger(value.height)||Number(value.width)<1||Number(value.width)>4096||Number(value.height)<1||Number(value.height)>4096||typeof value.codec!=='string'||!supported.has(value.codec)||(value.container!=='mp4-mov'&&value.container!=='webm-mkv'))throw new Error('Invalid media metadata');
 return {durationMs:Number(value.durationMs),width:Number(value.width),height:Number(value.height),codec:value.codec,container:value.container};
}
export function parseProbe(raw:unknown):MediaInfo{
 if(!record(raw)||!record(raw.format)||!Array.isArray(raw.streams)||raw.streams.length!==1||!record(raw.streams[0])||typeof raw.format.duration!=='string'||typeof raw.format.format_name!=='string')throw new Error('Invalid probe');
 const duration=Number(raw.format.duration),formats=raw.format.format_name.split(','),stream=raw.streams[0];
 const container=formats.includes('mov')?'mp4-mov':formats.includes('matroska')||formats.includes('webm')?'webm-mkv':null;
 if(!Number.isFinite(duration)||duration<=0||duration>MAX_MEDIA_DURATION_MS/1000||!container)throw new Error('Invalid media duration/format');
 return validateMediaInfo({durationMs:Math.max(1,Math.round(duration*1000)),width:stream.width,height:stream.height,codec:stream.codec_name,container});
}
export type MediaReceipt={id:string;sha256:string;bytes:number;createdAt:string;expiresAt:string;info:MediaInfo};
export function validateMediaReceipt(raw:unknown):MediaReceipt{
 if(!record(raw)||typeof raw.id!=='string'||!MEDIA_UUID.test(raw.id)||typeof raw.sha256!=='string'||!SHA256.test(raw.sha256)||!Number.isSafeInteger(raw.bytes)||Number(raw.bytes)<1||Number(raw.bytes)>MAX_MEDIA_BYTES||typeof raw.createdAt!=='string'||typeof raw.expiresAt!=='string'||new Date(raw.createdAt).toISOString()!==raw.createdAt||new Date(raw.expiresAt).toISOString()!==raw.expiresAt||raw.expiresAt<=raw.createdAt)throw new Error('Invalid receipt');
 return {id:raw.id,sha256:raw.sha256,bytes:Number(raw.bytes),createdAt:raw.createdAt,expiresAt:raw.expiresAt,info:validateMediaInfo(raw.info)};
}
