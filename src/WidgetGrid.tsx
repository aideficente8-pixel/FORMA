import {Children,cloneElement,isValidElement,useEffect,useRef,useState,type CSSProperties,type ReactElement,type ReactNode,type PointerEvent as ReactPointerEvent,type KeyboardEvent} from 'react';
import {GripHorizontal,MoveDiagonal2} from 'lucide-react';
export type WidgetSize={columns:number;height:number};
export type WidgetLayout=Record<string,WidgetSize>;
export type WidgetDefinition={id:string;title:string;columns:number;rows?:number;height?:number};
type Props={children:ReactNode;definitions:WidgetDefinition[];layout:WidgetLayout;onChange:(layout:WidgetLayout)=>void;order:string[];onOrderChange:(order:string[])=>void};
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
export default function WidgetGrid({children,definitions,layout,onChange,order,onOrderChange}:Props){
 const grid=useRef<HTMLDivElement>(null);
 const [draft,setDraft]=useState<WidgetLayout|null>(null);
 const active=useRef<{id:string;startX:number;startY:number;width:number;height:number;unit:number;gap:number;minColumns:number;before:WidgetLayout;next:WidgetLayout}|null>(null);
 const [moving,setMoving]=useState<{id:string;title:string;x:number;y:number}|null>(null);
 const [target,setTarget]=useState<{id:string;after:boolean}|null>(null);
 const drag=useRef<{id:string;x:number;y:number;startX:number;startY:number;target:{id:string;after:boolean}|null;didMove:boolean}|null>(null);
 const sizes=draft??layout;
 const entries=Children.toArray(children);
 const validOrder=Array.isArray(order)?order.filter((id,i,ids)=>definitions.some(d=>d.id===id)&&ids.indexOf(id)===i):[];
 const arranged=[...validOrder];
 for(let i=0;i<definitions.length;i++){const id=definitions[i].id;if(!arranged.includes(id)){const previous=i?arranged.indexOf(definitions[i-1].id):-1;arranged.splice(previous+1,0,id)}}
 const cards=arranged.map(id=>{const i=definitions.findIndex(d=>d.id===id);return {child:entries[i],definition:definitions[i]}});
 function findTarget(x:number,y:number){
  const a=drag.current;if(!a||!grid.current)return;
  const hit=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-widget-id]');
  if(!hit||!grid.current.contains(hit)||hit.dataset.widgetId===a.id){a.target=null;setTarget(null);return}
  const box=hit.getBoundingClientRect(),nx=(x-box.left)/box.width,ny=(y-box.top)/box.height;
  const after=nx<.25?false:nx>.75?true:ny>.5;
  a.target={id:hit.dataset.widgetId!,after};setTarget(a.target);
 }
 const isMoving=!!moving;
 useEffect(()=>{
  if(!isMoving)return;
  let frame:number;
  const tick=()=>{const a=drag.current;if(a){const edge=85;const dy=a.y>window.innerHeight-edge?Math.min(18,(a.y-window.innerHeight+edge)/4):a.y<edge?-Math.min(18,(edge-a.y)/4):0;if(dy){window.scrollBy(0,dy);findTarget(a.x,a.y)}}frame=requestAnimationFrame(tick)};
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[isMoving]);
 useEffect(()=>()=>{document.body.classList.remove('widget-is-moving','widget-is-resizing')},[]);
 function moveBegin(e:ReactPointerEvent<HTMLButtonElement>,d:WidgetDefinition){
  if(e.button!==0||active.current)return;e.preventDefault();e.stopPropagation();
  drag.current={id:d.id,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,target:null,didMove:false};
  e.currentTarget.setPointerCapture(e.pointerId);setMoving({id:d.id,title:d.title,x:e.clientX,y:e.clientY});document.body.classList.add('widget-is-moving');
 }
 function moveCard(e:ReactPointerEvent<HTMLButtonElement>){
  const a=drag.current;if(!a)return;a.x=e.clientX;a.y=e.clientY;
  if(Math.hypot(a.x-a.startX,a.y-a.startY)<5&&!a.didMove)return;
  a.didMove=true;setMoving(s=>s?{...s,x:a.x,y:a.y}:null);findTarget(a.x,a.y);
 }
 function moveEnd(e:ReactPointerEvent<HTMLButtonElement>,cancel=false){
  const a=drag.current;if(!a)return;drag.current=null;
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  setMoving(null);setTarget(null);document.body.classList.remove('widget-is-moving');
  if(cancel||!a.didMove||!a.target)return;
  const next=arranged.filter(id=>id!==a.id);const index=next.indexOf(a.target.id)+(a.target.after?1:0);next.splice(index,0,a.id);onOrderChange(next);
 }
 function moveKeyboard(e:KeyboardEvent<HTMLButtonElement>,id:string){
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();const i=arranged.indexOf(id);
  const destination=e.key==='Home'?0:e.key==='End'?arranged.length-1:clamp(i+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1),0,arranged.length-1);
  if(destination===i)return;const next=arranged.filter(x=>x!==id);next.splice(destination,0,id);onOrderChange(next);
 }
 function begin(e:ReactPointerEvent<HTMLButtonElement>,definition:WidgetDefinition){
  if(e.button!==0||!grid.current||drag.current)return;
  e.preventDefault();e.stopPropagation();
  const card=e.currentTarget.parentElement!;
  const box=card.getBoundingClientRect(),container=grid.current.getBoundingClientRect();
  const gap=parseFloat(getComputedStyle(grid.current).columnGap)||18;
  const unit=(container.width+gap)/24;
  active.current={id:definition.id,startX:e.clientX,startY:e.clientY,width:box.width,height:box.height,unit,gap,minColumns:Math.min(24,Math.ceil(230/unit)),before:layout,next:layout};
  e.currentTarget.setPointerCapture(e.pointerId);
  document.body.classList.add('widget-is-resizing');
 }
 function move(e:ReactPointerEvent<HTMLButtonElement>){
  const a=active.current;if(!a)return;
  const columns=clamp(Math.round((a.width+e.clientX-a.startX+a.gap)/a.unit),a.minColumns,24);
  const height=clamp(Math.round(a.height+e.clientY-a.startY),170,1400);
  a.next={...a.before,[a.id]:{columns,height}};setDraft(a.next);
 }
 function end(e:ReactPointerEvent<HTMLButtonElement>,cancel=false){
  const a=active.current;if(!a)return;active.current=null;
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  document.body.classList.remove('widget-is-resizing');setDraft(null);
  if(!cancel)onChange(a.next);
 }
 function keyboard(e:KeyboardEvent<HTMLButtonElement>,definition:WidgetDefinition){
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  if(e.key==='Home'){const next={...layout};delete next[definition.id];onChange(next);return}
  const height=layout[definition.id]?.height||e.currentTarget.parentElement!.getBoundingClientRect().height;
  const columns=layout[definition.id]?.columns||definition.columns;
  onChange({...layout,[definition.id]:{columns:clamp(columns+(e.key==='ArrowLeft'?-2:e.key==='ArrowRight'?2:0),6,24),height:clamp(Math.round(height)+(e.key==='ArrowUp'?-24:e.key==='ArrowDown'?24:0),170,1400)}});
 }
 return <><div ref={grid} className="widget-grid">{cards.map(({child,definition})=>{
  if(!isValidElement(child)||!definition)return child;
  const element=child as ReactElement<{className?:string;style?:CSSProperties;children?:ReactNode}>;
  const size=sizes[definition.id];
  const style={...element.props.style,'--widget-columns':size?.columns||definition.columns,'--widget-rows':size?1:definition.rows||1,...(size?{height:size.height}:definition.height?{height:definition.height}:{})} as CSSProperties;
  return cloneElement(element,{key:definition.id,className:`${element.props.className||''} resizable-widget widget-${definition.id} ${moving?.id===definition.id?'widget-moving-source':''} ${target?.id===definition.id?(target.after?'widget-drop-after':'widget-drop-before'):''}`,style,'data-widget-id':definition.id} as never,<>{element.props.children}<button className="move-handle" aria-label={`Sposta ${definition.title}`} title="Trascina per spostare · frecce per cambiare posizione" onPointerDown={e=>moveBegin(e,definition)} onPointerMove={moveCard} onPointerUp={e=>moveEnd(e)} onPointerCancel={e=>moveEnd(e,true)} onLostPointerCapture={e=>moveEnd(e,true)} onKeyDown={e=>moveKeyboard(e,definition.id)}><GripHorizontal size={21}/></button>{target?.id===definition.id&&<span className={`widget-drop-label ${target.after?'after':'before'}`}>{target.after?'Inserisci dopo':'Inserisci prima'}</span>}<button className="resize-handle" aria-label={`Ridimensiona ${definition.title}`} title="Trascina per ridimensionare · frecce per regolare · Home per ripristinare" onPointerDown={e=>begin(e,definition)} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)} onKeyDown={e=>keyboard(e,definition)} onDoubleClick={()=>{const next={...layout};delete next[definition.id];onChange(next)}}><MoveDiagonal2 size={15}/></button></>);
 })}</div>{moving&&<div className="widget-move-preview" style={{left:Math.min(moving.x+15,window.innerWidth-245),top:Math.min(moving.y+15,window.innerHeight-80)}} aria-hidden="true"><GripHorizontal size={19}/><span>{moving.title}<small>Rilascia sul widget accanto a cui inserirlo</small></span></div>}</>
}
