import {cp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const stage=fileURLToPath(new URL('../.web-build/',import.meta.url));
await rm(stage,{recursive:true,force:true});
await mkdir(stage,{recursive:true});
try{
 for(const name of ['src','public','index.html','package.json','vite.config.ts']){
  await cp(join(root,name),join(stage,name),{recursive:true});
 }
 for(const envName of ['.env','.env.local','.env.production']){
  await cp(join(root,envName),join(stage,envName)).catch(()=>{});
 }
 await symlink(join(root,'node_modules'),join(stage,'node_modules'),'dir');
 const entry=join(stage,'src/main.tsx');
 let source=await readFile(entry,'utf8');
 const brand=source.match(/<button\s+className=\{`brand[^]*?<\/button>/);
 const mobile=source.match(/<button\s+className=\{`mobile-ai-link[^]*?<\/button>/);
 const workspace=source.match(/\{view\s*===\s*'AI Gemini'\s*&&\s*\(?[\s\S]*?<AiWorkspace[\s\S]*?\/>\s*\)?\}/);
 if(!brand||!mobile||!workspace)throw Error('Struttura UI cambiata: verificare esclusione Gemini Android');
 source=source.replace(brand[0],'<div className="brand" aria-label="Forma"><Flower size={33}/></div>')
  .replace(mobile[0],'').replace(workspace[0],'')
  .replace(/const AiWorkspace\s*=\s*lazy\(\(\)\s*=>\s*import\('\.\/AiWorkspace'\)\);/,'');
 await writeFile(entry,source);
 const htmlFile=join(stage,'index.html');
 const html=await readFile(htmlFile,'utf8');
 await writeFile(htmlFile,html.replace(/<script[^>]*mcp\.figma\.com[^>]*><\/script>/i,''));
 execFileSync(join(root,'node_modules/.bin/vite'),['build','--outDir',resolve(stage,'../www'),'--emptyOutDir'],{cwd:stage,stdio:'inherit'});
}finally{
 await rm(stage,{recursive:true,force:true});
}
