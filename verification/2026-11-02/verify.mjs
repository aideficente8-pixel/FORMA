import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const root=process.cwd(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'forma-verify-'));
try{
 for(const name of ['bankImport','debtLedger','incomeSources','savings','formaActions','upcomingEvents']){
  const code=ts.transpileModule(await fs.readFile(path.join(root,'src',name+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace(/from (['"])\.\/([^'"]+)\1/g,"from './$2.mjs'");await fs.writeFile(path.join(temp,name+'.mjs'),code);
 }
 const {applyFormaActions,undoForma}=await import(path.join(temp,'formaActions.mjs'));
 const {savingsBalance}=await import(path.join(temp,'savings.mjs'));
 const bank=await import(path.join(temp,'bankImport.mjs'));
 const before=JSON.parse(await fs.readFile('/Users/tnfa1177/Downloads/forma-backup-2026-11-02.json','utf8'));
 const fields=['transactions','debts','tags','scheduledPayments','savingsEntries','bankStatements','bankTransfers','monthChecks','dashboardOrder','dashboardLayout','customWidgets','budgets'];
 const financial=db=>Object.fromEntries(fields.map(key=>[key,db[key]??(key==='budgets'||key==='dashboardLayout'||key==='monthChecks'?{}:[])]));
 const tx=applyFormaActions(before,[{operation:'create',collection:'transactions',data:{type:'Expense',description:'VERIFICA OFFLINE',amount:0.01,date:'2026-11-02',account:'Test',tags:[]}}]).db;
 assert.equal(tx.transactions.length,before.transactions.length+1);assert.deepEqual(financial(undoForma(tx)),financial(before));
 const schedule=before.scheduledPayments?.find(p=>!before.transactions.some(t=>t.scheduleId===p.id));assert.ok(schedule);
 const debt=before.debts.find(d=>d.id===schedule.debtId);const paid=applyFormaActions(before,[{operation:'pay_debt',id:debt.id,data:{date:'2026-11-02',amount:schedule.amount,scheduleId:schedule.id}}]).db;
 assert.equal(paid.transactions.length,before.transactions.length+1);assert.equal(Math.round(paid.debts.find(d=>d.id===debt.id).remaining*100),Math.round((debt.remaining-schedule.amount)*100));assert.throws(()=>applyFormaActions(paid,[{operation:'pay_debt',id:debt.id,data:{date:'2026-11-02',amount:schedule.amount,scheduleId:schedule.id}}]));assert.deepEqual(financial(undoForma(paid)),financial(before));
 const savings=applyFormaActions(before,[{operation:'create',collection:'savings',data:{type:'Deposit',amount:1,date:'2026-11-02',description:'VERIFICA OFFLINE'}}]).db;assert.equal(savingsBalance(savings),savingsBalance(before)+1);assert.deepEqual(financial(undoForma(savings)),financial(before));
 const parsed=bank.csvRows('Date,Description,Amount\n01/11/2026,"Coffee, shop",-3.50\n02/11/2026,Salary,100');const mapped=bank.mappedRows(parsed.slice(1),bank.suggestMapping(parsed[0]));assert.equal(mapped.errors.length,0);assert.equal(mapped.valid[0].amount,-3.5);assert.throws(()=>bank.bankDate('31/02/2026'));
 for(const provider of bank.bankProviders){const rows=await bank.prepareBankRows(mapped.valid,'TEST',provider.id);const again=await bank.prepareBankRows(mapped.valid,'TEST',provider.id);assert.deepEqual(rows,again);assert.equal(bank.bankDuplicate({...before,transactions:bank.bankTransactions(rows,'TEST','')},rows[0]),'imported')}
 const dirs=await fs.readdir('/Users/tnfa1177/Downloads');const candidates=await Promise.all(dirs.filter(n=>/^forma-backup-2026-11-02.*\.json$/.test(n)).map(async n=>({name:n,at:(await fs.stat(path.join('/Users/tnfa1177/Downloads',n))).mtimeMs})));const latest=candidates.sort((a,b)=>b.at-a.at)[0];const after=JSON.parse(await fs.readFile(path.join('/Users/tnfa1177/Downloads',latest.name),'utf8'));assert.deepEqual(financial(after),financial(before));
 console.log('PASS 1: creazione movimento e annullamento su copia dei dati reali');console.log('PASS 2: rata collegata, residuo, duplicato bloccato, annullamento');console.log('PASS 3: risparmi e annullamento senza duplicazioni');console.log('PASS 4: parsing CSV e deduplicazione per quattro carte');console.log('PASS 5: export Opera finale identico a quello iniziale per dati, layout e budget');
}finally{await fs.rm(temp,{recursive:true,force:true})}
