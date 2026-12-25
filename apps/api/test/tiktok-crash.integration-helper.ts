// Disposable subprocess used to kill a claimant after entering the synthetic provider call.
import {ProviderCredentialVault} from '../src/provider-credential-vault.ts';
import {TikTokOAuthClient} from '../src/tiktok-oauth-client.ts';
import {openTikTokOAuthStore} from '../src/tiktok-oauth-store.ts';
import {postgresConfig} from '../src/postgres-store.ts';
import type {LoginResult} from '../src/auth-store.ts';
process.once('message',async (input:{user:LoginResult;key:string;clientKey:string;clientSecret:string;redirectUri:string})=>{
 try{
  if(process.env.SOCIAL_TIKTOK_TEST_DB_NAME!=='socialpublish_tiktok_test')throw new Error();
  const config=postgresConfig({SOCIAL_DB_HOST:'127.0.0.1',SOCIAL_DB_PORT:process.env.SOCIAL_TEST_DB_PORT,SOCIAL_DB_NAME:'socialpublish_tiktok_test',SOCIAL_DB_USER:process.env.SOCIAL_TEST_DB_USER,SOCIAL_DB_PASSWORD_FILE:process.env.SOCIAL_TEST_DB_PASSWORD_FILE});
  const vault=new ProviderCredentialVault(new Map([[1,Buffer.from(input.key,'hex')]]),1);
  const client=new TikTokOAuthClient({clientKey:input.clientKey,clientSecret:input.clientSecret,redirectUri:input.redirectUri},async()=>{
   process.send?.({phase:'entered_fixture'});
   // Keep the subprocess live until the parent kills it, no network I/O.
   return new Promise<Response>(()=>{setInterval(()=>{},1000);});
  });
  const store=await openTikTokOAuthStore(config,vault,client);await store.refreshIfDue(input.user.identity,input.user.token);
 }catch{process.send?.({phase:'failed'});process.exit(1);}
});
