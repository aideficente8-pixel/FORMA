import {useState,type FormEvent} from 'react';
import {Plus,Pencil,Trash2} from 'lucide-react';
import type {BudgetItem,Tag} from './types';

const money=(cents:number)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(cents/100);
const total=(rows:BudgetItem[])=>rows.reduce((sum,row)=>sum+row.unitPence*row.quantity,0);

export default function Budgetting({items,tags,periodLabel,onSave,onDelete}:{
 items:BudgetItem[]; tags:Tag[]; periodLabel:string;
 onSave:(item:BudgetItem)=>void; onDelete:(id:string)=>void;
}){
 const [category,setCategory]=useState('');
 const [editing,setEditing]=useState<BudgetItem|null>(null);
 const [error,setError]=useState('');
 const categories=[...new Set([...tags.map(tag=>tag.name),...items.map(item=>item.category)])];

 function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=event.currentTarget;
  const fields=new FormData(form);
  const name=String(fields.get('item')).trim();
  const group=String(fields.get('category')).trim();
  const unitPence=Math.round(Number(fields.get('price'))*100);
  const quantity=Number(fields.get('quantity'));
  if(!name||!group||unitPence<0||!Number.isSafeInteger(unitPence)||quantity<1||!Number.isSafeInteger(quantity)||!Number.isSafeInteger(unitPence*quantity)){
   setError('Inserisci una categoria, un articolo, un prezzo valido e una quantità intera positiva.');
   return;
  }
  onSave({id:editing?.id||crypto.randomUUID(),category:group,name,unitPence,quantity});
  setCategory(group);
  setEditing(null);
  setError('');
  form.reset();
 }

 return <div className="budgetting-workspace"><section className="card budgetting">
  <div className="between"><div><h2>Budgetting</h2><p>Piano di spesa · {periodLabel}</p></div><div><small>Totale previsto</small><h2 className="lime">{money(total(items))}</h2></div></div>
  <form key={editing?.id||'new'} className="budgetting-form" onSubmit={save}>
   <label>Categoria<input name="category" list="budgetting-categories" value={category} onChange={event=>setCategory(event.target.value)} required maxLength={60} placeholder="Es. Food"/></label>
   <datalist id="budgetting-categories">{categories.map(name=><option key={name} value={name}/>)}</datalist>
   <label>Articolo<input name="item" defaultValue={editing?.name} required maxLength={100} placeholder="Es. Acqua"/></label>
   <label>Prezzo unitario (£)<input name="price" type="number" min="0" step="0.01" defaultValue={editing?editing.unitPence/100:undefined} required/></label>
   <label>Quantità<input name="quantity" type="number" min="1" step="1" defaultValue={editing?.quantity??1} required/></label>
   <button className="primary" type="submit"><Plus size={15}/>{editing?'Salva modifica':'Aggiungi articolo'}</button>
   {editing&&<button className="secondary" type="button" onClick={()=>{setEditing(null);setError('')}}>Annulla</button>}
  </form>
  {error&&<p role="alert">{error}</p>}
  {!items.length&&<p>Nessun articolo pianificato per questo periodo.</p>}
  </section>
  <div className="budgetting-grid">{categories.map(group=>{
   const rows=items.filter(item=>item.category===group);
   return <section key={group} className="card budgetting-group">
    <div className="between"><h3>{group}</h3><div className="budgetting-category-total"><small>Totale categoria</small><strong className="lime">{money(total(rows))}</strong></div></div>
    {rows.length===0&&<p>Nessun articolo per questo mese.</p>}
    {rows.length>0&&<div className="budgetting-table"><table><thead><tr><th scope="col">Articolo</th><th scope="col">Prezzo unitario</th><th scope="col">Quantità</th><th scope="col">Totale £</th><th scope="col">Azioni</th></tr></thead>
     <tbody>{rows.map(row=><tr key={row.id}><th scope="row">{row.name}</th><td>{money(row.unitPence)}</td><td>{row.quantity}</td><td>{money(row.unitPence*row.quantity)}</td><td>
      <button type="button" aria-label={`Modifica ${row.name}`} onClick={()=>{setCategory(row.category);setEditing(row);setError('')}}><Pencil size={15}/></button>
      <button type="button" aria-label={`Elimina ${row.name}`} onClick={()=>{if(confirm(`Eliminare ${row.name} dal piano di spesa?`)){onDelete(row.id);if(editing?.id===row.id)setEditing(null)}}}><Trash2 size={15}/></button>
     </td></tr>)}</tbody>
    </table></div>}
   </section>;
  })}</div>
 </div>;
}
