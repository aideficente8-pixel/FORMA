import {handleBackups} from './backups.mjs';
import {handleGemini} from './gemini.mjs';
import {handlePings,getReachableUrls} from './pings.mjs';
import {handleSync} from './sync.mjs';
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,dirname,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../dist');
const apkFile=resolve(dirname(fileURLToPath(import.meta.url)),'../mobile/android/outputs/Forma-Android.apk');
const port=Number(process.env.FORMA_PORT||5199);
const listenHost=process.env.FORMA_HOST||'0.0.0.0';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json','.apk':'application/vnd.android.package-archive'};
const server=http.createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(await handlePings(req,res,pathname))return;
  if(await handleSync(req,res,pathname))return;
  if(await handleBackups(req,res,pathname))return;
  if(await handleGemini(req,res,pathname))return;
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end();}
  if(pathname==='/Forma-Android.apk'){
   const apk=await readFile(apkFile);
   res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Disposition':'attachment; filename="Forma-Android.apk"','Content-Length':apk.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   return res.end(req.method==='HEAD'?undefined:apk);
  }
  let file=resolve(root,'.'+pathname);
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
  if((await stat(file).catch(()=>null))?.isDirectory())file=resolve(file,'index.html');
  const data=await readFile(file);
  res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:data);
 }catch{res.writeHead(404);res.end('Not found');}
});
server.listen(port,listenHost,()=>{
 console.log(`Forma Budget disponibile su http://localhost:${port}`);
 const lan=getReachableUrls(port).filter(u=>!u.includes('localhost'));
 if(lan.length)console.log(`Bank Ping Ingest attivo anche su rete privata: ${lan.map(u=>`${u}/api/ingest/ping`).join(' · ')}`);
});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>process.exit(0)));
