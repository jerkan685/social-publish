'use client';
import {useEffect,useRef,useState} from 'react';
import {decodeQueuePage,decodeQueueEvents,type QueueView,type QueueStatus,type QueueEvent} from '../lib/queue-contract';
import {viewHeaders} from '../lib/auth-contract';
import {PLATFORM_INFO} from '../lib/demo';
import {Icon} from './icons';
const labels:Record<QueueStatus,{text:string;className:string}>={queued:{text:'En cola (demo)',className:'pending'},processing:{text:'Procesando (demo)',className:'pending'},retry_wait:{text:'Reintento programado',className:'warning'},published:{text:'Publicado (demo)',className:'success'},draft_ready:{text:'Borrador listo (demo)',className:'success'},uncertain:{text:'Resultado incierto',className:'warning'},failed:{text:'Fallido (demo)',className:'danger'}};
const summary={in_progress:'En progreso',published_all:'Completado',completed_with_drafts:'Listo con borrador',partial:'Resultado parcial',attention_required:'Requiere conciliación',failed:'Fallido'};
export function QueueHistory({workspaceId,onSessionChanged,onCompose}:{workspaceId:string;onSessionChanged:()=>void;onCompose:()=>void}){
 const [events,setEvents]=useState<{id:string;rows:QueueEvent[]}|null>(null);const [eventError,setEventError]=useState('');
 const [items,setItems]=useState<QueueView[]>([]),[cursor,setCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[expanded,setExpanded]=useState<string|null>(null),[paged,setPaged]=useState(false);
 const generation=useRef(0),running=useRef(false),mounted=useRef(false);
 async function load(next:string|null,quiet=false){
  if(running.current)return;running.current=true;const version=++generation.current;if(!quiet)setLoading(true);setError('');
  try{const params=new URLSearchParams({limit:'20'});if(next)params.set('cursor',next);const r=await fetch('/api/demo/queue/publications?'+params,{headers:viewHeaders(workspaceId),cache:'no-store',signal:AbortSignal.timeout(12000)});const raw=await r.json();if(version!==generation.current)return;
   if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}if(!r.ok)throw new Error('Unavailable');const page=decodeQueuePage(raw);if(next&&next===page.nextCursor)throw new Error('Repeated cursor');
   setItems(old=>next?[...old,...page.items.filter(v=>!old.some(b=>b.id===v.id))]:page.items);setCursor(page.nextCursor);setPaged(!!next);
  }catch{if(version===generation.current)setError('No se pudo consultar la cola. Los resultados pueden estar desactualizados.');}
  finally{running.current=false;if(version===generation.current)setLoading(false);}
 }
 useEffect(()=>{mounted.current=true;void load(null);return()=>{mounted.current=false;generation.current++;running.current=false;};},[]);
 const active=items.some(v=>v.status==='in_progress');
 useEffect(()=>{if(!active||paged)return;const timer=setInterval(()=>void load(null,true),1500);return()=>clearInterval(timer);},[active,paged]);
 async function trace(id:string){setEvents(null);setEventError('');try{const r=await fetch('/api/demo/queue/publications/'+id+'/events',{headers:viewHeaders(workspaceId),cache:'no-store',signal:AbortSignal.timeout(10000)});const raw=await r.json();if(!mounted.current)return;if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}if(!r.ok)throw new Error('Unavailable');setEvents({id,rows:decodeQueueEvents(raw)});}catch{if(mounted.current)setEventError('No se pudo consultar la trazabilidad.');}}
 async function retry(id:string,platform:string){
  if(running.current)return;running.current=true;setLoading(true);setError('');
  try{const r=await fetch('/api/demo/queue/publications/'+id+'/targets/'+platform+'/retry',{method:'POST',headers:{...viewHeaders(workspaceId),'Content-Type':'application/json'},body:'{}',cache:'no-store',signal:AbortSignal.timeout(12000)});const raw=await r.json();if(!mounted.current)return;if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}if(!r.ok)throw new Error('Retry unavailable');}
  catch{if(mounted.current)setError('El destino cambió o no admite reintento seguro. Actualiza el historial.');}
  finally{running.current=false;if(mounted.current){setLoading(false);void load(null);}}
 }
 return <section className="card history-card"><div className="card-title"><div><span className="section-number">COLA PERSISTENTE</span><h2>Publicaciones en cola</h2><p>Trabajos simulados independientes. La confirmación real de la red todavía no está habilitada.</p></div><button className="secondary-button" disabled={loading} onClick={()=>void load(null)}>Actualizar</button></div>
 {error&&<div className="error-box" role="alert">{error}</div>}
 {loading&&<p role="status">Consultando cola…</p>}
 {!loading&&!items.length&&!error&&<div className="empty-state"><h3>Tu cola empieza aquí</h3><button className="primary-button" onClick={onCompose}>Nueva publicación</button></div>}
 {paged&&<p className="hint-line">Actualiza para consultar los estados recientes.</p>}
 <div className="history-list">{items.map(batch=><article className="batch" key={batch.id}><button className="batch-header" aria-expanded={expanded===batch.id} onClick={()=>setExpanded(old=>old===batch.id?null:batch.id)}><span className="batch-icon"><Icon name="film"/></span><span className="batch-name"><strong>Cola {batch.id.slice(0,8)}</strong><small>{new Date(batch.createdAt).toLocaleString('es')} · simulación</small></span><span className={`status-pill ${batch.status==='in_progress'?'pending':batch.status==='published_all'||batch.status==='completed_with_drafts'?'success':'warning'}`}><span/>{summary[batch.status]}</span><Icon name="chevron" className={expanded===batch.id?'rotate':''}/></button>
 {expanded===batch.id&&<div className="batch-detail">{batch.deliveries.map(d=><div className="target-detail" key={d.id}><span className={`platform-icon ${d.platform}`}><Icon name={d.platform}/></span><div><strong>{PLATFORM_INFO[d.platform].name}</strong><small>Intentos: {d.attempts}/3{d.nextAttemptAt?' · '+new Date(d.nextAttemptAt).toLocaleTimeString('es'):''}</small>{d.status==='uncertain'&&<small>No reintentar: requeriría confirmar el resultado con la plataforma.</small>}{d.status==='failed'&&<small>{d.errorCode==='MEDIA_UNAVAILABLE'?'Video privado no disponible.':d.errorCode==='CONSENT_EXPIRED'?'Consentimiento vencido.':'Se agotaron los intentos permitidos.'}</small>}</div><span className={`status-pill ${labels[d.status].className}`}><span/>{labels[d.status].text}</span>{d.status==='retry_wait'&&<button className="secondary-button retry-button" disabled={loading} onClick={()=>void retry(batch.id,d.platform)}>Reintentar ahora {PLATFORM_INFO[d.platform].name}</button>}</div>)}<button className="secondary-button" onClick={()=>void trace(batch.id)}>Ver trazabilidad</button>{eventError&&<p role="alert">{eventError}</p>}{events?.id===batch.id&&<ul className="queue-events">{events.rows.map((event,i)=><li key={i}>{new Date(event.createdAt).toLocaleTimeString('es')} · {PLATFORM_INFO[event.platform].name} · {({enqueued:'Encolado',claimed:'Tomado por worker',retry_requested:'Reintento solicitado',retry_wait:'Reintento programado',published:'Publicado (demo)',draft_ready:'Borrador (demo)',failed:'Fallido',uncertain:'Incierto',lease_expired:'Lease vencido'})[event.kind]} · intento {event.attempt}</li>)}</ul>}</div>}</article>)}</div>
 {cursor&&<button className="secondary-button" disabled={loading} onClick={()=>void load(cursor)}>Cargar más</button>}
 </section>;
}
