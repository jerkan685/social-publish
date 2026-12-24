import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {TikTokOAuthError,validateTikTokCredential,type TikTokCredential} from './tiktok-oauth-client.ts';

type Binding=Readonly<{workspaceId:string;connectionId:string;revision:number}>;
export type CredentialEnvelope=Readonly<{version:number;nonce:string;tag:string;ciphertext:string}>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const base64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const versionValid=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
function associated(binding:Binding,version:number){
 if(!uuid.test(binding.workspaceId)||!uuid.test(binding.connectionId)||!versionValid(binding.revision)||!versionValid(version))throw new TikTokOAuthError('invalid_credential');
 return Buffer.from(JSON.stringify(['socialpublish:provider-credential:v1','tiktok',binding.workspaceId,binding.connectionId,binding.revision,version]));
}
/** Separate namespace and keys from sandbox demo credentials. Never serialize decrypted material to the UI. */
export class ProviderCredentialVault{
 readonly #keys:Map<number,Buffer>;
 constructor(keys:ReadonlyMap<number,Buffer>,readonly activeVersion:number){
  if(!versionValid(activeVersion)||!keys.has(activeVersion)||keys.size>8||[...keys].some(([v,k])=>!versionValid(v)||!Buffer.isBuffer(k)||k.length!==32))throw new TikTokOAuthError('invalid_configuration');
  this.#keys=new Map([...keys].map(([v,k])=>[v,Buffer.from(k)]));
 }
 seal(binding:Binding,credential:TikTokCredential):CredentialEnvelope{
  const value=validateTikTokCredential(credential),nonce=randomBytes(12),version=this.activeVersion;
  const cipher=createCipheriv('aes-256-gcm',this.#keys.get(version)!,nonce);
  cipher.setAAD(associated(binding,version));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]).toString('base64');
  return Object.freeze({version,nonce:nonce.toString('hex'),tag:cipher.getAuthTag().toString('hex'),ciphertext});
 }
 open(binding:Binding,envelope:CredentialEnvelope):TikTokCredential{
  try{
   if(!envelope||Object.keys(envelope).length!==4||!versionValid(envelope.version)||!hex(envelope.nonce,24)||!hex(envelope.tag,32)||typeof envelope.ciphertext!=='string'||!envelope.ciphertext.length||envelope.ciphertext.length>48*1024||!base64.test(envelope.ciphertext))throw new Error();
   const key=this.#keys.get(envelope.version);if(!key)throw new Error();
   const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.nonce,'hex'));
   decipher.setAAD(associated(binding,envelope.version));decipher.setAuthTag(Buffer.from(envelope.tag,'hex'));
   const plain=Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]);
   try{return validateTikTokCredential(JSON.parse(plain.toString('utf8')));}finally{plain.fill(0);}
  }catch{throw new TikTokOAuthError('invalid_credential');}
 }
 /** Caller must use an atomic CAS on connection revision before replacing an envelope. */
 rotate(binding:Binding,envelope:CredentialEnvelope):CredentialEnvelope{return this.seal(binding,this.open(binding,envelope));}
}
