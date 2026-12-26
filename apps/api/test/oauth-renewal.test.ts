import test from 'node:test';
import assert from 'node:assert/strict';
import {instagramDeadline,facebookDeadline,tiktokDeadline,IG_REFRESH_AGE_MS,IG_REFRESH_AHEAD_MS,TT_REFRESH_AHEAD_MS,runOAuthRenewalWorker} from '../src/oauth-renewal.ts';
import type {MetaOAuthStore} from '../src/meta-oauth-store.ts';
import type {TikTokOAuthStore} from '../src/tiktok-oauth-store.ts';

const now=Date.UTC(2026,0,1),day=86_400_000;
test('AUTH-04 scheduler selects Instagram window only after 24h and before expiry',()=>{
 assert.equal(instagramDeadline({issuedAt:now,accessExpiresAt:now+60*day},now).getTime(),now+60*day-IG_REFRESH_AHEAD_MS);
 assert.equal(instagramDeadline({issuedAt:now,accessExpiresAt:now+4*day},now).getTime(),now+IG_REFRESH_AGE_MS);
 assert.equal(instagramDeadline({issuedAt:now,accessExpiresAt:now+1000},now).getTime(),now+1000);
});
test('AUTH-04 TikTok checks both deadlines and avoids a tight refresh loop',()=>{
 assert.equal(tiktokDeadline({accessExpiresAt:now+3600_000,refreshExpiresAt:now+90*day},now).getTime(),now+3600_000-TT_REFRESH_AHEAD_MS);
 assert.equal(tiktokDeadline({accessExpiresAt:now+3600_000,refreshExpiresAt:now+120_000},now).getTime(),now+30_000);
 assert.equal(tiktokDeadline({accessExpiresAt:now+3600_000,refreshExpiresAt:now+500},now).getTime(),now+500);
});
test('AUTH-04 Facebook schedules the earliest expiry, not a fabricated refresh',()=>{
 assert.equal(facebookDeadline({expiresAt:now+3*day,dataAccessExpiresAt:now+day}).getTime(),now+day);
});
test('AUTH-04 worker runs separately per enabled provider; abort stops loops',async()=>{
 const controller=new AbortController(),called:string[]=[];let release!:()=>void;
 const blocked=new Promise<void>(r=>release=r);
 const record=async(p:string)=>{
  called.push(p);if(called.length===3){controller.abort();release();}
  if(p==='instagram')await blocked;
  return {checked:1,errors:p==='facebook'?1:0};
 };
 const meta={renewDue:async(p:string,limit:number)=>{assert.equal(limit,8);return record(p);}} as unknown as MetaOAuthStore;
 const tt={renewDue:async(limit:number)=>{assert.equal(limit,8);return record('tiktok');}} as unknown as TikTokOAuthStore;
 await runOAuthRenewalWorker(meta,['instagram','facebook','facebook'],tt,controller.signal);
 assert.deepEqual(called.sort(),['facebook','instagram','tiktok']);
});
test('AUTH-04 no provider work after stop or for disabled network',async()=>{
 let calls=0;
 const controller=new AbortController(),meta={renewDue:async(p:string)=>{calls++;assert.equal(p,'facebook');controller.abort();return {checked:0,errors:0};}} as unknown as MetaOAuthStore;
 await runOAuthRenewalWorker(meta,['facebook'],undefined,controller.signal);
 await runOAuthRenewalWorker(meta,['instagram'],undefined,controller.signal);
 assert.equal(calls,1);
});
