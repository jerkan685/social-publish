import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';
import {LiveCheckpointVault} from '../src/live-checkpoint-vault.ts';import {parseLiveRequest,LiveQueueError} from '../src/live-queue-store.ts';
const id='12345678-1234-4321-8123-123456789abc',other='12345678-1234-4321-8123-123456789abd',digest='a'.repeat(64);
const target={platform:'tiktok',connectionId:id,connectionRevision:1,mode:'draft',caption:'hola',isAiGenerated:false};
const request={mediaId:id,mediaSha256:digest,confirmed:true,targets:[target]};
test('real publication idempotency canonicalizes target order and keeps distinct consent mode',()=>{
 const r=parseLiveRequest({...request,targets:[target,{...target,platform:'youtube',mode:'short',privacy:'unlisted'},{...target,platform:'threads',mode:'video'},{...target,platform:'instagram',mode:'reel'}]});assert.equal(r.targets[0].platform,'instagram');assert.equal(r.targets[1].mode,'video');assert.equal(r.targets[2].mode,'draft');assert.equal(r.targets[3].mode,'short');assert.equal(r.targets[3].privacy,'unlisted');assert.deepEqual(parseLiveRequest(request).targets,[target]);
 for(const value of [{...request,confirmed:false},{...request,targets:[target,target]},{...request,targets:[{...target,mode:'reel'}]},{...request,targets:[{...target,platform:'threads',mode:'reel'}]},{...request,targets:[{...target,platform:'threads',mode:'video',caption:'x'.repeat(501)}]},{...request,targets:[{...target,platform:'youtube',mode:'short'}]},{...request,targets:[{...target,platform:'youtube',mode:'short',privacy:'friends'}]},{...request,targets:[{...target,connectionRevision:0}]},{...request,targets:[{...target,isAiGenerated:undefined}]},{...request,targets:[{...target,caption:'\0'}]},{...request,targets:[{...target,accessToken:'fixture'}]}])assert.throws(()=>parseLiveRequest(value),LiveQueueError);
});
test('live checkpoint encryption uses fresh nonce and binds to tenant, job and revision',()=>{
 const vault=new LiveCheckpointVault(randomBytes(32)),b={workspaceId:id,jobId:other,revision:1},checkpoint={platform:'tiktok' as const,stage:'transfer' as const,polls:0,remoteId:'foo',transfer:{publishId:'foo',uploadUrl:'fixture-private-upload',size:3,chunkSize:3,chunkCount:1},nextChunk:0};
 const a=vault.seal(b,checkpoint),c=vault.seal(b,checkpoint);assert.notEqual(a.iv,c.iv);assert(!JSON.stringify(a).includes('fixture-private-upload'));assert.deepEqual(vault.open(b,a),checkpoint);
 for(const bad of [{...b,workspaceId:other},{...b,jobId:id},{...b,revision:2}])assert.throws(()=>vault.open(bad,a));
 assert.throws(()=>vault.open(b,{...a,tag:'0'.repeat(32)}));assert.throws(()=>new LiveCheckpointVault(randomBytes(32)).open(b,a));
});
