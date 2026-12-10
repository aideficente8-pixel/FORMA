import {ArrowDownLeft,ArrowUpRight} from 'lucide-react';
import type {Transaction} from './types';
const merchantMarks=[
 {pattern:/\bapple(?: pay)?\b/i,brand:'apple',color:'#dadde5'},
 {pattern:/\bgoogle(?: pay)?\b/i,brand:'google',color:'#81aaff'},
 {pattern:/\bpaypal\b/i,brand:'paypal',color:'#75b4ff'},
 {pattern:/\bfigma\b/i,brand:'figma',color:'#ff9986'},
 {pattern:/\bspotify\b/i,brand:'spotify',color:'#4af28b'},
 {pattern:/\byoutube\b/i,brand:'youtube',color:'#ff606b'},
 {pattern:/\bvodafone\b/i,brand:'vodafone',color:'#ff606b'},
 {pattern:/\btesco\b/i,brand:'tesco',color:'#84baff'},
 {pattern:/\bklarna\b/i,brand:'klarna',color:'#ffb4d6'},
 {pattern:/\bamazon\b/i,brand:'amazon',color:'#ffc172'},
];
export default function MerchantMark({transaction}:{transaction:Transaction}){
 const mark=merchantMarks.find(item=>item.pattern.test(transaction.description));
 return <span className="merchant-mark" aria-hidden="true" style={{color:mark?.color}}>
  {mark?<span style={{maskImage:`url(/merchant-icons/${mark.brand}.svg)`}}/>:transaction.type==='Income'?<ArrowDownLeft size={16}/>:<ArrowUpRight size={16}/>}
 </span>;
}
