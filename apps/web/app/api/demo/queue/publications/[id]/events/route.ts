import {queueRequest} from '../../../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return queueRequest(request,(await params).id,undefined,true);}
