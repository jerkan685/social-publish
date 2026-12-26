import {accountAction} from '../../../../../lib/demo-gateway';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(request:Request){return accountAction(request,'verification-request');}
