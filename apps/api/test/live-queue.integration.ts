import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID,createHash} from 'node:crypto';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,execFileSync} from 'node:child_process';import {Pool} from 'pg';
import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type LoginResult} from '../src/auth-store.ts';import {openMetaOAuthStore} from '../src/meta-oauth-store.ts';import {MetaCredentialVault} from '../src/meta-credential-vault.ts';import {InstagramOAuthClient} from '../src/instagram-oauth-client.ts';import {FacebookOAuthClient} from '../src/facebook-oauth-client.ts';import {openTikTokOAuthStore} from '../src/tiktok-oauth-store.ts';import {ProviderCredentialVault} from '../src/provider-credential-vault.ts';import {TikTokOAuthClient} from '../src/tiktok-oauth-client.ts';import {metaConfigurationIdentity} from '../src/meta-config-identity.ts';import {LocalMediaStore} from '../src/media-store.ts';import {validateInstagramCredential} from '../src/instagram-oauth-client.ts';import {validateFacebookPageCredential} from '../src/facebook-oauth-client.ts';import {executeClaim} from '../src/live-worker.ts';import {draftChunkPlan} from '../src/tiktok-draft-client.ts';import {LiveCheckpointVault} from '../src/live-checkpoint-vault.ts';import {openLiveQueueStore,type LiveQueueStore,LiveQueueError} from '../src/live-queue-store.ts';
const origin='https://app.example.test',asset={id:randomUUID(),sha256:randomBytes(32).toString('hex'),bytes:4,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),info:{durationMs:5000,width:360,height:640,codec:'h264',container:'mp4-mov' as const}};
const media={get:async(w:string,a:string)=>{assert.equal(w,alice.identity.workspaceId);assert.equal(a,asset.id);return asset;}};
const password=randomBytes(24).toString('hex'),igId=randomUUID(),fbId=randomUUID(),ttId=randomUUID(),key=()=>randomBytes(16).toString('hex');
let db:Pool,queue:LiveQueueStore,alice:LoginResult,bob:LoginResult,meta:Awaited<ReturnType<typeof openMetaOAuthStore>>,tiktok:Awaited<ReturnType<typeof openTikTokOAuthStore>>;
const target=(p:'instagram'|'facebook'|'tiktok',id:string)=>({platform:p,connectionId:id,connectionRevision:1,mode:p==='tiktok'?'draft':'reel',caption:'fixture',isAiGenerated:false});
const input=(targets=[target('instagram',igId),target('facebook',fbId),target('tiktok',ttId)])=>({mediaId:asset.id,mediaSha256:asset.sha256,confirmed:true,targets});
before(async()=>{
 assert.equal(process.env.SOCIAL_LIVE_TEST_DB_NAME,'socialpublish_live_delivery_test');const config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_live_delivery_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const demo=await openPostgresStore(config);await demo.close();const auth=await openAuthStore(config);alice=await auth.register({email:'live-alice@example.test',password},null);bob=await auth.register({email:'live-bob@example.test',password},null);await auth.close();
 const noNetwork=async()=>{assert.fail('no provider calls in live queue integration');};const ig=new InstagramOAuthClient({clientId:'10',clientSecret:password,redirectUri:origin+'/oauth/callback/instagram'},noNetwork),fb=new FacebookOAuthClient({clientId:'20',clientSecret:password,redirectUri:origin+'/oauth/callback/facebook'},noNetwork),tt=new TikTokOAuthClient({clientKey:'fixture-key',clientSecret:password,redirectUri:origin+'/oauth/callback/tiktok'},noNetwork);
 const mv=new MetaCredentialVault(new Map([[1,randomBytes(32)]]),1),tv=new ProviderCredentialVault(new Map([[1,randomBytes(32)]]),1);meta=await openMetaOAuthStore(config,mv,{instagram:ig,facebook:fb});tiktok=await openTikTokOAuthStore(config,tv,tt);
 db=new Pool(config);const w=alice.identity.workspaceId,u=alice.identity.userId,now=Date.now(),igConfig=ig.configurationIdentity(),fbConfig=fb.configurationIdentity();
 const igEnvelope=mv.seal({workspaceId:w,id:igId,revision:1,purpose:'instagram_connection',configurationIdentity:igConfig},{version:1,provider:'instagram',appScopedUserId:'10',accountId:'20',username:'fixture',accountType:'business',accessToken:password,scopes:['instagram_business_basic','instagram_business_content_publish'],issuedAt:now-59*86400_000,accessExpiresAt:now+3600000},validateInstagramCredential);
 const fbEnvelope=mv.seal({workspaceId:w,id:fbId,revision:1,purpose:'facebook_page',configurationIdentity:fbConfig},{version:1,provider:'facebook',userId:'10',pageId:'30',pageAccessToken:password,scopes:['pages_show_list','pages_read_engagement','pages_manage_posts'],expiresAt:now+3600000,dataAccessExpiresAt:now+3600000,configurationIdentity:fbConfig},validateFacebookPageCredential);
 for(const [p,id,configuration,envelope] of [['instagram',igId,igConfig,igEnvelope],['facebook',fbId,fbConfig,fbEnvelope]] as const)await db.query("INSERT INTO sp_provider_meta_connections(workspace_id,owner_id,provider,id,revision,configuration_identity,state,envelope) VALUES($1,$2,$3,$4,1,$5,'active',$6)",[w,u,p,id,configuration,JSON.stringify(envelope)]);
 const ttEnvelope=tv.seal({workspaceId:w,connectionId:ttId,revision:1},{openId:'fixture',accessToken:password,refreshToken:randomBytes(24).toString('hex'),scopes:['user.info.basic','video.upload'],accessExpiresAt:now+3600000,refreshExpiresAt:now+7200000});
 await db.query("INSERT INTO sp_provider_tiktok_connections(workspace_id,owner_id,id,revision,configuration_hash,state,envelope) VALUES($1,$2,$3,1,$4,'active',$5)",[w,u,ttId,tt.configurationFingerprint(),JSON.stringify(ttEnvelope)]);
 queue=await openLiveQueueStore(config,new LiveCheckpointVault(randomBytes(32)));
});
after(async()=>{await queue?.close();await meta?.close();await tiktok?.close();await db?.end();});
test('real PostgreSQL: duplicate concurrent approvals create only one batch and three independent jobs, tenant read forbidden',async()=>{
 const k=key(),results=await Promise.all(Array.from({length:8},()=>queue.create(alice.identity,k,input(),media)));assert.equal(new Set(results.map(x=>x.id)).size,1);assert.equal(results[0].jobs.length,3);assert.equal(results[0].simulation,false);assert(!JSON.stringify(results[0]).includes(asset.sha256));
 await assert.rejects(queue.create(alice.identity,k,input([target('tiktok',ttId)]),media),(e:unknown)=>e instanceof LiveQueueError&&e.code==='LIVE_CONFLICT');
 await assert.rejects(queue.get(bob.identity,results[0].id),(e:unknown)=>e instanceof LiveQueueError&&e.code==='LIVE_NOT_FOUND');
});
test('claim fencing and durable encrypted transfer checkpoint; expired lease blocks instead of resetting',async()=>{
 const claims=await Promise.all(Array.from({length:6},()=>queue.claim()));const held=claims.filter(x=>x!==null);assert.equal(held.length,3);assert.equal(new Set(held.map(c=>c.id)).size,3);const tt=held.find(c=>c.platform==='tiktok')!;
 const next={platform:'tiktok' as const,stage:'transfer' as const,remoteId:'fixture-publish',polls:0,transfer:{publishId:'fixture-publish',uploadUrl:'fixture-private-opaque-url',size:4,chunkSize:4,chunkCount:1},nextChunk:0};
 assert(await queue.settle(tt,next));assert.equal(await queue.settle(tt,next),false);const row=(await db.query('SELECT checkpoint,stage FROM sp_live_jobs WHERE id=$1',[tt.id])).rows[0];assert.equal(row.stage,'transfer');assert(!JSON.stringify(row.checkpoint).includes('fixture-private-opaque-url'));
 const nextClaim=await queue.claim();assert.equal(nextClaim?.id,tt.id);assert.equal(nextClaim?.current.transfer?.uploadUrl,'fixture-private-opaque-url');
 await db.query("UPDATE sp_live_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE claim_id IS NOT NULL");assert.equal(await queue.claim(),null);assert.equal(await queue.settle(nextClaim!,{...next,stage:'verify'}),false);assert.equal((await db.query("SELECT count(*)::int n FROM sp_live_jobs WHERE stage='uncertain'")).rows[0].n,3);
});
test('binding requires exact selected connection revision and active state',async()=>{
 await db.query('UPDATE sp_provider_meta_connections SET revision=2 WHERE id=$1',[igId]);
 await assert.rejects(queue.create(alice.identity,key(),input([target('instagram',igId)]),media),(e:unknown)=>e instanceof LiveQueueError&&e.code==='LIVE_CONNECTION_CHANGED');
});

