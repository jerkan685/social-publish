import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {FacebookOAuthClient,completeFacebookCallback,validateFacebookGrant,validateFacebookPageCredential,FacebookOAuthError} from '../src/facebook-oauth-client.ts';

const NOW=1_800_000_000_000,STATE='a'.repeat(64);
const config={clientId:'1234',clientSecret:'synthetic-secret',redirectUri:'https://social.example.com/oauth/callback/facebook'};
const scopes=['pages_show_list','pages_read_engagement','pages_manage_posts'];
const user={type:'USER',app_id:'1234',user_id:'101',is_valid:true,expires_at:NOW/1000+3600,data_access_expires_at:NOW/1000+7200,scopes,granular_scopes:[{scope:'pages_manage_posts',target_ids:['201','203']}]};
const page={app_id:'1234',profile_id:'201',user_id:'101',is_valid:true,expires_at:0,data_access_expires_at:0,scopes:['pages_read_engagement','pages_manage_posts']};
const account={id:'201',name:'Example Page',access_token:'page-token',tasks:['PROFILE_PLUS_CREATE_CONTENT']};
const token={access_token:'user-token',token_type:'bearer',expires_in:3600};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
type Step={path:string,result:unknown,check?:(url:URL,init:RequestInit)=>void};
const step=(path:string,result:unknown,check?:Step['check']):Step=>({path,result,check});
const userDebug=step('/debug_token',{data:user});
const userExchange=step('/oauth/access_token',token);
const accountList=step('/101/accounts',{data:[account]});
const build=(steps:Step[],clock=()=>NOW)=>{
 let count=0;
 const client=new FacebookOAuthClient(config,async(input,init)=>{
  const url=new URL(input),next=steps[count++];
  assert.ok(next,'unexpected network request'); assert.equal(url.origin,'https://graph.facebook.com');
  assert.equal(url.pathname,'/v27.0'+next.path); assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(init.credentials,'omit');assert.equal(init.method,'GET');assert.ok(init.signal);
  next.check?.(url,init);
  return next.result instanceof Response?next.result:json(next.result);
 },clock);
 return {client,done:()=>assert.equal(count,steps.length)};
};
const error=(code:string)=>(e:unknown)=>e instanceof FacebookOAuthError&&e.code===code&&e.message===code;

