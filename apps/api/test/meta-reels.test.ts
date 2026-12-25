import test from 'node:test';import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {InstagramReelClient,FacebookReelClient,ReelError} from '../src/meta-reels-client.ts';
import {metaConfigurationIdentity} from '../src/meta-config-identity.ts';
const origin='https://app.example.test',now=1_800_000_000_000,secret=randomBytes(24).toString('hex'),access=randomBytes(24).toString('hex');
const instagram={version:1 as const,provider:'instagram' as const,appScopedUserId:'10',accountId:'20',username:'fixture',accountType:'business' as const,accessToken:access,issuedAt:now-1000,accessExpiresAt:now+100000,scopes:['instagram_business_basic','instagram_business_content_publish']};
const facebook={version:1 as const,provider:'facebook' as const,userId:'10',pageId:'30',pageAccessToken:access,expiresAt:now+100000,dataAccessExpiresAt:now+100000,scopes:['pages_show_list','pages_read_engagement','pages_manage_posts'],configurationIdentity:metaConfigurationIdentity('facebook','30',origin+'/oauth/callback/facebook')};
const grant=origin+'/provider-media/'+randomBytes(32).toString('hex'),error=(code:string)=>(e:unknown)=>e instanceof ReelError&&e.code===code&&!String(e).includes(access);
test('Instagram Login creates correct reel on professional account only, grant exact and no token in URL',async()=>{
 let calls=0;const c=new InstagramReelClient(origin,async(url,opts)=>{calls++;assert.equal(url,'https://graph.instagram.com/v27.0/20/media');assert.equal((opts.headers as Record<string,string>).authorization,'Bearer '+access);assert.deepEqual(JSON.parse(String(opts.body)),{media_type:'REELS',video_url:grant,caption:'hola',is_ai_generated:false});assert.equal(opts.redirect,'error');return Response.json({id:'900'});},()=>now);
 assert.deepEqual(await c.create(instagram,grant,'hola',false),{containerId:'900'});
 for(const bad of [grant+'?x=1',grant.replace('https:','http:'),grant.replace('app.example.test','evil.example'),origin+'/other',origin+'/provider-media/abc'])await assert.rejects(c.create(instagram,bad,'hola',false),error('invalid_input'));
 assert.equal(calls,1);
});
test('Instagram publishes only FINISHED and verifies media in independent read',async()=>{
 let calls=0;const c=new InstagramReelClient(origin,async(url)=>{calls++;if(url.endsWith('/900?fields=status_code'))return Response.json({id:'900',status_code:'FINISHED'});if(url.endsWith('/20/media_publish'))return Response.json({id:'901'});assert.equal(url,'https://graph.instagram.com/v27.0/901?fields=id,media_product_type');return Response.json({id:'901',media_product_type:'REELS'});},()=>now);
 assert.deepEqual(await c.publish(instagram,'900'),{mediaId:'901'});assert.deepEqual(await c.verifyMedia(instagram,'901'),{mediaId:'901',state:'published'});assert.equal(calls,3);
});
test('Instagram avoids duplicate published container and rejects expired credentials',async()=>{
 let calls=0;const c=new InstagramReelClient(origin,async()=>{calls++;return Response.json({id:'900',status_code:'PUBLISHED'});},()=>now);await assert.rejects(c.publish(instagram,'900'),error('rejected'));await assert.rejects(c.status({...instagram,accessExpiresAt:now},'900'),error('authorization_required'));assert.equal(calls,1);
});
test('Facebook starts Page-specific reel and requires fixed returned transfer URL',async()=>{
 const proof=createHmac('sha256',secret).update(access).digest('hex');
 const c=new FacebookReelClient(secret,async(url,opts)=>{assert.equal(url,'https://graph.facebook.com/v27.0/30/video_reels?appsecret_proof='+proof);assert.deepEqual(JSON.parse(String(opts.body)),{upload_phase:'START'});return Response.json({video_id:'901',upload_url:'https://rupload.facebook.com/video-upload/v27.0/901'});},()=>now);assert.deepEqual(await c.start(facebook),{videoId:'901'});
 const bad=new FacebookReelClient(secret,async()=>Response.json({video_id:'901',upload_url:'https://evil.example/'}),()=>now);await assert.rejects(bad.start(facebook),error('uncertain'));
});
test('Facebook binary upload validates size, fixed host and never treats receipt as publication',async()=>{
 const c=new FacebookReelClient(secret,async(url,opts)=>{assert.equal(url,'https://rupload.facebook.com/video-upload/v27.0/901');assert.equal((opts.headers as Record<string,string>).authorization,'OAuth '+access);assert.equal((opts.headers as Record<string,string>).file_size,'3');const reader=(opts.body as ReadableStream).getReader();let total=0;for(;;){const r=await reader.read();if(r.done)break;total+=r.value.length;}assert.equal(total,3);return Response.json({success:true});},()=>now);
 assert.deepEqual(await c.upload(facebook,'901',new ReadableStream({start(c){c.enqueue(new Uint8Array(3));c.close();}}),3),{transferred:true});
 await assert.rejects(c.upload(facebook,'901',new ReadableStream({start(c){c.enqueue(new Uint8Array(2));c.close();}}),3),error('uncertain'));
});
test('Facebook finish requires upload complete and returns submitted, polling proves published separately',async()=>{
 let finished=false,calls=0;const c=new FacebookReelClient(secret,async(url,opts)=>{calls++;if(url.includes('fields=status'))return Response.json({id:'901',status:{video_status:finished?'ready':'processing',uploading_phase:{status:'complete'},processing_phase:{status:finished?'complete':'not_started'},publishing_phase:{status:finished?'complete':'not_started'}}});assert.deepEqual(JSON.parse(String(opts.body)),{upload_phase:'FINISH',video_id:'901',video_state:'PUBLISHED',description:'hola',is_ai_generated:false});finished=true;return Response.json({success:true});},()=>now);
 assert.deepEqual(await c.finish(facebook,'901','hola',false),{submitted:true});assert.deepEqual(await c.status(facebook,'901'),{state:'published'});await assert.rejects(c.finish(facebook,'901','hola',false),error('rejected'));assert.equal(calls,4);
});
test('both Meta clients sanitize provider auth, rate, ambiguous results and never repeat mutation',async()=>{
 for(const [code,expected] of [[190,'authorization_required'],[613,'quota'],[100,'rejected'],[999,'uncertain']] as const){let calls=0;const c=new FacebookReelClient(secret,async()=>{calls++;return Response.json({error:{code,message:access}},{status:400});},()=>now);await assert.rejects(c.start(facebook),error(expected));assert.equal(calls,1);}
 let calls=0;const c=new InstagramReelClient(origin,async()=>{calls++;throw new Error(grant);},()=>now);await assert.rejects(c.create(instagram,grant,'x',false),error('uncertain'));assert.equal(calls,1);
});
