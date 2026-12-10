import type {Database} from './types';
export function upcomingItems(db:Database,now=new Date()){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(now),end=new Date(today+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+6);const until=end.toISOString().slice(0,10);
 return {today,until,items:[...(db.scheduledPayments||[]).filter(p=>!db.transactions.some(t=>t.scheduleId===p.id)).map(p=>({id:p.id,date:p.date,title:`${db.debts.find(d=>d.id===p.debtId)?.title||'Debito'} · ${p.description}`,amount:p.amount,kind:'debt'})),...(db.customWidgets||[]).filter(w=>w.kind==='reminder'&&!w.completed&&w.dueDate).map(w=>({id:w.id,date:w.dueDate!.slice(0,10),title:w.title,amount:0,kind:'reminder'}))].filter(e=>e.date>=today&&e.date<=until).sort((a,b)=>a.date.localeCompare(b.date))};
}
