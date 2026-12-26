import { PLATFORMS, type Platform } from './demo.ts';

export const ONBOARDING_KEY='socialpublish.demo.onboarding.v1';
export type GuideStep=0|1|2|3;
export type GuideStatus='in_progress'|'completed'|'skipped';
export type GuideState={version:1;step:GuideStep;status:GuideStatus;destinations:Platform[]};
export function newGuide():GuideState {return {version:1,step:0,status:'in_progress',destinations:[...PLATFORMS]};}

export function restoreGuide(raw:string|null):GuideState {
  if(!raw||raw.length>2048)return newGuide();
  try{
    const v:unknown=JSON.parse(raw);
    if(!v||typeof v!=='object'||Array.isArray(v))return newGuide();
    const x=v as Record<string,unknown>;
    if(x.version!==1||!Number.isInteger(x.step)||Number(x.step)<0||Number(x.step)>3||
       (x.status!=='in_progress'&&x.status!=='completed'&&x.status!=='skipped')||
       !Array.isArray(x.destinations)||x.destinations.length>PLATFORMS.length||
       x.destinations.some(p=>!PLATFORMS.includes(p))||
       new Set(x.destinations).size!==x.destinations.length||
       (x.status==='completed'&&x.step!==3)) return newGuide();
    return {version:1,step:x.step as GuideStep,status:x.status as GuideStatus,
      destinations:PLATFORMS.filter(p=>(x.destinations as Platform[]).includes(p))};
  }catch{return newGuide();}
}
export function advanceGuide(state:GuideState):GuideState {
  if(state.status!=='in_progress')return state;
  if(state.step===3)return {...state,status:'completed'};
  return {...state,step:(state.step+1) as GuideStep};
}
export function backGuide(state:GuideState):GuideState {
  return state.status==='in_progress'&&state.step>0?{...state,step:(state.step-1) as GuideStep}:state;
}
export function skipGuide(state:GuideState):GuideState {
  return state.status==='in_progress'?{...state,status:'skipped'}:state;
}
export function reopenGuide(state:GuideState):GuideState {
  return {...state,step:0,status:'in_progress',destinations:[...state.destinations]};
}
export function toggleGuideDestination(state:GuideState,platform:Platform):GuideState {
  if(state.status!=='in_progress'||state.step!==1||!PLATFORMS.includes(platform))return state;
  const chosen=state.destinations.includes(platform);
  return {...state,destinations:PLATFORMS.filter(p=>chosen?p!==platform&&state.destinations.includes(p):p===platform||state.destinations.includes(p))};
}
