import {isDemoId} from './connected-contract.ts';
export type PrivateMedia={id:string;sha256:string;bytes:number;createdAt:string;expiresAt:string;info:{durationMs:number;width:number;height:number;codec:string;container:'mp4-mov'|'webm-mkv'}};
export const MAX_PRIVATE_BYTES=100*1024*1024;
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const validDate=(v:unknown):v is string=>typeof v==='string'&&new Date(v).toISOString()===v;
export function privateReceipt(raw:unknown):PrivateMedia{
 if(!record(raw)||!isDemoId(raw.id)||typeof raw.sha256!=='string'||!/^[a-f0-9]{64}$/.test(raw.sha256)||!Number.isSafeInteger(raw.bytes)||Number(raw.bytes)<1||Number(raw.bytes)>MAX_PRIVATE_BYTES||!validDate(raw.createdAt)||!validDate(raw.expiresAt)||raw.expiresAt<=raw.createdAt||!record(raw.info))throw new Error('Invalid media receipt');
 const i=raw.info;if(!Number.isSafeInteger(i.durationMs)||Number(i.durationMs)<1||Number(i.durationMs)>180000||!Number.isSafeInteger(i.width)||Number(i.width)<1||Number(i.width)>4096||!Number.isSafeInteger(i.height)||Number(i.height)<1||Number(i.height)>4096||typeof i.codec!=='string'||!['h264','hevc','vp8','vp9','av1','mpeg4'].includes(i.codec)||(i.container!=='mp4-mov'&&i.container!=='webm-mkv'))throw new Error('Invalid media info');
 return {id:raw.id,sha256:raw.sha256,bytes:Number(raw.bytes),createdAt:raw.createdAt,expiresAt:raw.expiresAt,info:{durationMs:Number(i.durationMs),width:Number(i.width),height:Number(i.height),codec:i.codec,container:i.container}};
}
export function mediaList(raw:unknown):PrivateMedia[]{
 if(!record(raw)||raw.mediaMode!=='private_local'||!Array.isArray(raw.items)||raw.items.length>10)throw new Error('Invalid media list');const rows=raw.items.map(privateReceipt);if(new Set(rows.map(r=>r.id)).size!==rows.length)throw new Error('Duplicate videos');return rows;
}
