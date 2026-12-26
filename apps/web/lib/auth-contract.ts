import {isDemoId} from './connected-contract.ts';
export type Identity={userId:string;workspaceId:string;email:string};
export function decodeIdentity(raw:unknown):Identity{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid identity');
 const v=raw as Record<string,unknown>;
 if(!isDemoId(v.userId)||!isDemoId(v.workspaceId)||typeof v.email!=='string'||v.email.length<3||v.email.length>254||!v.email.includes('@'))throw new Error('Invalid identity');
 return {userId:v.userId,workspaceId:v.workspaceId,email:v.email};
}
export function viewHeaders(workspaceId?:string):Record<string,string>{return workspaceId?{'X-Social-Workspace-View':workspaceId}:{};}

export function decodeAccountLink(fragment:string):{purpose:'verify'|'reset';token:string}|null{
 if(!fragment.startsWith('#'))return null;
 const params=new URLSearchParams(fragment.slice(1));
 const purpose=params.get('account'),token=params.get('token');
 if(params.size!==2||params.getAll('account').length!==1||params.getAll('token').length!==1||(purpose!=='verify'&&purpose!=='reset')||!token||!/^[a-f0-9]{64}$/.test(token))return null;
 return {purpose,token};
}
