import {isDemoId} from './connected-contract.ts';
export type Identity={userId:string;workspaceId:string;email:string};
export function decodeIdentity(raw:unknown):Identity{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid identity');
 const v=raw as Record<string,unknown>;
 if(!isDemoId(v.userId)||!isDemoId(v.workspaceId)||typeof v.email!=='string'||v.email.length<3||v.email.length>254||!v.email.includes('@'))throw new Error('Invalid identity');
 return {userId:v.userId,workspaceId:v.workspaceId,email:v.email};
}
export function viewHeaders(workspaceId?:string):Record<string,string>{return workspaceId?{'X-Social-Workspace-View':workspaceId}:{};}
