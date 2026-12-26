import test from 'node:test';
import assert from 'node:assert/strict';
import {ThreadsVideoClient,ThreadsVideoError} from '../src/threads-video-client.ts';
import type {ThreadsCredential} from '../src/threads-oauth-client.ts';

const NOW=Date.UTC(2026,11,24),ORIGIN='https://app.example.test',GRANT=ORIGIN+'/provider-media/'+'a'.repeat(64);
const cred:ThreadsCredential={version:1,provider:'threads',userId:'17841405793187218',username:'creator.threads',accessToken:'fixture-threads-token',scopes:['threads_basic','threads_content_publish'],issuedAt:NOW-1000,accessExpiresAt:NOW+86400_000};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});

test('Threads video client creates container, polls status, publishes only FINISHED and verifies VIDEO',async()=>{
 const calls:{url:string;init:RequestInit}[]=[];
 const replies=[json({id:'5001'}),json({id:'5001',status:'FINISHED'}),json({id:'5001',status:'FINISHED'}),json({id:'5002'}),json({id:'5002',media_type:'VIDEO'})];
 const client=new ThreadsVideoClient(ORIGIN,async(url,init)=>{calls.push({url,init});return replies[calls.length-1];},()=>NOW);
 assert.deepEqual(await client.create(cred,GRANT,'Hola Threads'),{containerId:'5001'});
 assert.deepEqual(await client.status(cred,'5001'),{status:'FINISHED'});
 assert.deepEqual(await client.publish(cred,'5001'),{mediaId:'5002'});
 assert.deepEqual(await client.verifyMedia(cred,'5002'),{mediaId:'5002',state:'published'});
 assert.equal(calls.length,5);
 assert.equal(calls[0].url,`https://graph.threads.net/v1.0/${cred.userId}/threads`);
 assert.deepEqual(JSON.parse(calls[0].init.body as string),{media_type:'VIDEO',video_url:GRANT,text:'Hola Threads'});
 assert.equal((calls[0].init.headers as Record<string,string>).authorization,'Bearer '+cred.accessToken);
 assert.equal(calls[1].url,'https://graph.threads.net/v1.0/5001?fields=id,status');
 assert.equal(calls[3].url,`https://graph.threads.net/v1.0/${cred.userId}/threads_publish`);
 assert.deepEqual(JSON.parse(calls[3].init.body as string),{creation_id:'5001'});
 assert.equal(calls[4].url,'https://graph.threads.net/v1.0/5002?fields=id,media_type');
});

test('Threads rejects non-grant URLs, text > 500 chars, expired tokens and double publish',async()=>{
 let calls=0;
 const client=new ThreadsVideoClient(ORIGIN,async()=>{calls++;return json({id:'5001',status:'PUBLISHED'});},()=>NOW);
 for(const badGrant of ['https://cdn.evil.test/video.mp4',ORIGIN+'/provider-media/short',ORIGIN+'/provider-media/'+'a'.repeat(64)+'?x=1']){
  await assert.rejects(client.create(cred,badGrant,'ok'),e=>e instanceof ThreadsVideoError&&e.code==='invalid_input');
 }
 await assert.rejects(client.create(cred,GRANT,'x'.repeat(501)),e=>e instanceof ThreadsVideoError&&e.code==='invalid_input');
 await assert.rejects(client.create({...cred,accessExpiresAt:NOW},GRANT,'ok'),e=>e instanceof ThreadsVideoError&&e.code==='authorization_required');
 assert.equal(calls,0);
 await assert.rejects(client.publish(cred,'5001'),e=>e instanceof ThreadsVideoError&&e.code==='rejected');
 assert.equal(calls,1);
});

test('Threads maps Graph error codes safely without retrying and rejects non-VIDEO verification',async()=>{
 for(const [res,expected] of [
  [()=>json({error:{code:190,message:'secret'}},400),'authorization_required'],
  [()=>json({error:{code:200,message:'secret'}},403),'authorization_required'],
  [()=>json({error:{code:613,message:'secret'}},429),'quota'],
  [()=>json({error:{code:100,message:'secret'}},400),'rejected'],
  [()=>json({error:{message:'down'}},503),'uncertain'],
  [()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}),'uncertain']
 ] as const){
  let calls=0;const client=new ThreadsVideoClient(ORIGIN,async()=>{calls++;return res();},()=>NOW);
  await assert.rejects(client.create(cred,GRANT,'ok'),e=>e instanceof ThreadsVideoError&&e.code===expected);
  assert.equal(calls,1);
 }
 const wrongType=new ThreadsVideoClient(ORIGIN,async()=>json({id:'5002',media_type:'TEXT_POST'}),()=>NOW);
 await assert.rejects(wrongType.verifyMedia(cred,'5002'),e=>e instanceof ThreadsVideoError&&e.code==='uncertain');
});
