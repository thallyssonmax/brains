import {createEmptyCard,fsrs,Rating,type Card as Memory} from 'ts-fsrs';
import type {Library,Card} from './model';
import {dayKey,type ReviewEvent} from './review';
export const scheduler=fsrs({request_retention:0.9,enable_fuzz:false,enable_short_term:false});
function orderedReviewCards(db: Library, now: Date, areaId?: string) {
 const areas=new Set(db.areas.filter(a=>!a.archived&&!a.deleted).map(a=>a.id));
 const decks=new Map(db.decks.filter(d=>!d.archived&&!d.deleted&&(!areaId||d.areaId===areaId)&&areas.has(d.areaId)).map(d=>[d.id,d.areaId]));
 const active=db.cards.filter(c=>!c.archived&&!c.deleted&&decks.has(c.deckId));
 const today=dayKey(now,db.preferences.timezone);
 const reviewed=new Set((db.reviews??[]).filter(e=>dayKey(new Date(e.at),db.preferences.timezone)===today).map(e=>e.cardId));
 const remaining=Math.max(0,db.preferences.goal-reviewed.size);
 if(!remaining)return { remaining, decks, cards: [] as Card[] };
 const lastReviews=new Map((db.reviews??[]).map(event=>[event.cardId,event]));
 const due=active.filter(c=>!reviewed.has(c.id)&&c.memory).map(card=>({card,due:effectiveDueFromReview(db,card,lastReviews.get(card.id))!})).filter(entry=>entry.due<=now).sort((a,b)=>+a.due-+b.due).map(entry=>entry.card);
 const fresh=active.filter(c=>!reviewed.has(c.id)&&!c.memory).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
 return { remaining, decks, cards: [...due,...fresh] };
}

// Partition the full ordered queue before applying each area's daily limit.
export function reviewQueues(db: Library, now = new Date()) {
 const { remaining, decks, cards } = orderedReviewCards(db, now);
 const areas = new Map<string, Card[]>();
 for (const card of cards) {
  const areaId = decks.get(card.deckId)!;
  const queue = areas.get(areaId);
  if (!queue) areas.set(areaId, [card]);
  else if (queue.length < remaining) queue.push(card);
 }
 return { queue: cards.slice(0, remaining), areas };
}

export function reviewQueue(db: Library, now = new Date(), areaId?: string): Card[] {
 const { remaining, cards } = orderedReviewCards(db, now, areaId);
 return cards.slice(0, remaining);
}

function shouldRepeatInSession(event:ReviewEvent):boolean {
 return Boolean(event.sessionId&&!event.retryOf&&(!event.known||event.introduced===true));
}

export function pendingReinforcements(db:Library, now:Date) {
 const today=dayKey(now,db.preferences.timezone);
 const activeAreas=new Set(db.areas.filter(area=>!area.deleted&&!area.archived).map(area=>area.id));
 const decks=new Map(db.decks.filter(deck=>!deck.deleted&&!deck.archived&&activeAreas.has(deck.areaId)).map(deck=>[deck.id,deck.areaId]));
 const cards=new Map(db.cards.filter(card=>!card.deleted&&!card.archived).map(card=>[card.id,card]));
 const latest=new Map<string,ReviewEvent>();
 const completed=new Set<string>();
 for(const review of db.reviews??[]){
  latest.set(review.cardId,review);
  if(review.retryOf)completed.add(review.retryOf);
 }
 const pending=new Map<string,{sessionId:string;cards:Card[]}>();
 for(const event of latest.values()){
  if(!event.sessionId||!shouldRepeatInSession(event)||completed.has(event.id)||dayKey(new Date(event.at),db.preferences.timezone)!==today)continue;
  const card=cards.get(event.cardId);
  const areaId=card&&decks.get(card.deckId);
  if(!card||!areaId)continue;
  const session=pending.get(areaId);
  if(!session)pending.set(areaId,{sessionId:event.sessionId,cards:[card]});
  else if(session.sessionId===event.sessionId)session.cards.push(card);
 }
 return pending;
}

