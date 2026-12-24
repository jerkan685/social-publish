import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBatch,emptyCaptions,restoreHistory,projectHistory,settleTarget,type Batch} from '../lib/demo.ts';
const media={name:'test.mp4',bytes:100,duration:1,width:16,height:16};
function batch(id='id'):Batch{return makeBatch(id,media,['instagram','facebook','tiktok'],'',emptyCaptions(),'success','2026-12-24T00:00:00Z');}
test('canonical history can keep processing without treating it as safe retry',()=>{
 const raw=JSON.stringify([batch()]);
 const canonical=restoreHistory(raw,{preserveProcessing:true});assert.equal(canonical.batches[0].targets[0].status,'processing');
 const recovered=restoreHistory(raw);assert.equal(recovered.batches[0].targets[0].status,'uncertain');
});
test('projected history preserves locally active batch and treats foreign pending conservatively',()=>{
 const local=batch('local'),other=batch('other');
 const result=projectHistory([local,other],new Set(['local']));
 assert.equal(result[0].targets[0].status,'processing');assert.equal(result[1].targets[0].status,'uncertain');
 assert.equal(other.targets[0].status,'processing');
});
test('projection never mutates the canonical result used by other tabs',()=>{
 let b=batch();b=settleTarget(b,'instagram');
 const result=projectHistory([b],new Set());
 assert.equal(result[0].targets[0].status,'published');assert.equal(result[0].targets[1].status,'uncertain');
 assert.equal(b.targets[1].status,'processing');assert.equal(b.targets[2].status,'processing');
});
test('empty history and corrupted input distinguish safe empty from rejected rows',()=>{
 assert.deepEqual(restoreHistory('[]',{preserveProcessing:true}),{batches:[],rejected:0});
 assert.deepEqual(restoreHistory('{"bad":true}',{preserveProcessing:true}),{batches:[],rejected:1});
 const good=batch('good');const result=restoreHistory(JSON.stringify([good,{id:'bad'}]),{preserveProcessing:true});
 assert.equal(result.rejected,1);assert.deepEqual(result.batches.map(b=>b.id),['good']);
});
