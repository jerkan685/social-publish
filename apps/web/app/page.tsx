'use client';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Icon, type IconName } from './icons';
import { Onboarding } from './onboarding';
import {QueueHistory} from './queue-history';
import {decodeQueue,type QueueScenario} from '../lib/queue-contract';
import {PrivateMediaLibrary} from './private-media-library';
import {privateReceipt} from '../lib/private-media';
import {OAuthAccounts} from './oauth-accounts';
import {RealOAuthAccounts} from './real-oauth-accounts';
import {AuthBoundary} from './auth-boundary';
import {viewHeaders,type Identity} from '../lib/auth-contract';
import {ServerHistory} from './server-history';
import {decodePublication,makePending,type PendingDemo} from '../lib/connected-contract';
import { MetricsDashboard } from './metrics-dashboard';
import { ONBOARDING_KEY, newGuide, restoreGuide, advanceGuide, backGuide, skipGuide, reopenGuide, toggleGuideDestination, type GuideState } from '../lib/onboarding';
import { useLocalHistory } from '../lib/local-history';
import { createLocalPreviewUrl } from '../lib/media-preview';
import { PLATFORMS, PLATFORM_INFO, emptyCaptions, validateFile, validateMedia, validateComposer, makeBatch, settleTarget, retryTarget, getBatchState, formatDuration, type Platform, type Media, type Batch, type Scenario, type Target } from '../lib/demo';

type Section = 'compose'|'history'|'metrics'|'accounts';

const navs: {key:Section; label:string; icon:IconName; hint:string}[] = [
  {key:'compose',label:'Nueva publicación',icon:'compose',hint:'Compositor'},
  {key:'history',label:'Historial',icon:'history',hint:'Actividad'},
  {key:'metrics',label:'Métricas',icon:'analytics',hint:'Rendimiento'},
  {key:'accounts',label:'Cuentas',icon:'link',hint:'Conexiones'},
];
const outcomes: Record<Target['status'],{label:string; tone:string; text:string}> = {
  processing:{label:'Procesando',tone:'pending',text:'En la cola simulada'},
  published:{label:'Publicado (demo)',tone:'success',text:'Confirmación simulada'},
  draft_ready:{label:'Borrador listo (demo)',tone:'success',text:'Requiere terminar en TikTok'},
  retryable:{label:'Error temporal (demo)',tone:'danger',text:'Rechazo definitivo simulado. Es seguro reintentar este destino.'},
  uncertain:{label:'Resultado incierto (demo)',tone:'warning',text:'No reintentar: sería necesario verificar el estado con la plataforma.'},
};
const formatBytes = (n:number) => n<1024*1024?`${Math.max(1,Math.round(n/1024))} KB`:`${(n/(1024*1024)).toFixed(1)} MB`;
const brand = (platform:Platform) => <span className={`platform-icon ${platform}`}><Icon name={platform}/></span>;

