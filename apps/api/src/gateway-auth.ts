import {readFileSync,statSync} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
export type GatewayAuth={mode:'local'|'container';key:string};
export function gatewayConfig(env:NodeJS.ProcessEnv):GatewayAuth|undefined{
 const mode=env.SOCIAL_DEMO_GATEWAY_MODE;
 if(mode===undefined||mode==='off')return;
 if(mode!=='local'&&mode!=='container')throw new Error('Invalid gateway mode');
 const file=env.SOCIAL_DEMO_KEY_FILE;
 if(!file||!statSync(file).isFile()||statSync(file).size>128)throw new Error('Gateway key required');
 const key=readFileSync(file,'utf8').trim();
 if(!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid gateway key');
 return {mode,key};
}
export function matchesGatewayKey(value:unknown,key:string):boolean{
 return typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&timingSafeEqual(Buffer.from(value),Buffer.from(key));
}
export function isLoopback(address:unknown):boolean{return address==='127.0.0.1'||address==='::1'||address==='::ffff:127.0.0.1';}
