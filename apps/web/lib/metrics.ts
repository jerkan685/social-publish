import {PLATFORMS,type Batch,type Platform} from './demo.ts';

export const COMMON_METRICS=['views','likes','comments','shares'] as const;
export type CommonMetric=typeof COMMON_METRICS[number];
export type MetricKey=CommonMetric|'reach'|'saves'|'avgWatchSeconds';
export type MetricValues=Record<MetricKey,number|null>;
export type Snapshot={platform:Platform;observedAt:string;values:MetricValues};
export type ExampleVideo={id:string;title:string;snapshots:Snapshot[]};
export type PlatformFilter=Platform|'all';
export const METRIC_LABELS:Record<MetricKey,string>={views:'Reproducciones',likes:'Likes / reacciones',comments:'Comentarios',shares:'Compartidos',reach:'Alcance único',saves:'Guardados',avgWatchSeconds:'Tiempo medio (s)'};
export const METRIC_KEYS=[...COMMON_METRICS,'reach','saves','avgWatchSeconds'] as const;
export const emptyMetrics=():MetricValues=>({views:null,likes:null,comments:null,shares:null,reach:null,saves:null,avgWatchSeconds:null});

/** Missing/invalid values are unknown, not zero. Keep count and duration units distinct. */
export function normalizeMetricValues(raw:unknown):MetricValues{
 const output=emptyMetrics();if(!raw||typeof raw!=='object'||Array.isArray(raw))return output;
 for(const key of METRIC_KEYS){const value=(raw as Record<string,unknown>)[key];if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&(key==='avgWatchSeconds'?value<=Number.MAX_SAFE_INTEGER:Number.isSafeInteger(value)))output[key]=value;}
 return output;
}
function validSnapshot(snapshot:Snapshot){return !!snapshot&&typeof snapshot==='object'&&PLATFORMS.includes(snapshot.platform)&&typeof snapshot.observedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(snapshot.observedAt)&&Number.isFinite(Date.parse(snapshot.observedAt))&&new Date(snapshot.observedAt).toISOString()===snapshot.observedAt;}
export function selectedPlatforms(filter:PlatformFilter):readonly Platform[]{return filter==='all'?PLATFORMS:[filter];}
/** A latest snapshot per network; conflicting duplicate timestamps are not trusted. */
export function latestSnapshots(snapshots:readonly Snapshot[],platforms:readonly Platform[]):Snapshot[]{
 return [...new Set(platforms)].flatMap(platform=>{
  const candidates=snapshots.filter(s=>s.platform===platform&&validSnapshot(s)).sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
  if(!candidates.length)return [];
  const latest=candidates[0];const values=normalizeMetricValues(latest.values);
  const conflicting=candidates.filter(s=>s.observedAt===latest.observedAt).some(s=>JSON.stringify(normalizeMetricValues(s.values))!==JSON.stringify(values));
  return conflicting?[]:[{...latest,values}];
 });
}
/** Only common additive counts. Never sum unique reach, rates or average watch time. */
export function aggregateMetric(snapshots:readonly Snapshot[],platforms:readonly Platform[],key:CommonMetric){
 const selected=[...new Set(platforms)];const values=latestSnapshots(snapshots,selected).map(s=>s.values[key]).filter((value):value is number=>value!==null);
 const sum=values.reduce((a,b)=>a+b,0);
 return {value:values.length&&Number.isSafeInteger(sum)?sum:null,available:values.length,total:selected.length,complete:values.length===selected.length&&selected.length>0&&Number.isSafeInteger(sum)};
}
export function metricText(value:number|null,decimal=false):string{return value===null?'—':new Intl.NumberFormat('es-AR',{maximumFractionDigits:decimal?1:0}).format(value);}
export function mostViewed(snapshots:readonly Snapshot[],platforms:readonly Platform[]):Snapshot[]{
 const list=latestSnapshots(snapshots,platforms).filter(s=>s.values.views!==null);if(!list.length)return [];
 const max=Math.max(...list.map(s=>s.values.views as number));return list.filter(s=>s.values.views===max);
}
export function trendDays(snapshots:readonly Snapshot[],platforms:readonly Platform[]){
 const valid=snapshots.filter(s=>platforms.includes(s.platform)&&validSnapshot(s));
 const days=[...new Set(valid.map(s=>s.observedAt.slice(0,10)))].sort();
 return days.map(day=>({day,values:Object.fromEntries(platforms.map(platform=>[platform,latestSnapshots(valid.filter(s=>s.observedAt.startsWith(day)),[platform])[0]?.values.views??null])) as Partial<Record<Platform,number|null>>}));
}
export function resolveBatch(history:readonly Batch[],selectedId:string|null):Batch|null{return history.find(b=>b.id===selectedId)??history[0]??null;}
export function metricsStateForTarget(status:Batch['targets'][number]['status']):string{
 switch(status){case 'draft_ready':return 'Borrador demo; no hay publicación real';case 'published':return 'Confirmación simulada; sin métricas reales';case 'processing':return 'En proceso de simulación';case 'retryable':return 'Simulación con error; sin datos';case 'uncertain':return 'Resultado incierto; sin datos';}
}

