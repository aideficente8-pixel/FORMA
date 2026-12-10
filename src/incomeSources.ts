import type {Database,Transaction,IncomeSource} from './types';
export const incomeSources:IncomeSource[]=['Salary','Universal','Tips'];
export const pence=(value:number)=>Math.round(value*100);
export function inferIncomeSource(t:Transaction,tags:Database['tags']):IncomeSource|undefined{
 if(t.type!=='Income')return; if(incomeSources.includes(t.incomeSource as IncomeSource))return t.incomeSource;
 const sub=tags.flatMap(tag=>tag.subcategories||[]).find(sub=>sub.id===t.subcategoryId)?.name;
 return incomeSources.find(source=>source.toLowerCase()===(sub||'').trim().toLowerCase())||incomeSources.find(source=>source.toLowerCase()===t.description.trim().toLowerCase());
}
export function validateFunding(value:unknown,amount:number):Partial<Record<IncomeSource,number>>{
 if(value==null)return {};if(typeof value!=='object'||Array.isArray(value))throw Error('Ripartizione non valida');
 const result:Partial<Record<IncomeSource,number>>={};let total=0;
 for(const [key,raw] of Object.entries(value)){if(!incomeSources.includes(key as IncomeSource)||typeof raw!=='number'||!Number.isFinite(raw)||raw<0)throw Error('Fonte o importo della ripartizione non valido');const cents=pence(raw);if(cents){result[key as IncomeSource]=cents/100;total+=cents;}}
 if(total>pence(amount))throw Error('La ripartizione supera l’importo della spesa');return result;
}
export function sourceSummary(transactions:Transaction[],tags:Database['tags'],savings:Database['savingsEntries']=[]){return incomeSources.map(source=>{const received=transactions.filter(t=>inferIncomeSource(t,tags)===source).reduce((sum,t)=>sum+pence(t.amount),0);const spent=transactions.filter(t=>t.type==='Expense').reduce((sum,t)=>sum+pence(t.funding?.[source]||0),0)+savings.filter(e=>e.type==='Deposit'&&e.fundingSource===source).reduce((sum,e)=>sum+pence(e.amount),0);return {source,received:received/100,spent:spent/100,remaining:(received-spent)/100};});}
export function unassignedExpense(t:Transaction){return Math.max(0,pence(t.amount)-incomeSources.reduce((sum,s)=>sum+pence(t.funding?.[s]||0),0))/100;}
export function tipTuesday(date:string){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+5)%7);return d.toISOString().slice(0,10);}
