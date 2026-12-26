export type Platform = 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'youtube' | 'bilibili';
export const PLATFORMS = ['instagram','facebook','tiktok','threads','youtube','bilibili'] as const;
export const PLATFORM_INFO = {
  instagram: { name: 'Instagram', account: '@estudio.demo', format: 'Reels', cap: 2200 },
  facebook: { name: 'Facebook', account: 'Página demo', format: 'Reels', cap: 2200 },
  tiktok: { name: 'TikTok', account: '@estudio.demo', format: 'Borrador', cap: 2200 },
  threads: { name: 'Threads', account: '@estudio.demo', format: 'Video', cap: 500 },
  youtube: { name: 'YouTube Shorts', account: 'Canal demo', format: 'Shorts', cap: 2200 },
  bilibili: { name: 'Bilibili', account: 'Creador demo', format: 'Video', cap: 2000 },
} as const;
export type Outcome = 'processing' | 'published' | 'draft_ready' | 'retryable' | 'uncertain';
export type Scenario = 'success' | 'partial' | 'uncertain';
export type Target = {platform: Platform; caption: string; mode: 'reel' | 'draft' | 'video' | 'short'; status: Outcome; attempts: number};
export type Batch = {id: string; title: string; when: string; scenario: Scenario; targets: Target[]};
export type Media = {name: string; bytes: number; duration: number; width: number; height: number};
export const MAX_DEMO_BYTES = 100 * 1024 * 1024;
export const MAX_DEMO_SECONDS = 180;
export const DEMO_HISTORY_KEY = 'socialpublish.demo.history.v1';
export const emptyCaptions = (): Record<Platform,string> => ({instagram:'',facebook:'',tiktok:'',threads:'',youtube:'',bilibili:''});

export function validateFile(file: Pick<File,'type'|'size'|'name'>): string | null {
  if (!Number.isSafeInteger(file.size) || file.size < 0) return 'El tamaño del archivo no es válido.';
  if (file.size === 0) return 'El archivo está vacío. Elige otro video.';
  if (file.size > MAX_DEMO_BYTES) return 'Esta demo admite videos de hasta 100 MB.';
  const extension = /\.(mp4|mov|webm|m4v)$/i.test(file.name);
  const typeOk = ['video/mp4','video/quicktime','video/webm','video/x-m4v'].includes(file.type);
  if (!extension || (file.type !== '' && !typeOk)) return 'Formato no compatible. Elige un video MP4, MOV, M4V o WebM.';
  return null;
}

export function validateMedia(media: Media): string | null {
  if (!Number.isSafeInteger(media.bytes) || media.bytes <= 0 || media.bytes > MAX_DEMO_BYTES) return 'El tamaño del archivo no es válido para esta demo.';
  if (!Number.isFinite(media.duration) || media.duration <= 0 || !Number.isSafeInteger(media.width) || media.width <= 0 || !Number.isSafeInteger(media.height) || media.height <= 0) {
    return 'No pudimos leer la duración o las dimensiones del video.';
  }
  if (media.duration > MAX_DEMO_SECONDS) return 'Para esta demo, elige un video de hasta 3 minutos.';
  return null;
}

export function validateComposer(media: Media|null, destinations: Platform[], base: string, overrides: Record<Platform,string>): string[] {
  const errors: string[] = [];
  if (!media) errors.push('Selecciona un video válido.');
  else { const error=validateMedia(media); if(error) errors.push(error); }
  if (!Array.isArray(destinations) || destinations.length === 0) errors.push('Selecciona al menos una red.');
  for (const platform of Array.isArray(destinations)?destinations:[]) {
    if (!PLATFORMS.includes(platform)) { errors.push('Destino no compatible.'); continue; }
    if (typeof base !== 'string' || typeof overrides?.[platform] !== 'string') {errors.push('El texto no es válido.');continue;}
    const caption = overrides[platform].trim() || base.trim();
    if (caption.length > PLATFORM_INFO[platform].cap) {
      errors.push(`El texto de ${PLATFORM_INFO[platform].name} supera el límite de esta demo.`);
    } else if (!validCaption(caption,platform)) {errors.push(`El texto de ${PLATFORM_INFO[platform].name} contiene caracteres no válidos.`);}
  }
  return errors;
}

export function makeBatch(id: string, media: Media, destinations: readonly Platform[], base: string, overrides: Record<Platform,string>, scenario: Scenario, when: string): Batch {
  if (!validId(id) || !validDate(when) || !validScenario(scenario)) throw new Error('Datos de simulación inválidos.');
  const errors = validateComposer(media,[...destinations],base,overrides);
  const unique = PLATFORMS.filter(p=>destinations.includes(p));
  if (errors.length) throw new Error(errors.join(' '));
  return {id, title: media.name, when, scenario, targets: unique.map(platform => ({
    platform, caption: (overrides[platform].trim() || base.trim()),
    mode: platform === 'tiktok' ? 'draft' : (platform === 'threads' || platform === 'bilibili') ? 'video' : platform === 'youtube' ? 'short' : 'reel', status:'processing', attempts:1,
  }))};
}

export function settleTarget(batch: Batch, platform: Platform): Batch {
  return {...batch, targets: batch.targets.map(target => {
    if (target.platform !== platform || target.status !== 'processing') return target;
    const outcome = batch.scenario === 'partial' && target.platform === 'facebook' && target.attempts === 1
      ? 'retryable' : batch.scenario === 'uncertain' && target.platform === 'instagram'
      ? 'uncertain' : target.mode === 'draft' ? 'draft_ready' : 'published';
    return {...target,status:outcome};
  })};
}