test('full durable worker: actual FFprobe file and three account-bound checkpoints; synthetic providers only',async()=>{
 await db.query('UPDATE sp_provider_meta_connections SET revision=1 WHERE id=$1',[igId]);
 assert.equal((await meta.deliveryView(alice.identity,alice.token,'instagram')).account,'fixture');assert.equal((await tiktok.deliveryView(alice.identity,alice.token)).id,ttId);
 await assert.rejects(meta.deliveryCredential(bob.identity,'instagram',{id:igId,revision:1}));
 await assert.rejects(tiktok.deliveryCredential(alice.identity,{id:ttId,revision:2}));
 const temp=await mkdtemp(join(tmpdir(),'sp-live-'));const root=join(temp,'store'),privateMedia=new LocalMediaStore(root);await privateMedia.init();
 const validator=spawn(process.execPath,[resolve('../../infra/media-validator.mjs')],{env:{PATH:process.env.PATH,SOCIAL_MEDIA_ROOT:root},stdio:'ignore'});
 let grantToken='';try{
  const path=join(temp,'video.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=purple:size=160x240:rate=24','-t','4','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path]);const bytes=await readFile(path),sha=createHash('sha256').update(bytes).digest('hex'),mediaId=randomUUID();
  const receipt=await privateMedia.upload(alice.identity.workspaceId,mediaId,bytes.length,sha,(async function*(){yield bytes;})());assert.equal(receipt.info.codec,'h264');
  const result=await queue.create(alice.identity,key(),{...input(),mediaId,mediaSha256:sha},privateMedia);let fbFinished=false,igPublished=false,ttTransferred=false;
  const config:Parameters<typeof executeClaim>[0]={queue,media:privateMedia,origin,meta,tiktok,clients:{
   instagram:{create:async(credential,url)=>{assert.equal(credential.accountId,'20');grantToken=new URL(url).pathname.split('/').pop()!;const g=await queue.grant(grantToken);assert.equal(g.media_sha256,sha);return {containerId:'1001'};},status:async()=>({status:'FINISHED'}),publish:async()=>{igPublished=true;return {mediaId:'1002'};},verifyMedia:async()=>{assert(igPublished);return {mediaId:'1002',state:'published'};}},
   facebook:{start:async c=>{assert.equal(c.pageId,'30');return {videoId:'2001'};},upload:async(_c,_id,stream,size)=>{assert.equal(size,bytes.length);const reader=stream.getReader(),parts:Uint8Array[]=[];for(;;){const r=await reader.read();if(r.done)break;parts.push(r.value);}assert.deepEqual(Buffer.concat(parts),bytes);return {transferred:true};},status:async()=>({state:fbFinished?'published':'ready_to_finish'}),finish:async()=>{fbFinished=true;return {submitted:true};}},
   tiktok:{initialize:async(c,size)=>{assert.equal(c.openId,'fixture');return {publishId:'v~1',uploadUrl:'fixture-private',...draftChunkPlan(size)};},uploadChunk:async(_t,_i,range)=>{assert.deepEqual(Buffer.from(range),bytes);ttTransferred=true;return {uploadedBytes:bytes.length,transferComplete:true};},status:async()=>{assert(ttTransferred);return {state:'draft_ready'};}}
  }};
  let steps=0;for(;steps<20;steps++){await db.query("UPDATE sp_live_jobs SET due_at=clock_timestamp() WHERE claim_id IS NULL AND stage IN ('await_ready','verify')");const claim=await queue.claim();if(!claim)break;assert.equal(claim.batch_id,result.id);assert(await queue.settle(claim,await executeClaim(config,claim)));}
  assert.equal(steps,12);const finished=await queue.get(alice.identity,result.id);assert.deepEqual(finished.jobs.map(j=>[j.platform,j.stage,j.outcome]),[['facebook','completed','published'],['instagram','completed','published'],['tiktok','completed','draft_ready']]);
  assert(grantToken);await assert.rejects(queue.grant(grantToken));assert(!JSON.stringify(finished).includes(grantToken));assert(await queue.byKey(alice.identity,(await db.query('SELECT request_key FROM sp_live_batches WHERE id=$1',[result.id])).rows[0].request_key));
 }finally{await privateMedia.close();await new Promise(r=>{validator.once('exit',r);validator.kill();});await rm(temp,{recursive:true,force:true});}
});

test('AUTH-04 scheduler defers renewal while an approved job holds that connection revision',async()=>{
 const batch=await queue.create(alice.identity,key(),input([target('instagram',igId)]),media);
 assert.equal(batch.jobs[0].stage,'initialize');
 const prior=Date.now(),result=await meta.renewDue('instagram',8,new AbortController().signal);
 assert.deepEqual(result,{checked:1,errors:0}); // fixture provider fails on any network use
 const row=(await db.query('SELECT state,revision,renewal_due_at FROM sp_provider_meta_connections WHERE id=$1',[igId])).rows[0];
 assert.equal(row.state,'active');assert.equal(row.revision,1);assert(row.renewal_due_at.getTime()>prior+30_000);
 assert.equal((await queue.get(alice.identity,batch.id)).jobs[0].stage,'initialize');
});
