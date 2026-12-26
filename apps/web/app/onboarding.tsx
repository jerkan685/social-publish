'use client';

import { useEffect,useRef } from 'react';
import { Icon, type IconName } from './icons';
import { PLATFORMS,PLATFORM_INFO,type Platform } from '../lib/demo';
import { type GuideState } from '../lib/onboarding';

const steps=[
  {title:'Bienvenida',short:'Comienza',icon:'sparkles'},
  {title:'Tus redes',short:'Destinos',icon:'link'},
  {title:'Tu primer video',short:'Publicación',icon:'film'},
  {title:'Listo',short:'A crear',icon:'check'},
] as const;

const details:Record<Platform,{description:string;feature:string}>={
  instagram:{description:'Tu cuenta profesional y tus Reels en un mismo espacio.',feature:'Autorización independiente · Reels'},
  facebook:{description:'Elige la página de Facebook donde quieres compartir videos.',feature:'Autorización independiente · Reels'},
  tiktok:{description:'Prepara tus videos para TikTok y publícalos según los permisos disponibles.',feature:'Borrador en demo · Direct Post sujeto a aprobación'},
  threads:{description:'Publica videos en tu perfil personal o de creador de Threads.',feature:'Autorización independiente · Video hasta 500 caracteres'},
  youtube:{description:'Sube videos verticales a tu canal personal o de marca como YouTube Shorts.',feature:'Autorización Google OAuth · Visibilidad explícita'},
  bilibili:{description:'Sube y envía videos a tu cuenta de Bilibili mediante Open Platform.',feature:'Autorización Bilibili Open Platform · Sujeto a moderación'},
};
function Logo(){return <div className="guide-brand"><span className="guide-brand-icon"><svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M8 20 14.8 7.5l4.2 8.2 5.5-3.7L21 25l-5.2-5.4-3.6 4.9z" fill="white"/><circle cx="24.4" cy="7.5" r="2.4" fill="#C4B5FD"/></svg></span><span>Social<span>Publish.</span><small>STUDIO</small></span></div>}
function NetworkMark({platform}:{platform:Platform}) {return <span className={`platform-icon ${platform}`}><Icon name={platform}/></span>}
function Feature({icon,title,text}:{icon:IconName;title:string;text:string}){return <div className="guide-feature"><span><Icon name={icon}/></span><div><strong>{title}</strong><p>{text}</p></div></div>}
function HeroArt({step}:{step:number}) {
  return <div className="guide-art" aria-hidden="true">
    <span className="guide-orbit a"/><span className="guide-orbit b"/><span className="guide-orbit c"/>
    <div className="guide-device">
      <div className="guide-device-top"><span/><i/><span/></div>
      <div className="guide-device-video"><div className="guide-video-decoration"/><span className="guide-video-play"><Icon name="play"/></span><b>Tu próximo<br/>gran video.</b><small>01:00 · Vertical</small></div>
      <div className="guide-device-caption"><span/><div><i/><i/></div></div>
    </div>
    <div className="guide-float ig"><NetworkMark platform="instagram"/><div><strong>Instagram</strong><small>Reels</small></div><span className="guide-float-check"><Icon name="check"/></span></div>
    <div className="guide-float fb"><NetworkMark platform="facebook"/><div><strong>Facebook</strong><small>Reels</small></div><span className="guide-float-check"><Icon name="check"/></span></div>
    <div className="guide-float tt"><NetworkMark platform="tiktok"/><div><strong>TikTok</strong><small>Borrador</small></div><span className="guide-float-check"><Icon name="check"/></span></div>
    <div className="guide-art-badge"><Icon name={steps[step].icon}/><span>Tu contenido, tu control.</span></div>
  </div>;
}

type Props={state:GuideState;onNext:()=>void;onBack:()=>void;onSkip:()=>void;onToggle:(p:Platform)=>void;reopened:boolean;storageWarning?:string};
export function Onboarding({state,onNext,onBack,onSkip,onToggle,reopened,storageWarning}:Props) {
  const titleRef=useRef<HTMLHeadingElement>(null);
  const {step,destinations}=state;
  useEffect(()=>{titleRef.current?.focus({preventScroll:true});window.scrollTo(0,0);},[step]);
  const title=['Un video.\nMuchas posibilidades.','Conecta a tu ritmo.','Crea una vez.\nPublica con confianza.','¡Todo listo para empezar!'][step];
  return <main className="guide-shell" aria-labelledby="guide-title">
    <aside className="guide-hero">
      <Logo/>
      <div className="guide-hero-copy"><div className="guide-hero-tag"><span/> PUBLICA SIN COMPLICACIONES</div><h2>Tu contenido.<br/><span>En más lugares.</span></h2><p>Haz crecer tu presencia sin repetir el mismo trabajo en cada red.</p></div>
      <HeroArt step={step}/>
      <div className="guide-hero-foot"><span><Icon name="shield"/> Privado y bajo tu control</span><span>SocialPublish · Studio</span></div>
    </aside>
    <section className="guide-content">
      <header className="guide-top"><div className="guide-mobile-logo"><Logo/></div><span className="guide-demo"><span/> MODO DEMO</span><button className="guide-skip" onClick={onSkip}>{reopened?'Volver al panel':'Saltar por ahora'} <Icon name="arrow"/></button></header>
      <div className="guide-inner">
        <nav className="guide-steps" aria-label="Progreso de bienvenida">
          {steps.map((s,i)=><div key={s.title} className={`guide-step ${i===step?'current':i<step?'done':''}`} aria-current={i===step?'step':undefined}><span>{i<step?<Icon name="check"/>:i+1}</span><div><strong>{s.short}</strong><small>{s.title}</small></div></div>)}
        </nav>
        <div className="guide-meter" aria-hidden="true"><i style={{width:`${(step+1)*25}%`}}/></div>
        {storageWarning&&<div className="guide-info" role="alert"><Icon name="alert"/><p>{storageWarning}</p></div>}
        <div className="guide-body">
          <div className="guide-eyebrow"><Icon name={steps[step].icon}/> PASO {step+1} DE 4 · {steps[step].title.toUpperCase()}</div>
          <h1 ref={titleRef} tabIndex={-1} id="guide-title">{title.split('\n').map((line,i)=><span key={line} className={i?'guide-title-accent':''}>{line}</span>)}</h1>
          {step===0&&<>
            <p className="guide-intro">Bienvenido a SocialPublish. En unos segundos vas a descubrir cómo preparar un video y distribuirlo a Instagram, Facebook, TikTok, Threads, YouTube Shorts y Bilibili desde un único panel.</p>
            <div className="guide-feature-list">
              <Feature icon="upload" title="Sube una sola vez" text="Previsualiza el archivo y prepara el contenido sin repetir cargas."/>
              <Feature icon="link" title="Redes independientes" text="Cada cuenta conserva su autorización, opciones y estado."/>
              <Feature icon="shield" title="Tú decides cuándo" text="Revisa todo antes de confirmar. Nada se publica a tus espaldas."/>
            </div>
          </>}
          {step===1&&<>
            <p className="guide-intro">Elige las redes con las que te gustaría empezar. Cada conexión conservará su propia autorización: no necesitas vincularlas entre sí.</p>
            <div className="guide-platform-list">
              {PLATFORMS.map(platform=><label className={`guide-platform ${destinations.includes(platform)?'selected':''}`} key={platform}>
                <NetworkMark platform={platform}/><span className="guide-platform-text"><strong>{PLATFORM_INFO[platform].name}</strong><small>{details[platform].description}</small><em>{details[platform].feature}</em></span>
                <input type="checkbox" checked={destinations.includes(platform)} onChange={()=>onToggle(platform)} aria-label={`Incluir ${PLATFORM_INFO[platform].name} en mi guía`}/><i className="guide-check"><Icon name="check"/></i>
              </label>)}
            </div>
            <div className="guide-info"><Icon name="shield"/><p><strong>Sin iniciar sesión todavía.</strong> Esta es una demostración. Cuando estén habilitadas las APIs, cada red abrirá su autorización oficial por separado. No solicitamos contraseñas.</p></div>
          </>}
          {step===2&&<>
            <p className="guide-intro">El flujo es sencillo y te mantiene informado en cada momento. La vista previa se adapta a cada destino y siempre tendrás una revisión final.</p>
            <div className="guide-process"><Feature icon="upload" title="01 · Elige tu archivo" text="Video local, vista previa y validación antes de enviarlo."/><Feature icon="compose" title="02 · Personaliza cada red" text="Usa un texto común o variantes individuales por plataforma."/><Feature icon="eye" title="03 · Revisa y confirma" text="Visualiza cuenta, contenido, texto y modo de publicación."/><Feature icon="history" title="04 · Sigue los resultados" text="Si una red falla, las demás conservan su resultado y no se duplican."/></div>
            <div className="guide-info"><Icon name="help"/><p>TikTok aparece como borrador en la demo. La publicación directa pública necesita elegibilidad y aprobación.</p></div>
          </>}
          {step===3&&<>
            <p className="guide-intro">Ya conoces el recorrido. Puedes cambiar tus destinos, volver a esta guía o empezar una publicación de demostración cuando quieras.</p>
            <div className="guide-finish"><div className="guide-finish-check"><Icon name="check"/></div><div><strong>Tu espacio de trabajo está listo</strong><p>{destinations.length===0?'Sin redes elegidas por ahora. Podrás añadir destinos en el panel.':`${destinations.length} ${destinations.length===1?'red elegida':'redes elegidas'} como preferencia inicial. Aún no hay ninguna cuenta real vinculada.`}</p><div className="guide-finish-networks">{destinations.map(p=><span key={p}><NetworkMark platform={p}/>{PLATFORM_INFO[p].name}</span>)}</div></div></div>
            <div className="guide-info"><Icon name="shield"/><p><strong>Un recordatorio:</strong> la guía no vincula cuentas ni publica contenido real. Solo prepara tu experiencia de demostración.</p></div>
          </>}
        </div>
        <footer className="guide-actions"><div>{step>0?<button className="guide-back" onClick={onBack}><Icon name="arrow"/> Atrás</button>:<span className="guide-duration"><Icon name="clock"/> Aproximadamente 1 minuto</span>}</div><button className="guide-primary" onClick={onNext}>{step===0?'Comenzar':step===3?'Ir al panel':'Continuar'} <Icon name="arrow"/></button></footer>
      </div>
      <footer className="guide-foot"><Icon name="shield"/> Tu privacidad primero. Las publicaciones reales requieren autorización explícita.</footer>
    </section>
  </main>;
}
