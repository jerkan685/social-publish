import {isIP} from 'node:net';

export type MetaNetwork='instagram'|'facebook'|'threads';
const domain=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function validDomain(host:string){return domain.test(host)&&!isIP(host)&&!/\.(local|internal|localhost)$/.test(host);}
/** Configuration identity is public metadata, not a password or a token.
 * The exact provider, app ID and canonical HTTPS host bind the fixed callback.
 * No hash, client secret, user info or other credentials enter this identifier.
 */
export function metaConfigurationIdentity(provider:MetaNetwork,clientId:string,redirectUri:string):string{
 const u=new URL(redirectUri);
 if(u.username.length!==0||u.password.length!==0)throw new Error('invalid_configuration');
 if(!/^[0-9]{1,32}$/.test(clientId)||!validDomain(u.hostname)||u.href!==redirectUri||redirectUri!==`https://${u.hostname}/oauth/callback/${provider}`)throw new Error('invalid_configuration');
 return `${provider}:${clientId}:${u.hostname}`;
}
export function validMetaConfigurationIdentity(value:unknown,provider:MetaNetwork):value is string{
 if(typeof value!=='string'||value.length>296)return false;
 const parts=value.split(':');
 return parts.length===3&&parts[0]===provider&&/^[0-9]{1,32}$/.test(parts[1])&&validDomain(parts[2]);
}
