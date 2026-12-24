'use client';
import {useEffect,useRef,useState} from 'react';
import {viewHeaders} from '../lib/auth-contract';
import {decodeHistory,type DemoHistoryItem} from '../lib/connected-contract';
import {PLATFORM_INFO} from '../lib/demo';
import {Icon} from './icons';

export function ServerHistory({onCompose,workspaceId,onSessionChanged}:{onCompose:()=>void;workspaceId?:string;onSessionChanged?:()=>void}){
 const [items,setItems]=useState<DemoHistoryItem[]>([]),[cursor,setCursor]=useState<string|null>(null);
 const [error,setError]=useState(false),[loading,setLoading]=useState(true),[expanded,setExpanded]=useState<string|null>(null);
 const generation=useRef(0),controller=useRef<AbortController|null>(null);
 async function load(next:string|null){
  controller.current?.abort();const active=new AbortController();controller.current=active;const version=++generation.current;
  setLoading(true);setError(false);
  try{
   const params=new URLSearchParams({limit:'20'});if(next)params.set('cursor',next);
   const response=await fetch('/api/demo/publications?'+params,{cache:'no-store',signal:active.signal,headers:viewHeaders(workspaceId)});
   if(workspaceId&&(response.status===401||response.status===409)){setItems([]);onSessionChanged?.();return;}
   if(!response.ok)throw new Error('History unavailable');
   const page=decodeHistory(await response.json());
   if(version!==generation.current)return;
   if(next&&next===page.nextCursor)throw new Error('Repeated cursor');
   setItems(old=>next?[...old,...page.items.filter(item=>!old.some(existing=>existing.publication.id===item.publication.id))]:page.items);
   setCursor(page.nextCursor);
  }catch{if(version===generation.current&&!active.signal.aborted)setError(true);}
  finally{if(version===generation.current)setLoading(false);}
 }
 useEffect(()=>{void load(null);return()=>{generation.current++;controller.current?.abort();};},[]);
 return <section className="card history-card" aria-label="Historial conectado">
  <div className="card-title"><div><span className="section-number">ACTIVIDAD DEL SERVIDOR</span><h2>Publicaciones guardadas</h2><p>Resultados simulados almacenados en el backend. No son publicaciones reales.</p></div><button className="secondary-button" disabled={loading} onClick={()=>void load(null)}><Icon name="refresh"/> Actualizar</button></div>
  {error&&<div className="error-box" role="alert"><Icon name="alert"/>No se pudo consultar el historial del servidor. Los datos mostrados pueden estar desactualizados.</div>}
  {loading&&<p role="status">Consultando historial…</p>}
  {!loading&&!error&&!items.length&&<div className="empty-state"><Icon name="history"/><h3>Tu historial del servidor empieza aquí</h3><button className="primary-button" onClick={onCompose}>Nueva publicación</button></div>}
  <div className="history-list">{items.map(({createdAt,publication})=><article className="batch" key={publication.id}>
   <button className="batch-header" aria-expanded={expanded===publication.id} onClick={()=>setExpanded(old=>old===publication.id?null:publication.id)}>
    <span className="batch-icon"><Icon name="film"/></span><span className="batch-name"><strong>Simulación {publication.id.slice(0,8)}</strong><small>{new Date(createdAt).toLocaleString('es',{dateStyle:'medium',timeStyle:'short'})} · servidor</small></span>
    <span className="batch-platforms">{publication.deliveries.map(d=><span key={d.id} className={`platform-icon ${d.platform}`}><Icon name={d.platform}/></span>)}</span>
    <span className="status-pill success"><span/>{publication.status==='completed_with_drafts'?'Listo con borrador':'Completado'}</span><Icon name="chevron" className={expanded===publication.id?'rotate':''}/>
   </button>
   {expanded===publication.id&&<div className="batch-detail"><p className="server-publication-id">ID de simulación: {publication.id}</p>{publication.deliveries.map(d=><div className="target-detail" key={d.id}><span className={`platform-icon ${d.platform}`}><Icon name={d.platform}/></span><div><strong>{PLATFORM_INFO[d.platform].name}</strong><small>{d.status==='draft_ready'?'Borrador simulado; no publicado':'Confirmación simulada'}</small></div><span className="status-pill success"><span/>{d.status==='draft_ready'?'Borrador listo (demo)':'Publicado (demo)'}</span></div>)}</div>}
  </article>)}</div>
  {cursor&&<button className="secondary-button" disabled={loading} onClick={()=>void load(cursor)}>Cargar más</button>}
 </section>;
}
