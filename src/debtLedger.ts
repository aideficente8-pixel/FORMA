import type {Database,Debt,Transaction,ScheduledPayment} from './types';
export type DebtSource={debts:{name:string;total:number;remaining:number}[];payments:{sourceId:string;debt:string;date:string;description:string;amount:number;paid:boolean}[]};
const round=(v:number)=>Math.round(v*100)/100;
export function importDebtLedger(db:Database,source:DebtSource){
 if(!Array.isArray(source.debts)||!Array.isArray(source.payments))throw Error('File storico non valido');
 const next=structuredClone(db);next.scheduledPayments??=[];let imported=0,skipped=0;
 const tag=next.tags.find(t=>t.id==='debt'||t.name.toLowerCase()==='debiti');const tagId=tag?.id||crypto.randomUUID();if(!tag)next.tags.push({id:tagId,name:'Debiti',color:'#6697ff'});
 for(const item of source.debts){if(!item.name||!Number.isFinite(item.total)||item.total<=0||!Number.isFinite(item.remaining)||item.remaining<0||item.remaining>item.total)throw Error('Importi debito non validi');
  let debt=next.debts.find(d=>d.title.trim().toLowerCase()===item.name.trim().toLowerCase());
  const rows=source.payments.filter(p=>p.debt===item.name);const upcoming=rows.filter(p=>!p.paid).sort((a,b)=>a.date.localeCompare(b.date));
  if(!debt){debt={id:crypto.randomUUID(),title:item.name,total:item.total,remaining:item.remaining,installment:upcoming[0]?.amount||rows.filter(p=>p.paid).at(-1)?.amount||0,due:upcoming[0]?.date||rows.at(-1)?.date||'',priority:'Media',status:'In Rientro'};next.debts.push(debt)}
  for(const row of rows){if(!Number.isFinite(row.amount)||row.amount<=0||!/^\d{4}-\d{2}-\d{2}$/.test(row.date))throw Error('Pagamento non valido');
   if(next.transactions.some(t=>t.sourceId===row.sourceId)||next.scheduledPayments.some(p=>p.sourceId===row.sourceId)){skipped++;continue}
   if(row.paid){const match=next.transactions.find(t=>t.debtId===debt!.id&&t.date===row.date&&t.amount===row.amount&&!t.sourceId);if(match){match.sourceId=row.sourceId;skipped++;continue}next.transactions.push({id:crypto.randomUUID(),debtId:debt.id,sourceId:row.sourceId,type:'Expense',description:`${item.name} · ${row.description}`,amount:row.amount,date:row.date,recurring:false,account:'Importato da Google Sheets',tags:[tagId]})}
   else next.scheduledPayments.push({id:crypto.randomUUID(),debtId:debt.id,sourceId:row.sourceId,date:row.date,amount:row.amount,description:row.description});imported++;
  }
  // Keep additional Forma payments while reconciling the authoritative source balance.
  const sourcePaid=rows.filter(p=>p.paid).reduce((s,p)=>s+p.amount,0),localPaid=next.transactions.filter(t=>t.debtId===debt!.id).reduce((s,t)=>s+t.amount,0);
  debt.total=item.total;debt.remaining=Math.max(0,round(item.remaining-(localPaid-sourcePaid)));debt.status=debt.remaining===0?'Estinto':'In Rientro';
  if(upcoming.length)debt.installment=upcoming[0].amount;
 }
 return {db:next,imported,skipped};
}
export function recordDebtPayment(db:Database,debtId:string,input:{amount?:number;date:string;account?:string;scheduleId?:string|null}):Database{
 const next=structuredClone(db),debt=next.debts.find(d=>d.id===debtId);if(!debt||debt.remaining<=0)throw Error('Debito non trovato o già estinto');
 const amount=Math.round((input.amount??Math.min(debt.installment,debt.remaining))*100)/100;
 if(!Number.isFinite(amount)||amount<=0||amount>debt.remaining)throw Error('Importo non valido o superiore al residuo');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||Number.isNaN(Date.parse(input.date))||new Date(input.date+'T12:00:00Z').toISOString().slice(0,10)!==input.date)throw Error('Data pagamento non valida');
 let scheduled:ScheduledPayment|undefined;
 if(input.scheduleId){scheduled=next.scheduledPayments?.find(p=>p.id===input.scheduleId&&p.debtId===debtId);if(!scheduled)throw Error('Rata non trovata per questo debito');if(Math.round(scheduled.amount*100)!==Math.round(amount*100))throw Error('Per chiudere la rata registra il suo importo esatto')}
 else if(input.scheduleId!==null){const candidates=(next.scheduledPayments||[]).filter(p=>p.debtId===debtId&&p.date.slice(0,7)===input.date.slice(0,7)&&Math.round(p.amount*100)===Math.round(amount*100));const unpaid=candidates.filter(p=>!next.transactions.some(t=>t.scheduleId===p.id));if(unpaid.length>1)throw Error('Più rate corrispondenti: scegli quale rata pagare');if(unpaid.length===1)scheduled=unpaid[0];else if(candidates.length)throw Error('La rata del mese è già pagata. Scegli pagamento aggiuntivo se vuoi registrarne un altro')}
 if(scheduled&&next.transactions.some(t=>t.scheduleId===scheduled!.id))throw Error('Rata già registrata');
 debt.remaining=round(debt.remaining-amount);debt.status=debt.remaining?'In Rientro':'Estinto';
 next.transactions.push({id:crypto.randomUUID(),type:'Expense',description:scheduled?`${debt.title} · ${scheduled.description}`:`Rata · ${debt.title}`,amount,date:input.date,account:input.account||'Conto principale',recurring:false,tags:next.tags.some(t=>t.id==='debt')?['debt']:[],debtId:debt.id,scheduleId:scheduled?.id});return next;
}
export function payScheduled(db:Database,p:ScheduledPayment,when:string):Database{return recordDebtPayment(db,p.debtId,{amount:p.amount,date:when,scheduleId:p.id})}
export function ledgerRows(db:Database){return [...db.transactions.filter(t=>t.debtId&&t.type==='Expense').map(t=>({id:t.id,debtId:t.debtId!,date:t.date,amount:t.amount,description:t.description,paid:true,transaction:t})),...(db.scheduledPayments||[]).filter(p=>!db.transactions.some(t=>t.scheduleId===p.id)).map(p=>({...p,paid:false,transaction:undefined as Transaction|undefined}))].sort((a,b)=>b.date.localeCompare(a.date))}
export type {Debt};

export function debtPeriod(db:Database, year:number, month?:number){
 const prefix=month===undefined?String(year):`${year}-${String(month+1).padStart(2,'0')}`;
 const rows=ledgerRows(db).filter(row=>row.date.startsWith(prefix));
 const scheduleRows=(db.scheduledPayments||[]).filter(row=>row.date.startsWith(prefix)).map(row=>({
  ...row,
  payment:db.transactions.find(t=>t.type==='Expense'&&t.scheduleId===row.id),
 }));
 const pending=rows.filter(row=>!row.paid);
 return {
  pending,
  scheduleRows,
  paid:round(rows.filter(row=>row.paid).reduce((sum,row)=>sum+row.amount,0)),
  due:round(pending.reduce((sum,row)=>sum+row.amount,0)),
 };
}