export function resumeReviewQueue(db:Library, now:Date, areaId:string) {
 const recovered=pendingReinforcements(db,now).get(areaId);
 return {
  sessionId:recovered?.sessionId,
  cards:[...reviewQueue(db,now,areaId),...(recovered?.cards??[])],
 };
}

export function applyReview(db:Library,event:ReviewEvent):boolean {
 db.reviews??=[];
 const recorded=db.reviews.find(e=>e.id===event.id);
 if(recorded)return shouldRepeatInSession(recorded);
 const card=db.cards.find(c=>c.id===event.cardId);
 const original=event.retryOf?db.reviews.find(e=>e.id===event.retryOf):undefined;
 const active=card&&db.decks.some(d=>d.id===card.deckId&&!d.deleted&&!d.archived&&db.areas.some(a=>a.id===d.areaId&&!a.deleted&&!a.archived))&&!card.deleted&&!card.archived;
 const retry=!!(original&&shouldRepeatInSession(original)&&original.sessionId===event.sessionId&&original.cardId===event.cardId&&new Date(event.at)>=new Date(original.at)&&!db.reviews.some(e=>e.retryOf===original.id)&&db.reviews.filter(e=>e.cardId===event.cardId).at(-1)?.id===original.id);
 if(!active||(event.retryOf?!retry:!reviewQueue(db,new Date(event.at),db.decks.find(d=>d.id===card!.deckId)?.areaId).some(c=>c.id===card!.id)))throw Error('conflict');
 if(!card)throw Error('conflict');
 const at=new Date(event.at);
 const previous:Memory=card.memory?{...card.memory,due:new Date(card.memory.due),last_review:card.memory.last_review?new Date(card.memory.last_review):undefined}:createEmptyCard(at);
 const result=scheduler.next(previous,at,event.known?Rating.Good:Rating.Again);
 const floor=nextStudyDay(at,db.preferences.timezone);
 const reinforceTomorrow=retry&&original?.introduced===true&&!event.known;
 if(reinforceTomorrow||result.card.due<floor){
  result.card.due=floor;
  result.card.scheduled_days=reinforceTomorrow?1:Math.max(1,result.card.scheduled_days);
  result.log.scheduled_days=result.card.scheduled_days;
 }
 result.card.due=startStudyDay(result.card.due,db.preferences.timezone);
 const review={...event,introduced:!card.memory,log:result.log};
 db.reviews.push(review);
 card.memory=result.card;card.version++;card.updatedAt=event.at;
 return shouldRepeatInSession(review);
}

// Find the first instant of the next local calendar day, including DST changes.
export function nextStudyDay(at:Date,timezone:string):Date{
 const today=dayKey(at,timezone);let low=at.getTime(),high=low+48*60*60*1000;
 while(high-low>1){const mid=Math.floor((low+high)/2);if(dayKey(new Date(mid),timezone)===today)low=mid;else high=mid}
 return new Date(high);
}

export function effectiveDue(db:Library,card:Card):Date|undefined{
 const reviews=db.reviews??[];
 for(let i=reviews.length-1;i>=0;i--)if(reviews[i].cardId===card.id)return effectiveDueFromReview(db,card,reviews[i]);
 return effectiveDueFromReview(db,card);
}
function effectiveDueFromReview(db:Library,card:Card,last?:ReviewEvent):Date|undefined{
 if(!card.memory)return;
 const due=startStudyDay(new Date(card.memory.due),db.preferences.timezone);
 return last?new Date(Math.max(+due,+nextStudyDay(new Date(last.at),db.preferences.timezone))):due;
}

// First instant of this calendar date in the account timezone (DST-safe).
export function startStudyDay(at:Date,timezone:string):Date{
 const today=dayKey(at,timezone);let low=at.getTime()-48*60*60*1000,high=at.getTime();
 while(high-low>1){const mid=Math.floor((low+high)/2);if(dayKey(new Date(mid),timezone)===today)high=mid;else low=mid}
 return new Date(high);
}
