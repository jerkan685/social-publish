import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {decodeIdentity,viewHeaders} from '../lib/auth-contract.ts';import {sessionCookie} from '../lib/demo-gateway.ts';
test('identity projection strips session/password fields and validates IDs',()=>{const identity={userId:randomUUID(),workspaceId:randomUUID(),email:'test@example.test'};assert.deepEqual(decodeIdentity({...identity,token:'ignore',password:'ignore'}),identity);assert.throws(()=>decodeIdentity({...identity,workspaceId:'local-demo'}));assert.deepEqual(viewHeaders(identity.workspaceId),{'X-Social-Workspace-View':identity.workspaceId});assert.deepEqual(viewHeaders(),{});});
test('cookie parser accepts only one opaque session cookie, never arbitrary client headers',()=>{const token='b'.repeat(64),req=(cookie:string)=>new Request('http://localhost:3000',{headers:{cookie,'X-Social-Session':token}});assert.equal(sessionCookie(req('other=x; socialpublish_demo_session='+token)),token);assert.equal(sessionCookie(req('socialpublish_demo_session='+token+'; socialpublish_demo_session='+token)),undefined);assert.equal(sessionCookie(req('socialpublish_demo_session=abc')),undefined);assert.equal(sessionCookie(req('other='+token)),undefined);});

test('ACCOUNT-12 verification and recovery fragments are strict and never use query parameters',async()=>{
 const {decodeAccountLink}=await import('../lib/auth-contract.ts');
 const t='a'.repeat(64);
 assert.deepEqual(decodeAccountLink('#account=verify&token='+t),{purpose:'verify',token:t});
 assert.deepEqual(decodeAccountLink('#account=reset&token='+t),{purpose:'reset',token:t});
 for(const f of ['?account=reset&token='+t,'#account=verify&token='+t+'&token='+t,'#account=wrong&token='+t,'#account=reset&token=a','#account=reset&token='+t+'&extra=1'])assert.equal(decodeAccountLink(f),null);
});
