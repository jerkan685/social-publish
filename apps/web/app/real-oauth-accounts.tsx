'use client';
import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {LiveComposer} from './live-composer';
import {PLATFORMS,PLATFORM_INFO,type Platform} from '../lib/demo';
import {decodeLiveConfig,decodeRealStatus,type RealStatus} from '../lib/real-oauth-contract';
const label:Record<RealStatus['state'],string>={disconnected:'Sin conectar',authorizing:'Autorización en curso',selection_required:'Elige una página',selecting:'Verificando página',active:'Conectada',refreshing:'Renovando permisos',revoking:'Revocando',uncertain:'Requiere revisión',reconnect_required:'Requiere reconexión'};
export function RealOAuthAccounts({workspaceId,onSessionChanged}:{workspaceId:string;onSessionChanged:()=>void}){
 const [providers,setProviders]=useState<Platform[]>([]),[states,setStates]=useState<Partial<Record<Platform,RealStatus>>>({}),[loading,setLoading]=useState(true),[error,setError]=useState(false),[publish,setPublish]=useState(false),generation=useRef(0);
 async function reload(){
  const run=++generation.current;setLoading(true);setError(false);
  try{
   const res=await fetch('/oauth/config',{cache:'no-store',signal:AbortSignal.timeout(8000)});
   if(!res.ok)throw new Error('Configuration unavailable');const configuration=decodeLiveConfig(await res.json()),active=configuration.providers;
   const values=await Promise.allSettled(active.map(async p=>{const r=await fetch('/oauth/'+p+'/status',{cache:'no-store',signal:AbortSignal.timeout(10000)});if(r.status===401){if(run===generation.current)onSessionChanged();throw new Error('Session ended');}if(!r.ok)throw new Error('Status unavailable');return [p,decodeRealStatus(await r.json(),p)] as const;}));
   if(run!==generation.current)return;setProviders(active);setPublish(configuration.publicationEnabled);setStates(Object.fromEntries(values.filter(v=>v.status==='fulfilled').map(v=>v.value)));setError(values.some(v=>v.status==='rejected'));
  }catch{if(run===generation.current){setProviders([]);setPublish(false);setStates({});setError(true);}}finally{if(run===generation.current)setLoading(false);}
 }
 useEffect(()=>{void reload();const focus=()=>void reload();window.addEventListener('focus',focus);return()=>{generation.current++;window.removeEventListener('focus',focus);};},[]);
 return <><section className="card accounts-intro"><div className="sandbox-icon"><Icon name="shield"/></div><div><h2>Conecta tus redes</h2><p>Autorizaciones oficiales e independientes por plataforma. Nunca compartas tus contraseñas con SocialPublish. {publish?'Una vez conectadas, puedes revisar y enviar un video. TikTok se entrega como borrador.':'Esta prueba todavía no publica videos.'}</p></div></section>
 {loading&&<p role="status">Consultando conexiones…</p>}
 {error&&<div role="alert" className="error-box">No pudimos comprobar todas las conexiones. <button className="secondary-button" onClick={()=>void reload()}>Actualizar conexiones</button></div>}
 <div className="account-grid">{PLATFORMS.map(p=>{const enabled=providers.includes(p),status=states[p],connected=status?.state==='active';return <section key={p} className="card account-card"><span className={'platform-icon '+p}><Icon name={p}/></span><h2>{PLATFORM_INFO[p].name}</h2><span className="account-format">{p==='tiktok'?'Solo borradores':p==='threads'||p==='bilibili'?'Video':p==='youtube'?'Shorts':'Reels'}</span><p>{p==='facebook'?'Selecciona una página administrada.':p==='instagram'?'Autoriza una cuenta profesional.':p==='threads'?'Autoriza una cuenta personal o de creador en Threads.':p==='youtube'?'Autoriza tu canal personal o de marca mediante Google OAuth.':p==='bilibili'?'Requiere app aprobada en Bilibili Open Platform (openhome.bilibili.com).':'La publicación directa pública requiere aprobación adicional.'}</p><span className={'status-pill '+(connected?'success':'warning')}><span/>{loading?'Consultando…':!enabled?'Sin configurar':status?label[status.state]:'No comprobada'}</span>
 {status?.account&&<p className="oauth-scopes">{status.account.displayName??status.account.id}</p>}
 {enabled&&status?<a className="secondary-button full" href={'/oauth/'+p+'/connect'}><Icon name="link"/>{status.state==='selection_required'?'Elegir página':connected?'Administrar conexión':'Conectar '+PLATFORM_INFO[p].name}</a>:<button className="secondary-button full" disabled>Conexión no disponible</button>}
 </section>;})}</div>{publish&&<LiveComposer workspaceId={workspaceId} onSessionChanged={onSessionChanged}/>}</>;
}
