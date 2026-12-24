import {auth} from '../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(request:Request){return auth(request,'register');}
