import {createHash,createHmac} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {isIP} from 'node:net';
import {Pool,type PoolClient,type PoolConfig} from 'pg';
export const categories={
 auth:{client:12,total:300},
 read:{client:180,total:3000},
 write:{client:30,total:500},
 media_upload:{client:6,total:100},
 oauth_callback:{client:60,total:1200},
 provider_media:{client:180,total:3000},
 document:{client:60,total:600},
 workspace_publish:{client:8,total:200},
} as const;
export type QuotaCategory=keyof typeof categories;
export type QuotaDecision={allowed:true}|{allowed:false;retryAfter:number};
export type Quota=Pick<PostgresIngressQuota,'admit'>;
const version='011_ingress_rate_limits',migration=new URL('../../../../../../db/migrations/011_ingress_rate_limits.sql',import.meta.url);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const normalizePeer=(address:unknown):string=>{
 if(typeof address!=='string')throw new Error('Invalid peer');
 const a=address.toLowerCase().replace(/^::ffff:(?=\d+\.)/,'');
 if(!isIP(a))throw new Error('Invalid peer');
 if(isIP(a)===4)return a;
 // Node's peer IPv6 representation is numeric. Canonicalize and apply a
 // /64 identity to bound IPv6 privacy-address rotation, not a user identity.
 const canonical=new URL('http://['+a+']/').hostname.slice(1,-1);
 const [left,right]=canonical.split('::');
 const l=left.split(':').filter(Boolean),r=right?.split(':').filter(Boolean)??[];
 const words=(right===undefined?l:[...l,...Array(8-l.length-r.length).fill('0'),...r]).map(x=>Number.parseInt(x,16));
 if(words.length===8&&words.slice(0,5).every(x=>x===0)&&words[5]===65535)
  return [words[6]>>8,words[6]&255,words[7]>>8,words[7]&255].join('.');
 return words.slice(0,4).map(x=>x.toString(16)).join(':')+'::/64';
};
export function ingressCategory(path:string,method:string):QuotaCategory|null{
 if(path==='/'&&(method==='GET'||method==='HEAD'))return 'document';
 if(path.startsWith('/_next/static/'))return null;
 if(path.startsWith('/oauth/callback/'))return 'oauth_callback';
 if(path.startsWith('/provider-media/'))return 'provider_media';
 if(path.startsWith('/api/demo/auth/')&&method!=='GET'&&method!=='HEAD')return 'auth';
 if(path.startsWith('/api/demo/media/')&&(method==='POST'||method==='PUT'))return 'media_upload';
 return method==='GET'||method==='HEAD'?'read':'write';
}
export function quotaKeyFile(path:unknown):Buffer{
 if(typeof path!=='string'||!path||!statSync(path).isFile()||statSync(path).size>128)throw new Error('Invalid quota key file');
 const v=readFileSync(path,'utf8').trim();
 if(!/^[0-9a-f]{64}$/.test(v))throw new Error('Invalid quota key');
 return Buffer.from(v,'hex');
}
export class PostgresIngressQuota {
 #pending=0;#key:Buffer;
 constructor(private readonly pool:Pool,key:Buffer){
  if(!Buffer.isBuffer(key)||key.length!==32)throw new Error('Invalid quota key');
  this.#key=Buffer.from(key);pool.on('error',()=>{});
 }
 private async tx<T>(fn:(c:PoolClient)=>Promise<T>){
  const c=await this.pool.connect();let discard=false;
  try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='2s'");await c.query("SET LOCAL statement_timeout='5s'");const result=await fn(c);await c.query('COMMIT');return result;}
  catch(e){try{await c.query('ROLLBACK')}catch{discard=true}throw e;}finally{c.release(discard);}
 }
 async migrate(){
  const sql=readFileSync(migration,'utf8'),checksum=createHash('sha256').update(sql).digest('hex');
  await this.tx(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:demo:migrations']);
   const r=await c.query<{checksum:string}>('SELECT checksum FROM sp_demo_schema_migrations WHERE version=$1',[version]);
   if(r.rowCount){if(r.rows[0].checksum!==checksum)throw new Error('Quota schema mismatch');}
   else{await c.query(sql);await c.query('INSERT INTO sp_demo_schema_migrations(version,checksum) VALUES($1,$2)',[version,checksum]);}
   const fingerprint=createHash('sha256').update('socialpublish:ingress-quota:key:v1\0').update(this.#key).digest('hex');
   await c.query('INSERT INTO sp_ingress_quota_config(singleton,key_fingerprint) VALUES(true,$1) ON CONFLICT(singleton) DO NOTHING',[fingerprint]);
   const configured=await c.query<{key_fingerprint:string}>('SELECT key_fingerprint FROM sp_ingress_quota_config WHERE singleton=true');
   if(configured.rows[0]?.key_fingerprint!==fingerprint)throw new Error('Quota key mismatch');
  });
 }
 async admit(category:QuotaCategory,rawIdentity:unknown):Promise<QuotaDecision>{
  if(!Object.hasOwn(categories,category))throw new Error('Invalid quota category');
  const identity=category==='workspace_publish'?(typeof rawIdentity==='string'&&uuid.test(rawIdentity)?rawIdentity.toLowerCase():null):normalizePeer(rawIdentity);
  if(identity===null)throw new Error('Invalid workspace');
  if(this.#pending>=16)throw new Error('Quota temporarily unavailable'); // bound pool waiters
  this.#pending++;
  const key=createHmac('sha256',this.#key).update(category+'\0'+identity).digest('hex');
  const limits=categories[category];
  try{return await this.tx(async c=>{
   // shared across all processes; lock a fixed category, never attacker input.
   // Counters are checked before either is incremented; a blocked peer cannot
   // exhaust the global quota or add unbounded DB rows.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['socialpublish:quota:'+category]);
   const clock=await c.query<{window_at:Date;retry:number}>("SELECT date_trunc('minute',n) AS window_at,GREATEST(1,ceil(extract(epoch FROM date_trunc('minute',n)+interval '1 minute'-n)))::int AS retry FROM (SELECT clock_timestamp() AS n) t");
   const {window_at:at,retry}=clock.rows[0];
   await c.query("DELETE FROM sp_ingress_rate_limits WHERE category=$1 AND window_at<$2::timestamptz-interval '1 minute'",[category,at]);
   const prior=await c.query<{client_key:string;requests:number}>('SELECT client_key,requests FROM sp_ingress_rate_limits WHERE category=$1 AND window_at=$2 AND client_key IN ($3,$4)',[category,at,'*',key]);
   const count=(k:string)=>prior.rows.find(r=>r.client_key===k)?.requests??0;
   if(count('*')>=limits.total||count(key)>=limits.client)return {allowed:false,retryAfter:retry};
   await c.query('INSERT INTO sp_ingress_rate_limits(category,window_at,client_key,requests) VALUES($1,$2,$3,1),($1,$2,$4,1) ON CONFLICT(category,window_at,client_key) DO UPDATE SET requests=sp_ingress_rate_limits.requests+1',[category,at,'*',key]);
   return {allowed:true};
  });}catch{throw new Error('Quota temporarily unavailable');}finally{this.#pending--;}
 }
 async close(){await this.pool.end();}
}
export async function openIngressQuota(config:PoolConfig,key:Buffer){
 const instance=new PostgresIngressQuota(new Pool({...config,max:4}),key);
 try{await instance.migrate();return instance;}catch{await instance.close().catch(()=>{});throw new Error('Quota unavailable');}
}
