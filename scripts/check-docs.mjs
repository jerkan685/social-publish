import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const md = ['README.md', 'AGENTS.md', 'SECURITY.md', ...readdirSync(join(root,'docs')).filter(x=>x.endsWith('.md')).map(x=>'docs/'+x), 'apps/api/README.md', 'apps/web/README.md'];
const skillsDir=join(root,'.agents','skills');
const skillNames=readdirSync(skillsDir,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>x.name);
assert.ok(skillNames.length>=6,'Expected at least six reusable project skills');
for(const name of skillNames){
  const path='.agents/skills/'+name+'/SKILL.md';
  md.push(path);
  const raw=readFileSync(join(root,path),'utf8');
  const header=raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(header,'Missing SKILL frontmatter: '+path);
  assert.match(header[1],new RegExp('^name:\\s*'+name+'\\s*$','m'),path);
  assert.match(header[1],/^description:\s*\S+/m,path);
}
let links=0;
for(const rel of md){
  const path=join(root,rel);
  let fenced=false;
  const content=readFileSync(path,'utf8').split(/\r?\n/).filter(line=>{
    if(line.trimStart().startsWith('```')){fenced=!fenced; return false;}
    return !fenced;
  }).join('\n');
  for(const match of content.matchAll(/\]\(([^)]+)\)/g)){
    const link=match[1].split('#')[0].trim();
    if(!link||/^[a-z]+:/i.test(link)||link.startsWith('//'))continue;
    const target=resolve(dirname(path),decodeURIComponent(link));
    assert.ok(target===root||!relative(root,target).startsWith('..'),'Escaping local link '+rel+' → '+link);
    assert.ok(existsSync(target),'Broken local link '+rel+' → '+link);
    links++;
  }
}
console.log(`Documentación OK: ${md.length} Markdown, ${skillNames.length} skills, ${links} enlaces locales válidos.`);
