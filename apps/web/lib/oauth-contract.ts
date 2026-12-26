import {PLATFORMS,type Platform} from './demo.ts';
export type SandboxConnection={platform:Platform;status:'disconnected'|'connected_simulated'|'reconnect_required';simulation:true;requiredScopes:string[];grantedScopes:string[];linkedAt:string|null};
export type SandboxFlow={simulation:true;platform:Platform;state:string;expiresAt:string;requiredScopes:string[]};
export const validPlatform=(p:unknown):p is Platform=>typeof p==='string'&&PLATFORMS.includes(p as Platform);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function scopes(s:unknown):string[]{if(!Array.isArray(s)||s.length>10||s.some(v=>typeof v!=='string'||!/^[-a-z0-9_.:\/]{1,120}$/i.test(v))||new Set(s).size!==s.length)throw new Error('Invalid scopes');return [...s];}
function date(v:unknown):v is string{return typeof v==='string'&&new Date(v).toISOString()===v;}
export function decodeConnections(raw:unknown):SandboxConnection[]{
 if(!record(raw)||raw.simulation!==true||!Array.isArray(raw.connections)||raw.connections.length!==PLATFORMS.length)throw new Error('Invalid connections');
 const seen=new Set<Platform>();return raw.connections.map(v=>{
  if(!record(v)||v.simulation!==true||!validPlatform(v.platform)||seen.has(v.platform)||!['disconnected','connected_simulated','reconnect_required'].includes(v.status as string))throw new Error('Invalid connection');
  const requiredScopes=scopes(v.requiredScopes),grantedScopes=scopes(v.grantedScopes),status=v.status as SandboxConnection['status'];
  if(!requiredScopes.length||grantedScopes.some(s=>!requiredScopes.includes(s))||(status==='connected_simulated'?(grantedScopes.length!==requiredScopes.length||!date(v.linkedAt)):(grantedScopes.length!==0||v.linkedAt!==null)))throw new Error('Invalid connection state');
  seen.add(v.platform);return {platform:v.platform,status,simulation:true,requiredScopes,grantedScopes,linkedAt:v.linkedAt as string|null};
 });
}
export function decodeFlow(raw:unknown,expected:Platform):SandboxFlow{
 if(!record(raw)||raw.simulation!==true||raw.platform!==expected||typeof raw.state!=='string'||!/^[a-f0-9]{64}$/.test(raw.state)||!date(raw.expiresAt))throw new Error('Invalid authorization flow');
 const requiredScopes=scopes(raw.requiredScopes);if(!requiredScopes.length)throw new Error('Missing scopes');
 return {simulation:true,platform:expected,state:raw.state,expiresAt:raw.expiresAt,requiredScopes};
}
export function decodeOutcome(raw:unknown,expected:Platform,action:'finish'|'disconnect'){
 if(!record(raw)||raw.simulation!==true||raw.platform!==expected||(action==='disconnect'?raw.outcome!=='disconnected':!['connected_simulated','denied','missing_permissions'].includes(raw.outcome as string)))throw new Error('Invalid outcome');
 return {simulation:true,platform:expected,outcome:raw.outcome as 'connected_simulated'|'denied'|'missing_permissions'|'disconnected'};
}
