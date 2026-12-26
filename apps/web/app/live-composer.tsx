'use client';
import {useEffect,useRef,useState} from 'react';
import {PLATFORM_INFO,type Platform} from '../lib/demo';
import {viewHeaders} from '../lib/auth-contract';
import {liveConnections,liveHistory,liveView,liveRateLimitMessage,type LiveConnection,type LiveView} from '../lib/live-publication-contract';
import {MAX_PRIVATE_BYTES,privateReceipt,type PrivateMedia} from '../lib/private-media';
import {Icon} from './icons';
type Choice={caption:string;ai:boolean;privacy?:''|'public'|'unlisted'|'private'};
const progress:Record<string,string>={initialize:'En cola / preparando',transfer:'Transfiriendo',await_ready:'Esperando procesamiento',publish:'Enviando a la red',verify:'Verificando resultado',completed:'Completada',failed:'Error definitivo',uncertain:'Resultado incierto: no reenviar'};
const outcomes:Record<string,string>={published:'Publicada y verificada',draft_ready:'Borrador listo: termina en TikTok',published_by_user:'Publicada por ti en TikTok'};
export function LiveComposer({workspaceId,onSessionChanged}:{workspaceId:string;onSessionChanged:()=>void}){
 const [accounts,setAccounts]=useState<LiveConnection[]>([]),[selected,setSelected]=useState<Platform[]>([]),[choices,setChoices]=useState<Partial<Record<Platform,Choice>>>({}),[asset,setAsset]=useState<PrivateMedia|null>(null),[history,setHistory]=useState<LiveView[]>([]),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const running=useRef(false),generation=useRef(0),pendingRequest=useRef<{key:string;body:string}|null>(null),pendingKey='socialpublish.live.pending.'+workspaceId;
 const headers=viewHeaders(workspaceId);
 async function read(url:string){const r=await fetch(url,{headers,cache:'no-store',signal:AbortSignal.timeout(12000)});if(r.status===401||r.status===409){onSessionChanged();throw new Error('Session changed');}if(!r.ok)throw new Error('Unavailable');return r.json();}
 async function refresh(){const version=++generation.current;try{const [a,h]=await Promise.all([read('/api/live/connections'),read('/api/live/jobs')]);if(version!==generation.current)return;setAccounts(liveConnections(a));setHistory(liveHistory(h));
   const key=localStorage.getItem(pendingKey);
   if(key&&/^[a-zA-Z0-9_-]{1,100}$/.test(key)){
    const result=await fetch('/api/live/requests/'+key,{headers,cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(version===generation.current&&result.ok){const job=liveView(await result.json());setHistory(old=>[job,...old.filter(x=>x.id!==job.id)]);localStorage.removeItem(pendingKey);pendingRequest.current=null;setPending(false);setConfirmed(false);setAsset(null);setSelected([]);}
   }}catch{if(version===generation.current)setError('No pudimos actualizar las cuentas o las entregas.');}}
 useEffect(()=>{void refresh();try{setPending(!!localStorage.getItem(pendingKey));}catch{}const timer=setInterval(()=>void refresh(),15000);return()=>{clearInterval(timer);generation.current++;};},[]);
 async function upload(file:File){if(running.current||pending)return;setError('');setConfirmed(false);setAsset(null);if(file.type!=='video/mp4'||file.size<1||file.size>MAX_PRIVATE_BYTES){setError('Elige un video MP4 de hasta 100 MB.');return;}running.current=true;setBusy(true);
  try{const bytes=await file.arrayBuffer(),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join(''),id=crypto.randomUUID();const r=await fetch('/api/demo/media/'+id,{method:'PUT',headers:{...headers,'content-type':'application/octet-stream','x-social-media-size':String(file.size),'x-social-media-sha256':sha},body:file,signal:AbortSignal.timeout(100000)});if(r.status===401||r.status===409){onSessionChanged();throw new Error();}if(r.status===429){setError(liveRateLimitMessage(r.headers.get('retry-after'),false));return;}if(!r.ok)throw new Error();const receipt=privateReceipt(await r.json());if(receipt.id!==id||receipt.sha256!==sha)throw new Error();setAsset(receipt);}catch{setError('No se pudo verificar la subida. Revisa que sea un MP4 H.264 compatible.');}finally{running.current=false;setBusy(false);}
 }
 async function submit(){if(running.current||!confirmed&&!pendingRequest.current)return;
  const existing=pendingRequest.current;if(!existing&&(!asset||!selected.length||pending))return;
  let attempt=existing;
  if(!attempt){const destinations=selected.map(p=>{const c=accounts.find(a=>a.provider===p);if(!c)return null;const mode=p==='tiktok'?'draft':(p==='threads'||p==='bilibili')?'video':p==='youtube'?'short':'reel';if(p==='youtube'&&!['public','unlisted','private'].includes(choices.youtube?.privacy??''))return null;return {platform:p,connectionId:c.id,connectionRevision:c.revision,mode,caption:p==='tiktok'?'':choices[p]?.caption??'',isAiGenerated:p==='threads'||p==='youtube'||p==='bilibili'?false:choices[p]?.ai??false,...(p==='youtube'?{privacy:choices.youtube!.privacy}:{})};});
   if(destinations.some(d=>d===null)){setError('Revisa las cuentas seleccionadas y elige la visibilidad de YouTube.');return;}
   attempt={key:crypto.randomUUID(),body:JSON.stringify({mediaId:asset!.id,mediaSha256:asset!.sha256,confirmed:true,targets:destinations})};
   try{localStorage.setItem(pendingKey,attempt.key);}catch{setError('No pudimos guardar el identificador de envío. Habilita almacenamiento local para evitar duplicados.');return;}
   pendingRequest.current=attempt;setPending(true);
  }
  running.current=true;setBusy(true);setError('');
  try{const r=await fetch('/api/live/jobs',{method:'POST',headers:{...headers,'content-type':'application/json','idempotency-key':attempt.key},body:attempt.body,signal:AbortSignal.timeout(20000)});
   if(r.status===401){onSessionChanged();throw new Error();}
   if(r.status===429){setError(liveRateLimitMessage(r.headers.get('retry-after'),true));return;}
   if(!r.ok){if(r.status===400||r.status===409){const raw=await r.json();if(raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();throw new Error();}if(raw?.error?.code==='LIVE_INVALID'||raw?.error?.code==='LIVE_CONNECTION_CHANGED'){pendingRequest.current=null;localStorage.removeItem(pendingKey);setPending(false);setConfirmed(false);setError('La cuenta o el medio cambió. Verifica la selección antes de confirmar.');return;}}throw new Error();}
   const view=liveView(await r.json());setHistory(old=>[view,...old.filter(x=>x.id!==view.id)]);pendingRequest.current=null;localStorage.removeItem(pendingKey);setPending(false);setConfirmed(false);setAsset(null);setSelected([]);await refresh();
  }catch{setError('No se confirmó la solicitud. No repitas el envío con otro identificador; comprueba el historial o reintenta la misma solicitud.');}finally{running.current=false;setBusy(false);}
 }
 function change(p:Platform,value:Partial<Choice>){setChoices(old=>({...old,[p]:{caption:'',ai:false,...old[p],...value}}));setConfirmed(false);}
 return <section className="card history-card"><div className="card-title"><div><span className="section-number">PUBLICACIÓN REAL · PRUEBA PRIVADA</span><h2>Sube un video y elige los destinos</h2><p>Instagram y Facebook publican Reels; Threads y Bilibili publican Video (Bilibili pasa por moderación); YouTube sube Shorts con la visibilidad que elijas; TikTok entrega un borrador al buzón de la app.</p></div><Icon name="film"/></div>
 {error&&<div className="error-box" role="alert">{error}</div>}
 {pending&&!pendingRequest.current&&<div role="alert" className="error-box">Hay una solicitud anterior cuyo resultado no se confirmó. Actualiza el historial y no vuelvas a enviarla desde otro navegador. <button type="button" className="secondary-button" disabled={busy} onClick={()=>void refresh()}>Comprobar historial</button></div>}
 <fieldset disabled={busy||pending} className="composer-fieldset"><label htmlFor="live-media">Video MP4 H.264, hasta 100 MB</label><input id="live-media" type="file" accept="video/mp4" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);}}/>
 {busy&&!asset&&<p role="status">Verificando el video…</p>}{asset&&<p role="status">Archivo privado verificado: {Math.ceil(asset.info.durationMs/1000)} s · {asset.info.width} × {asset.info.height}</p>}
 <h3>Destinos autorizados</h3>{accounts.length===0&&<p>Conecta una cuenta válida para continuar.</p>}
 {accounts.map(a=><div className="file-card" key={a.provider}><div><label><input type="checkbox" checked={selected.includes(a.provider)} onChange={e=>{setConfirmed(false);setSelected(old=>e.target.checked?[...old,a.provider]:old.filter(p=>p!==a.provider));}}/> {PLATFORM_INFO[a.provider].name} · {a.account}</label>
 {selected.includes(a.provider)&&a.provider!=='tiktok'&&<><label>Descripción de {PLATFORM_INFO[a.provider].name}<textarea aria-label={'Descripción '+a.provider} maxLength={PLATFORM_INFO[a.provider].cap} value={choices[a.provider]?.caption??''} onChange={e=>change(a.provider,{caption:e.target.value})}/></label>{a.provider==='youtube'&&<label>Visibilidad en YouTube<select aria-label="Visibilidad YouTube" value={choices.youtube?.privacy??''} onChange={e=>change('youtube',{privacy:e.target.value as Choice['privacy']})}><option value="">Elige visibilidad…</option><option value="private">Privado</option><option value="unlisted">Oculto (con enlace)</option><option value="public">Público</option></select></label>}{a.provider==='bilibili'&&<small>La primera línea (máx. 80 caracteres) se usa como título y los #hashtags como etiquetas. Bilibili revisa el video antes de publicarlo.</small>}{a.provider!=='threads'&&a.provider!=='youtube'&&a.provider!=='bilibili'&&<label><input type="checkbox" checked={choices[a.provider]?.ai??false} onChange={e=>change(a.provider,{ai:e.target.checked})}/> Contenido generado con IA (declarar si corresponde)</label>}</>}
 {selected.includes(a.provider)&&a.provider==='tiktok'&&<small>Completa el texto, la privacidad y las declaraciones correspondientes directamente en TikTok.</small>}</div></div>)}
 <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Revisé este video, las cuentas y descripciones. Autorizo el envío a los destinos seleccionados y, si incluye Instagram o Threads, el acceso temporal de Meta al archivo.</label>
 <button className="primary-button full" type="button" disabled={!asset||!selected.length||!confirmed||busy||pending} onClick={()=>void submit()}>Enviar a destinos seleccionados</button></fieldset>
 {pendingRequest.current&&pending&&<button className="secondary-button" disabled={busy} onClick={()=>void submit()}>Reintentar la misma solicitud</button>}
 <h3>Entregas reales</h3><button className="secondary-button" disabled={busy} onClick={()=>void refresh()}>Actualizar entregas</button>
 {!history.length&&<p>No hay entregas aún.</p>}{history.map(batch=><div className="file-card" key={batch.id}><div><strong>Envío {batch.id.slice(0,8)}</strong><small>{new Date(batch.consentedAt).toLocaleString('es')}</small>{batch.jobs.map(j=><p key={j.id}>{PLATFORM_INFO[j.platform].name}: {j.outcome?outcomes[j.outcome]:progress[j.stage]}{j.error?' · '+j.error:''}</p>)}</div></div>)}
 </section>;
}