test('Facebook-specific HTTPS authorization and exact registered configuration',()=>{
 const {client}=build([]);const url=client.authorization(STATE);
 assert.equal(url.origin,'https://www.facebook.com');assert.equal(url.pathname,'/v27.0/dialog/oauth');assert.equal(url.searchParams.get('client_id'),'1234');assert.equal(url.searchParams.get('redirect_uri'),config.redirectUri);assert.equal(url.searchParams.get('scope'),scopes.join(','));assert.equal(url.searchParams.get('state'),STATE);assert.equal(url.searchParams.get('response_type'),'code');assert.ok(!url.href.includes(config.clientSecret));
 for(const redirectUri of ['http://social.example.com/oauth/callback/facebook','https://social.example.com/oauth/callback/instagram','https://127.0.0.1/oauth/callback/facebook','https://demo.internal/oauth/callback/facebook','https://social.example.com/oauth/callback/facebook?q=1','https://social.example.com:8443/oauth/callback/facebook'])assert.throws(()=>new FacebookOAuthClient({...config,redirectUri}),error('invalid_configuration'));
});
test('callback consumes state before exchange, validates app and actual user permissions',async()=>{
 let consumed=false;
 const {client,done}=build([step('/oauth/access_token',token,url=>{assert.ok(consumed);assert.equal(url.searchParams.get('code'),'abc');assert.equal(url.searchParams.get('redirect_uri'),config.redirectUri);assert.equal(url.searchParams.get('client_secret'),config.clientSecret);}),step('/debug_token',{data:user},url=>{assert.equal(url.searchParams.get('input_token'),'user-token');assert.equal(url.searchParams.get('access_token'),'1234|synthetic-secret');assert.equal(url.searchParams.get('appsecret_proof'),createHmac('sha256',config.clientSecret).update('1234|synthetic-secret').digest('hex'));})]);
 const result=await completeFacebookCallback('state='+STATE+'&code=abc',async state=>{assert.equal(state,STATE);consumed=true;return true;},client);
 assert.equal(result.outcome,'connected');if(result.outcome==='connected'){assert.equal(result.grant.userId,'101');assert.equal(result.grant.expiresAt,NOW+3_600_000);assert.deepEqual(result.grant.scopes,scopes);assert.equal(result.grant.userAccessToken,'user-token');assert.equal(validateFacebookGrant(result.grant).configurationFingerprint,client.configurationFingerprint());}done();
});
test('denials, malformed and replayed callbacks do not contact provider',async()=>{
 const {client,done}=build([]);let calls=0;
 const consume=async()=>{calls++;return true;};
 assert.deepEqual(await completeFacebookCallback('state='+STATE+'&error=access_denied&error_description=secret',consume,client),{outcome:'denied'});
 for(const query of ['state='+STATE+'&code=x&code=y','state='+STATE+'&code=%ZZ','state='+STATE+'&code=x&error=access_denied','state='+STATE+'&access_token=x','state='+STATE+'&error_description=x&code=y','code=abc'])await assert.rejects(completeFacebookCallback(query,consume,client),error('invalid_callback'));
 assert.equal(calls,1);
 await assert.rejects(completeFacebookCallback('state='+STATE+'&code=abc',async()=>false,client),error('state_invalid'));done();
});
for(const [name,patch,code] of [
 ['wrong app',{app_id:'666'},'invalid_credential'],['wrong type',{type:'PAGE'},'invalid_credential'],['missing permission',{scopes:['pages_show_list']},'missing_permissions'],['invalid grant',{is_valid:false},'reconnect_required'],['expired',{expires_at:NOW/1000-1},'reconnect_required'],['unknown user expiry',{expires_at:0},'outcome_unknown'],['bad granular targets',{granular_scopes:[{scope:'pages_manage_posts',target_ids:['bad']} ]},'outcome_unknown'],
] as const)test('exchange fails closed: '+name,async()=>{const {client,done}=build([userExchange,step('/debug_token',{data:{...user,...patch}})]);await assert.rejects(client.exchange('abc'),error(code));done();});
test('managed list filters restricted pages and task, hides credentials and ignores untrusted next URL',async()=>{
 const second={...account,id:'203',name:'Another',tasks:['CREATE_CONTENT']};
 const {client,done}=build([userExchange,userDebug,userDebug,step('/101/accounts',{data:[account,{...account,id:'202'},{...account,id:'204',tasks:['ANALYZE']}],paging:{next:'https://attacker.invalid/token=x',cursors:{after:'safe_cursor'}}},url=>{assert.equal(url.searchParams.get('fields'),'id,name,access_token,tasks');assert.equal(url.searchParams.get('access_token'),'user-token');assert.equal(url.searchParams.get('after'),null);}),step('/101/accounts',{data:[second]},url=>assert.equal(url.searchParams.get('after'),'safe_cursor'))]);
 const grant=await client.exchange('abc');assert.deepEqual(await client.listPages(grant),[{id:'201',name:'Example Page'},{id:'203',name:'Another'}]);done();
});
test('selection freshly enumerates explicit Page then verifies token app, ownership, scopes and identity',async()=>{
 const {client,done}=build([userExchange,userDebug,userDebug,accountList,step('/debug_token',{data:page},url=>assert.equal(url.searchParams.get('input_token'),'page-token')),step('/me',{id:'201'},url=>assert.equal(url.searchParams.get('access_token'),'page-token'))]);
 const grant=await client.exchange('abc'),credential=await client.selectPage(grant,'201');
 assert.equal(credential.pageId,'201');assert.equal(credential.pageAccessToken,'page-token');assert.equal(credential.expiresAt,grant.expiresAt);assert.equal(credential.dataAccessExpiresAt,grant.dataAccessExpiresAt);assert.deepEqual(validateFacebookPageCredential(credential),credential);done();
});
test('selection cannot use a guessed personal profile, unlisted Page or stale Page task',async()=>{
 const {client,done}=build([userExchange,userDebug,userDebug,step('/101/accounts',{data:[{...account,tasks:['ANALYZE']}]}),userDebug,accountList]);
 const grant=await client.exchange('abc');await assert.rejects(client.selectPage(grant,'201'),error('page_unavailable'));await assert.rejects(client.selectPage(grant,'101'),error('page_unavailable'));done();
});
for(const [name,patch,code] of [
 ['wrong Page',{profile_id:'203'},'invalid_credential'],['wrong owner',{user_id:'102'},'invalid_credential'],['wrong app',{app_id:'666'},'invalid_credential'],['no publish scope',{scopes:['pages_read_engagement']},'missing_permissions'],['target mismatch',{granular_scopes:[{scope:'pages_manage_posts',target_ids:['203']}]},'missing_permissions'],
] as const)test('selection fails closed: '+name,async()=>{const {client,done}=build([userExchange,userDebug,userDebug,accountList,step('/debug_token',{data:{...page,...patch}})]);await assert.rejects(client.selectPage(await client.exchange('abc'),'201'),error(code));done();});
test('selection rejects mismatched /me Page identity',async()=>{
 const {client,done}=build([userExchange,userDebug,userDebug,accountList,step('/debug_token',{data:page}),step('/me',{id:'203'})]);
 await assert.rejects(client.selectPage(await client.exchange('abc'),'201'),error('invalid_credential'));done();
});
test('pagination rejects repeated cursor and fails closed on incomplete enumeration',async()=>{
 const repeated={data:[],paging:{next:'https://ignored.invalid/',cursors:{after:'same'}}};
 const {client,done}=build([userExchange,userDebug,userDebug,step('/101/accounts',repeated),step('/101/accounts',repeated)]);
 await assert.rejects(client.listPages(await client.exchange('abc')),error('outcome_unknown'));done();
});
test('provider HTTP failures, unexpected redirects and oversized bodies never retry or echo secrets',async()=>{
 for(const response of [json({error:{message:'secret-token'}},503),new Response(null,{status:302,headers:{location:'https://attacker.invalid/'} }),new Response('x'.repeat(300000),{status:200,headers:{'content-type':'application/json'}})]){
  const {client,done}=build([step('/oauth/access_token',response)]);
  await assert.rejects(client.exchange('abc'),error('outcome_unknown'));done();
 }
});
test('transport timeout propagates opaque error and no retry',async()=>{
 let calls=0;const client=new FacebookOAuthClient(config,async(_u,init)=>{calls++;await new Promise<void>((resolve,reject)=>{init.signal?.addEventListener('abort',()=>reject(new Error('secret-token')));setTimeout(resolve,25);});throw new Error('secret token');},()=>NOW,5);
 await assert.rejects(client.exchange('abc'),error('outcome_unknown'));assert.equal(calls,1);
});
test('numeric granular IDs normalize losslessly; unsafe numbers are rejected',async()=>{
 const good={...user,granular_scopes:[{scope:'pages_manage_posts',target_ids:[201]}]};
 const a=build([userExchange,step('/debug_token',{data:good})]);assert.deepEqual((await a.client.exchange('abc')).granularScopes,[{scope:'pages_manage_posts',targetIds:['201']}]);a.done();
 const bad={...user,granular_scopes:[{scope:'pages_manage_posts',target_ids:[Number.MAX_SAFE_INTEGER+1]}]};
 const b=build([userExchange,step('/debug_token',{data:bad})]);await assert.rejects(b.client.exchange('abc'),error('outcome_unknown'));b.done();
});
test('rechecking grant cannot broaden original per-Page authorization',async()=>{
 const {client,done}=build([userExchange,userDebug,step('/debug_token',{data:{...user,granular_scopes:[]}}),step('/101/accounts',{data:[{...account,id:'202'},account]})]);
 assert.deepEqual(await client.listPages(await client.exchange('abc')),[{id:'201',name:'Example Page'}]);done();
});

