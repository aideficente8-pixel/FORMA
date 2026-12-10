import {useState,type ReactNode} from 'react';
import {ArrowDownLeft,ArrowUpRight,CalendarClock,CheckCircle2,CreditCard,Flower,Plus} from 'lucide-react';

const money=(value:number)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(value);
const months='Gen Feb Mar Apr Mag Giu Lug Ago Set Ott Nov Dic'.split(' ');
type Movement={date:string;title:string;category:string;amount:number;color:string};
const income:Movement[]=[
 {date:'06 nov',title:'Stipendio',category:'Lavoro',amount:2050,color:'#5de2aa'},
 {date:'05 nov',title:'Universal',category:'Supporto',amount:250,color:'#b69cff'},
 {date:'03 nov',title:'Extra',category:'Altro',amount:30,color:'#67bcff'},
];
const expenses:Movement[]=[
 {date:'06 nov',title:'Affitto',category:'Casa',amount:835,color:'#ff8d80'},
 {date:'06 nov',title:'Rata MAMMA',category:'Debiti',amount:180,color:'#ef85ab'},
 {date:'05 nov',title:'Vodafone',category:'Debiti',amount:42.5,color:'#ef85ab'},
 {date:'05 nov',title:'Tesco',category:'Food',amount:31,color:'#d9ff00'},
 {date:'04 nov',title:'Novuna',category:'Debiti',amount:80,color:'#ef85ab'},
 {date:'03 nov',title:'Klarna',category:'Debiti',amount:300,color:'#ef85ab'},
 {date:'02 nov',title:'Cinema',category:'Fun',amount:50,color:'#9d8cff'},
];
function Widget({title,children,className=''}:{title:string;children:ReactNode;className?:string}){
 return <section className={`widget p-3.5 ${className}`}><h2>{title}</h2>{children}</section>;
}
function Feed({rows,inflow=false}:{rows:Movement[];inflow?:boolean}){
 return <div className="feed-scroll"><table><thead><tr><th>Data</th><th>Titolo</th><th>Categoria</th><th>Importo</th></tr></thead><tbody>{rows.map(row=><tr key={row.title}><td>{row.date}</td><td>{row.title}</td><td><span className="category" style={{color:row.color,borderColor:row.color+'55'}}>{row.category}</span></td><td className={inflow?'positive':'negative'}>{inflow?'+':'−'}{money(row.amount)}</td></tr>)}</tbody></table></div>;
}
function KPI({kind,value,count}:{kind:'income'|'expenses'|'net';value:number;count?:number}){
 const net=kind==='net';
 return <Widget title={net?'Saldo netto':kind==='income'?'Totale entrate':'Totale uscite'} className={`kpi ${kind}`}>
  <div className="kpi-number"><strong>{net?'+':''}{money(value)}</strong>{kind==='income'?<ArrowDownLeft size={20}/>:<ArrowUpRight size={20}/>}</div>
  <div className="split"><span className="badge">{net?'34.8% netto trattenuto':count+' mov'}</span><small>{kind==='income'?'↗ +8.4% demo':'Novembre 2026'}</small></div>
 </Widget>;
}
export default function FormaPreview(){
 const [style,setStyle]=useState('A');
 const [month,setMonth]=useState(10);
 const [view,setView]=useState('Overview');
 const [notice,setNotice]=useState('');
 return <div className="preview" data-style={style}>
  <header className="topbar">
   <b className="brand"><Flower size={18}/>forma.</b>
   <div className="commands" aria-label="Vista">{['Overview','IN-OUT','Budget'].map(name=><button key={name} aria-pressed={view===name} onClick={()=>{setView(name);setNotice(name==='Overview'?'':name+' · anteprima della barra di navigazione')}}>{name}</button>)}</div>
   <div className="months" role="group" aria-label="Mese">{months.map((name,index)=><button key={name} aria-pressed={month===index} onClick={()=>{setMonth(index);setNotice(index===10?'':name+' · dati dimostrativi di novembre')}}>{name}</button>)}</div>
   <span className="sync"><CheckCircle2 size={12}/>Mac Sync · demo</span>
   <select aria-label="Stile anteprima" value={style} onChange={event=>setStyle(event.target.value)}><option value="A">Stile A</option><option value="B">Stile B</option><option value="C">Stile C</option></select>
   <button className="new" onClick={()=>setNotice('Anteprima UI · inserimento movimenti disponibile nell’app Forma')}><Plus size={13}/>Nuovo movimento</button>
  </header>
  {notice&&<p className="notice" role="status">{notice}</p>}
  <main className="bento-grid grid grid-cols-1 gap-3 lg:grid-cols-3">
   <div className="column">
    <KPI kind="income" value={2330} count={3}/>
    <Widget title="Entrate registrate"><Feed rows={income} inflow/></Widget>
    <Widget title="Obiettivo Risparmio" className="savings">
     <div className="split"><strong>{money(170)} <small>/ {money(400)}</small></strong><b>42.5%</b></div>
     <div className="track"><i style={{width:'42.5%'}}/></div>
     <div className="split details"><span>Entrate {money(2330)}</span><span>Target {money(400)}</span></div>
     <div className="target-note">Da accantonare <b>{money(230)}</b></div>
    </Widget>
   </div>
   <div className="column">
    <KPI kind="expenses" value={1518.5} count={7}/>
    <Widget title="Uscite registrate"><Feed rows={expenses}/></Widget>
    <Widget title="Prossime scadenze · Dicembre">
     {[['02 dic','Vodafone',42.5],['04 dic','Novuna',80]].map(([date,title,value])=><div className="due-row" key={title}><CalendarClock size={14}/><small>{date}</small><b>{title}</b><strong>{money(Number(value))}</strong></div>)}
    </Widget>
   </div>
   <div className="column">
    <KPI kind="net" value={811.5}/>
    <Widget title="Budget mensile" className="gauge">
     <div className="gauge-body"><svg viewBox="0 0 180 102" role="img" aria-label="84% del budget speso"><path d="M15 90a75 75 0 0 1 150 0" pathLength="100" stroke="#30343b"/><path d="M15 90a75 75 0 0 1 150 0" pathLength="100" stroke="var(--accent)" strokeDasharray="84.36 100"/><text x="90" y="76">84%</text></svg><div><strong>{money(1518.5)}</strong><small>su {money(1800)}</small><span className="badge">{money(281.5)} disponibili</span></div></div>
    </Widget>
    <Widget title="Spaccato categorie">
     {['Debiti','Fun','Food','Casa'].map(category=>{const rows=expenses.filter(row=>row.category===category);const amount=rows.reduce((sum,row)=>sum+row.amount,0);return <div className="breakdown-row" key={category}><div className="split"><span style={{color:rows[0].color}}>{category}</span><b>{money(amount)}</b></div><div className="track"><i style={{width:amount/1518.5*100+'%',background:rows[0].color}}/></div></div>})}
    </Widget>
    <Widget title="Conto principale" className="bank"><div className="split"><strong>{money(1240)}</strong><CreditCard size={23}/></div><small>Saldo registrato · GBP · 06 nov</small></Widget>
   </div>
  </main>
  <footer>Dati dimostrativi · Budget e stato Sync di anteprima</footer>
 </div>;
}
