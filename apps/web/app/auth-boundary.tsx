'use client';
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {decodeIdentity,viewHeaders,type Identity} from '../lib/auth-contract';
import {Icon} from './icons';
type State={kind:'checking'|'off'|'signedout'|'error'}|{kind:'signedin';identity:Identity};
export function AuthBoundary({render}:{render:(identity:Identity|undefined,onLogout:()=>Promise<void>,onSessionChanged:()=>void,realConnections:boolean)=>ReactNode}){
 const [state,setState]=useState<State>({kind:'checking'}),[register,setRegister]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [realConnections,setRealConnections]=useState(false);
 const [email,setEmail]=useState(''),[password,setPassword]=useState('');
 const generation=useRef(0),working=useRef(false),authSeen=useRef(false);
 async function refresh(){
  const version=++generation.current;
  try{const response=await fetch('/api/demo/auth/session',{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error('Unavailable');const data=await response.json();if(version!==generation.current)return;
   if(data.mode==='off'){if(authSeen.current)throw new Error('Authentication unavailable');setState({kind:'off'});}else if(data.mode==='local'){authSeen.current=true;setRealConnections(data.realConnections===true);setState(data.identity===null?{kind:'signedout'}:{kind:'signedin',identity:decodeIdentity(data.identity)});}else throw new Error('Invalid mode');
  }catch{if(version===generation.current)setState({kind:'error'});}
 }
 useEffect(()=>{
  void refresh();const focus=()=>{if(!working.current)void refresh();};const sync=(e:StorageEvent)=>{if(e.key==='socialpublish.auth.changed'&&!working.current)void refresh();};
  window.addEventListener('focus',focus);window.addEventListener('storage',sync);
  return()=>{generation.current++;window.removeEventListener('focus',focus);window.removeEventListener('storage',sync);};
 },[]);
 function notify(){try{localStorage.setItem('socialpublish.auth.changed',crypto.randomUUID());}catch{}}
 async function submit(event:FormEvent){
  event.preventDefault();if(working.current)return;working.current=true;setBusy(true);setError('');generation.current++;
  try{
   const r=await fetch('/api/demo/auth/'+(register?'register':'login'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password}),cache:'no-store',signal:AbortSignal.timeout(12000)});
   const data=await r.json();
   if(!r.ok){setError(r.status===429?'Demasiados intentos. Espera un minuto.':r.status===409?'No pudimos crear esa cuenta. Prueba iniciar sesión.':r.status===400||r.status===401?'Revisa el correo y la contraseña (mínimo 15 caracteres, máximo 128 bytes).':'El servicio de acceso no está disponible.');return;}
   decodeIdentity(data.identity);setPassword('');notify();await refresh();
  }catch{setError('No se pudo confirmar el acceso. Comprueba el estado de la sesión antes de reintentar.');await refresh();}
  finally{setBusy(false);working.current=false;}
 }
 async function logout(){
  if(state.kind!=='signedin'||working.current)return;working.current=true;setError('');generation.current++;
  try{const r=await fetch('/api/demo/auth/logout',{method:'POST',headers:{...viewHeaders(state.identity.workspaceId),'Content-Type':'application/json'},body:'{}',cache:'no-store',signal:AbortSignal.timeout(12000)});
   if(r.status===401||r.status===409){await refresh();return;}
   if(!r.ok)throw new Error('Logout failed');setPassword('');setEmail('');notify();await refresh();
  }catch{setError('No se confirmó el cierre de sesión. Comprueba la conexión e intenta cerrar sesión otra vez.');}
  finally{working.current=false;}
 }
 const changed=()=>{setError('La sesión cambió o venció. Vuelve a identificarte antes de continuar.');void refresh();};
 if(state.kind==='off')return render(undefined,logout,changed,false);
 if(state.kind==='signedin')return <>{error&&<div className="auth-session-warning" role="alert">{error}<button className="secondary-button" onClick={()=>setError('')}>Cerrar aviso</button></div>}{render(state.identity,logout,changed,realConnections)}</>;
 if(state.kind==='checking')return <main className="guide-loader" aria-label="Comprobando sesión"><strong>SocialPublish.</strong></main>;
 return <main className="auth-screen"><section className="auth-panel">
  <div className="auth-brand"><span className="brand-mark">S</span><strong>SocialPublish.</strong></div>
  <div className="eyebrow"><span className="eyebrow-line"/> TU ESTUDIO PRIVADO</div>
  <h1>{state.kind==='error'?'Conexión no disponible':register?'Crea tu espacio de trabajo':'Bienvenido de nuevo'}<span>.</span></h1>
  <p>Organiza tus videos para Instagram, Facebook y TikTok desde un solo lugar. {realConnections?'Acceso privado para probar las autorizaciones oficiales. La publicación externa aún no está habilitada.':'Esta versión simula resultados sin publicar en redes.'}</p>
  {state.kind==='error'?<button className="primary-button full" onClick={()=>void refresh()}>Comprobar sesión</button>:<form onSubmit={submit}>
   <label htmlFor="auth-email">Correo electrónico</label><input id="auth-email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/>
   <label htmlFor="auth-password">Contraseña</label><input id="auth-password" type="password" autoComplete={register?'new-password':'current-password'} required minLength={15} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/>
   {register&&<small>Como mínimo 15 caracteres y máximo 128 bytes. No uses una contraseña real de otra cuenta.</small>}
   <button className="primary-button full" disabled={busy}>{busy?'Comprobando…':register?'Crear cuenta':'Iniciar sesión'} <Icon name="arrow"/></button>
   {!realConnections&&<button className="text-button" type="button" disabled={busy} onClick={()=>{setRegister(old=>!old);setPassword('');setError('');}}>{register?'Ya tengo una cuenta':'Crear una cuenta de demo'}</button>}
  </form>}
  {error&&<div role="alert" className="error-box">{error}</div>}
  <div className="inline-info"><Icon name="shield"/> {realConnections?'Prueba privada HTTPS. No se publican videos.':'Demo local. Sin OAuth real ni verificación de correo.'}</div>
 </section></main>;
}
