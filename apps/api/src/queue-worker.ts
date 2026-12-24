import {setTimeout as wait} from 'node:timers/promises';
import {resolve} from 'node:path';
import {syntheticOutcome,type QueueResult} from '../../../packages/domain/src/queue.ts';
import {CONSENT_MAX_AGE_MS} from './demo-store.ts';
import {LocalMediaStore,mediaConfig} from './media-store.ts';
import {postgresConfig} from './postgres-store.ts';
import {openQueueStore,queueEnabled,type Claim,type PostgresQueueStore} from './queue-store.ts';
export async function simulateClaim(claim:Claim,media:LocalMediaStore):Promise<QueueResult>{
 if(claim.observed_at.getTime()-claim.consented_at.getTime()>CONSENT_MAX_AGE_MS||claim.consented_at>claim.observed_at)return 'consent_expired';
 try{
  await media.verifyContent(claim.workspace_id,claim.media_id,claim.media_sha256);
 }catch{return 'media_unavailable';}
 // Local-only simulation. External calls are intentionally absent.
 return syntheticOutcome(claim.platform,claim.scenario,claim.attempts);
}
let running=true;
async function run(){let queue:PostgresQueueStore|undefined;
 try{const root=mediaConfig(process.env);if(!queueEnabled(process.env)||!root)throw new Error('Queue mode needs private media');const media=new LocalMediaStore(root);queue=await openQueueStore(postgresConfig(process.env));console.log('SocialPublish worker local SIMULACIÓN, sin llamadas externas');
  while(running){try{const claim=await queue.claim();if(!claim){await wait(250);continue;}await queue.settle(claim,await simulateClaim(claim,media));}catch{await wait(1000);}}
 }catch{console.error('No se pudo iniciar el worker local.');process.exitCode=1;}finally{await queue?.close().catch(()=>{});}}
if(process.argv[1]&&new URL(import.meta.url).pathname===resolve(process.argv[1])){process.on('SIGTERM',()=>{running=false;});process.on('SIGINT',()=>{running=false;});await run();}
