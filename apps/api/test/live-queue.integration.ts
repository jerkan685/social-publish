import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID} from 'node:crypto';import {Pool} from 'pg';
import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type LoginResult} from '../src/auth-store.ts';import {openMetaOAuthStore} from '../src/meta-oauth-store.ts';import {MetaCredentialVault} from '../src/meta-credential-vault.ts';import {InstagramOAuthClient} from '../src/instagram-oauth-client.ts';import {FacebookOAuthClient} from '../src/facebook-oauth-client.ts';import {openTikTokOAuthStore} from '../src/tiktok-oauth-store.ts';import {ProviderCredentialVault} from '../src/provider-credential-vault.ts';import {TikTokOAuthClient} from '../src/tiktok-oauth-client.ts';import {metaConfigurationIdentity} from '../src/meta-config-identity.ts';import {LiveCheckpointVault} from '../src/live-checkpoint-vault.ts';import {openLiveQueueStore,type LiveQueueStore,LiveQueueError} from '../src/live-queue-store.ts';
const origin='https://app.example.test',asset={id:randomUUID(),sha256:randomBytes(32).toString('hex'),bytes:4,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),info:{durationMs:5000,width:360,height:640,codec:'h264',container:'mp4-mov' as const}};
const media={get:async(w:string,a:string)=>{assert.equal(w,alice.identity.workspaceId);assert.equal(a,asset.id);return asset;}};
const password=randomBytes(24).toString('hex'),igId=randomUUID(),fbId=randomUUID(),ttId=randomUUID(),key=()=>randomBytes(16).toString('hex');
let db:Pool,queue:LiveQueueStore,alice:LoginResult,bob:LoginResult;
const target=(p:'instagram'|'facebook'|'tiktok',id:string)=>({platform:p,connectionId:id,connectionRevision:1,mode:p==='tiktok'?'draft':'reel',caption:'fixture',isAiGenerated:false});
const input=(targets=[target('instagram',igId),target('facebook',fbId),target('tiktok',ttId)])=>({mediaId:asset.id,mediaSha256:asset.sha256,confirmed:true,targets});
before(async()=>{
 assert.equal(process.env.SOCIAL_LIVE_TEST_DB_NAME,'socialpublish_live_delivery_test');const config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_live_delivery_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 const demo=await openPostgresStore(config);await demo.close();const auth=await openAuthStore(config);alice=await auth.register({email:'live-alice@example.test',password},null);bob=await auth.register({email:'live-bob@example.test',password},null);await auth.close();
 const noNetwork=async()=>{assert.fail('no provider calls in live queue integration');};const ig=new InstagramOAuthClient({clientId:'10',clientSecret:password,redirectUri:origin+'/oauth/callback/instagram'},noNetwork),fb=new FacebookOAuthClient({clientId:'20',clientSecret:password,redirectUri:origin+'/oauth/callback/facebook'},noNetwork),tt=new TikTokOAuthClient({clientKey:'fixture-key',clientSecret:password,redirectUri:origin+'/oauth/callback/tiktok'},noNetwork);
 const meta=await openMetaOAuthStore(config,new MetaCredentialVault(new Map([[1,randomBytes(32)]]),1),{instagram:ig,facebook:fb});await meta.close();const tiktok=await openTikTokOAuthStore(config,new ProviderCredentialVault(new Map([[1,randomBytes(32)]]),1),tt);await tiktok.close();
 db=new Pool(config);for(const [p,id,appId] of [['instagram',igId,'10'],['facebook',fbId,'20']] as const)await db.query("INSERT INTO sp_provider_meta_connections(workspace_id,owner_id,provider,id,revision,configuration_identity,state,envelope) VALUES($1,$2,$3,$4,1,$5,'active','{}')",[alice.identity.workspaceId,alice.identity.userId,p,id,metaConfigurationIdentity(p,appId,origin+'/oauth/callback/'+p)]);
 await db.query("INSERT INTO sp_provider_tiktok_connections(workspace_id,owner_id,id,revision,configuration_hash,state,envelope) VALUES($1,$2,$3,1,$4,'active','{}')",[alice.identity.workspaceId,alice.identity.userId,ttId,tt.configurationFingerprint()]);
 queue=await openLiveQueueStore(config,new LiveCheckpointVault(randomBytes(32)));
});
after(async()=>{await queue?.close();await db?.end();});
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
