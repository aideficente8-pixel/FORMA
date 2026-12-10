import {useState,useEffect,useRef,useCallback,type Dispatch,type SetStateAction} from 'react';
import type {Database} from './types';
const key='forma-budget-v1',revKey='forma-data-revision',workspaceKey='forma-backup-workspace';
export type BackupStatus={state:'saving'|'saved'|'error';at?:string};
export default function useSyncedDatabase(initializer:()=>Database){
 const [db,rawSet]=useState(initializer),[backup,setBackup]=useState<BackupStatus>({state:'saving'}),[error,setError]=useState('');
 const ref=useRef(db),expected=useRef(''),revision=useRef(0),alive=useRef(true);ref.current=db;
 const workspace=useRef('');if(!workspace.current){try{workspace.current=localStorage.getItem(workspaceKey)||crypto.randomUUID();localStorage.setItem(workspaceKey,workspace.current)}catch{workspace.current=crypto.randomUUID()}}
 const save=useCallback(async(data:Database,rev:number)=>{setBackup(s=>({...s,state:'saving'}));try{const response=await fetch('/api/backups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:workspace.current,revision:rev,data})});if(!response.ok)throw Error();const result=await response.json();if(alive.current)setBackup({state:'saved',at:result.at})}catch{if(alive.current)setBackup(s=>({...s,state:'error'}))}},[]);
 const lock=useCallback(async(fn:()=>void)=>{if(navigator.locks)await navigator.locks.request('forma-save',fn);else fn()},[]);
 const setDb:Dispatch<SetStateAction<Database>>=useCallback(update=>{
  const base=expected.current;
  void lock(()=>{try{const stored=localStorage.getItem(key);let latest:Database=stored?JSON.parse(stored):ref.current;
    if(typeof update!=='function'&&stored&&base&&stored!==base){ref.current=latest;expected.current=stored;rawSet(latest);setError('Un’altra scheda ha aggiornato i dati. La modifica non è stata applicata: riprova.');return}
    const next=typeof update==='function'?(update as (db:Database)=>Database)(latest):update;
    const serialized=JSON.stringify(next),rev=Number(localStorage.getItem(revKey)||0)+1;localStorage.setItem(key,serialized);localStorage.setItem(revKey,String(rev));revision.current=rev;expected.current=serialized;ref.current=next;rawSet(next);setError('');void save(next,rev);
  }catch{setError('Salvataggio non riuscito. Esporta un backup prima di chiudere Forma.')}});
 },[lock,save]);
 useEffect(()=>{alive.current=true;void lock(()=>{try{const stored=localStorage.getItem(key);if(stored){expected.current=stored;const next=JSON.parse(stored);ref.current=next;rawSet(next)}else{expected.current=JSON.stringify(ref.current);localStorage.setItem(key,expected.current)}revision.current=Number(localStorage.getItem(revKey)||0);void save(ref.current,revision.current)}catch{setError('Salvataggio locale non disponibile')}});
  const onStorage=(event:StorageEvent)=>{if(event.key!==key||!event.newValue)return;try{const next=JSON.parse(event.newValue);expected.current=event.newValue;ref.current=next;rawSet(next);setError('')}catch{setError('Aggiornamento da un’altra scheda non leggibile')}};window.addEventListener('storage',onStorage);return()=>{alive.current=false;window.removeEventListener('storage',onStorage)};
 },[lock,save]);
 return {db,setDb,backup,error,workspaceId:workspace.current};
}
