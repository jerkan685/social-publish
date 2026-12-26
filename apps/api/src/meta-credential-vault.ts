import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {validMetaConfigurationIdentity,type MetaNetwork} from './meta-config-identity.ts';
import type {CredentialEnvelope} from './provider-credential-vault.ts';
export type MetaPurpose='instagram_connection'|'facebook_grant'|'facebook_page'|'threads_connection';
export type MetaBinding=Readonly<{workspaceId:string;id:string;revision:number;purpose:MetaPurpose;configurationIdentity:string}>;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hex=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const versionValid=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
const base64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export class MetaVaultError extends Error{constructor(){super('meta_vault_unavailable');}}
function purposeProvider(purpose:MetaPurpose):MetaNetwork{return purpose==='instagram_connection'?'instagram':purpose==='threads_connection'?'threads':'facebook';}
function associated(b:MetaBinding,version:number){if(!uuid.test(b.workspaceId)||!uuid.test(b.id)||!versionValid(b.revision)||!['instagram_connection','facebook_grant','facebook_page','threads_connection'].includes(b.purpose)||!validMetaConfigurationIdentity(b.configurationIdentity,purposeProvider(b.purpose))||!versionValid(version))throw new MetaVaultError();return Buffer.from(JSON.stringify(['socialpublish:meta-credential:v1',b.workspaceId,b.id,b.revision,b.purpose,b.configurationIdentity,version]));}
/** Distinct keyring/namespace from TikTok and simulation; purpose and app config are authenticated. */
export class MetaCredentialVault{
 readonly #keys:Map<number,Buffer>;
 constructor(keys:ReadonlyMap<number,Buffer>,readonly activeVersion:number){if(!versionValid(activeVersion)||!keys.has(activeVersion)||keys.size>8||[...keys].some(([v,k])=>!versionValid(v)||!Buffer.isBuffer(k)||k.length!==32))throw new MetaVaultError();this.#keys=new Map([...keys].map(([v,k])=>[v,Buffer.from(k)]));}
 seal<T>(binding:MetaBinding,value:unknown,validate:(v:unknown)=>T):CredentialEnvelope{
  try{const clean=validate(value),version=this.activeVersion,nonce=randomBytes(12),plain=Buffer.from(JSON.stringify(clean),'utf8');if(plain.length<2||plain.length>36*1024){plain.fill(0);throw new Error();}try{const cipher=createCipheriv('aes-256-gcm',this.#keys.get(version)!,nonce);cipher.setAAD(associated(binding,version));const ciphertext=Buffer.concat([cipher.update(plain),cipher.final()]).toString('base64');return Object.freeze({version,nonce:nonce.toString('hex'),tag:cipher.getAuthTag().toString('hex'),ciphertext});}finally{plain.fill(0);}}catch{throw new MetaVaultError();}
 }
 open<T>(binding:MetaBinding,envelope:CredentialEnvelope,validate:(v:unknown)=>T):T{
  try{if(!envelope||Object.keys(envelope).length!==4||!versionValid(envelope.version)||!hex(envelope.nonce,24)||!hex(envelope.tag,32)||typeof envelope.ciphertext!=='string'||!envelope.ciphertext.length||envelope.ciphertext.length>48*1024||!base64.test(envelope.ciphertext))throw new Error();const key=this.#keys.get(envelope.version);if(!key)throw new Error();const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.nonce,'hex'));decipher.setAAD(associated(binding,envelope.version));decipher.setAuthTag(Buffer.from(envelope.tag,'hex'));const plain=Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]);try{return validate(JSON.parse(plain.toString('utf8')));}finally{plain.fill(0);}}catch{throw new MetaVaultError();}
 }
 rotate<T>(binding:MetaBinding,envelope:CredentialEnvelope,validate:(v:unknown)=>T):CredentialEnvelope{return this.seal(binding,this.open(binding,envelope,validate),validate);}
}
