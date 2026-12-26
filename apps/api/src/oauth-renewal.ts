// Internal server-only scheduler. It never receives raw tokens or user sessions.
import {setTimeout as wait} from 'node:timers/promises';
import type {PoolClient} from 'pg';
import type {MetaOAuthStore,MetaProvider} from './meta-oauth-store.ts';
import type {TikTokOAuthStore} from './tiktok-oauth-store.ts';

export const IG_REFRESH_AGE_MS=24*60*60*1000;
export const IG_REFRESH_AHEAD_MS=7*IG_REFRESH_AGE_MS;
export const TT_REFRESH_AHEAD_MS=5*60_000;
const MIN_NEXT_CHECK_MS=30_000;
export const RENEWAL_DEFER_MS=60_000;
const BATCH=8,INTERVAL_MS=30_000,MAX_BACKOFF_MS=5*60_000;
export type RenewalCandidate={workspace_id:string;owner_id:string;id:string;revision:number;};
export type RenewalResult={checked:number;errors:number};

export function instagramDeadline(g:{issuedAt:number;accessExpiresAt:number},observed:number){
 // If the minimum provider age is infeasible, inspect precisely at expiry and
 // require reauthorization rather than repeatedly calling too early.
 return new Date(Math.min(g.accessExpiresAt,Math.max(g.issuedAt+IG_REFRESH_AGE_MS,g.accessExpiresAt-IG_REFRESH_AHEAD_MS,observed+MIN_NEXT_CHECK_MS)));
}
export function tiktokDeadline(g:{accessExpiresAt:number;refreshExpiresAt:number},observed:number){
 return new Date(Math.min(g.refreshExpiresAt,Math.max(observed+MIN_NEXT_CHECK_MS,Math.min(g.accessExpiresAt,g.refreshExpiresAt)-TT_REFRESH_AHEAD_MS)));
}
export function facebookDeadline(g:{expiresAt:number;dataAccessExpiresAt:number}){
 return new Date(Math.min(g.expiresAt,g.dataAccessExpiresAt));
}

/** Prefer to let an already-approved delivery finish with its exact revision.
 * The optional live-queue table does not exist in connections-only mode.
 * A concurrent enqueue may still hit the existing safe exact-revision fence;
 * we never relax it or resend an uncertain publication. */
export async function hasOpenDelivery(c:PoolClient,w:string,p:'instagram'|'tiktok',id:string,revision:number){
 const loaded=await c.query("SELECT to_regclass('sp_live_jobs') AS relation");
 if(!loaded.rows[0].relation)return false;
 return !!(await c.query("SELECT 1 FROM sp_live_jobs WHERE workspace_id=$1 AND platform=$2 AND connection_id=$3 AND connection_revision=$4 AND stage NOT IN ('completed','failed','uncertain') LIMIT 1",[w,p,id,revision])).rowCount;
}

type DueTask=(signal:AbortSignal)=>Promise<RenewalResult>;

async function loop(run:DueTask,signal:AbortSignal){
 let delay=INTERVAL_MS;
 while(!signal.aborted){
  try{const r=await run(signal);delay=r.errors?Math.min(MAX_BACKOFF_MS,delay*2):INTERVAL_MS;}
  catch{delay=Math.min(MAX_BACKOFF_MS,delay*2);}
  if(!signal.aborted)await wait(delay,undefined,{signal}).catch(()=>{});
 }
}

/** Provider loops are independent, bounded and cancellable; database claims,
 * not the process timer, authorize each individual mutation. */
export async function runOAuthRenewalWorker(meta:MetaOAuthStore|undefined,enabled:readonly MetaProvider[],tiktok:TikTokOAuthStore|undefined,signal:AbortSignal){
 const tasks:DueTask[]=[];
 for(const provider of new Set(enabled))if(meta)tasks.push(s=>meta.renewDue(provider,BATCH,s));
 if(tiktok)tasks.push(s=>tiktok.renewDue(BATCH,s));
 await Promise.all(tasks.map(task=>loop(task,signal)));
}
