// Opt-in account security. Tokens are hashes in the action table; only the
// encrypted mail outbox can recover a link for delivery.
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {isIP} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

export type AccountAction='verify'|'reset';
export type AccountMail={purpose:AccountAction;email:string;link:string};
export type AccountMailTransport=(idempotencyKey:string,message:AccountMail,signal:AbortSignal)=>Promise<void>;
export type AccountSecurity={origin:string;key:Buffer;transport:AccountMailTransport};
export type EncryptedMail={nonce:Buffer;ciphertext:Buffer;tag:Buffer};
export const accountTokenSeconds={verify:24*3600,reset:30*60} as const;
export function accountLink(origin:string,purpose:AccountAction,token:string){
 return origin+'/#account='+purpose+'&token='+token;
}
function configuredUrl(value:string,originOnly:boolean):URL{
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname)||!url.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(url.hostname)||url.hash||url.search||(originOnly&&url.origin!==value))throw new Error('Invalid account security URL');
 return url;
}
function secret(env:NodeJS.ProcessEnv,name:string){
 const file=env[name];
 if(!file||!statSync(file).isFile()||statSync(file).size>1024)throw new Error('Invalid account security secret');
 return readFileSync(file,'utf8').trim();
}
export function accountSecurityConfig(env:NodeJS.ProcessEnv):AccountSecurity|undefined{
 const mode=env.SOCIAL_ACCOUNT_SECURITY_MODE??'off';
 if(mode==='off')return;
 if(mode!=='verified'||env.SOCIAL_AUTH_MODE!=='local')throw new Error('Account security requires local authenticated API');
 const origin=configuredUrl(env.SOCIAL_ACCOUNT_SECURITY_ORIGIN??'',true).origin;
 if(env.SOCIAL_MVP_ORIGIN&&env.SOCIAL_MVP_ORIGIN!==origin)throw new Error('Account security origin must match HTTPS ingress origin');
 const relay=configuredUrl(env.SOCIAL_ACCOUNT_MAIL_RELAY_URL??'',false).href;
 const encoded=secret(env,'SOCIAL_ACCOUNT_MAIL_KEY_FILE'),relayKey=secret(env,'SOCIAL_ACCOUNT_MAIL_RELAY_KEY_FILE');
 if(!/^[a-f0-9]{64}$/.test(encoded)||!/^[a-f0-9]{64}$/.test(relayKey)||encoded===relayKey)throw new Error('Invalid separate account security keys');
 const key=Buffer.from(encoded,'hex');
 return {origin,key,transport:async(id,message,signal)=>{
  // Fixed operator-configured relay URL, never inferred from the incoming Host;
  // require the relay to honor the idempotency key across uncertain responses.
  const r=await fetch(relay,{method:'POST',headers:{'Authorization':'Bearer '+relayKey,'Idempotency-Key':id,'Content-Type':'application/json'},body:JSON.stringify(message),redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  await r.body?.cancel().catch(()=>{});
  if(!r.ok)throw new Error('Mail relay unavailable');
 }};
}
export function sealAccountMail(key:Buffer,id:string,value:AccountMail):EncryptedMail{
 if(key.length!==32)throw new Error('Invalid account mail key');
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 cipher.setAAD(Buffer.from('socialpublish:account-mail:v1:'+id));
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
 return {nonce,ciphertext,tag:cipher.getAuthTag()};
}
export function openAccountMail(key:Buffer,id:string,value:EncryptedMail):AccountMail{
 const decipher=createDecipheriv('aes-256-gcm',key,value.nonce);
 decipher.setAAD(Buffer.from('socialpublish:account-mail:v1:'+id));decipher.setAuthTag(value.tag);
 const raw=JSON.parse(Buffer.concat([decipher.update(value.ciphertext),decipher.final()]).toString('utf8'));
 if(!raw||!['verify','reset'].includes(raw.purpose)||typeof raw.email!=='string'||typeof raw.link!=='string')throw new Error('Invalid account mail');
 return {purpose:raw.purpose,email:raw.email,link:raw.link};
}
export function accountBucket(key:Buffer,category:string,email:string){
 return category+':'+createHmac('sha256',key).update('socialpublish:account-limit:v1:'+email).digest('hex');
}
export async function runAccountMailWorker(store:{deliverAccountMail:(signal:AbortSignal)=>Promise<boolean>},signal:AbortSignal){
 while(!signal.aborted){
  let processed=false;
  try{processed=await store.deliverAccountMail(signal);}catch{/* No raw delivery or database error may expose credentials. */}
  if(!processed&&!signal.aborted)await delay(2000,undefined,{signal}).catch(()=>{});
 }
}
