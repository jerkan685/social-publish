import {PLATFORMS,type Platform} from './demo.ts';
const known=['disconnected','authorizing','selection_required','selecting','active','refreshing','revoking','uncertain','reconnect_required'] as const;
export type RealState=typeof known[number];
export type RealStatus={provider:Platform;state:RealState;account?:{id:string;displayName?:string}};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
export function decodeRealConfig(v:unknown):Platform[]{
 if(!record(v)||v.mode!=='live_connections'||v.publicationEnabled!==false||!Array.isArray(v.providers)||!v.providers.length||v.providers.length>3||new Set(v.providers).size!==v.providers.length||!v.providers.every(p=>PLATFORMS.includes(p)))throw new Error('Invalid live connection configuration');
 return [...v.providers] as Platform[];
}
export function decodeRealStatus(v:unknown,provider:Platform):RealStatus{
 if(!record(v)||v.provider!==provider||!known.includes(v.state as RealState))throw new Error('Invalid status');
 const state=v.state as RealState;
 if((state==='selection_required'||state==='selecting')&&provider!=='facebook'||state==='revoking'&&provider!=='tiktok')throw new Error('Invalid status');
 let account:RealStatus['account'];
 if(v.account!==undefined){
  if(provider==='tiktok'||state!=='active'||!record(v.account)||typeof v.account.id!=='string'||!/^\d{1,32}$/.test(v.account.id)||v.account.displayName!==undefined&&(typeof v.account.displayName!=='string'||v.account.displayName.length>200))throw new Error('Invalid account');
  account={id:v.account.id,...(typeof v.account.displayName==='string'?{displayName:v.account.displayName}:{})};
 }
 return {provider,state,...(account?{account}:{})};
}
