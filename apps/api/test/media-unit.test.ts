import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readdir,writeFile,mkdir,rename,symlink,link,readFile,lstat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID,createHash} from 'node:crypto';
import {LocalMediaStore,MediaError,mediaConfig,parseUpload} from '../src/media-store.ts';
test('private storage config + strict upload headers reject HTML, encoding, overflow and length mismatch',()=>{assert.equal(mediaConfig({}),null);assert.throws(()=>mediaConfig({SOCIAL_MEDIA_MODE:'public'}));assert.throws(()=>mediaConfig({SOCIAL_MEDIA_MODE:'local',SOCIAL_MEDIA_ROOT:'/'}));assert.deepEqual(parseUpload('3','a'.repeat(64),'application/octet-stream',undefined,'3'),{size:3,sha:'a'.repeat(64)});for(const args of [['3','a'.repeat(64),'text/html',undefined,'3'],['3','a'.repeat(64),'application/octet-stream','gzip','3'],['104857601','a'.repeat(64),'application/octet-stream',undefined,undefined],['3','a'.repeat(64),'application/octet-stream',undefined,'2']])assert.throws(()=>parseUpload(...args as [unknown,unknown,unknown,unknown,unknown]),MediaError);});
test('stream failure, wrong hash and size remove incomplete private jobs, never ready',async()=>{const root=await mkdtemp(join(tmpdir(),'sp-unit-media-')),storage=new LocalMediaStore(root);try{await storage.init();const w=randomUUID(),a=randomUUID();async function* short(){yield Buffer.from('ab');}await assert.rejects(storage.upload(w,a,3,'a'.repeat(64),short()),MediaError);assert.deepEqual(await storage.list(w),[]);assert.equal((await readdir(join(root,'incoming'))).length,0);async function* oversized(){yield Buffer.from('abcd');}await assert.rejects(storage.upload(w,a,3,'a'.repeat(64),oversized()),MediaError);assert.equal((await readdir(join(root,'incoming'))).length,0);await assert.rejects(storage.get(w,'../bad'),MediaError);}finally{await storage.close();await rm(root,{recursive:true,force:true});}});
test('missing validator fails closed and cleans input',async()=>{const root=await mkdtemp(join(tmpdir(),'sp-unit-media-')),storage=new LocalMediaStore(root,Date.now,100);try{await storage.init();const bytes=Buffer.from('abc'),sha=createHash('sha256').update(bytes).digest('hex');async function* chunks(){yield bytes;}await assert.rejects(storage.upload(randomUUID(),randomUUID(),bytes.length,sha,chunks()),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');assert.equal((await readdir(join(root,'incoming'))).length,0);}finally{await storage.close();await rm(root,{recursive:true,force:true});}});
async function fixtureReady(root:string,w:string,a:string,bytes=Buffer.from('fixture')){
 const dir=join(root,w,a);await mkdir(dir,{recursive:true});const sha=createHash('sha256').update(bytes).digest('hex');
 const receipt={id:a,sha256:sha,bytes:bytes.length,createdAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60_000).toISOString(),info:{durationMs:1000,width:16,height:16,codec:'h264',container:'mp4-mov'}};
 await writeFile(join(dir,'video.bin'),bytes);await writeFile(join(dir,'metadata.json'),JSON.stringify(receipt));return {dir,receipt};
}
test('SEC-01 swapped ready directory must not read synthetic sibling tree',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'sp-symlink-')),root=join(parent,'private'),outside=join(parent,'private-other'),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID();await fixtureReady(outside,w,a);await rename(join(root,'ready'),join(root,'original-ready'));await symlink(outside,join(root,'ready'));
  await assert.rejects(storage.get(w,a),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');
 }finally{await storage.close();await rm(parent,{recursive:true,force:true});}
});
test('SEC-01 swapped ready directory must not delete synthetic sibling tree',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'sp-symlink-')),root=join(parent,'private'),outside=join(parent,'private-other'),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID(),{dir}=await fixtureReady(outside,w,a);await rename(join(root,'ready'),join(root,'original-ready'));await symlink(outside,join(root,'ready'));
  await assert.rejects(storage.delete(w,a),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');assert.equal((await readFile(join(dir,'video.bin'))).toString(),'fixture');
 }finally{await storage.close();await rm(parent,{recursive:true,force:true});}
});
test('SEC-01 hardlinked private video is refused instead of treating external inode as owned',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'sp-hardlink-')),root=join(parent,'private'),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID(),{dir}=await fixtureReady(join(root,'ready'),w,a);const external=join(parent,'other');await link(join(dir,'video.bin'),external);
  await assert.rejects(storage.get(w,a),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');assert.equal((await lstat(external)).nlink,2);
 }finally{await storage.close();await rm(parent,{recursive:true,force:true});}
});
test('SEC-01 hardlinked metadata is refused instead of trusting a second writable name',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'sp-hardlink-')),root=join(parent,'private'),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID(),{dir}=await fixtureReady(join(root,'ready'),w,a);await link(join(dir,'metadata.json'),join(parent,'other'));
  await assert.rejects(storage.get(w,a),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');
 }finally{await storage.close();await rm(parent,{recursive:true,force:true});}
});
test('SEC-01 incoming directory swap during stream does not write marker or clean foreign directory',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'sp-incoming-swap-')),root=join(parent,'private'),outside=join(parent,'outside'),storage=new LocalMediaStore(root,Date.now,100);
 try{await storage.init();await mkdir(outside);const bytes=Buffer.from('fixture');let decoy='';
  async function* upload(){yield bytes;const [job]=await readdir(join(root,'incoming'));decoy=join(outside,job);await mkdir(decoy);await writeFile(join(decoy,'sentinel'),'unchanged');await rename(join(root,'incoming'),join(root,'old-incoming'));await symlink(outside,join(root,'incoming'));}
  await assert.rejects(storage.upload(randomUUID(),randomUUID(),bytes.length,createHash('sha256').update(bytes).digest('hex'),upload()),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');
  assert.deepEqual(await readdir(decoy),['sentinel']);assert.equal((await readFile(join(decoy,'sentinel'))).toString(),'unchanged');
 }finally{await storage.close();await rm(parent,{recursive:true,force:true});}
});
test('SEC-01 central content verifier accepts unchanged bytes and rejects same-size corruption or symlink',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sp-content-integrity-')),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID(),{dir,receipt}=await fixtureReady(join(root,'ready'),w,a);await storage.verifyContent(w,a,receipt.sha256);
  await writeFile(join(dir,'video.bin'),'altered');await assert.rejects(storage.verifyContent(w,a,receipt.sha256),e=>e instanceof MediaError&&e.code==='MEDIA_MISMATCH');
  await rename(join(dir,'video.bin'),join(root,'outside'));await symlink(join(root,'outside'),join(dir,'video.bin'));
  await assert.rejects(storage.verifyContent(w,a,receipt.sha256),e=>e instanceof MediaError&&e.code==='MEDIA_UNAVAILABLE');
 }finally{await storage.close();await rm(root,{recursive:true,force:true});}
});
test('SEC-01 traversal and absolute inputs rejected without reading external files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sp-traversal-')),storage=new LocalMediaStore(root);
 try{await storage.init();const w=randomUUID(),a=randomUUID();await fixtureReady(join(root,'ready'),w,a);
  for(const bad of ['../'+a,'/'+a,'..\\'+a,a+'/../../outside',a+'%2f..',a+'\n',a+'\0']){await assert.rejects(storage.get(w,bad),e=>e instanceof MediaError&&e.code==='MEDIA_INVALID');await assert.rejects(storage.delete(w,bad),e=>e instanceof MediaError&&e.code==='MEDIA_INVALID');}
  assert.equal((await storage.get(w,a)).id,a);
 }finally{await storage.close();await rm(root,{recursive:true,force:true});}
});