test('documented long-lived exchange independently revalidates app/user/scopes and intersects granular targets',async()=>{const long={access_token:'fixture-long-user',token_type:'bearer',expires_in:60*86400};const after={...user,expires_at:NOW/1000+60*86400,data_access_expires_at:NOW/1000+60*86400,granular_scopes:[{scope:'pages_manage_posts',target_ids:['203','204']}]};const {client,done}=build([userExchange,userDebug,step('/oauth/access_token',long,url=>{assert.equal(url.searchParams.get('grant_type'),'fb_exchange_token');assert.equal(url.searchParams.get('fb_exchange_token'),'user-token');assert.equal(url.searchParams.get('client_secret'),config.clientSecret);}),step('/debug_token',{data:after})]);const grant=await client.exchangeLongLived('abc');assert.equal(grant.userAccessToken,'fixture-long-user');assert.equal(grant.expiresAt,NOW+60*86400*1000);assert.equal(grant.dataAccessExpiresAt,NOW+7200*1000);assert.deepEqual(grant.granularScopes,[{scope:'pages_manage_posts',targetIds:['203']}]);done();});
test('long conversion with mismatched identity or missing scope cannot return short fallback',async()=>{const long={access_token:'fixture-long-user',token_type:'bearer',expires_in:60*86400};for(const [change,kind] of [[{user_id:'999'},'invalid_credential'],[{scopes:['pages_show_list']},'missing_permissions']] as const){const {client,done}=build([userExchange,userDebug,step('/oauth/access_token',long),step('/debug_token',{data:{...user,...change,expires_at:NOW/1000+60*86400}})]);await assert.rejects(client.exchangeLongLived('abc'),error(kind));done();}});
test('long conversion with ambiguous response is not retried or persisted as short grant',async()=>{const {client,done}=build([userExchange,userDebug,step('/oauth/access_token',json({error:{message:'synthetic-secret'}},503))]);await assert.rejects(client.exchangeLongLived('abc'),error('outcome_unknown'));done();});
