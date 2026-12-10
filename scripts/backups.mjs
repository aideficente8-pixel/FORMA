import {mkdir,readFile,writeFile,readdir,rename,unlink,stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {isLocalRequest} from './local-request.mjs';
const root=join(homedir(),'Library','Application Support','Forma','Backups');
const queues=new Map();
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
function valid(data){return data?.version===1&&Array.isArray(data.transactions)&&Array.isArray(data.debts)&&Array.isArray(data.tags)}
export async function handleBackups(req,res,path){
 if(!path.startsWith('/api/backups'))return false;
 const host=req.headers.host,origin=req.headers.origin;
 if(!isLocalRequest(req)||!['localhost:5199','127.0.0.1:5199'].includes(host)||origin&&origin!==`http://${host}`){json(res,403,{error:'Origine non autorizzata'});return true}
 try{
  await mkdir(root,{recursive:true,mode:0o700});
  if(req.method==='POST'&&path==='/api/backups'){
   if(origin!==`http://${host}`||!String(req.headers['content-type']).startsWith('application/json')){json(res,403,{error:'Richiesta non autorizzata'});return true}
   let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>16*1024*1024){json(res,413,{error:'Backup troppo grande'});return true}}
   const {workspaceId,revision,data}=JSON.parse(body);if(!/^[a-zA-Z0-9-]{10,80}$/.test(workspaceId)||!Number.isSafeInteger(revision)||revision<0||!valid(data)){json(res,400,{error:'Backup non valido'});return true}
   const task=async()=>{const dir=join(root,workspaceId);await mkdir(dir,{recursive:true,mode:0o700});const serialized=JSON.stringify(data),hash=createHash('sha256').update(serialized).digest('hex');let previous;try{previous=JSON.parse(await readFile(join(dir,'index.json'),'utf8'))}catch{}
    if(previous&&previous.revision>revision)return {saved:false,at:previous.at};if(previous?.hash===hash)return {saved:true,at:previous.at};
    const at=new Date().toISOString(),name=`${Date.now()}-${randomUUID()}.json`;const record={workspaceId,revision,at,data};const tmp=join(dir,name+'.tmp');await writeFile(tmp,JSON.stringify(record),{mode:0o600});await rename(tmp,join(dir,name));await writeFile(join(dir,'index.json.tmp'),JSON.stringify({name,hash,at,revision}),{mode:0o600});await rename(join(dir,'index.json.tmp'),join(dir,'index.json'));
    const files=(await readdir(dir)).filter(f=>/^\d+-[a-f0-9-]+\.json$/.test(f)).sort().reverse();const keep=new Set(files.slice(0,40)),days=new Set();for(const file of files){const day=new Date(Number(file.split('-')[0])).toISOString().slice(0,10);if(days.size<30&&!days.has(day)){keep.add(file);days.add(day)}}for(const file of files)if(!keep.has(file))await unlink(join(dir,file));return {saved:true,at};
   };const prior=queues.get(workspaceId)||Promise.resolve();const pending=prior.catch(()=>{}).then(task);queues.set(workspaceId,pending);try{json(res,200,await pending)}finally{if(queues.get(workspaceId)===pending)queues.delete(workspaceId)}return true;
  }
  if(req.method==='GET'&&path==='/api/backups'){
   const query=new URL(req.url,'http://localhost').searchParams,workspace=query.get('workspace');const result=[];
   for(const workspaceId of await readdir(root)){if(workspace&&workspace!==workspaceId)continue;if(!/^[a-zA-Z0-9-]{10,80}$/.test(workspaceId))continue;const dir=join(root,workspaceId);if(!(await stat(dir)).isDirectory())continue;for(const name of await readdir(dir)){if(!/^\d+-[a-f0-9-]+\.json$/.test(name))continue;try{const item=JSON.parse(await readFile(join(dir,name),'utf8'));result.push({id:workspaceId+'/'+name,at:item.at,revision:item.revision,transactions:item.data.transactions.length,debts:item.data.debts.length,savings:item.data.savingsEntries?.length||0})}catch{}}}
   json(res,200,{backups:result.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,100)});return true;
  }
  if(req.method==='GET'&&path.startsWith('/api/backups/')){const id=path.slice('/api/backups/'.length);if(!/^[a-zA-Z0-9-]{10,80}\/\d+-[a-f0-9-]+\.json$/.test(id)){json(res,400,{error:'Backup non valido'});return true}const item=JSON.parse(await readFile(join(root,id),'utf8'));json(res,200,item);return true}
  json(res,405,{error:'Operazione non disponibile'});return true;
 }catch{json(res,500,{error:'Backup locale non disponibile'});return true}
}
