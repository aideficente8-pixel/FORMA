import {ArrowDownLeft,ArrowUpRight,type LucideIcon} from 'lucide-react';
import type {Tag,Transaction} from '../../src/types';

type Props={
 title:string;
 transactions:readonly Transaction[];
 tags:readonly Tag[];
 Icon?:LucideIcon;
};
const money=new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'});

// Container adapted from Magic UI BentoCard (MIT).
// Original snapshot and license are preserved in ./source/.
export default function MovementCard({title,transactions,tags,Icon=ArrowDownLeft}:Props){
 return <section className={[
  'group relative col-span-3 flex flex-col justify-between overflow-hidden rounded-xl',
  'transform-gpu border border-white/10 bg-[#0d0e12]',
  'shadow-[inset_0_-20px_80px_-20px_#ffffff1f]',
  'text-neutral-100',
 ].join(' ')}>
  <header className="flex items-center justify-between border-b border-white/10 p-4">
   <h2 className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-[#dfff3e]"/>{title}</h2>
   <span className="rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-neutral-400">{transactions.length} mov</span>
  </header>
  <div className="max-h-64 overflow-auto px-4 pb-2">
   <table className="w-full border-collapse text-xs">
    <thead className="sticky top-0 bg-[#0d0e12] text-left text-[10px] text-neutral-500"><tr>
     <th className="py-2 font-medium">Data</th><th className="py-2 font-medium">Movimento</th><th className="py-2 font-medium">Categoria</th><th className="py-2 text-right font-medium">GBP</th>
    </tr></thead>
    <tbody>{transactions.map(row=><tr key={row.id} className="h-8 border-t border-white/10 transition-colors hover:bg-white/5">
     <td className="whitespace-nowrap pr-2 text-neutral-400">{row.date.split('-').reverse().join('/')}</td>
     <td className="max-w-48 truncate pr-2" title={row.description}>{row.description}</td>
     <td className="py-1 pr-2"><div className="flex flex-wrap gap-1">{row.tags.length?row.tags.map(id=>{
      const tag=tags.find(item=>item.id===id);
      return <span key={id} className="rounded-full border px-1.5 text-[10px]" style={{color:tag?.color||'#a3a3a3',borderColor:tag?.color||'#525252'}}>{tag?.name||'Categoria rimossa'}</span>;
     }):<span className="text-[10px] text-neutral-500">Senza categoria</span>}</div></td>
     <td className={`whitespace-nowrap text-right font-mono ${row.type==='Income'?'text-emerald-300':'text-rose-300'}`}>{row.type==='Income'?'+':'−'}{money.format(row.amount)}</td>
    </tr>)}</tbody>
   </table>
   {!transactions.length&&<p className="py-3 text-xs text-neutral-400">Nessun movimento.</p>}
  </div>
 </section>;
}
export {ArrowUpRight};
