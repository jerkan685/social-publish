import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {accountLink,accountBucket,accountSecurityConfig,openAccountMail,sealAccountMail} from '../src/account-security.ts';
test('ACCOUNT-01 action links use fragments and independent purposes',()=>{
 const token=randomBytes(32).toString('hex'),link=new URL(accountLink('https://social.example.test','verify',token));
 assert.equal(link.origin,'https://social.example.test');assert.equal(link.search,'');assert.equal(link.pathname,'/');assert.equal(link.hash,'#account=verify&token='+token);
 assert.notEqual(accountLink(link.origin,'reset',token),link.href);
});
test('ACCOUNT-02 mail encrypted with randomized nonce, authenticated message id and no plaintext token',()=>{
 const key=randomBytes(32),message={purpose:'reset' as const,email:'fixture@example.test',link:'https://social.example.test/#account=reset&token='+randomBytes(32).toString('hex')};
 const a=sealAccountMail(key,'fixture-a',message),b=sealAccountMail(key,'fixture-a',message);
 assert.notDeepEqual(a.nonce,b.nonce);assert(!a.ciphertext.includes(Buffer.from(message.email)));assert(!a.ciphertext.includes(Buffer.from(message.link)));
 assert.deepEqual(openAccountMail(key,'fixture-a',a),message);assert.throws(()=>openAccountMail(key,'fixture-b',a));
 assert.throws(()=>openAccountMail(randomBytes(32),'fixture-a',a));assert.throws(()=>openAccountMail(key,'fixture-a',{...a,tag:randomBytes(16)}));
});
test('ACCOUNT-03 configuration opt-in and strict transport/origin validation, purpose-separated blinded quotas',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sp-account-test-'));try{
  const key=join(dir,'mail-key'),relay=join(dir,'relay-key');writeFileSync(key,randomBytes(32).toString('hex'));writeFileSync(relay,randomBytes(32).toString('hex'));
  const env={SOCIAL_ACCOUNT_SECURITY_MODE:'verified',SOCIAL_AUTH_MODE:'local',SOCIAL_ACCOUNT_SECURITY_ORIGIN:'https://social.example.test',SOCIAL_ACCOUNT_MAIL_RELAY_URL:'https://mail.example.test/send',SOCIAL_ACCOUNT_MAIL_KEY_FILE:key,SOCIAL_ACCOUNT_MAIL_RELAY_KEY_FILE:relay};
  assert.equal(accountSecurityConfig({}),undefined);
  const security=accountSecurityConfig(env)!;assert.equal(security.origin,env.SOCIAL_ACCOUNT_SECURITY_ORIGIN);
  const bucket=accountBucket(security.key,'verify','fixture@example.test');assert(!bucket.includes('fixture'));assert.equal(bucket,accountBucket(security.key,'verify','fixture@example.test'));assert.notEqual(bucket,accountBucket(security.key,'reset','fixture@example.test'));
  for(const patch of [{SOCIAL_ACCOUNT_SECURITY_MODE:'other'},{SOCIAL_AUTH_MODE:'off'},{SOCIAL_ACCOUNT_SECURITY_ORIGIN:'http://example.test'},{SOCIAL_ACCOUNT_SECURITY_ORIGIN:'https://social.example.test/'},{SOCIAL_MVP_ORIGIN:'https://different.example.test'},{SOCIAL_ACCOUNT_MAIL_RELAY_URL:'https://user@example.test'},{SOCIAL_ACCOUNT_MAIL_RELAY_URL:'https://127.0.0.1/send'},{SOCIAL_ACCOUNT_MAIL_RELAY_URL:'https://relay.example.test/?key=x'},{SOCIAL_ACCOUNT_MAIL_RELAY_KEY_FILE:key}])assert.throws(()=>accountSecurityConfig({...env,...patch}));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
