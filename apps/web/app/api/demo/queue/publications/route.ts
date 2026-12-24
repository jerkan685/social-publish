import {queueRequest} from '../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:Request){return queueRequest(request);}
export async function POST(request:Request){return queueRequest(request);}
