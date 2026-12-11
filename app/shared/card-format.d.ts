export type CardMark = 'bold'|'italic'|'strike';
export function cardRuns(text:string): {text:string;marks:CardMark[]}[];
export function plainCardText(text:string):string;
