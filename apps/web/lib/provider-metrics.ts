// Pure fixture/contract decoders: no HTTP, credentials, OAuth or ownership claims.
// Invoke server-side only after a future authorized adapter verifies the target and account.
import {emptyMetrics,normalizeMetricValues,type MetricValues} from './metrics.ts';
const record=(raw:unknown):raw is Record<string,unknown>=>typeof raw==='object'&&raw!==null&&!Array.isArray(raw);

/** One owned TikTok Video Object selected by an authorized /v2/video/query adapter. */
export function decodeTikTokMetrics(raw:unknown):MetricValues{
 if(!record(raw))return emptyMetrics();
 return normalizeMetricValues({views:raw.view_count,likes:raw.like_count,comments:raw.comment_count,shares:raw.share_count});
}
/** Only an unambiguous lifetime entry. Never combine day and lifetime or breakdown populations. */
function lifetimeMetric(raw:unknown,name:string):unknown{
 if(!record(raw)||!Array.isArray(raw.data))return undefined;
 const rows=raw.data.filter((entry):entry is Record<string,unknown>=>record(entry)&&entry.name===name&&entry.period==='lifetime');
 if(rows.length!==1)return undefined;
 const row=rows[0];let selected:unknown;
 if(Array.isArray(row.values)&&row.values.length===1&&record(row.values[0]))selected=row.values[0].value;
 if(record(row.total_value)){
  if(Array.isArray(row.total_value.breakdowns)&&row.total_value.breakdowns.length>0)return undefined;
  const total=row.total_value.value;
  if(selected!==undefined&&JSON.stringify(selected)!==JSON.stringify(total))return undefined;
  selected=total;
 }
 return selected;
}
/** Instagram organic per-network metrics, deliberately excluding crossposted and promoted totals. */
export function decodeInstagramMetrics(raw:unknown):MetricValues{
 return normalizeMetricValues({views:lifetimeMetric(raw,'views'),likes:lifetimeMetric(raw,'likes'),comments:lifetimeMetric(raw,'comments'),shares:lifetimeMetric(raw,'shares'),reach:lifetimeMetric(raw,'reach'),saves:lifetimeMetric(raw,'saved')});
 // Average watch time stays unavailable until its unit is verified on the authorized API response.
}
const reactionKeys=new Set(['like','love','haha','wow','sad','angry','care']);
function reactionCount(value:unknown):unknown{
 if(typeof value==='number')return value;
 if(!record(value))return undefined;
 const rows=Object.entries(value);if(!rows.length||rows.some(([k,v])=>!reactionKeys.has(k.toLowerCase())||typeof v!=='number'||!Number.isSafeInteger(v)||v<0)||new Set(rows.map(([k])=>k.toLowerCase())).size!==rows.length)return undefined;
 const sum=rows.reduce((total,[,v])=>total+(v as number),0);return Number.isSafeInteger(sum)?sum:undefined;
}
function socialCount(value:unknown,kind:'comment'|'share'):unknown{
 if(!record(value))return undefined;
 // Accept an explicit separated count, never infer the split from a combined scalar.
 const one=value[kind],many=value[kind+'s'];if(one!==undefined&&many!==undefined&&one!==many)return undefined;
 return one??many;
}
/** Facebook Page Reel insights. Exact per-field availability must still be tested with authorized fixtures. */
export function decodeFacebookMetrics(raw:unknown):MetricValues{
 const actions=lifetimeMetric(raw,'post_video_social_actions');const watchMs=lifetimeMetric(raw,'post_video_avg_time_watched');
 return normalizeMetricValues({views:lifetimeMetric(raw,'fb_reels_total_plays'),likes:reactionCount(lifetimeMetric(raw,'post_video_likes_by_reaction_type')),comments:socialCount(actions,'comment'),shares:socialCount(actions,'share'),reach:lifetimeMetric(raw,'post_impressions_unique'),avgWatchSeconds:typeof watchMs==='number'&&Number.isFinite(watchMs)&&watchMs>=0?watchMs/1000:undefined});
}