export function retryTarget(batch: Batch, platform: Platform): Batch {
  // Retry only a definitive simulated failure, never a confirmed or ambiguous result.
  return {...batch,targets:batch.targets.map(target => target.platform === platform && target.status === 'retryable' && batch.scenario === 'partial' && platform === 'facebook' && target.attempts === 1
    ? {...target,status:'processing',attempts:target.attempts+1} : target)};
}

export function getBatchState(batch: Batch): {label:string; tone:string} {
  if (!batch.targets.length) return {label:'Requiere atención',tone:'danger'};
  if (batch.targets.some(t=>t.status ==='processing')) return {label:'Procesando',tone:'pending'};
  const success = batch.targets.filter(t=>t.status === 'published' || t.status === 'draft_ready').length;
  if (success === batch.targets.length) return {label: batch.targets.some(t=>t.status==='draft_ready')?'Listo con borrador':'Completado',tone:'success'};
  if (success > 0) return {label:'Resultado parcial',tone:'warning'};
  return {label:'Requiere atención',tone:'danger'};
}

const forbiddenControls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
function validCaption(value:unknown,platform:Platform):value is string {
  return typeof value==='string' && value.length<=PLATFORM_INFO[platform].cap &&
    !/[\uD800-\uDFFF]/u.test(value) && !forbiddenControls.test(value);
}
function validId(value:unknown):value is string {
  return typeof value==='string' && value.length>=1 && value.length<=128 &&
    /^[a-zA-Z0-9_-]+$/.test(value);
}
function validDate(value:unknown):value is string {
  if(typeof value!=='string')return false;
  const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  return !!m && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===m[1]+'.'+(m[2]??'').padEnd(3,'0')+'Z';
}
function validScenario(value:unknown):value is Scenario {
  return value==='success'||value==='partial'||value==='uncertain';
}
function record(value:unknown):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}
function restoredTarget(value:unknown,scenario:Scenario,preserveProcessing:boolean):Target|null{
  if(!record(value) || !PLATFORMS.includes(value.platform as Platform))return null;
  const platform=value.platform as Platform;
  const canRetry=platform==='facebook'&&scenario==='partial';
  if(!validCaption(value.caption,platform)|| !Number.isInteger(value.attempts) ||
      (value.attempts!==1&&!(canRetry&&value.attempts===2)))return null;
  const expectedMode = platform==='tiktok'?'draft':(platform==='threads'||platform==='bilibili')?'video':platform==='youtube'?'short':'reel';
  if(value.mode!==expectedMode)return null;
  const status=value.status;
  if(status==='published' && (platform==='tiktok'|| (scenario==='uncertain'&&platform==='instagram') || (canRetry&&value.attempts!==2)))return null;
  if(status==='draft_ready'&&platform!=='tiktok')return null;
  if(status==='retryable'&&(!canRetry||value.attempts!==1))return null;
  if(status!=='processing'&&status!=='published'&&status!=='draft_ready'&&status!=='retryable'&&status!=='uncertain')return null;
  return {platform,caption:value.caption,mode:expectedMode,status:status==='processing'&&!preserveProcessing?'uncertain':status,attempts:value.attempts as number};
}
export function restoreHistory(raw:string|null,options:{preserveProcessing?:boolean}={}):{batches:Batch[];rejected:number}{
  if(!raw)return {batches:[],rejected:0};
  // 50 simulated items with three bounded captions fit below this limit.
  if(raw.length>1_500_000)return {batches:[],rejected:1};
  try {
    const data:unknown=JSON.parse(raw);
    if(!Array.isArray(data))return {batches:[],rejected:1};
    const selected=data.slice(0,50);
    const counts=new Map<string,number>();
    for(const value of selected)if(record(value)&&validId(value.id))counts.set(value.id,(counts.get(value.id)??0)+1);
    const batches:Batch[]=[];
    let rejected=Math.max(0,data.length-50);
    for(const value of selected){
      if(!record(value)||!validId(value.id)||counts.get(value.id)!==1||
         typeof value.title!=='string'||value.title.length<1||value.title.length>1024||
         !validDate(value.when)||!validScenario(value.scenario)||!Array.isArray(value.targets)||
         !value.targets.length||value.targets.length>PLATFORMS.length){rejected++;continue;}
      const targets:Target[]=[];
      for(const rawTarget of value.targets){
        const target=restoredTarget(rawTarget,value.scenario,options.preserveProcessing===true);
        if(target)targets.push(target);
      }
      // Never drop just one malformed target: that could falsify "all completed".
      if(targets.length!==value.targets.length||new Set(targets.map(t=>t.platform)).size!==targets.length){rejected++;continue;}
      batches.push({id:value.id,title:value.title,when:value.when,scenario:value.scenario,targets});
    }
    return {batches,rejected};
  } catch{return {batches:[],rejected:1};}
}
export function parseHistory(raw:string|null):Batch[]{
  return restoreHistory(raw).batches;
}

export function formatDuration(seconds: number): string {
  if(!Number.isFinite(seconds)||seconds<0)return '--:--';
  const whole = Math.floor(seconds);
  return `${Math.floor(whole/60).toString().padStart(2,'0')}:${(whole%60).toString().padStart(2,'0')}`;
}

/** Display an unowned or interrupted pending submission conservatively; do not rewrite
 * another tab's actual raw pending state. Only locally scheduled simulations are active. */
export function projectHistory(batches:Batch[],active:ReadonlySet<string>):Batch[]{
 return batches.map(batch=>active.has(batch.id)?batch:{...batch,targets:batch.targets.map(t=>t.status==='processing'?{...t,status:'uncertain'}:t)});
}

