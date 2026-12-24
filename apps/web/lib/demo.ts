export type Platform = 'instagram' | 'facebook' | 'tiktok';
export const PLATFORMS = ['instagram','facebook','tiktok'] as const;
export const PLATFORM_INFO = {
  instagram: { name: 'Instagram', account: '@estudio.demo', format: 'Reels', cap: 2200 },
  facebook: { name: 'Facebook', account: 'Página demo', format: 'Reels', cap: 2200 },
  tiktok: { name: 'TikTok', account: '@estudio.demo', format: 'Borrador', cap: 2200 },
} as const;
export type Outcome = 'processing' | 'published' | 'draft_ready' | 'retryable' | 'uncertain';
export type Scenario = 'success' | 'partial' | 'uncertain';
export type Target = {platform: Platform; caption: string; mode: 'reel' | 'draft'; status: Outcome; attempts: number};
export type Batch = {id: string; title: string; when: string; scenario: Scenario; targets: Target[]};
export type Media = {name: string; bytes: number; duration: number; width: number; height: number};
export const MAX_DEMO_BYTES = 100 * 1024 * 1024;
export const MAX_DEMO_SECONDS = 180;
export const DEMO_HISTORY_KEY = 'socialpublish.demo.history.v1';
export const emptyCaptions = (): Record<Platform,string> => ({instagram:'',facebook:'',tiktok:''});

export function validateFile(file: Pick<File,'type'|'size'|'name'>): string | null {
  if (file.size <= 0) return 'El archivo está vacío. Elige otro video.';
  if (file.size > MAX_DEMO_BYTES) return 'Esta demo admite videos de hasta 100 MB.';
  const extension = /\.(mp4|mov|webm|m4v)$/i.test(file.name);
  const typeOk = ['video/mp4','video/quicktime','video/webm','video/x-m4v'].includes(file.type);
  if (!extension || (file.type !== '' && !typeOk)) return 'Formato no compatible. Elige un video MP4, MOV, M4V o WebM.';
  return null;
}

export function validateMedia(media: Media): string | null {
  if (!Number.isFinite(media.duration) || media.duration <= 0 || media.width <= 0 || media.height <= 0) {
    return 'No pudimos leer la duración o las dimensiones del video.';
  }
  if (media.duration > MAX_DEMO_SECONDS) return 'Para esta demo, elige un video de hasta 3 minutos.';
  return null;
}

export function validateComposer(media: Media|null, destinations: Platform[], base: string, overrides: Record<Platform,string>): string[] {
  const errors: string[] = [];
  if (!media) errors.push('Selecciona un video válido.');
  if (destinations.length === 0) errors.push('Selecciona al menos una red.');
  for (const platform of destinations) {
    const caption = overrides[platform].trim() || base.trim();
    if (caption.length > PLATFORM_INFO[platform].cap) {
      errors.push(`El texto de ${PLATFORM_INFO[platform].name} supera el límite de esta demo.`);
    }
  }
  return errors;
}

export function makeBatch(id: string, media: Media, destinations: readonly Platform[], base: string, overrides: Record<Platform,string>, scenario: Scenario, when: string): Batch {
  const unique = PLATFORMS.filter(p=>destinations.includes(p));
  const errors = validateComposer(media,unique,base,overrides);
  if (errors.length) throw new Error(errors.join(' '));
  return {id, title: media.name, when, scenario, targets: unique.map(platform => ({
    platform, caption: (overrides[platform].trim() || base.trim()),
    mode: platform === 'tiktok' ? 'draft' : 'reel', status:'processing', attempts:1,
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
  return {...batch,targets:batch.targets.map(target => target.platform === platform && target.status === 'retryable'
    ? {...target,status:'processing',attempts:target.attempts+1} : target)};
}

export function getBatchState(batch: Batch): {label:string; tone:string} {
  if (batch.targets.some(t=>t.status ==='processing')) return {label:'Procesando',tone:'pending'};
  const success = batch.targets.filter(t=>t.status === 'published' || t.status === 'draft_ready').length;
  if (success === batch.targets.length) return {label: batch.targets.some(t=>t.status==='draft_ready')?'Listo con borrador':'Completado',tone:'success'};
  if (success > 0) return {label:'Resultado parcial',tone:'warning'};
  return {label:'Requiere atención',tone:'danger'};
}

export function parseHistory(raw: string|null): Batch[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const valid: Batch[] = [];
    const statuses = ['processing','published','draft_ready','retryable','uncertain'];
    const fallback = (t: Target): Target => t.status === 'processing'
      ? {...t,status:'uncertain'} : t;
    for (const value of data.slice(0,50)) {
      if (!value || typeof value !== 'object' || typeof value.id !=='string' || typeof value.title !=='string' ||
          typeof value.when !=='string' || !Number.isFinite(Date.parse(value.when)) ||
          !['success','partial','uncertain'].includes(value.scenario) || !Array.isArray(value.targets)) continue;
      const targets = value.targets.filter((t:Target) => t && PLATFORMS.includes(t.platform) &&
        typeof t.caption === 'string' && Number.isSafeInteger(t.attempts) && t.attempts > 0 &&
        statuses.includes(t.status) && (t.platform==='tiktok'?t.mode==='draft':t.mode==='reel'));
      if (!targets.length || new Set(targets.map((t:Target)=>t.platform)).size!==targets.length) continue;
      valid.push({id:value.id, title:value.title, when:value.when, scenario:value.scenario,targets:targets.map(fallback)});
    }
    return valid;
  } catch { return []; }
}

export function formatDuration(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole/60).toString().padStart(2,'0')}:${(whole%60).toString().padStart(2,'0')}`;
}
