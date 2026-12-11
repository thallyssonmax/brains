import {useLayoutEffect,useRef,useState,useEffect} from 'react';
import {Bold,Italic,Strikethrough} from 'lucide-react';
import {Button} from './components/ui/button';
import {cardRuns, type CardMark} from '../shared/card-format.js';

const controls=[['bold','bold',Bold,'Negrito'],['italic','italic',Italic,'Itálico'],['strike','strikeThrough',Strikethrough,'Riscado']] as const;
const syntax:Record<CardMark,string>={bold:'**',italic:'*',strike:'~~'};

function readText(root:HTMLElement){
 function read(node:Node):string{
  if(node.nodeType===Node.TEXT_NODE)return node.textContent??'';
  if(!(node instanceof HTMLElement))return '';
  if(node.tagName==='BR')return '\n';
  const content=Array.from(node.childNodes,read).join('');
  const mark=node.matches('b,strong')?'bold':node.matches('i,em')?'italic':node.matches('s,strike,del')?'strike':null;
  if(mark&&content.trim())return content.split('\n').map(line=>line.trim()?syntax[mark]+line+syntax[mark]:line).join('\n');
  return node.matches('div,p')&&node.previousSibling?'\n'+content:content;
 }
 return Array.from(root.childNodes,read).join('');
}

function renderText(root:HTMLElement,value:string){
 root.replaceChildren(...cardRuns(value).map(run=>{
  let node:Node=document.createTextNode(run.text);
  for(const mark of run.marks){
   const span=document.createElement(mark==='bold'?'strong':mark==='italic'?'em':'s');
   span.append(node);node=span;
  }
  return node;
 }));
}

export function CardTextEditor({id,value,onChange,maxLength,disabled=false}:{id:string;value:string;onChange:(value:string)=>void;maxLength:number;disabled?:boolean}){
 const editor=useRef<HTMLDivElement>(null);
 const last=useRef<string|undefined>(undefined);
 const selection=useRef<Range|null>(null);
 const [selected,setSelected]=useState(false);
 const [marks,setMarks]=useState<boolean[]>([false,false,false]);
 useLayoutEffect(()=>{
  const root=editor.current;
  if(!root||last.current===value)return;
  renderText(root,value);
  last.current=value;
  selection.current=null;
  setSelected(false);
 },[value]);
 useEffect(()=>{
  function remember(){
   const current=window.getSelection(),root=editor.current;
   if(!root||!current?.rangeCount||!root.contains(current.anchorNode)||!root.contains(current.focusNode))return;
   selection.current=current.getRangeAt(0).cloneRange();
   setSelected(!current.isCollapsed);
   setMarks(controls.map(([,command])=>document.queryCommandState(command)));
  }
  document.addEventListener('selectionchange',remember);
  return()=>document.removeEventListener('selectionchange',remember);
 },[]);
 function commit(){
  const root=editor.current;
  if(!root)return;
  const next=readText(root);
  if(next.length>maxLength){renderText(root,value);selection.current=null;setSelected(false);return}
  last.current=next;onChange(next);
 }
 function format(command:string){
  const root=editor.current,range=selection.current;
  if(!root||!range||range.collapsed||disabled||root.closest('fieldset:disabled'))return;
  root.focus();
  const current=window.getSelection();
  current?.removeAllRanges();current?.addRange(range);
  document.execCommand('styleWithCSS',false,'false');
  document.execCommand(command);
  commit();
  setMarks(controls.map(([,action])=>document.queryCommandState(action)));
 }
 return <div className="card-text-editor">
  <div className="card-format-toolbar" role="group" aria-label="Formatação do texto">
   {controls.map(([mark,command,Icon,label],index)=><Button key={mark} type="button" className="card-format-button" aria-label={label} title={label} aria-pressed={selected&&marks[index]} disabled={disabled||!selected} onPointerDown={event=>event.preventDefault()} onClick={()=>format(command)}><Icon size={19} aria-hidden="true"/></Button>)}
  </div>
  <div id={id} ref={editor} role="textbox" aria-multiline="true" aria-labelledby={id+'-label'} contentEditable={!disabled} suppressContentEditableWarning className="input card-rich-input" onInput={commit}
    onBeforeInput={event=>{if(disabled||editor.current?.closest('fieldset:disabled'))event.preventDefault()}}
    onPaste={event=>{event.preventDefault();if(disabled||editor.current?.closest('fieldset:disabled'))return;document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));commit()}}
    onDrop={event=>event.preventDefault()} />
 </div>;
}
