import test from 'node:test';import assert from 'node:assert/strict';
import {OAUTH_PLATFORMS,OAUTH_PROFILES,authorizationUrl,hasRequiredScopes} from '../src/oauth.ts';
const state='a'.repeat(64);
test('separate official OAuth endpoints and least privilege profile for each platform',()=>{
 const actual=OAUTH_PLATFORMS.map(p=>authorizationUrl(p,'test-client','https://studio.example.test/oauth/callback/'+p,state));
 assert.deepEqual(actual.map(u=>u.origin),['https://www.instagram.com','https://www.facebook.com','https://www.tiktok.com','https://threads.net']);assert.equal(actual[2].searchParams.get('client_key'),'test-client');assert.equal(actual[2].searchParams.has('client_id'),false);assert.equal(actual[0].searchParams.get('enable_fb_login'),'0');assert.equal(actual[3].searchParams.has('enable_fb_login'),false);assert.equal(actual[3].searchParams.get('client_id'),'test-client');
 for(const [i,p]of OAUTH_PLATFORMS.entries()){assert.equal(actual[i].searchParams.get('state'),state);assert.equal(actual[i].searchParams.get('scope'),OAUTH_PROFILES[p].required.join(','));assert.equal(actual[i].searchParams.get('response_type'),'code');}
 assert.equal(OAUTH_PROFILES.tiktok.mode,'draft');assert(!OAUTH_PROFILES.tiktok.required.includes('video.publish'));assert.equal(OAUTH_PROFILES.threads.mode,'video');
});
test('reject unregistered callback path, non-HTTPS, query, fragment, user info or bad state',()=>{
 for(const url of ['http://studio.example.test/oauth/callback/instagram','https://studio.example.test/oauth/callback/facebook','https://studio.example.test/oauth/callback/instagram?next=evil','https://studio.example.test/oauth/callback/instagram#x','https://u:p@studio.example.test/oauth/callback/instagram','https://localhost/oauth/callback/instagram'])assert.throws(()=>authorizationUrl('instagram','test-client',url,state));
 assert.throws(()=>authorizationUrl('threads','test-client','https://studio.example.test/oauth/callback/instagram',state));
 assert.throws(()=>authorizationUrl('instagram','bad&x=1','https://studio.example.test/oauth/callback/instagram',state));assert.throws(()=>authorizationUrl('instagram','id','https://studio.example.test/oauth/callback/instagram','bad'));
});
test('permissions must exactly match platform and no duplicates, partial or extras',()=>{for(const p of OAUTH_PLATFORMS){const s=OAUTH_PROFILES[p].required;assert(hasRequiredScopes(p,[...s].reverse()));assert(!hasRequiredScopes(p,s.slice(1)));assert(!hasRequiredScopes(p,[...s,s[0]]));assert(!hasRequiredScopes(p,[...s,'evil']));}assert(!hasRequiredScopes('instagram',OAUTH_PROFILES.facebook.required));assert(!hasRequiredScopes('threads',OAUTH_PROFILES.instagram.required));});
