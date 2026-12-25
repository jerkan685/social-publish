import test from 'node:test';import assert from 'node:assert/strict';import {parseMediaRange} from '../src/live-media-grant.ts';
test('provider media grant range is bounded and accepts full read or exact requested segment',()=>{assert.deepEqual(parseMediaRange(undefined,8),{start:0,end:7,partial:false});assert.deepEqual(parseMediaRange('bytes=2-4',8),{start:2,end:4,partial:true});assert.deepEqual(parseMediaRange('bytes=2-',8),{start:2,end:7,partial:true});for(const bad of ['bytes=-4','bytes=8-','bytes=4-2','bytes=0-8','bytes=0-2,4-5','bytes=1.0-3'])assert.throws(()=>parseMediaRange(bad,8));});
import {createServer} from 'node:http';
import {createLiveMediaGrant} from '../src/live-media-grant.ts';
import type {LiveQueueStore} from '../src/live-queue-store.ts';import type {LocalMediaStore} from '../src/media-store.ts';
test('actual media grant HTTP enforces opaque path, checked bytes/range and no cache',async()=>{
 const actual=new Uint8Array([1,2,3,4]),token='a'.repeat(64);
 const queue={grant:async(t:string)=>{if(t!==token)throw new Error();return {workspace_id:'fixture',media_id:'fixture',media_sha256:'fixture',media_bytes:4};}} as unknown as LiveQueueStore;
 const media={withVerifiedFile:async(_w:unknown,_m:unknown,_h:unknown,fn:Function)=>fn({receipt:{bytes:4,info:{container:'mp4-mov',codec:'h264'}},stream:(start:number,end:number)=>new ReadableStream({start(c){c.enqueue(actual.slice(start,end+1));c.close();}})})} as unknown as LocalMediaStore;
 const s=createServer(createLiveMediaGrant(queue,media));await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const a=s.address();assert(a&&typeof a!=='string');const url='http://127.0.0.1:'+a.port+'/provider-media/'+token;try{
  const full=await fetch(url);assert.equal(full.status,200);assert.equal(full.headers.get('cache-control'),'private, no-store');assert.deepEqual(new Uint8Array(await full.arrayBuffer()),actual);
  const part=await fetch(url,{headers:{range:'bytes=1-2'}});assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 1-2/4');assert.deepEqual(new Uint8Array(await part.arrayBuffer()),actual.slice(1,3));
  assert.equal((await fetch(url,{method:'HEAD'})).headers.get('content-length'),'4');assert.equal((await fetch(url,{headers:{range:'bytes=9-'}})).status,416);assert.equal((await fetch(url+'?x=1')).status,404);assert.equal((await fetch(url.replace(token,'b'.repeat(64)))).status,404);assert.equal((await fetch(url,{method:'POST'})).status,404);
 }finally{s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}
});
