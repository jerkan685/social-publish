import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID,createHash} from 'node:crypto';import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {createApplication} from '../src/app.ts';import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';import {openAuthStore,type LoginResult} from '../src/auth-store.ts';import {LocalMediaStore} from '../src/media-store.ts';import type {INestApplication} from '@nestjs/common';
let app:INestApplication,base:string,root:string,temp:string,validator:ChildProcess,alice:LoginResult,bob:LoginResult,video:Buffer,sha:string,asset:string,publication:Record<string,unknown>;
const gateway=randomBytes(32).toString('hex');
const call=(route:string,options:{method?:string;session?:LoginResult;expected?:string;body?:string|Buffer;headers?:Record<string,string>}={})=>fetch(base+route,{method:options.method??'GET',headers:{'X-Social-Demo-Key':gateway,...(options.session?{'X-Social-Session':options.session.token,'X-Social-Workspace-View':options.expected??options.session.identity.workspaceId}:{}),...options.headers},...(options.body!==undefined?{body:options.body as BodyInit}:{})});
const upload=(owner:LoginResult,id:string,content:Buffer=video,hash=sha)=>call('/v1/demo/media/'+id,{method:'PUT',session:owner,body:content,headers:{'Content-Type':'application/octet-stream','X-Social-Media-Size':String(content.length),'X-Social-Media-Sha256':hash}});
before(async()=>{
 if(process.env.SOCIAL_MEDIA_TEST_DB_NAME!=='socialpublish_media_test')throw new Error('Disposable media test DB required');
 temp=await mkdtemp(join(tmpdir(),'sp-media-integration-'));root=join(temp,'store');const store=new LocalMediaStore(root);await store.init();
 validator=spawn(process.execPath,[resolve('../../infra/media-validator.mjs')],{env:{PATH:process.env.PATH,SOCIAL_MEDIA_ROOT:root},stdio:'ignore'});
 const path=join(temp,'video.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=purple:size=360x640:rate=24','-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path]);video=await readFile(path);sha=createHash('sha256').update(video).digest('hex');
 const config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_media_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
 app=await createApplication(await openPostgresStore(config),{mode:'local',key:gateway},await openAuthStore(config),null,store);await app.listen(0,'127.0.0.1');base=await app.getUrl();
 for(const [email,set]of [['media-alice@example.test',(x:LoginResult)=>alice=x],['media-bob@example.test',(x:LoginResult)=>bob=x]] as const){const r=await call('/v1/demo/auth/register',{method:'POST',body:JSON.stringify({email,password:'media-fixture-only-2026'}),headers:{'Content-Type':'application/json'}});assert.equal(r.status,201);set(await r.json());}
});
after(async()=>{await app?.close();if(validator)await new Promise(r=>{validator.once('exit',r);validator.kill();});if(temp)await rm(temp,{recursive:true,force:true});});
test('real ffprobe verifies uploaded bytes with metadata; anonymous and foreign workspace blocked',async()=>{
 assert.equal((await call('/v1/demo/media')).status,401);asset=randomUUID();const uploaded=await upload(alice,asset);assert.equal(uploaded.status,200);const result=await uploaded.json();assert.equal(result.sha256,sha);assert.equal(result.bytes,video.length);assert.equal(result.info.codec,'h264');assert.equal(result.info.width,360);assert.equal(result.info.height,640);assert.equal(result.info.durationMs,1000);assert.deepEqual(await readFile(join(root,'ready',alice.identity.workspaceId,asset,'video.bin')),video);
 assert.equal((await call('/v1/demo/media/'+asset,{session:bob})).status,404);assert.equal((await call('/v1/demo/media',{session:bob,expected:alice.identity.workspaceId})).status,409);
 assert.equal((await(await call('/v1/demo/media',{session:bob})).json()).items.length,0);
});
test('replay verifies same bytes without duplicate; conflicting and fake media fail cleanly',async()=>{
 const r=await upload(alice,asset);assert.equal(r.status,200);assert.equal((await readdir(join(root,'ready',alice.identity.workspaceId))).length,1);
 const bad=await upload(alice,asset,video,'f'.repeat(64));assert.equal(bad.status,409);
 const text=Buffer.from('not a video');const rejected=await upload(alice,randomUUID(),text,createHash('sha256').update(text).digest('hex'));assert.equal(rejected.status,422);assert.equal((await readdir(join(root,'incoming'))).length,0);
 assert.equal((await call('/v1/demo/media/'+randomUUID(),{method:'PUT',session:alice,body:video,headers:{'Content-Type':'text/html','X-Social-Media-Size':String(video.length),'X-Social-Media-Sha256':sha}})).status,400);
});
test('publication requires ready own asset; workspace spoof and missing asset denied',async()=>{
 const body={assetId:asset,assetSha256:sha,confirmed:true,consentedAt:new Date().toISOString(),targets:[{platform:'instagram',caption:'test'}]};
 const submit=(session:LoginResult,body:unknown,k:string)=>call('/v1/demo/publications',{method:'POST',session,body:JSON.stringify(body),headers:{'Content-Type':'application/json','Idempotency-Key':k}});
 const denied=await submit(bob,body,'foreign');assert.equal(denied.status,404);
 const ok=await submit(alice,body,'valid');assert.equal(ok.status,200);publication=await ok.json();assert.equal(publication.simulation,true);
 assert.equal((await submit(alice,{...body,assetId:randomUUID()},'missing')).status,404);
 assert.equal((await submit(alice,{...body,assetSha256:'f'.repeat(64)},'wrong-hash')).status,409);
 assert.deepEqual(await(await submit(alice,body,'valid')).json(),publication);
 // Explicit local deletion cannot affect another workspace. Old exact replay remains idempotent, new request fails.
 assert.equal((await call('/v1/demo/media/'+asset,{method:'DELETE',session:bob})).status,404);
 assert.equal((await call('/v1/demo/media/'+asset,{method:'DELETE',session:alice})).status,200);
 assert.equal((await submit(alice,body,'new-after-delete')).status,404);
 assert.deepEqual(await(await submit(alice,body,'valid')).json(),publication);
});

test('real WebM is independently probed, using container bytes not name',async()=>{
 const path=join(temp,'sample.webm');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=size=160x240:rate=5','-t','0.4','-an','-c:v','libvpx-vp9',path]);const bytes=await readFile(path);const id=randomUUID(),hash=createHash('sha256').update(bytes).digest('hex');const r=await upload(alice,id,bytes,hash);assert.equal(r.status,200);const info=(await r.json()).info;assert.equal(info.container,'webm-mkv');assert.equal(info.codec,'vp9');assert.equal(info.width,160);assert.equal(info.height,240);
});
