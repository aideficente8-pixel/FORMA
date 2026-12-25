import type {Database,Debt,Transaction,ScheduledPayment} from './types';
import {DEFAULT_START_DATE,getAllAccountsWithBalances,getCreditCardNames,matchesAccount,normalizeCardName} from './accountUtils';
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
export function recordDebtPayment(db:Database,debtId:string,input:{amount?:number;date:string;account?:string;scheduleId?:string|null;funding?:Transaction['funding']}):Database{
 const next=structuredClone(db),debt=next.debts.find(d=>d.id===debtId);if(!debt||debt.remaining<=0)throw Error('Debito non trovato o già estinto');
 const amount=Math.round((input.amount??Math.min(debt.installment,debt.remaining))*100)/100;
 if(!Number.isFinite(amount)||amount<=0||amount>debt.remaining)throw Error('Importo non valido o superiore al residuo');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||Number.isNaN(Date.parse(input.date))||new Date(input.date+'T12:00:00Z').toISOString().slice(0,10)!==input.date)throw Error('Data pagamento non valida');
 let scheduled:ScheduledPayment|undefined;
 if(input.scheduleId){scheduled=next.scheduledPayments?.find(p=>p.id===input.scheduleId&&p.debtId===debtId);if(!scheduled)throw Error('Rata non trovata per questo debito');if(Math.round(scheduled.amount*100)!==Math.round(amount*100))throw Error('Per chiudere la rata registra il suo importo esatto')}
 else if(input.scheduleId!==null){const candidates=(next.scheduledPayments||[]).filter(p=>p.debtId===debtId&&p.date.slice(0,7)===input.date.slice(0,7)&&Math.round(p.amount*100)===Math.round(amount*100));const unpaid=candidates.filter(p=>!next.transactions.some(t=>t.scheduleId===p.id));if(unpaid.length>1)throw Error('Più rate corrispondenti: scegli quale rata pagare');if(unpaid.length===1)scheduled=unpaid[0];else if(candidates.length)throw Error('La rata del mese è già pagata. Scegli pagamento aggiuntivo se vuoi registrarne un altro')}
 if(scheduled&&next.transactions.some(t=>t.scheduleId===scheduled!.id))throw Error('Rata già registrata');
 debt.remaining=round(debt.remaining-amount);debt.status=debt.remaining?'In Rientro':'Estinto';
 next.transactions.push({id:crypto.randomUUID(),type:'Expense',description:scheduled?`${debt.title} · ${scheduled.description}`:`Rata · ${debt.title}`,amount,date:input.date,account:input.account||'Conto principale',recurring:false,tags:next.tags.some(t=>t.id==='debt')?['debt']:[],debtId:debt.id,scheduleId:scheduled?.id,funding:input.funding});return next;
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

export function findCreditCardDebt(debts:Debt[]|undefined,cardName:string):Debt|undefined{
 const target=normalizeCardName(cardName);
 if(!target)return undefined;
 return (debts||[]).find(d=>normalizeCardName(d.title)===target);
}

export function getMatchedCreditCardDebt(
 db:Pick<Database,'debts'|'bankStatements'|'tags'>,
 tx:Transaction
):Debt|undefined{
 if(tx.isGift)return undefined;
 const creditCards=getCreditCardNames(db.bankStatements);
 const cardName=creditCards.find(name=>matchesAccount(tx,name,db.tags));
 if(!cardName)return undefined;
 return findCreditCardDebt(db.debts,cardName);
}

export function applyCreditCardChargeToDebt(
 debts:Debt[],
 debtId:string,
 tx:Pick<Transaction,'type'|'amount'>,
 direction:1|-1
):Debt[]{
 return debts.map(d=>{
  if(d.id!==debtId)return d;
  if(tx.type==='Expense'){
   if(direction===1){
    const total=round(d.total+tx.amount);
    const remaining=round(d.remaining+tx.amount);
    return {...d,total,remaining,status:remaining>0?'In Rientro':'Estinto'};
   }
   const total=Math.max(0.01,round(d.total-tx.amount));
   const remaining=Math.max(0,Math.min(total,round(d.remaining-tx.amount)));
   return {...d,total,remaining,status:remaining===0?'Estinto':'In Rientro'};
  }
  if(direction===1){
   const remaining=Math.max(0,round(d.remaining-tx.amount));
   return {...d,remaining,status:remaining===0?'Estinto':'In Rientro'};
  }
  const remaining=Math.min(d.total,round(d.remaining+tx.amount));
  return {...d,remaining,status:remaining===0?'Estinto':'In Rientro'};
 });
}

/**
 * Idempotently syncs existing unlinked credit-card charges & targetAccount repayments
 * (from DEFAULT_START_DATE onwards) into matching DEBs Manager debts (e.g. ZABLE, CAPITALone).
 */
