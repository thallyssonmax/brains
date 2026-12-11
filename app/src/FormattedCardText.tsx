import {Fragment} from 'react';
import {cardRuns} from '../shared/card-format.js';

export function FormattedCardText({text}:{text:string}){
 return <>{cardRuns(text).map((run,index)=>{
  let content:React.ReactNode=run.text;
  if(run.marks.includes('italic'))content=<em>{content}</em>;
  if(run.marks.includes('bold'))content=<strong>{content}</strong>;
  if(run.marks.includes('strike'))content=<s>{content}</s>;
  return <Fragment key={index}>{content}</Fragment>;
 })}</>;
}
