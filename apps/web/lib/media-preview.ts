/** The preview only accepts browser-created object URLs on the app's own origin.
 * Validate the whole value, then reconstruct the opaque identifier using URI
 * encoding. Never assign a user-controlled string directly to a media src. */
export const PREVIEW_URL_ERROR='No pudimos crear una vista previa local segura. Elegí otro video.';
const uuidShape=/^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/u;
export function validatePreviewUrl(raw:unknown,origin:unknown):string|null {
  if(typeof raw!=='string'||typeof origin!=='string')return null;
  try{
    const expected=new URL(origin);
    if(expected.origin!==origin||!['http:','https:'].includes(expected.protocol))return null;
    const parsed=new URL(raw);
    if(parsed.protocol!=='blob:'||parsed.origin!==expected.origin||parsed.search||parsed.hash)return null;
    const prefix='blob:'+expected.origin+'/';
    if(!raw.startsWith(prefix))return null;
    const id=raw.slice(prefix.length);
    if(!uuidShape.test(id))return null;
    return prefix+encodeURIComponent(id);
  }catch{return null;}
}

export function createLocalPreviewUrl(file:File,origin:string):string{
  let raw:unknown;
  try{
    raw=URL.createObjectURL(file);
    const safe=validatePreviewUrl(raw,origin);
    if(safe)return safe;
  }catch{/* fixed user-facing error; do not expose browser internals */}
  if(typeof raw==='string'&&raw.startsWith('blob:')){try{URL.revokeObjectURL(raw);}catch{}}
  throw new Error(PREVIEW_URL_ERROR);
}