// Explicitly invented examples. Never mix with a user's browser history or provider records.
function fixture(platform:Platform,dates:readonly string[],views:readonly number[],final:Omit<MetricValues,'views'>):Snapshot[]{
 return dates.map((day,i)=>{const ratio=views.at(-1)?views[i]/(views.at(-1) as number):0;const scale=(v:number|null)=>v===null?null:Math.round(v*ratio);
 return {platform,observedAt:day+'T12:00:00.000Z',values:{views:views[i],likes:scale(final.likes),comments:scale(final.comments),shares:scale(final.shares),reach:scale(final.reach),saves:scale(final.saves),avgWatchSeconds:final.avgWatchSeconds}};});
}
const days=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20'];
export const EXAMPLE_VIDEOS:readonly ExampleVideo[]=[
 {id:'example-tutorial',title:'Tutorial de uñas · ejemplo',snapshots:[
  ...fixture('instagram',days,[1250,2200,3900,5300,7150,8500,10240],{likes:820,comments:43,shares:95,reach:8400,saves:180,avgWatchSeconds:13.8}),
  ...fixture('facebook',days,[550,1200,2200,3100,3700,4600,5230],{likes:285,comments:21,shares:52,reach:4150,saves:null,avgWatchSeconds:10.5}),
  ...fixture('tiktok',days,[1800,4300,6900,8900,11200,14800,18420],{likes:1460,comments:86,shares:175,reach:null,saves:null,avgWatchSeconds:null}),
  ...fixture('threads',days,[320,740,1280,1900,2450,3100,3810],{likes:290,comments:34,shares:48,reach:null,saves:null,avgWatchSeconds:null}),
  ...fixture('youtube',days,[900,1950,3400,4900,6600,8200,9850],{likes:710,comments:52,shares:88,reach:null,saves:null,avgWatchSeconds:15.2}),
  ...fixture('bilibili',days,[640,1420,2580,3800,5100,6450,7920],{likes:615,comments:49,shares:74,reach:null,saves:null,avgWatchSeconds:16.4}),
 ]},
 {id:'example-behind-scenes',title:'Detrás de escena · ejemplo',snapshots:[
  ...fixture('instagram',days,[210,530,950,1200,1580,2200,2860],{likes:197,comments:13,shares:22,reach:2190,saves:35,avgWatchSeconds:8.4}),
  ...fixture('facebook',days,[480,820,1200,1700,2300,2650,3140],{likes:224,comments:0,shares:36,reach:2610,saves:null,avgWatchSeconds:9}),
  ...fixture('tiktok',days,[180,350,630,920,1430,1720,2010],{likes:133,comments:9,shares:null,reach:null,saves:null,avgWatchSeconds:null}),
 ]},
];
