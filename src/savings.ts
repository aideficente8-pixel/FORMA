import type {Database,SavingsEntry} from './types';
export const defaultSavingsTypes=['Salary','Universal','Tips'] as const;
export function savingsLedger(db:Pick<Database,'savingsEntries'|'customWidgets'>):SavingsEntry[]{return db.savingsEntries?.map(e=>e.planId?e:e.id.startsWith('opening-')?{...e,planId:e.id.slice(8)}:e)??(db.customWidgets||[]).filter(w=>w.kind==='savings_plan'&&(w.saved||0)>0).map(w=>({id:`opening-${w.id}`,type:'Deposit',amount:w.saved!,date:w.createdAt.slice(0,10),description:`Saldo iniziale · ${w.title}`,planId:w.id}))}
export const savingsBalance=(db:Pick<Database,'savingsEntries'|'customWidgets'>)=>Math.round(savingsLedger(db).reduce((s,e)=>s+(e.type==='Deposit'?e.amount:-e.amount),0)*100)/100;
export const planSavingsBalance=(db:Pick<Database,'savingsEntries'|'customWidgets'>,id:string)=>Math.round(savingsLedger(db).filter(e=>e.planId===id).reduce((s,e)=>s+(e.type==='Deposit'?e.amount:-e.amount),0)*100)/100;
export const unassignedSavingsBalance=(db:Pick<Database,'savingsEntries'|'customWidgets'>)=>Math.round(savingsLedger(db).filter(e=>!e.planId).reduce((s,e)=>s+(e.type==='Deposit'?e.amount:-e.amount),0)*100)/100;
export function savingsOptions(db:Pick<Database,'savingsEntries'|'customWidgets'|'savingsTypes'>):{id:string;title:string;kind:'source'|'custom'|'plan'}[]{
 const plans=(db.customWidgets||[]).filter(w=>w.kind==='savings_plan');
 const planIds=new Set(plans.map(w=>w.id));
 const base=defaultSavingsTypes.map(s=>({id:s,title:s,kind:'source' as const}));
 const baseSet=new Set<string>(defaultSavingsTypes);
 const extraNames=[...new Set([...(db.savingsTypes||[]),...savingsLedger(db).map(e=>e.planId||'').filter(id=>id&&!baseSet.has(id)&&!planIds.has(id))])];
 return [...base,...extraNames.map(name=>({id:name,title:name,kind:'custom' as const})),...plans.map(w=>({id:w.id,title:w.title,kind:'plan' as const}))];
}
export function validateSavings(entries:SavingsEntry[]){let balance=0;const pools=new Map<string,number>();for(const e of [...entries].sort((a,b)=>a.date.localeCompare(b.date)||(a.type==='Deposit'?-1:1))){const delta=e.type==='Deposit'?e.amount:-e.amount;balance=Math.round((balance+delta)*100)/100;const pool=e.planId||'',subtotal=Math.round(((pools.get(pool)||0)+delta)*100)/100;pools.set(pool,subtotal);if(balance<0)throw Error('Il prelievo supera i risparmi disponibili alla data indicata');if(subtotal<0)throw Error('Importo non disponibile per questo obiettivo. Seleziona il piano corretto o i risparmi non assegnati')}return entries}

