import {eld} from 'eld/extrasmall';
export function detectTextLanguage(text:string,fallback:string){
 const result=eld.detect(text.trim().slice(0,2000));
 const reliable=!!result.language&&result.isReliable();
 return {language:reliable?result.language:fallback,reliable};
}
export const detectionLanguages=Object.values(eld.info().Languages);

export function studyPronunciation(text:string, studyLanguage:string, declaredLanguage:string){
 const base=(language:string)=>language.toLowerCase().split(/[-_]/)[0];
 const expected=base(studyLanguage);
 return text.trim().split(/\n+|\s+[—–|]\s+|(?<=[.!?])\s+/u)
  .filter(segment=>base(detectTextLanguage(segment,declaredLanguage).language)===expected)
  .join(' ');
}
