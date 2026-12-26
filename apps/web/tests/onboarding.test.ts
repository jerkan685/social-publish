import test from 'node:test';
import assert from 'node:assert/strict';
import {newGuide,restoreGuide,advanceGuide,backGuide,skipGuide,reopenGuide,toggleGuideDestination} from '../lib/onboarding.ts';

test('first visit sees a welcome step and all six independent destination choices',()=>{
 const g=newGuide();assert.equal(g.step,0);assert.equal(g.status,'in_progress');assert.deepEqual(g.destinations,['instagram','facebook','tiktok','threads','youtube','bilibili']);
});
test('four ordered steps complete only on final explicit action',()=>{
 let g=newGuide();for(let i=1;i<=3;i++){g=advanceGuide(g);assert.equal(g.step,i);assert.equal(g.status,'in_progress');}
 g=advanceGuide(g);assert.equal(g.status,'completed');assert.equal(g.step,3);assert.equal(advanceGuide(g),g);
});
test('each destination is toggled independently on its own selection step',()=>{
 let g=advanceGuide(newGuide());g=toggleGuideDestination(g,'facebook');assert.deepEqual(g.destinations,['instagram','tiktok','threads','youtube','bilibili']);
 g=toggleGuideDestination(g,'instagram');assert.deepEqual(g.destinations,['tiktok','threads','youtube','bilibili']);
 g=toggleGuideDestination(g,'facebook');assert.deepEqual(g.destinations,['facebook','tiktok','threads','youtube','bilibili']);
});
test('no required social account and no fake connected state',()=>{
 let g=advanceGuide(newGuide());for(const p of ['instagram','facebook','tiktok','threads','youtube','bilibili'] as const)g=toggleGuideDestination(g,p);
 g=advanceGuide(advanceGuide(advanceGuide(g)));assert.equal(g.status,'completed');assert.deepEqual(g.destinations,[]);
 assert.deepEqual(Object.keys(g).sort(),['destinations','status','step','version']);
});
test('navigation backwards preserves choices and cannot go before welcome',()=>{
 let g=toggleGuideDestination(advanceGuide(newGuide()),'tiktok');g=advanceGuide(g);g=backGuide(g);assert.equal(g.step,1);assert.deepEqual(g.destinations,['instagram','facebook','threads','youtube','bilibili']);g=backGuide(g);assert.equal(backGuide(g),g);
});
test('step selection is immutable and unavailable outside destination step',()=>{
 const g=newGuide();assert.equal(toggleGuideDestination(g,'facebook'),g);const step=advanceGuide(g);const result=toggleGuideDestination(step,'facebook');assert.deepEqual(step.destinations,['instagram','facebook','tiktok','threads','youtube','bilibili']);assert.notEqual(result.destinations,step.destinations);
});
test('reload restores in-progress navigation and selections',()=>{
 const g=toggleGuideDestination(advanceGuide(newGuide()),'facebook');assert.deepEqual(restoreGuide(JSON.stringify(g)),g);
});
test('skipping persists and explicit reopen resumes welcome with choices',()=>{
 let g=toggleGuideDestination(advanceGuide(newGuide()),'facebook');g=skipGuide(g);assert.deepEqual(restoreGuide(JSON.stringify(g)),g);assert.equal(advanceGuide(g),g);const reopened=reopenGuide(g);assert.equal(reopened.step,0);assert.equal(reopened.status,'in_progress');assert.deepEqual(reopened.destinations,['instagram','tiktok','threads','youtube','bilibili']);
});
test('malformed storage fails safe to the welcome screen',()=>{
 for(const bad of ['bad','[]','{"version":2,"step":1,"status":"in_progress","destinations":[]}','{"version":1,"step":1,"status":["in_progress"],"destinations":[]}','{"version":1,"step":1,"status":"completed","destinations":[]}','{"version":1,"step":1,"status":"in_progress","destinations":["instagram","instagram"]}','{"version":1,"step":1,"status":"in_progress","destinations":["unknown"]}'])assert.deepEqual(restoreGuide(bad),newGuide());
});
test('untrusted extra fields are not copied back to persisted onboarding',()=>{
 const restored=restoreGuide(JSON.stringify({...newGuide(),accessToken:'fake-never-store',oauthConnected:true}));assert.deepEqual(restored,newGuide());
});
