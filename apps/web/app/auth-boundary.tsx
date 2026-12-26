'use client';
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {decodeIdentity,decodeAccountLink,viewHeaders,type Identity} from '../lib/auth-contract';
import {Icon} from './icons';
type Recovery='verify-request'|'password-request'|'verify-token'|'reset-token';
type State={kind:'checking'|'off'|'signedout'|'error'}|{kind:'signedin';identity:Identity};
export function AuthBoundary({render}:{render:(identity:Identity|undefined,onLogout:()=>Promise<void>,onSessionChanged:()=>void,realConnections:boolean)=>ReactNode}){
 const [state,setState]=useState<State>({kind:'checking'}),[register,setRegister]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [realConnections,setRealConnections]=useState(false),[accountSecurity,setAccountSecurity]=useState(false),[recovery,setRecovery]=useState<Recovery|null>(null),[notice,setNotice]=useState('');
 const actionToken=useRef<string|null>(null);
 const [email,setEmail]=useState(''),[password,setPassword]=useState('');
 const generation=useRef(0),working=useRef(false),authSeen=useRef(false);
 async function refresh(){
  const version=++generation.current;
  try{const response=await fetch('/api/demo/auth/session',{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error('Unavailable');const data=await response.json();if(version!==generation.current)return;
   if(data.mode==='off'){if(authSeen.current)throw new Error('Authentication unavailable');setState({kind:'off'});}else if(data.mode==='local'){authSeen.current=true;setRealConnections(data.realConnections===true);setAccountSecurity(data.accountSecurity===true);setState(data.identity===null?{kind:'signedout'}:{kind:'signedin',identity:decodeIdentity(data.identity)});}else throw new Error('Invalid mode');
  }catch{if(version===generation.current)setState({kind:'error'});}
 }
 useEffect(()=>{
  // Fragment is intentionally not sent to the server or stored in browser
  // storage. Remove it from the address bar before any network operation.
  const readLink=()=>{
   const fragment=window.location.hash;
   if(!fragment.startsWith('#account='))return;
   const link=decodeAccountLink(fragment);window.history.replaceState(null,'',window.location.pathname+window.location.search);
   setPassword('');setError('');setNotice('');setRegister(false);actionToken.current=link?.token??null;
   if(link)setRecovery(link.purpose==='verify'?'verify-token':'reset-token');
   else {setRecovery(null);setError('Ese enlace no es válido. Solicita uno nuevo.');}
  };
  readLink();window.addEventListener('hashchange',readLink);
  void refresh();const focus=()=>{if(!working.current)void refresh();};const sync=(e:StorageEvent)=>{if(e.key==='socialpublish.auth.changed'&&!working.current)void refresh();};
  window.addEventListener('focus',focus);window.addEventListener('storage',sync);
  return()=>{generation.current++;window.removeEventListener('focus',focus);window.removeEventListener('storage',sync);window.removeEventListener('hashchange',readLink);};
 },[]);
 function notify(){try{localStorage.setItem('socialpublish.auth.changed',crypto.randomUUID());}catch{}}
 function switchRecovery(next:Recovery|null){setRegister(false);setRecovery(next);setError('');setNotice('');setPassword('');if(next!=='verify-token'&&next!=='reset-token')actionToken.current=null;}
 async function submit(event:FormEvent){
  event.preventDefault();if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');generation.current++;
  const secureAction=accountSecurity&&(recovery!==null||register);
  const endpoint=secureAction?(recovery==='verify-request'?'verification-request':recovery==='password-request'?'password-request':recovery==='verify-token'?'verify-email':recovery==='reset-token'?'reset-password':'account-register'):(register?'register':'login');
  const body=secureAction&&(recovery==='verify-request'||recovery==='password-request')?{email}:secureAction&&recovery==='verify-token'?{token:actionToken.current}:secureAction&&recovery==='reset-token'?{token:actionToken.current,password}:{email,password};
  try{
   const r=await fetch('/api/demo/auth/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(12000)});
   const data=await r.json();
   if(!r.ok){setError(r.status===429?'Demasiados intentos. Espera antes de continuar.':secureAction?r.status===400?'La solicitud o el enlace no es válido. Comprueba los datos o pide otro enlace.':'El servicio de acceso no está disponible.':r.status===409?'No pudimos crear esa cuenta. Prueba iniciar sesión.':r.status===400||r.status===401?(accountSecurity?'Revisa tus credenciales. Si todavía no confirmaste el correo, solicita un nuevo enlace.':'Revisa el correo y la contraseña (mínimo 15 caracteres, máximo 128 bytes).'):'El servicio de acceso no está disponible.');return;}
   if(secureAction){
    if(data?.ok!==true)throw new Error('Invalid acknowledgement');
    if(recovery==='verify-token')setNotice('Correo verificado. Ya puedes iniciar sesión.');
    else if(recovery==='reset-token'){setNotice('Contraseña actualizada. Inicia sesión con tu nueva contraseña.');notify();await refresh();}
    else setNotice('Si corresponde a una cuenta, recibirás un correo con los próximos pasos. Revisa también el correo no deseado.');
    actionToken.current=null;setPassword('');setRecovery(null);setRegister(false);return;
   }
   decodeIdentity(data.identity);setPassword('');notify();await refresh();
  }catch{setError(secureAction?'No se pudo confirmar la solicitud. Comprueba tu correo antes de pedir otro enlace.':'No se pudo confirmar el acceso. Comprueba el estado de la sesión antes de reintentar.');if(!secureAction)await refresh();}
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
 if(state.kind==='signedin'&&!(accountSecurity&&recovery))return <>{error&&<div className="auth-session-warning" role="alert">{error}<button className="secondary-button" onClick={()=>setError('')}>Cerrar aviso</button></div>}{render(state.identity,logout,changed,realConnections)}</>;
 if(state.kind==='checking')return <main className="guide-loader" aria-label="Comprobando sesión"><strong>SocialPublish.</strong></main>;
 const activeRecovery=accountSecurity?recovery:null;
 const requestLink=activeRecovery==='verify-request'||activeRecovery==='password-request',verifyToken=activeRecovery==='verify-token',resetToken=activeRecovery==='reset-token';
 return <main className="auth-screen"><section className="auth-panel">
  <div className="auth-brand"><span className="brand-mark">S</span><strong>SocialPublish.</strong></div>
  <div className="eyebrow"><span className="eyebrow-line"/> TU ESTUDIO PRIVADO</div>
  <h1>{state.kind==='error'?'Conexión no disponible':activeRecovery==='verify-request'?'Verifica tu correo':activeRecovery==='password-request'?'Recupera tu acceso':verifyToken?'Confirma tu correo':resetToken?'Crea una nueva contraseña':register?'Crea tu espacio de trabajo':'Bienvenido de nuevo'}<span>.</span></h1>
  <p>Organiza tus videos para Instagram, Facebook y TikTok desde un solo lugar. {realConnections?'Acceso privado a cuentas autorizadas de SocialPublish.':'Esta versión simula resultados sin publicar en redes.'}</p>
  {state.kind==='error'?<button className="primary-button full" onClick={()=>void refresh()}>Comprobar sesión</button>:<form onSubmit={submit}>
   {!verifyToken&&!resetToken&&<><label htmlFor="auth-email">Correo electrónico</label><input id="auth-email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></>}
   {!requestLink&&!verifyToken&&<><label htmlFor="auth-password">{resetToken?'Nueva contraseña':'Contraseña'}</label><input id="auth-password" type="password" autoComplete={register||resetToken?'new-password':'current-password'} required minLength={15} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></>}
   {(register||resetToken)&&<small>Como mínimo 15 caracteres y máximo 128 bytes. No uses una contraseña de otra cuenta.</small>}
   <button className="primary-button full" disabled={busy}>{busy?'Comprobando…':requestLink?'Enviar enlace':verifyToken?'Verificar correo':resetToken?'Actualizar contraseña':register?'Crear cuenta':'Iniciar sesión'} <Icon name="arrow"/></button>
   {activeRecovery?<button className="text-button" type="button" disabled={busy} onClick={()=>switchRecovery(null)}>Volver al inicio de sesión</button>:<>
    {!realConnections&&<button className="text-button" type="button" disabled={busy} onClick={()=>{setRegister(old=>!old);setPassword('');setError('');setNotice('');}}>{register?'Ya tengo una cuenta':accountSecurity?'Crear una cuenta':'Crear una cuenta de demo'}</button>}
    {accountSecurity&&<><button className="text-button" type="button" disabled={busy} onClick={()=>switchRecovery('password-request')}>Olvidé mi contraseña</button><button className="text-button" type="button" disabled={busy} onClick={()=>switchRecovery('verify-request')}>Enviar enlace de verificación</button></>}
   </>}
  </form>}
  {notice&&<div role="status" className="inline-info">{notice}</div>}
  {error&&<div role="alert" className="error-box">{error}</div>}
  <div className="inline-info"><Icon name="shield"/> {accountSecurity?'Acceso con correo verificado. Nunca compartas tus enlaces de recuperación.':realConnections?'Prueba privada HTTPS. Cada publicación requiere revisión y aprobación.':'Demo local. Sin OAuth real ni verificación de correo.'}</div>
 </section></main>;
}
