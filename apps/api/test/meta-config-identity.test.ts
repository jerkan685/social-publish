import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {InstagramOAuthClient} from '../src/instagram-oauth-client.ts';
import {FacebookOAuthClient} from '../src/facebook-oauth-client.ts';
import {ThreadsOAuthClient} from '../src/threads-oauth-client.ts';
import {metaConfigurationIdentity,validMetaConfigurationIdentity} from '../src/meta-config-identity.ts';
test('provider bindings are exact public identities, independent of secret rotation',()=>{
 for(const [provider,Client] of [['instagram',InstagramOAuthClient],['facebook',FacebookOAuthClient],['threads',ThreadsOAuthClient]] as const){
  const config={clientId:'12345',clientSecret:randomBytes(32).toString('hex'),redirectUri:'https://social.example.test/oauth/callback/'+provider};
  const first=new Client(config).configurationIdentity();
  assert.equal(first,provider+':12345:social.example.test');
  assert.equal(first,new Client({...config,clientSecret:randomBytes(32).toString('hex')}).configurationIdentity());
  assert.notEqual(first,new Client({...config,clientId:'54321'}).configurationIdentity());
  assert.notEqual(first,new Client({...config,redirectUri:config.redirectUri.replace('social.','other.')}).configurationIdentity());
  assert(validMetaConfigurationIdentity(first,provider));
  assert(!validMetaConfigurationIdentity(first,provider==='instagram'?'facebook':'instagram'));
  if(provider!=='threads')assert(!validMetaConfigurationIdentity(first,'threads'));
 }
});
test('configuration identity rejects malformed or credential-bearing URLs',()=>{
 for(const provider of ['instagram','facebook','threads'] as const){
  const path='/oauth/callback/'+provider;
  for(const url of ['http://social.example.test'+path,'https://user:pw@social.example.test'+path,'https://social.example.test:443'+path,'https://social.example.test'+path+'?token=ignored','https://localhost'+path,'https://bad_host.example.test'+path,'https://social.example.test.'+path,'https://127.0.0.1'+path]){
   assert.throws(()=>metaConfigurationIdentity(provider,'12345',url));
  }
  assert(!validMetaConfigurationIdentity(provider+':12345:example.test:extra',provider));
  assert(!validMetaConfigurationIdentity(provider+':12345:localhost',provider));
 }
});
