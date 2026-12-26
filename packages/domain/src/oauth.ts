import type {Platform} from './publication.ts';
/** Planned official OAuth targets; no live integration is enabled by these values. */
export const OAUTH_PLATFORMS=['instagram','facebook','tiktok','threads','youtube','bilibili'] as const;
export const OAUTH_PROFILES:Record<Platform,{required:readonly string[];authorization:string;token:string;clientParam:'client_id'|'client_key';mode:'reel'|'draft'|'video'|'short'}>={
 instagram:{required:['instagram_business_basic','instagram_business_content_publish'],authorization:'https://www.instagram.com/oauth/authorize',token:'https://api.instagram.com/oauth/access_token',clientParam:'client_id',mode:'reel'},
 facebook:{required:['pages_show_list','pages_read_engagement','pages_manage_posts'],authorization:'https://www.facebook.com/v27.0/dialog/oauth',token:'https://graph.facebook.com/v27.0/oauth/access_token',clientParam:'client_id',mode:'reel'},
 tiktok:{required:['user.info.basic','video.upload'],authorization:'https://www.tiktok.com/v2/auth/authorize/',token:'https://open.tiktokapis.com/v2/oauth/token/',clientParam:'client_key',mode:'draft'},
 threads:{required:['threads_basic','threads_content_publish'],authorization:'https://threads.net/oauth/authorize',token:'https://graph.threads.net/oauth/access_token',clientParam:'client_id',mode:'video'},
 youtube:{required:['https://www.googleapis.com/auth/youtube.readonly','https://www.googleapis.com/auth/youtube.upload'],authorization:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',clientParam:'client_id',mode:'short'},
 bilibili:{required:['USER_INFO','ARC_BASE'],authorization:'https://account.bilibili.com/pc/account-zn/auth',token:'https://api.bilibili.com/x/account-oauth2/v1/token',clientParam:'client_id',mode:'video'}
};
export function isOAuthPlatform(value:unknown):value is Platform{return typeof value==='string'&&(OAUTH_PLATFORMS as readonly string[]).includes(value);}
export function hasRequiredScopes(platform:Platform,scopes:unknown):boolean{
 const required=OAUTH_PROFILES[platform].required;
 return Array.isArray(scopes)&&scopes.length===required.length&&new Set(scopes).size===scopes.length&&required.every(scope=>scopes.includes(scope));
}
/** Build, never fetch: exact redirect URI from registered deployment configuration.
 * Live HTTPS callback, provider account discovery, and token exchange are separate work.
 */
export function authorizationUrl(platform:Platform,clientId:string,redirectUri:string,state:string):URL{
 if(!isOAuthPlatform(platform)||!/^[A-Za-z0-9_.-]{1,128}$/.test(clientId)||!/^[a-f0-9]{64}$/.test(state))throw new Error('Invalid OAuth configuration');
 const redirect=new URL(redirectUri);
 if(redirect.protocol!=='https:'||redirect.username||redirect.password||redirect.search||redirect.hash||redirect.pathname!=='/oauth/callback/'+platform||redirect.hostname==='localhost'||redirect.hostname.endsWith('.localhost')||redirect.hostname==='127.0.0.1')throw new Error('HTTPS registered callback required');
 const profile=OAUTH_PROFILES[platform],url=new URL(profile.authorization);
 const scopeSeparator=platform==='youtube'?' ':',';
 url.search=new URLSearchParams({[profile.clientParam]:clientId,response_type:'code',redirect_uri:redirect.href,scope:profile.required.join(scopeSeparator),state}).toString();
 if(platform==='instagram')url.searchParams.set('enable_fb_login','0');
 if(platform==='youtube'){url.searchParams.set('access_type','offline');url.searchParams.set('prompt','consent');url.searchParams.set('include_granted_scopes','false');}
 return url;
}
