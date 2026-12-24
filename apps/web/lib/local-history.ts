'use client';

import {useEffect,useRef,useState} from 'react';
import {DEMO_HISTORY_KEY,restoreHistory,projectHistory,type Batch} from './demo';

const HISTORY_LOCK='socialpublish.demo.history.write.v1';
const READ_WARNING='No pudimos leer el historial local. Los nuevos cambios quedarán solo en esta pestaña.';
const WRITE_WARNING='No pudimos guardar el historial local. Los nuevos resultados quedan solo en esta pestaña.';
const INVALID_WARNING='Se descartaron registros locales dañados. No se consideran publicaciones completadas.';

/** This is client-only demo history, not the future durable worker store. */
export function useLocalHistory(enabled=true){
 const [history,setHistory]=useState<Batch[]>([]);
 const [warning,setWarning]=useState('');
 const [ready,setReady]=useState(false);
 const canonical=useRef<Batch[]>([]);
 const active=useRef(new Set<string>());
 const memoryOnly=useRef(false);
 const memoryOnlyReason=useRef('');
 const mounted=useRef(false);
 function warn(message:string){if(mounted.current)setWarning(message);}
 function degrade(message:string){memoryOnly.current=true;memoryOnlyReason.current=message;warn(message);}
 function readStored():Batch[]{
  if(memoryOnly.current)return canonical.current;
  try{
   const r=restoreHistory(localStorage.getItem(DEMO_HISTORY_KEY),{preserveProcessing:true});
   if(r.rejected)warn(INVALID_WARNING);
   return r.batches;
  }catch{degrade(READ_WARNING);return canonical.current;}
 }
 function publish(next:Batch[]){
  canonical.current=next;
  for(const id of active.current){const b=next.find(x=>x.id===id);if(!b||!b.targets.some(t=>t.status==='processing'))active.current.delete(id);}
  if(mounted.current)setHistory(projectHistory(next,active.current));
 }
 useEffect(()=>{
  mounted.current=true;
  if(!enabled){setReady(true);return()=>{mounted.current=false;};}
  // Read-only mount: failure to read must never replace unknown stored content.
  publish(readStored());setReady(true);
  const sync=(e:StorageEvent)=>{if(!memoryOnly.current&&(e.key===DEMO_HISTORY_KEY||e.key===null))publish(readStored());};
  window.addEventListener('storage',sync);
  return ()=>{mounted.current=false;window.removeEventListener('storage',sync);};
 },[]);
 async function mutate(transform:(previous:Batch[])=>Batch[]):Promise<boolean>{
  if(!enabled)return false;
  let started=false;
  function apply():boolean{
   started=true;
   if(!mounted.current)return false;
   let next:Batch[];
   try{next=transform(readStored()).slice(0,50);}catch{warn('No pudimos actualizar el historial de demostración.');return false;}
   if(!memoryOnly.current){try{localStorage.setItem(DEMO_HISTORY_KEY,JSON.stringify(next));}catch{degrade(WRITE_WARNING);}}
   else warn(memoryOnlyReason.current||WRITE_WARNING);
   publish(next);return true;
  }
  // Web Locks serializes read-modify-write across same-origin tabs where available.
  // In browsers without Web Locks, each operation reads the latest store immediately
  // before writing; that fallback is best effort, not a distributed guarantee.
  if(!memoryOnly.current&&typeof navigator!=='undefined'&&typeof navigator.locks?.request==='function'){
   try{return await navigator.locks.request(HISTORY_LOCK,apply);}
   catch{if(started){warn('No pudimos actualizar el historial de demostración.');return false;}return apply();}
  }
  return apply();
 }
 return {history,warning,ready,mutate,dismissWarning:()=>setWarning(''),markActive:(id:string)=>active.current.add(id),clearActive:()=>active.current.clear()};
}
