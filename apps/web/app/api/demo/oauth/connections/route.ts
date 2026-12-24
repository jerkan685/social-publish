import {oauthRequest} from '../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(request:Request){return oauthRequest(request);}
