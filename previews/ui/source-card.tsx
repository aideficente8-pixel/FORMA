import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import MovementCard,{ArrowUpRight} from './MovementCard';
import type {Tag,Transaction} from '../../src/types';
import './preview.css';

function SourceCardPreview(){
 const [data,setData]=useState<{transactions:Transaction[];tags:Tag[]}>({transactions:[],tags:[]});
 const [error,setError]=useState('');
 return <main className="min-h-dvh bg-[#090b0e] p-3 text-neutral-100">
  <header className="mb-3 flex flex-wrap items-center gap-3 text-xs">
   <b>FORMA · Magic UI BentoCard</b>
   <label className="cursor-pointer rounded border border-white/20 px-3 py-2">Apri backup JSON<input type="file" accept=".json" className="sr-only" onChange={async event=>{
    const file=event.target.files?.[0];if(!file)return;
    try{
     const value=JSON.parse(await file.text());
     if(!Array.isArray(value.transactions)||!Array.isArray(value.tags)||!value.transactions.every((row:Transaction)=>typeof row.id==='string'&&typeof row.description==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&Number.isFinite(row.amount)&&Array.isArray(row.tags)&&(row.type==='Income'||row.type==='Expense')))throw Error('Backup Forma non valido');
     setData(value);setError('');
    }catch(e){setError(e instanceof Error?e.message:'File non valido')}
   }}/></label>
   <span className="text-neutral-400">File letto in memoria · tutti i periodi</span>
  </header>
  {error&&<p role="alert">{error}</p>}
  <div className="grid grid-cols-3 items-start gap-3 xl:grid-cols-6">
   <MovementCard title="Entrate" transactions={data.transactions.filter(row=>row.type==='Income')} tags={data.tags}/>
   <MovementCard title="Uscite" transactions={data.transactions.filter(row=>row.type==='Expense')} tags={data.tags} Icon={ArrowUpRight}/>
  </div>
 </main>;
}
createRoot(document.getElementById('root')!).render(<SourceCardPreview/>);
