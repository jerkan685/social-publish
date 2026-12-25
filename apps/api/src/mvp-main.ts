// Opt-in HTTPS connection trial. No publication worker or sandbox account issuer.
import {readFileSync,statSync} from 'node:fs';
import {openPostgresStore,postgresConfig} from './postgres-store.ts';
import {openAuthStore} from './auth-store.ts';
import {openMetaOAuthStore,type MetaProvider} from './meta-oauth-store.ts';
import {openTikTokOAuthStore} from './tiktok-oauth-store.ts';
import {MetaCredentialVault} from './meta-credential-vault.ts';
import {ProviderCredentialVault} from './provider-credential-vault.ts';
import {InstagramOAuthClient} from './instagram-oauth-client.ts';
import {FacebookOAuthClient} from './facebook-oauth-client.ts';
import {TikTokOAuthClient} from './tiktok-oauth-client.ts';
import {createMvpHttpsServer,mvpOrigin} from './mvp-https.ts';
function file(name:string,max=4096){const path=process.env[name];if(!path||!statSync(path).isFile()||statSync(path).size>max)throw new Error('Invalid secret file');return readFileSync(path,'utf8');}
function secret(name:string){const v=file(name).trim();if(!v||v.length>512)throw new Error('Invalid secret');return v;}
function keyring(name:string){const raw=file(name).trim();if(!/^[a-f0-9]{64}$/.test(raw))throw new Error('Invalid key');return new Map([[1,Buffer.from(raw,'hex')]]);}
const close:Array<()=>Promise<unknown>>=[];
try{
 if(process.env.SOCIAL_MVP_MODE!=='connections')throw new Error('Explicit opt-in required');
 const origin=mvpOrigin(process.env.SOCIAL_MVP_ORIGIN??'');
 const providers=(process.env.SOCIAL_MVP_PROVIDERS??'').split(',');
 if(!providers.length||new Set(providers).size!==providers.length||providers.some(p=>!['instagram','facebook','tiktok'].includes(p)))throw new Error('Invalid providers');
 const pg=postgresConfig(process.env),base=await openPostgresStore(pg);close.push(()=>base.close());
 const auth=await openAuthStore(pg);close.push(()=>auth.close());
 const enabled=providers.filter((p):p is MetaProvider=>p==='instagram'||p==='facebook');
 const meta=enabled.length?await openMetaOAuthStore(pg,new MetaCredentialVault(keyring('SOCIAL_META_VAULT_FILE'),1),{
 ...(enabled.includes('instagram')?{instagram:new InstagramOAuthClient({clientId:process.env.SOCIAL_INSTAGRAM_CLIENT_ID??'',clientSecret:secret('SOCIAL_INSTAGRAM_SECRET_FILE'),redirectUri:origin+'/oauth/callback/instagram'})}:{}),
 ...(enabled.includes('facebook')?{facebook:new FacebookOAuthClient({clientId:process.env.SOCIAL_FACEBOOK_CLIENT_ID??'',clientSecret:secret('SOCIAL_FACEBOOK_SECRET_FILE'),redirectUri:origin+'/oauth/callback/facebook'})}:{})
 }):undefined;
 if(meta)close.push(()=>meta.close());
 const tiktok=providers.includes('tiktok')?await openTikTokOAuthStore(pg,new ProviderCredentialVault(keyring('SOCIAL_TIKTOK_VAULT_FILE'),1),new TikTokOAuthClient({clientKey:process.env.SOCIAL_TIKTOK_CLIENT_KEY??'',clientSecret:secret('SOCIAL_TIKTOK_SECRET_FILE'),redirectUri:origin+'/oauth/callback/tiktok'})):undefined;
 if(tiktok)close.push(()=>tiktok.close());
 const port=Number(process.env.SOCIAL_MVP_PORT??'8443');if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid port');
 const server=createMvpHttpsServer({key:file('SOCIAL_TLS_KEY_FILE',65536),cert:file('SOCIAL_TLS_CERT_FILE',65536)},origin,auth,{meta,enabled,tiktok});
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 const stop=()=>{server.close();void Promise.allSettled(close.map(fn=>fn()));};
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 console.log('SocialPublish HTTPS: prueba de conexiones, publicación real deshabilitada.');
}catch{await Promise.allSettled(close.map(fn=>fn()));console.error('No se inició el ingreso HTTPS. Revisá archivos, configuración y base de datos.');process.exitCode=1;}
