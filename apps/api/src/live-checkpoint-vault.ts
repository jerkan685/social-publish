import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {MEDIA_UUID} from '../../../packages/domain/src/media.ts';
import type {DeliveryCheckpoint} from './real-delivery.ts';
export type CheckpointBinding=Readonly<{workspaceId:string;jobId:string;revision:number}>;
type Envelope={v:number;iv:string;tag:string;body:string};
const stages=['initialize','transfer','await_ready','publish','verify','completed','failed','uncertain'];
const platforms=['instagram','facebook','tiktok','threads','youtube','bilibili'];
const validHex=(x:unknown,n:number):x is string=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
function binding(b:CheckpointBinding){if(!MEDIA_UUID.test(b.workspaceId)||!MEDIA_UUID.test(b.jobId)||!Number.isSafeInteger(b.revision)||b.revision<1)throw new Error();return Buffer.from(JSON.stringify(['socialpublish:live-checkpoint:1',b.workspaceId,b.jobId,b.revision]));}
function validate(v:unknown):DeliveryCheckpoint{
 if(!v||typeof v!=='object')throw new Error();
 const x=v as DeliveryCheckpoint;
 if(!platforms.includes(x.platform)||!stages.includes(x.stage)||!Number.isSafeInteger(x.polls)||x.polls<0||x.polls>5)throw new Error();
 return x;
}
/** Remote transfer URL is encrypted, bound to this exact job revision and tenant. */
export class LiveCheckpointVault{
 readonly #key:Buffer;
 constructor(key:Buffer){if(key.length!==32)throw new Error('Invalid checkpoint key');this.#key=Buffer.from(key);}
 seal(b:CheckpointBinding,value:DeliveryCheckpoint):Envelope{
  try{const plain=Buffer.from(JSON.stringify(validate(value)));if(plain.length>12_000)throw new Error();const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.#key,iv);cipher.setAAD(binding(b));try{const body=Buffer.concat([cipher.update(plain),cipher.final()]).toString('base64');return {v:1,iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),body};}finally{plain.fill(0);}}catch{throw new Error('Checkpoint unavailable');}
 }
 open(b:CheckpointBinding,value:Envelope):DeliveryCheckpoint{
  try{if(!value||Object.keys(value).length!==4||value.v!==1||!validHex(value.iv,24)||!validHex(value.tag,32)||typeof value.body!=='string'||value.body.length>16_000||!/^([A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.body))throw new Error();
  const d=createDecipheriv('aes-256-gcm',this.#key,Buffer.from(value.iv,'hex'));d.setAAD(binding(b));d.setAuthTag(Buffer.from(value.tag,'hex'));const plain=Buffer.concat([d.update(Buffer.from(value.body,'base64')),d.final()]);try{return validate(JSON.parse(plain.toString('utf8')));}finally{plain.fill(0);}
  }catch{throw new Error('Checkpoint unavailable');}
 }
}
