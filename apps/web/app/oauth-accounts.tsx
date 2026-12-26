'use client';
import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {PLATFORMS,PLATFORM_INFO,type Platform} from '../lib/demo';
import {viewHeaders} from '../lib/auth-contract';
import {decodeConnections,decodeFlow,decodeOutcome,type SandboxConnection,type SandboxFlow} from '../lib/oauth-contract';
export function OAuthAccounts({workspaceId,onSessionChanged}:{workspaceId?:string;onSessionChanged:()=>void}){
 const [mode,setMode]=useState<'checking'|'off'|'sandbox'|'unavailable'>(workspaceId?'checking':'off'),[connections,setConnections]=useState<SandboxConnection[]>([]);
 const [flow,setFlow]=useState<SandboxFlow|null>(null),[granted,setGranted]=useState<string[]>([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const running=useRef(false),generation=useRef(0),mounted=useRef(false);
 async function reload(){
  if(!workspaceId)return;const version=++generation.current;
  try{const r=await fetch('/api/demo/oauth/connections',{headers:viewHeaders(workspaceId),cache:'no-store',signal:AbortSignal.timeout(12000)});const raw=await r.json();if(version!==generation.current)return;
   if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){onSessionChanged();return;}
   if(!r.ok)throw new Error('Unavailable');
   if(raw.mode==='off'){setMode('off');setConnections([]);return;}
   if(raw.mode!=='sandbox')throw new Error('Unavailable');setConnections(decodeConnections(raw));setMode('sandbox');
  }catch{if(version===generation.current){setMode('unavailable');setConnections([]);}}
 }
 useEffect(()=>{mounted.current=true;void reload();return()=>{mounted.current=false;generation.current++;};},[]);
 async function action(platform:Platform,operation:'begin'|'finish'|'disconnect',body:unknown={}){
  if(!workspaceId||running.current)return;running.current=true;setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/demo/oauth/'+platform+'/'+operation,{method:'POST',headers:{...viewHeaders(workspaceId),'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(12000)});const raw=await r.json();
   if(!mounted.current)return;
   if(r.status===401||raw?.error?.code==='SESSION_CHANGED'){setFlow(null);onSessionChanged();return;}
   if(!r.ok){if(raw?.error?.code==='OAUTH_STATE_INVALID'){setFlow(null);setError('La autorización venció, fue reemplazada o ya se usó. Inicia una nueva conexión.');await reload();return;}throw new Error('Unavailable');}
   if(operation==='begin'){const next=decodeFlow(raw,platform);setFlow(next);setGranted([...next.requiredScopes]);}
   else {const result=decodeOutcome(raw,platform,operation);setFlow(null);setNotice(result.outcome==='connected_simulated'?'Conexión de prueba guardada. No se ha vinculado una cuenta real.':result.outcome==='disconnected'?'Conexión de prueba eliminada de este espacio.':result.outcome==='denied'?'Autorización de prueba cancelada.':'Faltan permisos necesarios. No se creó una nueva conexión.');await reload();}
  }catch{if(mounted.current){setFlow(null);setError('No se pudo confirmar la operación. Comprueba el estado antes de volver a intentarlo.');await reload();}}
  finally{running.current=false;if(mounted.current)setBusy(false);}
 }
 const close=()=>{if(flow)void action(flow.platform,'finish',{state:flow.state,decision:'deny',grantedScopes:[]});};
 const modalRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{if(flow)modalRef.current?.focus();},[flow]);
 return <>
  <section className="card accounts-intro"><div className="sandbox-icon"><Icon name="shield"/></div><div><h2>{mode==='sandbox'?'Conexiones OAuth de prueba':'Conexiones de demostración'}</h2><p>{mode==='sandbox'?'Prueba la autorización separada por red y sus permisos. No se solicitan credenciales reales ni se contacta a las plataformas.':'No hay cuentas reales vinculadas. El flujo OAuth real requiere configuración, validación de permisos y aprobación del proveedor.'}</p></div><span className="demo-tag"><span/> MODO DEMO</span></section>
  {mode==='checking'&&<p role="status">Consultando conexiones…</p>}
  {mode==='unavailable'&&<div role="alert" className="error-box">No pudimos consultar las conexiones del servidor. <button className="secondary-button" onClick={()=>void reload()}>Actualizar conexiones</button></div>}
  {notice&&<div role="status" className="notice"><Icon name="check"/>{notice}</div>}
  {error&&<div role="alert" className="error-box"><Icon name="alert"/>{error}</div>}
  <div className="account-grid">{PLATFORMS.map(platform=>{
   const connection=connections.find(c=>c.platform===platform),connected=connection?.status==='connected_simulated';
   return <section key={platform} className="card account-card">
    <span className={`platform-icon ${platform}`}><Icon name={platform}/></span><h2>{PLATFORM_INFO[platform].name}</h2>
    <span className="account-format">{platform==='tiktok'?'Borradores y Direct Post autorizado':platform==='threads'?'Video (cuenta personal o creador)':platform==='youtube'?'Shorts (canal personal o de marca)':platform==='bilibili'?'Video (Bilibili Open Platform)':'Reels'}</span>
    <p>{platform==='tiktok'?'La publicación directa pública requiere elegibilidad y revisión de TikTok.':platform==='threads'?'Autorización independiente con Threads API para cuentas personales o de creador.':platform==='youtube'?'Autorización oficial con Google OAuth 2.0 + PKCE para subir Shorts a tu canal.':platform==='bilibili'?'Autorización oficial con Bilibili Open Platform (openhome.bilibili.com) con firma HMAC-SHA256.':'La conexión real requiere OAuth oficial de Meta y cuenta compatible.'}</p>
    <span className={`status-pill ${connected?'success':'warning'}`}><span/>{connected?'Conectada (simulación)':connection?.status==='reconnect_required'?'Requiere reconexión':'Sin conectar'}</span>
    {connected&&<p className="oauth-scopes">{connection.grantedScopes.length} permisos de prueba · {new Date(connection.linkedAt!).toLocaleDateString('es')}</p>}
    {mode==='sandbox'?<><button className="secondary-button full" disabled={busy||!!flow} onClick={()=>void action(platform,'begin')}><Icon name="link"/>{connected?'Reautorizar':'Simular conexión'} {PLATFORM_INFO[platform].name}</button>
     {connected&&<button className="text-button danger-text" disabled={busy||!!flow} onClick={()=>void action(platform,'disconnect')}>Desconectar {PLATFORM_INFO[platform].name} (demo)</button>}</>:<button className="secondary-button full" disabled><Icon name="link"/> Pendiente de integración</button>}
   </section>;
  })}</div>
  {flow&&<div className="modal-backdrop"><div role="dialog" aria-modal="true" aria-labelledby="oauth-title" className="review-modal" tabIndex={-1} ref={modalRef} onKeyDown={e=>{if(e.key==='Escape'&&!busy){e.preventDefault();close();}if(e.key==='Tab'&&modalRef.current){const items=[...modalRef.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled])')];if(items.length&&e.shiftKey&&(document.activeElement===items[0]||document.activeElement===modalRef.current)){e.preventDefault();items.at(-1)?.focus();}else if(items.length&&!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0].focus();}}}}>
   <div className="modal-header"><span className={`platform-icon ${flow.platform}`}><Icon name={flow.platform}/></span><button className="icon-button" disabled={busy} onClick={close} aria-label="Cancelar autorización"><Icon name="close"/></button></div>
   <h2 id="oauth-title">Autorizar {PLATFORM_INFO[flow.platform].name} (demo)</h2><p>Esta pantalla no pertenece a la red social. Elige qué permisos de prueba quieres conceder; no introduzcas usuario ni contraseña de la plataforma.</p>
   <div className="oauth-permissions">{flow.requiredScopes.map(scope=><label key={scope}><input type="checkbox" checked={granted.includes(scope)} disabled={busy} onChange={e=>setGranted(old=>e.target.checked?[...old,scope]:old.filter(s=>s!==scope))}/><code>{scope}</code></label>)}</div>
   <div className="inline-info review-info"><Icon name="shield"/> Estado de autorización temporal, vinculado a esta sesión y a esta red. Caduca en 5 minutos.</div>
   <div className="modal-actions"><button className="secondary-button" disabled={busy} onClick={close}>Denegar</button><button className="primary-button" disabled={busy} onClick={()=>void action(flow.platform,'finish',{state:flow.state,decision:'approve',grantedScopes:granted})}>Autorizar prueba</button></div>
  </div></div>}
 </>;
}
