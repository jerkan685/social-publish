'use client';
import {useEffect,useRef,useState} from 'react';
import {mediaList,type PrivateMedia} from '../lib/private-media';
import {viewHeaders} from '../lib/auth-contract';
import {Icon} from './icons';
export function PrivateMediaLibrary({workspaceId,onSessionChanged}:{workspaceId:string;onSessionChanged:()=>void}){
 const [items,setItems]=useState<PrivateMedia[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[remove,setRemove]=useState<string|null>(null);
 const generation=useRef(0),busy=useRef(false);
 async function load(){
  const current=++generation.current;setLoading(true);setError('');
  try{const r=await fetch('/api/demo/media',{headers:viewHeaders(workspaceId),cache:'no-store',signal:AbortSignal.timeout(12000)});const raw=await r.json();if(current!==generation.current)return;if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}if(!r.ok)throw new Error('Unavailable');setItems(mediaList(raw));}
  catch{if(current===generation.current)setError('No se pudo consultar la biblioteca privada.');}
  finally{if(current===generation.current)setLoading(false);}
 }
 useEffect(()=>{void load();return()=>{generation.current++;};},[]);
 async function deleteVideo(id:string){
  if(busy.current)return;busy.current=true;setLoading(true);setError('');
  try{const r=await fetch('/api/demo/media/'+id,{method:'DELETE',headers:viewHeaders(workspaceId),signal:AbortSignal.timeout(12000)});const raw=await r.json();if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}if(raw?.error?.code==='QUEUE_ASSET_BUSY'){setError('Este video tiene trabajos pendientes. Espera a que terminen.');return;}if(!r.ok)throw new Error('Unavailable');setRemove(null);await load();}
  catch{setError('No se pudo confirmar la eliminación. Actualiza la biblioteca.');}
  finally{busy.current=false;setLoading(false);}
 }
 return <section className="card history-card"><div className="card-title"><div><span className="section-number">ARCHIVOS PRIVADOS</span><h2>Biblioteca de videos</h2><p>Archivos verificados en el servidor local. Caducan a las 24 horas; no se envían a las redes.</p></div><button className="secondary-button" disabled={loading} onClick={()=>void load()}>Actualizar videos</button></div>
 {error&&<div className="error-box" role="alert">{error}</div>}
 {loading&&<p role="status">Consultando videos…</p>}
 {!loading&&!items.length&&!error&&<p>Aún no hay videos en tu espacio privado.</p>}
 {items.map(item=><div className="file-card" key={item.id}><span className="file-icon"><Icon name="film"/></span><div><strong>Video {item.id.slice(0,8)}</strong><span>{item.bytes<1024*1024?Math.max(1,Math.round(item.bytes/1024))+' KB':(item.bytes/1024/1024).toFixed(2)+' MB'} · {item.info.width} × {item.info.height} · {Math.ceil(item.info.durationMs/1000)} s · {item.info.codec}</span><small>Caduca: {new Date(item.expiresAt).toLocaleString('es')}</small></div>{remove===item.id?<div className="media-remove"><span>¿Eliminar archivo privado?</span><button className="secondary-button" disabled={loading} onClick={()=>setRemove(null)}>Cancelar</button><button className="danger-button" disabled={loading} onClick={()=>void deleteVideo(item.id)}>Eliminar video</button></div>:<button className="text-button danger-text" disabled={loading} onClick={()=>setRemove(item.id)}>Eliminar</button>}</div>)}
 </section>;
}
