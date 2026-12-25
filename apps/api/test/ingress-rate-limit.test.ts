import test from 'node:test';
import assert from 'node:assert/strict';
import {ingressCategory,normalizePeer,quotaKeyFile,PostgresIngressQuota} from '../src/ingress-rate-limit.ts';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {Pool} from 'pg';

test('SEC-01 quotas classify sensitive routes, exclude only static assets, ignore query data',()=>{
 for(const [path,method,expected] of [
  ['/api/demo/auth/login','POST','auth'],['/api/demo/auth/account-reset','POST','auth'],['/api/demo/media/abc','PUT','media_upload'],
  ['/api/live/jobs','POST','write'],['/api/live/jobs','GET','read'],['/oauth/config','GET','read'],
  ['/oauth/callback/instagram','GET','oauth_callback'],['/provider-media/abc','GET','provider_media'],['/','GET','document'],['/_next/static/a.js','GET',null],
 ] as const)assert.equal(ingressCategory(path,method),expected);
});
test('SEC-01 IP aliases share quotas, IPv6 privacy addresses share a /64, invalid peers fail closed',()=>{
 assert.equal(normalizePeer('127.0.0.1'),'127.0.0.1');
 assert.equal(normalizePeer('::ffff:127.0.0.1'),'127.0.0.1');
 assert.equal(normalizePeer('::ffff:7f00:1'),'127.0.0.1');
 assert.equal(normalizePeer('2001:DB8::1'),normalizePeer('2001:db8:0:0:9:8:7:6'));
 assert.notEqual(normalizePeer('2001:db8::1'),normalizePeer('2001:db8:0:1::1'));
 for(const bad of [null,'','192.0.2.1, 192.0.2.2','tenant-id','not-ip'])assert.throws(()=>normalizePeer(bad));
});
test('SEC-01 key file must contain exactly a 256-bit secret; invalid values never pass',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sp-quota-key-')),path=join(dir,'generated');try{
  const key=randomBytes(32);writeFileSync(path,key.toString('hex')+'\n');assert.deepEqual(quotaKeyFile(path),key);
  for(const bad of ['', 'foo','f'.repeat(63),'f'.repeat(129)]){writeFileSync(path,bad);assert.throws(()=>quotaKeyFile(path));}
  assert.throws(()=>quotaKeyFile(dir));assert.throws(()=>quotaKeyFile(undefined));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('SEC-01 invalid category/workspace do not touch DB; unavailable DB rejects with sanitized error',async()=>{
 const pool=new Pool({host:'127.0.0.1',port:1,database:'fixture',connectionTimeoutMillis:100});
 const q=new PostgresIngressQuota(pool,randomBytes(32));try{
  await assert.rejects(q.admit('workspace_publish','not-verified'),/Invalid workspace/);
  await assert.rejects(q.admit('read',undefined),/Invalid peer/);
  await assert.rejects(q.admit('read','127.0.0.1'),/^Error: Quota temporarily unavailable$/);
 }finally{await q.close();}
});
