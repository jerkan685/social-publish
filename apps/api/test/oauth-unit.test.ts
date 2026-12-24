import test from 'node:test';import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {encryptCredential,decryptCredential,vaultConfig} from '../src/oauth-store.ts';
test('AES-256-GCM synthetic token vault binds workspace, provider and connection ID with random nonces',()=>{
 const key=randomBytes(32),workspace=randomUUID(),id=randomUUID(),token=randomBytes(32).toString('hex');
 const a=encryptCredential(key,workspace,'instagram',id,token),b=encryptCredential(key,workspace,'instagram',id,token);
 assert.notEqual(a.nonce,b.nonce);assert(!JSON.stringify(a).includes(token));assert.equal(decryptCredential(key,workspace,'instagram',id,a),token);
 assert.throws(()=>decryptCredential(key,randomUUID(),'instagram',id,a));assert.throws(()=>decryptCredential(key,workspace,'facebook',id,a));assert.throws(()=>decryptCredential(key,workspace,'instagram',randomUUID(),a));assert.throws(()=>decryptCredential(randomBytes(32),workspace,'instagram',id,a));assert.throws(()=>decryptCredential(key,workspace,'instagram',id,{...a,auth_tag:'b'.repeat(32)}));
});
test('OAuth sandbox key config is opt-in and requires exact private key material',()=>{const dir=mkdtempSync(join(tmpdir(),'sp-vault-'));try{const file=join(dir,'vault');assert.equal(vaultConfig({}),null);assert.throws(()=>vaultConfig({SOCIAL_OAUTH_MODE:'live'}));assert.throws(()=>vaultConfig({SOCIAL_OAUTH_MODE:'sandbox'}));writeFileSync(file,'bad');assert.throws(()=>vaultConfig({SOCIAL_OAUTH_MODE:'sandbox',SOCIAL_OAUTH_VAULT_KEY_FILE:file}));const key=randomBytes(32);writeFileSync(file,key.toString('hex')+'\n');assert.deepEqual(vaultConfig({SOCIAL_OAUTH_MODE:'sandbox',SOCIAL_OAUTH_VAULT_KEY_FILE:file}),key);}finally{rmSync(dir,{recursive:true,force:true});}});