export default function Page(){return <AuthBoundary render={(identity,onLogout,onSessionChanged,realConnections)=><SocialPublish key={identity?.workspaceId??'local'} identity={identity} realConnections={realConnections} onLogout={onLogout} onSessionChanged={onSessionChanged}/>}/>;}
function SocialPublish({identity,onLogout,onSessionChanged,realConnections}:{identity?:Identity;realConnections:boolean;onLogout:()=>Promise<void>;onSessionChanged:()=>void}){
  const guideKey=identity?ONBOARDING_KEY+'.'+identity.workspaceId:ONBOARDING_KEY;
  const [section,setSection] = useState<Section>(realConnections?'accounts':'compose');
  const [metricBatchId,setMetricBatchId] = useState<string|null>(null);
  const [guide,setGuide] = useState<GuideState|null>(null);
  const [guideReopened,setGuideReopened] = useState(false);
  const {history,warning:historyWarning,ready:historyReady,mutate:changeHistory,dismissWarning:clearHistoryWarning,markActive,clearActive} = useLocalHistory(!identity);
  const [guideStorageWarning,setGuideStorageWarning] = useState('');
  const [file,setFile] = useState<File|null>(null);
  const [videoUrl,setVideoUrl] = useState('');
  const [media,setMedia] = useState<Media|null>(null);
  const [loadingMedia,setLoadingMedia] = useState(false);
  const [fileError,setFileError] = useState('');
  const [drag,setDrag] = useState(false);
  const [selected,setSelected] = useState<Platform[]>([...PLATFORMS]);
  const [caption,setCaption] = useState('');
  const [overrides,setOverrides] = useState(emptyCaptions);
  const [activeCaption,setActiveCaption] = useState<Platform|'base'>('base');
  const [previewPlatform,setPreviewPlatform] = useState<Platform>('instagram');
  const [scenario,setScenario] = useState<Scenario>('success');
  const [review,setReview] = useState(false);
  const [consent,setConsent] = useState(false);
  const [attempted,setAttempted] = useState(false);
  const [notice,setNotice] = useState('');
  const [connection,setConnection]=useState<'checking'|'local'|'connected'|'unavailable'>('checking');
  const [mediaConnected,setMediaConnected]=useState(false);
  const [queueConnected,setQueueConnected]=useState(false);
  const [queueScenario,setQueueScenario]=useState<QueueScenario>('success');
  const [mediaPhase,setMediaPhase]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const [serverError,setServerError]=useState('');
  const [pendingDemo,setPendingDemo]=useState<(PendingDemo&{queueScenario?:QueueScenario})|null>(null);
  const serverBusy=useRef(false);
  const connectionGeneration=useRef(0);
  const [expanded,setExpanded] = useState<string|null>(null);
  const [clearWarning,setClearWarning] = useState(false);
  const inputRef=useRef<HTMLInputElement|null>(null);
  const uploadGeneration=useRef(0);
  const currentUrl=useRef('');
  const inReview=useRef(false);
  const timers=useRef<ReturnType<typeof setTimeout>[]>([]);
  const reviewRef=useRef<HTMLDivElement|null>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const guideBeforeReopen=useRef<GuideState|null>(null);

  useEffect(()=>{if(realConnections&&new URLSearchParams(window.location.search).get('section')==='accounts')setSection('accounts');},[realConnections]);
  async function checkConnection(){
    const version=++connectionGeneration.current;
    setConnection('checking');
    try{
      const r=await fetch('/api/demo/connection',{cache:'no-store',signal:AbortSignal.timeout(19000),headers:viewHeaders(identity?.workspaceId)});
      const data=await r.json();
      if(version!==connectionGeneration.current)return;
      if(identity&&(r.status===401||r.status===409)){onSessionChanged();return;}
      if(r.ok){setMediaConnected(data.mediaMode==='private_local'&&!!identity);setQueueConnected(data.queueMode==='durable_local'&&!!identity);}
      setConnection(!identity&&r.ok&&data.mode==='local_simulation'&&data.connected===false?'local':r.ok&&data.mode==='connected_demo'&&data.connected===true?'connected':'unavailable');
    }catch{if(version===connectionGeneration.current)setConnection('unavailable');}
  }
  useEffect(()=>{void checkConnection();return()=>{connectionGeneration.current++;};},[]);
  useEffect(()=>{
    if(!pendingDemo&&!submitting)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return()=>window.removeEventListener('beforeunload',warn);
  },[pendingDemo,submitting]);
  useEffect(()=> {
    let restoredGuide=newGuide();
    try {restoredGuide=restoreGuide(localStorage.getItem(guideKey));} catch {setGuideStorageWarning('No pudimos leer la guía guardada. Puedes continuar en esta pestaña.');}
    setGuide(restoredGuide);
    if(restoredGuide.status==='completed'){
      setSelected([...restoredGuide.destinations]);
      if(restoredGuide.destinations.length)setPreviewPlatform(restoredGuide.destinations[0]);
    }
    return ()=> { if(currentUrl.current)URL.revokeObjectURL(currentUrl.current); timers.current.forEach(clearTimeout); };
  },[]);
  useEffect(()=> {
    if(!guide)return;
    try {localStorage.setItem(guideKey,JSON.stringify(guide));} catch {setGuideStorageWarning('No pudimos guardar el progreso de la guía. Puedes continuar en esta pestaña.');}
  },[guide]);
  useEffect(()=> {
    if (review) {
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      reviewRef.current?.focus();
    } else if (previousFocus.current) { previousFocus.current.focus(); previousFocus.current=null; }
  },[review]);
  useEffect(()=> {
    if(!review) return;
    const handler=(e:KeyboardEvent)=> {
      if(e.key==='Escape'){setReview(false);setConsent(false);inReview.current=false;}
      if(e.key==='Tab' && reviewRef.current){
        const controls=[...reviewRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]')];
        if(!controls.length) return;
        const first=controls[0],last=controls[controls.length-1];
        if(e.shiftKey && (document.activeElement===first || document.activeElement===reviewRef.current)){e.preventDefault();last.focus();}
        else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',handler);
    return()=>document.removeEventListener('keydown',handler);
  },[review]);

  function clearFile(){
    uploadGeneration.current++;
    if(currentUrl.current){URL.revokeObjectURL(currentUrl.current);currentUrl.current='';}
    setFile(null);setVideoUrl('');setMedia(null);setLoadingMedia(false);setFileError('');
    if(inputRef.current)inputRef.current.value='';
  }
  async function pickFile(chosen:File|null){
    if(!chosen||serverBusy.current||pendingDemo)return;
    clearFile();
    const validation=validateFile(chosen);
    if(validation){setFileError(validation);return;}
    const generation=uploadGeneration.current;
    try{
      const url=createLocalPreviewUrl(chosen,window.location.origin);
      currentUrl.current=url;setFile(chosen);setVideoUrl(url);setLoadingMedia(true);
      const v=document.createElement('video');
      v.preload='metadata';
      const nextMedia=await new Promise<Media>((resolve,reject)=>{
        const timer=setTimeout(()=>{cleanup();reject(new Error('El video tardó demasiado en cargar.'));},10000);
        function cleanup(){clearTimeout(timer);v.onloadedmetadata=null;v.onerror=null;v.removeAttribute('src');v.load();}
        v.onloadedmetadata=()=>{const data={name:chosen.name,bytes:chosen.size,duration:v.duration,width:v.videoWidth,height:v.videoHeight};cleanup();resolve(data);};
        v.onerror=()=>{cleanup();reject(new Error('Este navegador no puede previsualizar el video. Prueba otro formato.'));};
        v.src=url;
      });
      if(generation!==uploadGeneration.current) return;
      const error=validateMedia(nextMedia);
      if(error)throw new Error(error);
      setMedia(nextMedia);setLoadingMedia(false);
    }catch(e){
      if(generation!==uploadGeneration.current)return;
      clearFile();setFileError(e instanceof Error?e.message:'No pudimos abrir este video.');
    }
  }
  const onFile=(e:ChangeEvent<HTMLInputElement>)=>void pickFile(e.target.files?.[0]??null);
  const onDrop=(e:DragEvent)=>{e.preventDefault();if(serverBusy.current||pendingDemo)return;setDrag(false);if(e.dataTransfer.files.length!==1){setFileError('Selecciona un solo archivo de video.');return;}void pickFile(e.dataTransfer.files[0]);};
  function togglePlatform(platform:Platform){
    const next=selected.includes(platform)?selected.filter(p=>p!==platform):PLATFORMS.filter(p=>selected.includes(p)||p===platform);
    setSelected(next);
    if(!next.includes(previewPlatform)&&next.length)setPreviewPlatform(next[0]);
    if(activeCaption!=='base'&&!next.includes(activeCaption))setActiveCaption('base');
  }
  const errors=validateComposer(media,selected,caption,overrides);
  const count = selected.length;
  const completed=history.flatMap(b=>b.targets).filter(t=>t.status==='published'||t.status==='draft_ready').length;
  const pending=history.flatMap(b=>b.targets).filter(t=>t.status==='processing').length;
  const attention=history.flatMap(b=>b.targets).filter(t=>t.status==='retryable'||t.status==='uncertain').length;
  const displayedCaption = overrides[previewPlatform].trim() || caption.trim();
  function openReview(){if(realConnections)return;
    if(connection==='checking'||connection==='unavailable'||serverBusy.current||pendingDemo)return;
    setAttempted(true);
    if(errors.length||loadingMedia){
      document.getElementById('summary-card')?.scrollIntoView({block:'center'});
      return;
    }
    setConsent(false);inReview.current=true;setReview(true);
  }
  function closeReview(){setReview(false);setConsent(false);inReview.current=false;}
  function scheduleResult(id:string,platform:Platform,delay:number){
    const timer=setTimeout(()=>{void changeHistory(old=>old.map(b=>b.id===id?settleTarget(b,platform):b));},delay);
    timers.current.push(timer);
  }
  function resetComposer(){closeReview();clearFile();setCaption('');setOverrides(emptyCaptions());setActiveCaption('base');setAttempted(false);}
  async function sendConnected(pending:PendingDemo&{queueScenario?:QueueScenario}){
    setServerError('');
    let posting=false;
    try{
      if(mediaConnected){
        setMediaPhase('Verificando archivo en el servidor…');
        if(!file)throw new Error('Missing source file');
        const transfer=await fetch('/api/demo/media/'+pending.body.assetId,{method:'PUT',headers:{...viewHeaders(identity?.workspaceId),'Content-Type':'application/octet-stream','X-Social-Media-Size':String(file.size),'X-Social-Media-Sha256':pending.body.assetSha256},body:file,cache:'no-store',signal:AbortSignal.timeout(95000)});
        const raw=await transfer.json();
        if(identity&&(transfer.status===401||raw?.error?.code==='SESSION_CHANGED')){onSessionChanged();return;}
        if(!transfer.ok){
          const code=raw?.error?.code;if(['MEDIA_INVALID','MEDIA_TOO_LARGE','MEDIA_MISMATCH','MEDIA_REJECTED','MEDIA_LIMIT'].includes(code)){setPendingDemo(null);setServerError(code==='MEDIA_REJECTED'?'El servidor rechazó el video: usa un archivo compatible de hasta tres minutos.':code==='MEDIA_LIMIT'?'El almacenamiento privado está lleno. Elimina videos desde Cuentas o espera su vencimiento.':'El tamaño o la huella del video no son válidos. Selecciona otro archivo.');return;}
          throw new Error('Transfer uncertain');
        }
        const receipt=privateReceipt(raw);if(receipt.id!==pending.body.assetId||receipt.sha256!==pending.body.assetSha256||receipt.bytes!==file.size)throw new Error('Mismatched media');
      }
      posting=true;setMediaPhase('Guardando resultado simulado…');
      const queued=pending.queueScenario!==undefined;
      const r=await fetch(queued?'/api/demo/queue/publications':'/api/demo/publications',{method:'POST',headers:{...viewHeaders(identity?.workspaceId),'Content-Type':'application/json','Idempotency-Key':pending.key},body:JSON.stringify(queued?{...pending.body,scenario:pending.queueScenario}:pending.body),cache:'no-store',signal:AbortSignal.timeout(12000)});
      const response=await r.json();
      if(!r.ok){
        const code=response?.error?.code;
        if(identity&&(r.status===401||code==='SESSION_CHANGED')){setServerError('La sesión dejó de ser válida. No se enviará la solicitud a otro espacio.');onSessionChanged();return;}
        if(([400,409,413,415].includes(r.status)&&['INVALID_REQUEST','CONSENT_EXPIRED','IDEMPOTENCY_CONFLICT','PAYLOAD_TOO_LARGE','UNSUPPORTED_MEDIA_TYPE'].includes(code))||(r.status===503&&code==='CAPACITY_EXCEEDED')){
          setPendingDemo(null);setServerError(code==='CONSENT_EXPIRED'?'La confirmación venció. Revisa y confirma otra vez.':code==='CAPACITY_EXCEEDED'?'El historial de la demo está lleno. No se creó una publicación.':'El servidor rechazó la solicitud. Revisa los datos antes de confirmar de nuevo.');
          return;
        }
        throw new Error('Unknown outcome');
      }
      const result=queued?decodeQueue(response):decodePublication(response);
      const wanted=pending.body.targets.map(t=>t.platform).sort().join(',');
      if(result.deliveries.map(t=>t.platform).sort().join(',')!==wanted)throw new Error('Mismatched destinations');
      setPendingDemo(null);resetComposer();setSection('history');setNotice(queued?'Publicación encolada. Cada destino se procesa de forma independiente en modo demo.':'Simulación guardada en el servidor. No se ha enviado contenido a ninguna red.');
    }catch{setServerError(posting?'Resultado incierto del servidor. No se creará otra solicitud: reintenta la misma con su clave original. No cierres la pestaña hasta consultar el historial.':'No se confirmó la transferencia privada. Reintenta la misma solicitud; todavía no se envió la publicación simulada.');}finally{setMediaPhase('');}
  }
  async function retryConnected(){
    if(serverBusy.current||!pendingDemo)return;
    serverBusy.current=true;setSubmitting(true);
    try{await sendConnected(pendingDemo);}finally{serverBusy.current=false;setSubmitting(false);}
  }
  async function confirmConnected(){
    if(serverBusy.current||!file||pendingDemo)return;
    serverBusy.current=true;setSubmitting(true);setServerError('');
    const approvedAt=new Date().toISOString();
    const targets=selected.map(platform=>({platform,caption:overrides[platform].trim()||caption.trim()}));
    closeReview();
    try{
      const pending={...await makePending(file,targets,approvedAt),...(queueConnected?{queueScenario}:{} )};
      setPendingDemo(pending);await sendConnected(pending);
    }catch{setServerError('No se pudo calcular la huella del video. No se envió ninguna solicitud.');}
    finally{serverBusy.current=false;setSubmitting(false);}
  }
  function confirm(){
    if(connection==='checking'||connection==='unavailable'||pendingDemo||serverBusy.current)return;
    if(!historyReady||!media||!consent||!inReview.current||errors.length)return;
    if(connection==='connected'){void confirmConnected();return;}
    inReview.current=false;
    const id=crypto.randomUUID();
    const batch=makeBatch(id,media,selected,caption,overrides,scenario,new Date().toISOString());
    void changeHistory(old=>{markActive(batch.id);return [batch,...old];}).then(ok=>{if(ok)batch.targets.forEach((t,i)=>scheduleResult(id,t.platform,550+i*350));});
    resetComposer();
    setSection('history');setExpanded(id);setNotice('Simulación iniciada. No se ha enviado contenido a ninguna red.');
  }
  function retry(batch:Batch,platform:Platform){
    const target=batch.targets.find(t=>t.platform===platform);
    if(!target||target.status!=='retryable') return;
    let scheduled=false;
    void changeHistory(old=>old.map(b=>{
      if(b.id!==batch.id)return b;const current=b.targets.find(t=>t.platform===platform);
      if(current?.status!=='retryable')return b;
      const updated=retryTarget(b,platform);
      if(updated.targets.some(t=>t.platform===platform&&t.status==='processing')){scheduled=true;markActive(b.id);}
      return updated;
    })).then(ok=>{if(ok&&scheduled){scheduleResult(batch.id,platform,800);setNotice(`Reintentando únicamente ${PLATFORM_INFO[platform].name} en la simulación.`);}});
  }
  function navigate(next:Section){setSection(realConnections?'accounts':next);setNotice('');setClearWarning(false);}
  const title = section==='compose'?'Nueva publicación':section==='history'?'Historial de publicaciones':section==='metrics'?'Métricas':'Cuentas y conexiones';
  function guideNext(){
    if(!guide)return;
    const next=advanceGuide(guide);
    if(next.status==='completed'&&!guideReopened){
      setSelected([...next.destinations]);
      if(next.destinations.length)setPreviewPlatform(next.destinations[0]);
    }
    setGuide(next);
    if(next.status==='completed'){setGuideReopened(false);guideBeforeReopen.current=null;}
  }
  function guideSkip(){
    if(!guide)return;
    setGuide(guideReopened&&guideBeforeReopen.current?guideBeforeReopen.current:skipGuide(guide));
    guideBeforeReopen.current=null;setGuideReopened(false);
  }
  function showGuide(){
    if(review)closeReview();
    guideBeforeReopen.current=guide;
    setGuideReopened(true);setGuide(old=>reopenGuide(old??newGuide()));
  }
  if(!guide||!historyReady)return <main className="guide-loader" aria-label="Cargando SocialPublish"><span className="guide-brand-icon"><Icon name="sparkles"/></span><strong>SocialPublish.</strong></main>;
  if(!realConnections&&guide.status==='in_progress')return <>{identity&&<div className="auth-guide-exit"><span>{identity.email}</span><button className="secondary-button" onClick={()=>void onLogout()}>Cerrar sesión</button></div>}<Onboarding state={guide} onNext={guideNext} onBack={()=>setGuide(old=>old?backGuide(old):old)} onSkip={guideSkip} onToggle={p=>setGuide(old=>old?toggleGuideDestination(old,p):old)} reopened={guideReopened} storageWarning={guideStorageWarning}/></>;

  return <div className="shell">
    <aside className="sidebar">
      <a className="brand" href="#" onClick={e=>{e.preventDefault();navigate('compose');}} aria-label="SocialPublish, inicio">
        <span className="brand-mark"><svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M8 20 14.8 7.5l4.2 8.2 5.5-3.7L21 25l-5.2-5.4-3.6 4.9z" fill="white"/><circle cx="24.4" cy="7.5" r="2.4" fill="#C4B5FD"/></svg></span>
        <span>Social<span className="brand-rest">Publish.</span><small>STUDIO</small></span>
      </a>
      <div className="workspace"><span className="workspace-avatar">D</span><div><strong>Mi estudio</strong><small>{identity?'Espacio privado demo':'Espacio demo'}</small></div><Icon name="chevron" className="workspace-chevron"/></div>
      <p className="nav-label">WORKSPACE</p>
      <nav aria-label="Navegación principal" className="nav">
        {navs.filter(n=>!realConnections||n.key==='accounts').map(n=><button key={n.key} onClick={()=>navigate(n.key)} className={`nav-button ${section===n.key?'active':''}`} aria-label={n.label} aria-current={section===n.key?'page':undefined}><Icon name={n.icon}/><span>{n.label}</span>{section===n.key&&<span className="nav-active-dot"/>}</button>)}
        {!realConnections&&<button className="nav-button guide-nav-button" onClick={showGuide} aria-label="Abrir guía de inicio"><Icon name="sparkles"/><span>Guía de inicio</span></button>}
      </nav>
      <div className="sidebar-divider"/>
      <p className="nav-label">PLATAFORMAS</p>
      <div className="nav-platforms">
        {PLATFORMS.map(p=><button key={p} onClick={()=>navigate('accounts')} className="nav-platform" aria-label={`Ver cuenta de ${PLATFORM_INFO[p].name}`}>{brand(p)}<span>{PLATFORM_INFO[p].name}</span><span className="offline-dot"/></button>)}
      </div>
      <div className="sidebar-foot">
        <div className="sandbox-card"><span className="sandbox-icon"><Icon name="shield"/></span><strong>Entorno seguro</strong><p>Estás en modo demo. Ninguna red social recibe tus archivos.</p><span className="sandbox-footer"><span/> Sin conexión externa</span></div>
        <div className="profile"><span className="profile-avatar">J</span><div><strong>{identity?identity.email:'Mi perfil'}</strong><small>Vista de demostración</small></div></div>
      </div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="mobile-brand"><span className="brand-mark">S</span><strong>SocialPublish.</strong></div><div className="crumb"><span>Workspace</span><Icon name="chevron"/><strong>{title}</strong></div><div className="topbar-right"><span className="demo-tag"><span/> {realConnections?'CONEXIONES REALES · PRUEBA':'MODO DEMO'}</span><span className="top-date"><Icon name="shield"/> Privado y local</span>{identity&&<button className="secondary-button auth-logout" disabled={submitting||!!pendingDemo} onClick={()=>void onLogout()}>Cerrar sesión</button>}</div></header>
      <div className="content">
        <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/>{section==='compose'?'CREACIÓN MULTIPLATAFORMA':section==='history'?'CENTRO DE ACTIVIDAD':section==='metrics'?'ANALÍTICA MULTIPLATAFORMA':'CONFIGURACIÓN'}</div><h1>{title}<span>.</span></h1><p>{section==='compose'?'Un solo video. Tres redes. Todo bajo tu control.':section==='history'?'Revisa el resultado de cada destino y resuelve problemas sin duplicar publicaciones.':section==='metrics'?'Compara el rendimiento de un video en cada red, con datos y permisos independientes.':realConnections?'Conecta las redes en tu espacio de trabajo.':'Explora cómo se vincularán las redes a tu espacio de trabajo.'}</p></div>{realConnections?null:section!=='compose'?<button className="primary-button top-action" onClick={()=>navigate('compose')}><Icon name="plus"/> Crear publicación</button>:<button className="primary-button top-action compose-top-action" aria-label="Abrir revisión" onClick={openReview} disabled={realConnections||loadingMedia||submitting||!!pendingDemo||connection==='checking'||connection==='unavailable'}><Icon name="eye"/> Revisar publicación <Icon name="arrow"/></button>}</div>
        {historyWarning&&<div className="error-box" role="alert"><Icon name="alert"/>{historyWarning}<button className="icon-button" onClick={clearHistoryWarning} aria-label="Cerrar aviso de historial"><Icon name="close"/></button></div>}
        {guideStorageWarning&&<div className="error-box" role="alert"><Icon name="alert"/>{guideStorageWarning}<button className="icon-button" onClick={()=>setGuideStorageWarning('')} aria-label="Cerrar aviso de guía"><Icon name="close"/></button></div>}
        {connection==='checking'&&<p className="connection-banner" role="status">Comprobando conexión de la demo…</p>}
        {connection==='unavailable'&&<div className="error-box" role="alert"><Icon name="alert"/> El backend no está disponible. No se simulará localmente de forma automática.<button className="secondary-button" onClick={()=>void checkConnection()}>Comprobar conexión</button></div>}
        {realConnections&&<div className="connection-banner" role="status"><Icon name="shield"/> Modo privado HTTPS. Verifica las cuentas y el modo de entrega antes de confirmar.</div>}
        {!realConnections&&connection==='connected'&&<div className="connection-banner" role="status"><Icon name="shield"/> Demo conectada · historial guardado en el servidor · sin envío a redes{mediaConnected?' · subida privada activa':''}{queueConnected?' · cola durable activa':''}</div>}
        {submitting&&<p role="status">{mediaPhase||'Procesando simulación en el servidor…'}</p>}
        {serverError&&<div className="error-box" role="alert"><Icon name="alert"/>{serverError}</div>}
        {pendingDemo&&<button className="secondary-button" disabled={submitting} onClick={()=>void retryConnected()}>Reintentar misma solicitud</button>}
        {notice&&<div className="notice" role="status"><Icon name="check"/>{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Cerrar aviso"><Icon name="close"/></button></div>}
        {section==='compose'&&<>
          <div className="progress-strip" aria-label="Pasos de la publicación">
            <div className={`progress-step ${count?'done':'current'}`}><span>{count?<Icon name="check"/>:'1'}</span><div><strong>Selecciona destinos</strong><small>{count} redes seleccionadas</small></div></div>
            <div className="progress-line"/>
            <div className={`progress-step ${media?'done':'current'}`}><span>{media?<Icon name="check"/>:'2'}</span><div><strong>Prepara contenido</strong><small>{media?'Video listo':'Video y textos'}</small></div></div>
            <div className="progress-line"/>
            <div className="progress-step"><span>3</span><div><strong>Revisa y publica</strong><small>Confirmación final</small></div></div>
          </div>
          <fieldset className="compose-grid composer-fieldset" disabled={submitting||!!pendingDemo}>
            <div className="editor-panel">
              <section className="card destination-card" aria-labelledby="dest-heading">
                <div className="card-title"><div><span className="section-number">01</span><h2 id="dest-heading">Destinos</h2><p>Elige dónde quieres compartir tu contenido.</p></div><span className="sub-tag">{count} de 3</span></div>
                <div className="destination-list">
                  {PLATFORMS.map(p=><label key={p} className={`destination ${selected.includes(p)?'selected':''}`}><input type="checkbox" checked={selected.includes(p)} onChange={()=>togglePlatform(p)} aria-label={`Seleccionar ${PLATFORM_INFO[p].name}`}/>{brand(p)}<span className="destination-details"><strong>{PLATFORM_INFO[p].name}</strong><small>{PLATFORM_INFO[p].format} · cuenta demo</small></span><span className="custom-check"><Icon name="check"/></span></label>)}
                </div>
                {selected.includes('tiktok')&&<div className="inline-info"><Icon name="help"/><span>TikTok se simula como borrador. La publicación directa real requiere autorización y auditoría.</span></div>}
              </section>
              <section className="card" aria-labelledby="media-heading">
                <div className="card-title"><div><span className="section-number">02</span><h2 id="media-heading">Contenido</h2><p>Selecciona un video que se adapte a tus redes.</p></div><span className="sub-tag"><Icon name="film"/> Video</span></div>
                <input ref={inputRef} className="visually-hidden" type="file" accept=".mp4,.mov,.m4v,.webm,video/mp4,video/quicktime,video/webm" onChange={onFile} aria-label="Seleccionar archivo de video"/>
                {!file?<div className={`upload-zone ${drag?'drag':''}`} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={onDrop}>
                  <div className="upload-glyph"><Icon name="upload"/></div><strong>Arrastra tu video aquí</strong><p>o selecciónalo desde tu dispositivo</p><button className="secondary-button" onClick={()=>inputRef.current?.click()}><Icon name="plus"/> Elegir video</button><small>MP4, MOV, M4V, WebM · Máx. 100 MB · 3 min (demo)</small>
                </div>:<div className="file-card"><span className="file-icon"><Icon name="film"/></span><div><strong>{file.name}</strong><span>{formatBytes(file.size)}{media?` · ${formatDuration(media.duration)} · ${media.width} × ${media.height}`:''}</span><span className={loadingMedia?'file-working':'file-ready'}><Icon name={loadingMedia?'clock':'check'}/>{loadingMedia?'Leyendo video…':'Listo para revisión'}</span></div><button className="icon-button" onClick={clearFile} aria-label="Quitar video"><Icon name="close"/></button></div>}
                {fileError&&<div className="error-box" role="alert"><Icon name="alert"/>{fileError}</div>}
                {!media&&<div className="hint-line"><Icon name="help"/> Recomendado: vertical 9:16, 1080 × 1920 px.</div>}
                <div className="caption-group"><label htmlFor="caption">Descripción</label><div className="caption-tabs" aria-label="Texto por red">
                  <button className={activeCaption==='base'?'active':''} onClick={()=>setActiveCaption('base')}>Texto general</button>
                  {selected.map(p=><button key={p} className={activeCaption===p?'active':''} onClick={()=>{setActiveCaption(p);setPreviewPlatform(p);}}><Icon name={p}/>{PLATFORM_INFO[p].name}{overrides[p].trim()&&<span className="caption-dot"/>}</button>)}
                </div><textarea id="caption" rows={4} value={activeCaption==='base'?caption:overrides[activeCaption]} onChange={e=>activeCaption==='base'?setCaption(e.target.value):setOverrides(old=>({...old,[activeCaption]:e.target.value}))} placeholder={activeCaption==='base'?'Escribe algo que conecte con tu audiencia…':'Deja vacío para usar el texto general.'}/><div className="caption-footer"><span>{activeCaption==='base'?'Se usa en los destinos sin texto personalizado.':'Texto personalizado para este destino.'}</span><span className={(activeCaption==='base'?caption:overrides[activeCaption]).length>2200?'limit-warning':''}>{(activeCaption==='base'?caption:overrides[activeCaption]).length.toLocaleString('es')} / 2.200</span></div></div>
              </section>
            </div>
            <div className="preview-column">
              <section className="card preview-card"><div className="preview-title"><div><span className="section-number">PREVIEW</span><h2>Vista previa</h2></div><span className="live-tag"><span/> Local</span></div><div className="preview-tabs" aria-label="Previsualización por red">{PLATFORMS.map(p=><button key={p} className={`preview-tab ${p===previewPlatform?'active':''}`} aria-label={`Vista previa de ${PLATFORM_INFO[p].name}`} aria-pressed={p===previewPlatform} onClick={()=>setPreviewPlatform(p)}>{brand(p)}</button>)}</div>
                <div className="phone-frame"><div className="phone-screen">{videoUrl&&media?<video key={videoUrl} src={videoUrl} controls playsInline preload="metadata" aria-label="Vista previa del video"/>:<div className="preview-art" role="img" aria-label="Espacio de vista previa del video"><div className="art-grid"/><span className="art-orbit orbit-one"/><span className="art-orbit orbit-two"/><span className="art-play"><Icon name="play"/></span><span className="art-copy">Tu video<br/> va aquí<span>.</span></span><span className="art-placeholder">Selecciona un archivo</span><div className="art-bottom-line"/></div>}</div><div className="phone-caption"><div>{brand(previewPlatform)}<strong>{PLATFORM_INFO[previewPlatform].account}</strong></div><p>{displayedCaption||'Tu descripción aparecerá aquí…'}</p><small>{PLATFORM_INFO[previewPlatform].format} · {selected.includes(previewPlatform)?'vista esquemática':'destino no seleccionado'}</small></div></div><div className="preview-device-hint"><Icon name="eye"/> Simulación visual. No es un preview oficial de la red.</div>
              </section>
              <section className="card summary-card" id="summary-card"><div className="card-title"><div><span className="section-number">03</span><h2>Resumen de publicación</h2></div></div><div className="summary-row"><span>Destinos</span><strong>{count} redes</strong></div><div className="summary-row"><span>Contenido</span><strong>{media?'1 video listo':'Sin video'}</strong></div><div className="summary-row"><span>Modo</span><strong className="demo-mode">{connection==='connected'?'Demo conectada':'Simulación'}</strong></div>
              {connection==='local'&&<><label className="scenario-label" htmlFor="scenario">Escenario de prueba</label><select id="scenario" value={scenario} onChange={e=>setScenario(e.target.value as Scenario)}><option value="success">Flujo exitoso</option><option value="partial">Error de Facebook recuperable</option><option value="uncertain">Resultado de Instagram incierto</option></select></>}
              {queueConnected&&<><label className="scenario-label" htmlFor="queue-scenario">Escenario del worker (demo)</label><select id="queue-scenario" value={queueScenario} onChange={e=>setQueueScenario(e.target.value as QueueScenario)}><option value="success">Flujo exitoso</option><option value="transient_fb">Facebook: fallo temporal y recuperación</option><option value="uncertain_ig">Instagram: resultado incierto</option><option value="exhausted_fb">Facebook: intentos agotados</option></select></>}
              {attempted&&errors.length>0&&<ul className="validation-list" role="alert">{errors.map(e=><li key={e}>{e}</li>)}</ul>}
              <button className="primary-button full" onClick={openReview} disabled={realConnections||loadingMedia||submitting||!!pendingDemo||connection==='checking'||connection==='unavailable'}><Icon name="eye"/> Revisar publicación <Icon name="arrow"/></button><p className="summary-hint"><Icon name="shield"/> Verás una confirmación antes de simular.</p></section>
            </div>
          </fieldset>
        </>}
        {section==='history'&&queueConnected&&identity&&<QueueHistory workspaceId={identity.workspaceId} onSessionChanged={onSessionChanged} onCompose={()=>navigate('compose')}/>}
        {section==='history'&&!queueConnected&&(connection==='connected'||connection==='unavailable')&&<ServerHistory onCompose={()=>navigate('compose')} workspaceId={identity?.workspaceId} onSessionChanged={onSessionChanged}/>}
        {section==='history'&&connection==='local'&&<>
          <div className="stat-grid"><Stat icon="history" value={history.length} label="Publicaciones demo" tone="purple"/><Stat icon="check" value={completed} label="Destinos listos" tone="green"/><Stat icon="clock" value={pending} label="Procesando" tone="blue"/><Stat icon="alert" value={attention} label="Requieren atención" tone="orange"/></div>
          <section className="card history-card"><div className="card-title"><div><span className="section-number">ACTIVIDAD</span><h2>Publicaciones recientes</h2><p>Solo historial local de simulaciones.</p></div>{history.length>0&&<button className="text-button danger-text" onClick={()=>setClearWarning(true)}>Limpiar historial</button>}</div>
          {clearWarning&&<div className="confirm-clear" role="alert"><span>¿Eliminar el historial de este navegador? No se afectará ninguna red externa.</span><button className="secondary-button" onClick={()=>setClearWarning(false)}>Cancelar</button><button className="danger-button" onClick={()=>{timers.current.forEach(clearTimeout);timers.current=[];clearActive();void changeHistory(()=>[]);setClearWarning(false);setExpanded(null);}}>Eliminar</button></div>}
          {history.length===0?<div className="empty-state"><span className="empty-icon"><Icon name="history"/></span><h3>Tu historial empieza aquí</h3><p>Una vez que simules una publicación, sus destinos y estados aparecerán en esta vista.</p><button className="primary-button" onClick={()=>navigate('compose')}><Icon name="plus"/> Nueva publicación</button></div>:<div className="history-list">{history.map(batch=>{
            const state=getBatchState(batch), isOpen=expanded===batch.id;
            return <article key={batch.id} className="batch"><button className="batch-header" aria-expanded={isOpen} onClick={()=>setExpanded(isOpen?null:batch.id)}><span className="batch-icon"><Icon name="film"/></span><span className="batch-name"><strong>{batch.title}</strong><small>{new Date(batch.when).toLocaleString('es',{dateStyle:'medium',timeStyle:'short'})} · simulación</small></span><span className="batch-platforms">{batch.targets.map(t=><span key={t.platform}>{brand(t.platform)}</span>)}</span><span className={`status-pill ${state.tone}`}><span/>{state.label}</span><Icon name="chevron" className={isOpen?'rotate':''}/></button>
            {isOpen&&<div className="batch-detail">{batch.targets.map(t=>{const s=outcomes[t.status];return <div key={t.platform} className="target-detail">{brand(t.platform)}<div><strong>{PLATFORM_INFO[t.platform].name}</strong><small>{s.text}</small><span className="target-caption">{t.caption||'Sin descripción'} · intento {t.attempts}</span></div><span className={`status-pill ${s.tone}`}><span/>{s.label}</span>{t.status==='retryable'&&<button className="secondary-button retry-button" onClick={()=>retry(batch,t.platform)}><Icon name="refresh"/> Reintentar {PLATFORM_INFO[t.platform].name}</button>}</div>;})}<div className="history-metrics-action"><button className="secondary-button" onClick={()=>{setMetricBatchId(batch.id);navigate('metrics')}}><Icon name="analytics"/> Ver métricas</button></div></div>}</article>;
          })}</div>}
          </section>
        </>}
        {section==='metrics'&&realConnections&&<div className="card accounts-intro">Las métricas de cuentas reales todavía no están habilitadas.</div>}
        {section==='metrics'&&!realConnections&&<MetricsDashboard history={connection==='local'?history:[]} selectedBatchId={metricBatchId} onSelectBatch={setMetricBatchId} onAccounts={()=>navigate('accounts')}/>}
        {section==='accounts'&&<>{realConnections?<RealOAuthAccounts workspaceId={identity!.workspaceId} onSessionChanged={onSessionChanged}/>:<OAuthAccounts workspaceId={identity?.workspaceId} onSessionChanged={onSessionChanged}/>}{!realConnections&&mediaConnected&&identity&&<PrivateMediaLibrary workspaceId={identity.workspaceId} onSessionChanged={onSessionChanged}/>}</>}
        <footer className="page-footer"><span>SocialPublish Studio <span className="dot-sep">·</span> v0.1</span><span><Icon name="shield"/> Nada se publica en redes desde esta demo.</span></footer>
      </div>
    </main>
    {review&&media&&<div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)closeReview();}}><div className="review-modal" ref={reviewRef} role="dialog" aria-modal="true" aria-labelledby="review-title" tabIndex={-1}>
      <div className="modal-header"><span className="modal-spark"><Icon name="sparkles"/></span><button className="icon-button" onClick={closeReview} aria-label="Cerrar revisión"><Icon name="close"/></button></div><h2 id="review-title">¿Todo listo?</h2><p>Revisa exactamente qué se simulará en cada destino.</p><div className="review-file"><Icon name="film"/><span><strong>{media.name}</strong><small>{formatDuration(media.duration)} · {formatBytes(media.bytes)}</small></span></div>
      <div className="review-targets">{selected.map(p=><div key={p} className="review-target">{brand(p)}<div><strong>{PLATFORM_INFO[p].name} <small>· {p==='tiktok'?'Borrador':'Reel'}</small></strong><p>{overrides[p].trim()||caption.trim()||'Sin descripción'}</p></div></div>)}</div>
      <div className="inline-info review-info"><Icon name="shield"/> {mediaConnected?'La demo transfiere el video al almacenamiento privado local y verifica su huella y formato antes de simular. El archivo caduca a las 24 horas. No sale a redes.':connection==='connected'?'La demo envía la huella del video y los textos al backend local para validar la solicitud. Guarda el resultado, no el video ni los textos, y no contacta a las plataformas.':'La simulación no sube el video ni envía solicitudes a las plataformas.'}</div>
      <label className="consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>He revisado los destinos, el contenido y el modo demo. Confirmo la simulación.</span></label>
      <div className="modal-actions"><button className="secondary-button" onClick={closeReview}>Volver</button><button className="primary-button" disabled={!consent} onClick={confirm}>Simular publicación <Icon name="arrow"/></button></div>
    </div></div>}
  </div>
}

function Stat({icon,value,label,tone}:{icon:IconName;value:number;label:string;tone:string}) {
  return <div className="card stat-card"><span className={`stat-icon ${tone}`}><Icon name={icon}/></span><span className="stat-number">{value}</span><span className="stat-label">{label}</span></div>;
}
