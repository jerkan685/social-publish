import type { SVGProps } from 'react';
export type IconName = 'home'|'compose'|'history'|'analytics'|'calendar'|'link'|'help'|'chevron'|'plus'|'upload'|'film'|'check'|'close'|'alert'|'clock'|'refresh'|'play'|'arrow'|'shield'|'globe'|'more'|'image'|'eye'|'menu'|'instagram'|'facebook'|'tiktok'|'threads'|'youtube'|'bilibili'|'sparkles';
const paths: Record<Exclude<IconName,'instagram'|'facebook'|'tiktok'|'threads'|'youtube'|'bilibili'>,React.ReactNode> = {
  home:<><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></>,
  compose:<><path d="M12 20H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10M16 3l4 4-8 8-5 1 1-5z"/></>,
  history:<><path d="M3 12a9 9 0 1 0 2.4-6.1L3 9m0-5v5h5m4-3v6l4 2"/></>,
  analytics:<><path d="M3 20h18M5 16v-5m4 5V7m5 9V4m5 12V2"/></>,
  calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
  link:<><path d="m10 13 4-4M8.7 15.3 7 17a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2.3.7L15 7a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0" transform="translate(1 -1)"/></>,
  help:<><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .5-1 1.4-1 2m0 3h.01"/></>,
  chevron:<path d="m9 18 6-6-6-6"/>, plus:<path d="M12 5v14M5 12h14"/>,
  upload:<><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></>,
  film:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/></>,
  check:<path d="m5 12 4 4 10-10"/>, close:<path d="m6 6 12 12M18 6 6 18"/>,
  alert:<><path d="M12 3 2.5 20h19L12 3zM12 9v4m0 3h.01"/></>,
  clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  refresh:<path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5m-4 6a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/>,
  play:<path d="m8 5 12 7-12 7z"/>, arrow:<path d="M4 12h16m-6-6 6 6-6 6"/>,
  shield:<><path d="M12 3 3 7v5c0 5 6 9 9 9 3 0 9-4 9-9V7l-9-4z"/><path d="m8 12 3 3 5-6"/></>,
  globe:<><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  more:<><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></>,
  image:<><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m3 18 5-5 4 4 4-6 5 7"/></>,
  eye:<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>,
  menu:<path d="M3 5h18M3 12h18M3 19h18"/>,
  sparkles:<><path d="M12 2v5m0 10v5M2 12h5m10 0h5m-17-7 4 4m6 6 4 4M5 19l4-4m6-6 4-4"/></>,
};
export function Icon({name,...props}: SVGProps<SVGSVGElement>&{name:IconName}) {
  if (name==='facebook') return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}><path d="M13.7 22v-9.2h3l.45-3.55H13.7V7c0-1 .3-1.7 1.75-1.7h1.86V2.14A20 20 0 0 0 14.6 2c-2.69 0-4.54 1.64-4.54 4.65v2.6H7v3.55h3.06V22z"/></svg>;
  if (name==='instagram') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".9" strokeWidth="1.4"/></svg>;
  if (name==='tiktok') return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}><path d="M14.1 2h3a5.1 5.1 0 0 0 4.4 4.5v3.2A8.2 8.2 0 0 1 17 8v8a6 6 0 1 1-5.2-6v3.2a2.9 2.9 0 1 0 2.3 2.8z"/></svg>;
  if (name==='threads') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d="M19 11.4c-.3-4.3-3.1-7.4-7.1-7.4-4.4 0-7.4 3.4-7.4 8s3 8 7.5 8c2.6 0 4.7-.9 6-2.5"/><path d="M15.6 11.7c0-2.1-1.3-3.4-3.4-3.4-1.8 0-3.1 1-3.4 2.4"/><path d="M15.6 11.7c0 2.7-1.4 4.3-3.7 4.3-1.6 0-2.8-.9-2.8-2.2 0-1.4 1.3-2.3 3.4-2.3 1.4 0 2.5.4 3.1 1.1.3-2.5 3.4-2.1 3.4 1.1"/></svg>;
  if (name==='youtube') return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}><path d="M21.8 7.4a2.7 2.7 0 0 0-1.9-1.9C18.2 5 12 5 12 5s-6.2 0-7.9.5a2.7 2.7 0 0 0-1.9 1.9C1.7 9.1 1.7 12 1.7 12s0 2.9.5 4.6a2.7 2.7 0 0 0 1.9 1.9C5.8 19 12 19 12 19s6.2 0 7.9-.5a2.7 2.7 0 0 0 1.9-1.9c.5-1.7.5-4.6.5-4.6s0-2.9-.5-4.6zM10 15.1V8.9l5.2 3.1z"/></svg>;
  if (name==='bilibili') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d="m8 4 2.5 3M16 4l-2.5 3"/><rect x="3.5" y="7" width="17" height="12.5" rx="3"/><path d="M9 12v2M15 12v2"/></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}
