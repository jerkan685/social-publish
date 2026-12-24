import {oauthRequest} from '../../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{provider:string;action:string}>}){const {provider,action}=await params;return oauthRequest(request,provider,action);}
