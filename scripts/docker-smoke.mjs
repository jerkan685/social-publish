// Executed against real running containers (not a mock); uses only local demo services.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const development=process.argv.includes('--development');
const fileArgs=development?['-f','compose.yaml','-f','compose.dev.yaml']:['-f','compose.yaml'];
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:60_000}).trim();
const compose=(...args)=>docker('compose',...fileArgs,...args);
const inspect=service=>JSON.parse(docker('inspect',compose('ps','-q',service)))[0];
const runNode=(service,expression)=>compose('exec','-T',service,'node','-e',expression);
let checks=0;
const check=(message,fn)=>{fn();checks++;console.log(`PASS ${message}`);};
const web=inspect('web');const api=inspect('api');
for(const [service,container] of [['web',web],['api',api]]){
  check(`${service} healthy`,()=>assert.equal(container.State.Health.Status,'healthy'));
  check(`${service} uid non-root`,()=>assert.equal(runNode(service,'console.log(process.getuid())'),'1000'));
  check(`${service} capability drop and no privilege escalation`,()=>{
    assert(container.HostConfig.CapDrop.includes('ALL'));
    assert(container.HostConfig.SecurityOpt.some(value=>value.startsWith('no-new-privileges')));
  });
  check(`${service} root filesystem read-only policy`,()=>assert.equal(container.HostConfig.ReadonlyRootfs,!(development&&service==='web')));
  const size=Number(docker('image','inspect',container.Image,'--format','{{.Size}}'));
  console.log(`${service} image size (${development?'development':'runtime'}): ${(size/1024/1024).toFixed(1)} MiB`);
}
check('API has no external network and no published ports',()=>{
  assert.equal(api.HostConfig.NetworkMode,'none');
  assert.equal(Object.keys(api.HostConfig.PortBindings??{}).length,0);
});
const address=compose('port','web','3000');
check('web port published on IPv4 loopback only',()=>assert.match(address,/^127\.0\.0\.1:\d+$/));
const base=`http://${address}`;
const response=await fetch(base,{signal:AbortSignal.timeout(15_000)});
const html=await response.text();
check('web serves demo HTML with security headers',()=>{
  assert.equal(response.status,200);assert.match(html,/SocialPublish/i);
  assert.equal(response.headers.get('x-frame-options'),'DENY');
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.match(response.headers.get('content-security-policy')??'',/frame-ancestors 'none'/);
});
const assets=[...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"<>]+)"/g)].map(m=>m[1].replaceAll('&amp;','&')))];
assert(assets.length>0,'No referenced Next static assets');
for(const asset of assets){
  const r=await fetch(new URL(asset,base),{signal:AbortSignal.timeout(15_000)});
  assert(r.ok,`Static asset ${asset} status ${r.status}`);
  assert((await r.arrayBuffer()).byteLength>0,`Empty static asset: ${asset}`);
}
check(`all ${assets.length} referenced Next static assets load`,()=>{});
const optimizer=await fetch(base+'/_next/image',{signal:AbortSignal.timeout(5000)});
check('unused Next image optimizer is disabled',()=>assert.equal(optimizer.status,404));
const health=JSON.parse(runNode('api',"fetch('http://127.0.0.1:3001/v1/health').then(async r=>{if(!r.ok)process.exit(1);console.log(JSON.stringify(await r.json()))}).catch(()=>process.exit(1))"));
check('API simulated health explicitly disables integrations',()=>assert.deepEqual(health,{status:'ok',mode:'simulation',integrationsEnabled:false}));
const forbidden=runNode('api',"require('node:http').get({hostname:'127.0.0.1',port:3001,path:'/v1/health',headers:{Host:'untrusted.example'}},r=>{console.log(r.statusCode);r.resume()}).on('error',()=>process.exit(1))");
check('API still rejects untrusted host',()=>assert.equal(forbidden,'403'));
if(!development){
  check('web runtime excludes Playwright/TypeScript tooling',()=>assert.equal(runNode('web',"for(const m of ['playwright','typescript']){try{require.resolve(m);process.exit(1)}catch{}}console.log('pruned')"),'pruned'));
  check('API runtime excludes TypeScript compiler',()=>assert.equal(runNode('api',"try{require.resolve('typescript');process.exit(1)}catch{}console.log('pruned')"),'pruned'));
}
console.log(`Docker smoke checks: ${checks}/${checks} PASS (${development?'development':'runtime'}). No provider calls.`);
