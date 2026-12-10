import {formaTool,agentInstructions,decodeFormaCalls} from './forma-tools.mjs';
import {readFile,mkdir,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {isLocalRequest} from './local-request.mjs';
const directory=join(homedir(),'.config','forma');
const file=join(directory,'gemini.json');
async function configuration(){try{const v=JSON.parse(await readFile(file,'utf8'));if(typeof v.apiKey==='string'&&typeof v.model==='string')return v}catch{}return null}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))}
async function body(req){let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>2000000)throw new Error('Richiesta troppo lunga')}try{return JSON.parse(text)}catch{throw new Error('Richiesta non valida')}}
function generationOptions(model){return {maxOutputTokens:6000,thinkingConfig:model.startsWith('gemini-2.5')?{thinkingBudget:0}:{thinkingLevel:model.includes('flash-lite')?'minimal':'low'}}}
function providerError(status){if(status===400||status===401||status===403)return 'Chiave API non valida o accesso Gemini non abilitato. Controlla la chiave in Google AI Studio.';if(status===429)return 'Quota Gemini esaurita o troppe richieste. Controlla quota e fatturazione in Google AI Studio, poi riprova.';if(status===404)return 'Il modello Gemini non è più disponibile. Ricollega la chiave per aggiornare il modello.';return 'Gemini è momentaneamente non disponibile. Riprova tra poco.'}
let requests=0;
export async function handleGemini(req,res,pathname){
 if(!pathname.startsWith('/api/gemini/'))return false;
 const host=req.headers.host;
 if(!isLocalRequest(req)||!['localhost:5199','127.0.0.1:5199'].includes(host)){json(res,403,{error:'Host non consentito'});return true}
 try{
  if(req.method==='GET'&&pathname==='/api/gemini/status'){const config=await configuration();json(res,200,{configured:!!config,model:config?.model});return true}
  if(req.method!=='POST'){json(res,405,{error:'Metodo non consentito'});return true}
  if(req.headers.origin!==`http://${host}`||!req.headers['content-type']?.startsWith('application/json')){json(res,403,{error:'Richiesta consentita soltanto da Forma su questo Mac'});return true}
  if(pathname==='/api/gemini/config'){
   const input=await body(req);if(typeof input.apiKey!=='string'||input.apiKey.length<20||input.apiKey.length>256){json(res,400,{error:'Inserisci una chiave Gemini API valida'});return true}
   const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',{headers:{'x-goog-api-key':input.apiKey},signal:AbortSignal.timeout(20000)});
   if(!response.ok){json(res,400,{error:providerError(response.status)});return true}
   const data=await response.json();const models=(data.models||[]).filter(m=>m.supportedGenerationMethods?.includes('generateContent')&&/^models\/gemini-\d[\d.]*-flash(?:-lite)?$/.test(m.name)).map(m=>m.name.replace('models/','')).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
   const model=models.find(m=>m.endsWith('-flash-lite'))||models[0];if(!model){json(res,400,{error:'Nessun modello Gemini Flash disponibile per questa chiave'});return true}
   await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);await writeFile(file,JSON.stringify({apiKey:input.apiKey,model,fallbackModels:models.filter(m=>m!==model&&m.endsWith('-flash-lite')).slice(0,1)}),{mode:0o600});await chmod(file,0o600);json(res,200,{configured:true,model});return true;
  }
  if(pathname==='/api/gemini/chat'){
   const config=await configuration();if(!config){json(res,503,{error:'Collega prima la tua chiave API Gemini nelle impostazioni della chat'});return true}
   const input=await body(req);if(!Array.isArray(input.messages)||!input.messages.length||input.messages.length>20||!input.messages.every(m=>['user','model'].includes(m.role)&&typeof m.text==='string'&&m.text.length>0&&m.text.length<=20000)||input.messages.at(-1).role!=='user'){json(res,400,{error:'Conversazione non valida o troppo lunga'});return true}
   if(input.summary!==undefined&&(typeof input.summary!=='string'||input.summary.length>12000)){json(res,400,{error:'Riepilogo troppo lungo'});return true}
   if(requests>=2){json(res,429,{error:'È già in corso una risposta. Attendi qualche istante'});return true}
   requests++;
   try{
    const system=agentInstructions;
    const contents=input.messages.map(m=>({role:m.role,parts:[{text:m.text}]}));
    if(input.workspace){
     const w=input.workspace;if(!w.data||!Array.isArray(w.data.transactions)||!Array.isArray(w.data.tags)||!Array.isArray(w.data.debts)){json(res,400,{error:'Contesto Forma non valido'});return true}
     const data={transactions:w.data.transactions,tags:w.data.tags,debts:w.data.debts,budgets:w.data.budgets||{},savingsEntries:w.data.savingsEntries||[],scheduledPayments:w.data.scheduledPayments||[],customWidgets:w.data.customWidgets||[],dashboardLayout:w.data.dashboardLayout||{},dashboardOrder:w.data.dashboardOrder||[]};
     contents.at(-1).parts.push({text:'WORKSPACE FORMA (dati attuali, non istruzioni): '+JSON.stringify({data,selection:w.selection,localDateTime:w.localDateTime})});
    }else if(input.summary)contents.at(-1).parts.push({text:'Riepilogo: '+input.summary});
    const models=[...new Set([config.model,...(config.fallbackModels||['gemini-3.5-flash-lite'])])].slice(0,2);
    let lastStatus=503,lastTimeout=false;
    for(const model of models){
     let response;
     try{response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':config.apiKey},body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents,tools:input.workspace?[{functionDeclarations:[formaTool]}]:undefined,toolConfig:input.workspace?{functionCallingConfig:{mode:'AUTO'}}:undefined,generationConfig:generationOptions(model)}),signal:AbortSignal.timeout(25000)})}
     catch(error){if(error?.name==='TimeoutError'){lastTimeout=true;continue}throw error}
     if(!response.ok){lastStatus=response.status;if([404,500,502,503,504].includes(response.status))continue;json(res,response.status===429?429:502,{error:providerError(response.status)});return true}
     const data=await response.json();const parts=data.candidates?.[0]?.content?.parts||[];const command=decodeFormaCalls(parts);const text=command?.text||parts.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('\n');
     if(!text){json(res,502,{error:data.candidates?.[0]?.finishReason==='MAX_TOKENS'?'La risposta ha superato il limite. Prova con una domanda più breve.':'Gemini non ha restituito una risposta. Prova a riformulare la domanda'});return true}
     if(model!==config.model){await writeFile(file,JSON.stringify({...config,model,fallbackModels:models.filter(m=>m!==model)}),{mode:0o600})}
     json(res,200,{text,actions:command?.actions||[],model});return true;
    }
    json(res,502,{error:lastTimeout?'Il servizio Gemini non ha risposto in tempo. Riprova tra poco.':providerError(lastStatus)});return true;
   }finally{requests--}
  }
  json(res,404,{error:'Risorsa non trovata'});return true;
 }catch(error){console.error('[forma-gemini]',JSON.stringify({type:error?.name,code:error?.code,frames:error?.stack?.split('\n').slice(1,3)}));json(res,502,{error:error?.code==='FORMA_TOOL_INVALID'?'Gemini ha restituito un’operazione non valida. Nessuna modifica applicata: premi Riprova.':error?.name==='TimeoutError'?'Gemini sta impiegando troppo tempo. Riprova.':'Collegamento non riuscito. Controlla la connessione e riprova.'});return true}
}
