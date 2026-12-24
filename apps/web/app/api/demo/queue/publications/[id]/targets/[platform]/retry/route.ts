import {queueRequest} from '../../../../../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{id:string;platform:string}>}){const p=await params;return queueRequest(request,p.id,p.platform);}
