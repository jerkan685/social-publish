import {PLATFORMS,type Platform} from './demo.ts';
const known=['disconnected','authorizing','selection_required','selecting','active','refreshing','revoking','uncertain','reconnect_required'] as const;
export type RealState=typeof known[number];
export type RealStatus={provider:Platform;state:RealState;account?:{id:string;displayName?:string}};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function decodeLiveConfig(v:unknown):{providers:Platform[];publicationEnabled:boolean}{
 if(!record(v)||v.mode!=='live_connections'||typeof v.publicationEnabled!=='boolean'||!Array.isArray(v.providers)||!v.providers.length||v.providers.length>PLATFORMS.length||new Set(v.providers).size!==v.providers.length||!v.providers.every(p=>PLATFORMS.includes(p)))throw new Error('Invalid live connection configuration');
 return {providers:[...v.providers] as Platform[],publicationEnabled:v.publicationEnabled};
}
export function decodeRealConfig(v:unknown):Platform[]{const c=decodeLiveConfig(v);if(c.publicationEnabled)throw new Error('Not a connection-only trial');return c.providers;}
export function decodeRealStatus(v:unknown,provider:Platform):RealStatus{
 if(!record(v)||v.provider!==provider||!known.includes(v.state as RealState))throw new Error('Invalid status');
 const state=v.state as RealState;
 if((state==='selection_required'||state==='selecting')&&provider!=='facebook'||state==='revoking'&&provider!=='tiktok'&&provider!=='youtube')throw new Error('Invalid status');
 let account:RealStatus['account'];
 if(v.account!==undefined){
  if(provider==='tiktok'||state!=='active'||!record(v.account)||typeof v.account.id!=='string'||!((provider==='youtube'||provider==='bilibili')?/^[A-Za-z0-9_-]{2,64}$/:/^\d{1,32}$/).test(v.account.id)||v.account.displayName!==undefined&&(typeof v.account.displayName!=='string'||v.account.displayName.length>200))throw new Error('Invalid account');
  account={id:v.account.id,...(typeof v.account.displayName==='string'?{displayName:v.account.displayName}:{})};
 }
 return {provider,state,...(account?{account}:{})};
}