export function reconcileCreditCardDebts(source:Database):Database{
 if(!source.debts?.length||!source.transactions?.length)return source;
 const db=structuredClone(source);
 let changed=false;

 const candidates=db.transactions
  .filter(t=>!t.isGift&&t.date>=DEFAULT_START_DATE&&!t.debtId&&!t.creditCardDebtId)
  .toSorted((a,b)=>{
   const cmp=a.date.localeCompare(b.date);
   if(cmp!==0)return cmp;
   const aRepay=a.targetAccount?1:0;
   const bRepay=b.targetAccount?1:0;
   return aRepay-bRepay;
  });

 for(const tx of candidates){
  const ccDebt=getMatchedCreditCardDebt(db,tx);
  if(ccDebt){
   db.debts=applyCreditCardChargeToDebt(db.debts,ccDebt.id,tx,1);
   tx.creditCardDebtId=ccDebt.id;
   changed=true;
   continue;
  }
  if(tx.type==='Expense'&&tx.targetAccount){
   const repayDebt=findCreditCardDebt(db.debts,tx.targetAccount);
   if(repayDebt){
    db.debts=db.debts.map(d=>{
     if(d.id!==repayDebt.id)return d;
     const remaining=Math.max(0,round(d.remaining-tx.amount));
     return {...d,remaining,status:remaining===0?'Estinto':'In Rientro'};
    });
    tx.debtId=repayDebt.id;
    changed=true;
   }
  }
 }

 const accounts=getAllAccountsWithBalances(db);
 for(const card of accounts){
  if(!card.isCredit)continue;
  const debt=findCreditCardDebt(db.debts,card.name);
  if(!debt)continue;
  const liveUsed=round(Math.max(0,card.usedCredit??card.rawBalance));
  const nextStatus:Debt['status']=liveUsed===0?'Estinto':'In Rientro';
  if(debt.remaining!==liveUsed||debt.status!==nextStatus){
   const delta=round(liveUsed-debt.remaining);
   const nextTotal=delta>0?round(debt.total+delta):Math.max(liveUsed,debt.total);
   db.debts=db.debts.map(d=>
    d.id===debt.id?{...d,total:nextTotal,remaining:liveUsed,status:nextStatus}:d
   );
   changed=true;
  }
 }

 return changed?db:source;
}

export type RecurrenceFrequency='monthly'|'biweekly'|'weekly'|'quarterly';

export function addRecurrenceStep(startDate:string,stepIndex:number,frequency:RecurrenceFrequency):string{
 if(stepIndex===0)return startDate;
 const [y,m,d]=startDate.split('-').map(Number);
 if(frequency==='weekly'||frequency==='biweekly'){
  const dt=new Date(Date.UTC(y,m-1,d));
  dt.setUTCDate(dt.getUTCDate()+stepIndex*(frequency==='weekly'?7:14));
  return dt.toISOString().slice(0,10);
 }
 const monthsToAdd=stepIndex*(frequency==='quarterly'?3:1);
 const totalMonths=(m-1)+monthsToAdd;
 const targetYear=y+Math.floor(totalMonths/12);
 const targetMonth=totalMonths%12;
 const lastDay=new Date(Date.UTC(targetYear,targetMonth+1,0)).getUTCDate();
 const clampedDay=Math.min(d,lastDay);
 return `${targetYear}-${String(targetMonth+1).padStart(2,'0')}-${String(clampedDay).padStart(2,'0')}`;
}

export function generateRecurringSchedule(input:{
 debtId:string;
 amount:number;
 startDate:string;
 endDate:string;
 frequency:RecurrenceFrequency;
 description:string;
 maxTotal?:number;
 maxCount?:number;
}):Array<{debtId:string;date:string;amount:number;description:string}>{
 const {debtId,amount,startDate,endDate,frequency,description,maxTotal,maxCount=120}=input;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate))throw Error('Data non valida');
 if(endDate<startDate)throw Error('La data finale deve essere uguale o successiva alla prima scadenza');
 if(!Number.isFinite(amount)||amount<=0)throw Error('Importo non valido');

 const raw:{date:string;amount:number}[]=[];
 let remainingBudget=maxTotal!==undefined?round(maxTotal):undefined;

 for(let i=0;i<maxCount;i++){
  const nextDate=addRecurrenceStep(startDate,i,frequency);
  if(nextDate>endDate)break;
  let itemAmount=round(amount);
  if(remainingBudget!==undefined){
   if(remainingBudget<=0)break;
   if(itemAmount>remainingBudget)itemAmount=remainingBudget;
   remainingBudget=round(remainingBudget-itemAmount);
  }
  raw.push({date:nextDate,amount:itemAmount});
  if(remainingBudget!==undefined&&remainingBudget<=0)break;
 }

 if(!raw.length)throw Error('Nessuna rata generata nell’intervallo indicato');
 const cleanDesc=(description||'Rata').trim()||'Rata';
 return raw.map((item,idx)=>({
  debtId,
  date:item.date,
  amount:item.amount,
  description:raw.length>1?`${cleanDesc} (${idx+1}/${raw.length})`:cleanDesc,
 }));
}
