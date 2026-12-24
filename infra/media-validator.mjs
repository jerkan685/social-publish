import {readdir,lstat,writeFile,rename,rm} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {MEDIA_UUID,parseProbe} from '../packages/domain/src/media.ts';
const root=process.env.SOCIAL_MEDIA_ROOT;
if(!root||!isAbsolute(root))throw new Error('Private media root required');
const incoming=resolve(root,'incoming');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function probe(path){
 return new Promise((resolve,reject)=>execFile('/usr/bin/ffprobe',['-v','error','-max_alloc','67108864','-enable_drefs','0','-use_absolute_path','0','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm','-probesize','5000000','-analyzeduration','5000000','-select_streams','V:0','-show_entries','format=format_name,duration:stream=codec_name,width,height','-of','json','-i',path],{timeout:10000,maxBuffer:64*1024,killSignal:'SIGKILL',env:{PATH:'/usr/bin:/bin',LANG:'C'}},(err,stdout)=>{if(err)return reject(new Error('Media probe failed'));try{resolve(parseProbe(JSON.parse(stdout)));}catch{reject(new Error('Media probe rejected'));}}));
}
let running=true;process.on('SIGTERM',()=>{running=false;});process.on('SIGINT',()=>{running=false;});
async function runJob(id){
 if(!MEDIA_UUID.test(id))return;
 const dir=join(incoming,id),source=join(dir,'video.bin'),ready=join(dir,'input.ready'),report=join(dir,'report.json');
 try{
  if(!(await lstat(dir)).isDirectory()||!(await lstat(ready)).isFile()||!(await lstat(source)).isFile())return;
  try{await lstat(report);return;}catch(e){if(e.code!=='ENOENT')return;}
  let result;try{result={ok:true,info:await probe(source)};}catch{result={ok:false};}
  const tmp=join(dir,'report-'+randomUUID()+'.tmp');
  try{await writeFile(tmp,JSON.stringify(result),{mode:0o640,flag:'wx'});await rename(tmp,report);}finally{await rm(tmp,{force:true}).catch(()=>{});}
 }catch{/* API cleans abandoned jobs; no input paths, bytes or decoder errors are logged. */}
}
async function loop(){
 while(running){try{const st=await lstat(incoming);if(st.isDirectory()){for(const entry of await readdir(incoming,{withFileTypes:true})){if(!running)break;if(entry.isDirectory())await runJob(entry.name);}}}catch{}await pause(150);}
}
if(process.argv[1]&&resolve(process.argv[1])===new URL(import.meta.url).pathname)await loop();
