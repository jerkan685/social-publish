import {publications} from '../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:Request){return publications(request);}
export async function POST(request:Request){return publications(request);}
