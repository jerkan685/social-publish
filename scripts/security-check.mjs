import {readFileSync,readdirSync,statSync,realpathSync} from 'node:fs';
import {resolve,dirname,relative,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const patterns=[
 ['private_key',/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED |DSA )?PRIVATE KEY-----/u],
 ['github_token',/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/u],
 ['cloud_key',/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{35}\b/u],
 ['bearer_jwt',/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/u],
 ['embedded_secret',/\b(?:client_secret|clientSecret|api_key|apiKey|access_token|accessToken|refresh_token|refreshToken|password)\b["']?\s*[:=]\s*["'][A-Za-z0-9_./+=-]{24,}["']/iu],
];
export function scanText(text){
 return patterns.filter(([,regex])=>regex.test(text)).map(([id])=>id);
}
export function isSensitivePath(path){
 const name=path.split('/').at(-1)??'';
 if(path.split('/').includes('.local-secrets')||['demo-db-password','demo-api-key','demo-oauth-vault-key','social-rate-limit-key'].includes(name))return true;
 if(/^\.env(?:\..+)?$/i.test(name)&&name!=='.env.example')return true;
 return /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(name)||/^(?:id_rsa|id_ed25519|credentials\.json)$/i.test(name);
}
export function checkWorkflow(text){
 const issues=[];
 if(!/^permissions:\s*\n {2}contents: read\s*\n(?:[a-zA-Z_-]|$)/m.test(text))issues.push('permissions_not_read_only');
 if(/\b(?:pull_request_target|workflow_run)\b/m.test(text))issues.push('privileged_trigger');
 if(/^[ \t]+permissions\s*:/m.test(text))issues.push('job_permission_override');
 if(/\bsecrets\s*(?:\.|\[)/i.test(text))issues.push('secret_reference');
 if(!/^\s*persist-credentials:\s*false\s*$/m.test(text))issues.push('checkout_credentials');
 const uses=[...text.matchAll(/^\s*uses:\s*([^\s#]+)\s*(?:#.*)?$/gm)].map(m=>m[1]);
 if(!uses.length||uses.some(v=>!/@[a-f0-9]{40}$/.test(v)))issues.push('action_not_pinned');
 return issues;
}
const ignored=new Set(['.git','node_modules','.next','dist','out','coverage','.npm','playwright-report','test-results']);
function sourcePaths(root){
 try{
   const gitRoot=execFileSync('git',['rev-parse','--show-toplevel'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
   if(realpathSync(gitRoot)===realpathSync(root))return execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 }catch{}
 // Local scratch checkout may not have its own Git metadata; scan only this
 // project's source tree and skip generated/cache directories.
 function walk(dir){
   const found=[];
   for(const item of readdirSync(dir,{withFileTypes:true})){
     if(ignored.has(item.name)||item.isSymbolicLink())continue;
     const p=join(dir,item.name);
     if(item.isDirectory())found.push(...walk(p));else if(item.isFile())found.push(relative(root,p).split('\\').join('/'));
   }
   return found;
 }
 return walk(root);
}
export function securityCheck(root){
 let files=0;const findings=[];
 for(const path of sourcePaths(root)){
   const full=resolve(root,path);
   if(relative(root,full).startsWith('..')){findings.push({path,check:'path_escape'});continue;}
   if(isSensitivePath(path)){findings.push({path,check:'sensitive_file'});continue;}
   const stat=statSync(full);if(!stat.isFile())continue;
   // Only supported visual assets are excluded, not media, archives or arbitrary binaries.
   if(/\.(?:png|jpe?g|gif|webp|ico|woff2?)$/i.test(path))continue;
   if(stat.size>2_000_000){findings.push({path,check:'oversized_source'});continue;}
   const bytes=readFileSync(full);if(bytes.includes(0)){findings.push({path,check:'unexpected_binary'});continue;}
   files++;
   for(const check of scanText(bytes.toString('utf8')))findings.push({path,check});
   if(/^\.github\/workflows\/.*\.ya?ml$/i.test(path))for(const check of checkWorkflow(bytes.toString('utf8')))findings.push({path,check});
 }
 return {files,findings};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const report=securityCheck(resolve(dirname(fileURLToPath(import.meta.url)),'..'));
 if(report.findings.length){for(const item of report.findings)console.error(`SECURITY ${item.path}: ${item.check}`);process.exitCode=1;}
 else console.log(`Security preflight OK: ${report.files} source files; no high-confidence markers or unsafe QA workflow policy found.`);
}
