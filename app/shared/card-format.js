// A small, safe inline Markdown subset. HTML is always ordinary text.
export function cardRuns(text) {
 const runs=[];
 const pattern=/(\*\*\*|\*\*|__|~~|\*|_)([^\n]+?)\1(?!\*)/g;
 function parse(value,marks=[]){
  let end=0;
  for(const match of value.matchAll(pattern)){
   if(match.index>end)runs.push({text:value.slice(end,match.index),marks});
   const marker=match[1];
   const next=marker==='***'?['bold','italic']:marker==='**'||marker==='__'?['bold']:marker==='~~'?['strike']:['italic'];
   parse(match[2],[...new Set([...marks,...next])]);
   end=match.index+match[0].length;
  }
  if(end<value.length)runs.push({text:value.slice(end),marks});
 }
 parse(text);
 return runs;
}

export function plainCardText(text){
 return cardRuns(text).map(run=>run.text).join('');
}
