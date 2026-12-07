import {describe,it,expect} from 'vitest';
import {createEmptyCard,Rating} from 'ts-fsrs';
import {initialLibrary,blankCard} from './model';
import {dailyProgress} from './review';
import {applyReview,reviewQueue,nextStudyDay,startStudyDay,effectiveDue,scheduler,pendingReinforcements,resumeReviewQueue} from './scheduler';
function fixture(){const db=initialLibrary();db.preferences.timezone='UTC';db.preferences.goal=1;db.preferences.newLimit=1;db.areas=[{id:'a',name:'English',archived:false,deleted:false}];db.decks=[{id:'d',areaId:'a',name:'English',language:'en',archived:false,deleted:false}];db.cards=[blankCard(db.decks[0]),blankCard(db.decks[0])];return db}
const now=new Date('2026-09-13T12:00:00Z');
describe('spaced reviews',()=>{
 it('resumes remaining reviews and reinforcements together under the original session',()=>{
  const db=fixture();
  db.preferences.goal=2;
  const [first,next]=reviewQueue(db,now,'a');
  applyReview(db,{id:'first',sessionId:'original-session',cardId:first.id,at:now.toISOString(),known:true});
  const resumed=resumeReviewQueue(structuredClone(db),now,'a');
  expect(resumed.sessionId).toBe('original-session');
  expect(resumed.cards.map(card=>card.id)).toEqual([next.id,first.id]);
 });
 it('recovers an unfinished reinforcement from saved history after reaching the daily goal',()=>{
  const db=fixture();
  const card=reviewQueue(db,now,'a')[0];
  const original={id:'original',sessionId:'review-session',cardId:card.id,at:now.toISOString(),known:true};
  expect(applyReview(db,original)).toBe(true);
  const reloaded=structuredClone(db);
  expect(reviewQueue(reloaded,now,'a')).toHaveLength(0);
  expect(pendingReinforcements(reloaded,now).get('a')?.cards.map(card=>card.id)).toEqual([card.id]);
  expect(pendingReinforcements(reloaded,nextStudyDay(now,'UTC')).size).toBe(0);
  applyReview(reloaded,{...original,id:'retry',retryOf:'original'});
  expect(pendingReinforcements(reloaded,now).size).toBe(0);
 });
 it('uses each account daily goal as a global limit across areas',()=>{
  const db=fixture();db.preferences.goal=2;db.preferences.newLimit=5;
  db.areas.push({id:'b',name:'Spanish',archived:false,deleted:false});
  db.decks.push({id:'e',areaId:'b',name:'Spanish',language:'es',archived:false,deleted:false});
  db.cards=[...Array.from({length:3},()=>blankCard(db.decks[0])),...Array.from({length:3},()=>blankCard(db.decks[1]))];
  for(const card of db.cards)card.memory=createEmptyCard(new Date('2026-09-12T12:00:00Z'));
  expect(reviewQueue(db,now)).toHaveLength(2);
  const first=reviewQueue(db,now,'a')[0];applyReview(db,{id:'one',cardId:first.id,at:now.toISOString(),known:true});
  expect(reviewQueue(db,now,'b')).toHaveLength(1);
  const second=reviewQueue(db,now,'b')[0];applyReview(db,{id:'two',cardId:second.id,at:now.toISOString(),known:true});
  expect(reviewQueue(db,now)).toHaveLength(0);
  expect(reviewQueue(db,now,'a')).toHaveLength(0);
  expect(()=>applyReview(db,{id:'three',cardId:db.cards[1].id,at:now.toISOString(),known:true})).toThrow('conflict');
  expect(db.reviews).toHaveLength(2);
  db.preferences.goal=3;
  expect(reviewQueue(db,now)).toHaveLength(1);
 });
 it('counts new and due cards together without pulling future reviews',()=>{
  const db=fixture();db.preferences.goal=2;db.preferences.newLimit=0;
  const due=blankCard(db.decks[0]);due.memory=createEmptyCard(new Date('2026-09-12T12:00:00Z'));
  const future=blankCard(db.decks[0]);future.memory=createEmptyCard(new Date('2026-09-20T12:00:00Z'));
  db.cards=[due,future,blankCard(db.decks[0]),blankCard(db.decks[0])];
  db.cards[2].createdAt='2026-09-10T12:00:00Z';
  db.cards[3].createdAt='2026-09-11T12:00:00Z';
  expect(reviewQueue(db,now).map(c=>c.id)).toEqual([due.id,db.cards[2].id]);
  applyReview(db,{id:'due',cardId:due.id,at:now.toISOString(),known:true});
  expect(reviewQueue(db,now).map(c=>c.id)).toEqual([db.cards[2].id]);
  applyReview(db,{id:'new',cardId:db.cards[2].id,at:now.toISOString(),known:true});
  expect(reviewQueue(db,now)).toHaveLength(0);
  expect(future.memory!.due).toEqual(new Date('2026-09-20T12:00:00Z'));
 });
 it('persists scheduling and respects the daily goal, with idempotent events',()=>{const db=fixture();const c=reviewQueue(db,now)[0];const event={id:'e',cardId:c.id,at:now.toISOString(),known:false};applyReview(db,event);applyReview(db,event);expect(db.reviews).toHaveLength(1);expect(c.memory!.due>now).toBe(true);expect(reviewQueue(db,now)).toHaveLength(0);expect(reviewQueue(db,new Date(c.memory!.due))[0].id).toBe(c.id);expect(c.memory!.reps).toBe(1)});
 it('fills the daily goal with new cards when no reviews are due',()=>{const db=fixture();db.preferences.goal=3;db.preferences.newLimit=0;db.cards=Array.from({length:5},()=>blankCard(db.decks[0]));expect(reviewQueue(db,now)).toHaveLength(3);expect(db.reviews??[]).toHaveLength(0)});
 it('prioritizes overdue cards and excludes archived cards',()=>{const db=fixture();const c=reviewQueue(db,now)[0];applyReview(db,{id:'e',cardId:c.id,at:now.toISOString(),known:true});const tomorrow=new Date(new Date(c.memory!.due).getTime()+86400000);expect(reviewQueue(db,tomorrow)[0].id).toBe(c.id);c.archived=true;expect(reviewQueue(db,tomorrow).some(v=>v.id===c.id)).toBe(false)});
 it('rejects early reviews without changing history',()=>{const db=fixture();const c=reviewQueue(db,now)[0];applyReview(db,{id:'1',cardId:c.id,at:now.toISOString(),known:true});expect(()=>applyReview(db,{id:'2',cardId:c.id,at:now.toISOString(),known:true})).toThrow('conflict');expect(db.reviews).toHaveLength(1)});
});

describe('daily-only scheduling',()=>{
 it('makes a new card missed on its second attempt due at the next local midnight',()=>{
  const db=fixture();
  db.preferences.timezone='America/Sao_Paulo';
  const card=reviewQueue(db,now)[0];
  const first={id:'first',sessionId:'s',cardId:card.id,at:now.toISOString(),known:true};
  expect(applyReview(db,first)).toBe(true);
  expect(applyReview(db,{...first,id:'retry',retryOf:first.id,known:false})).toBe(false);
  const due=new Date('2026-09-14T03:00:00Z');
  expect(card.memory?.due).toEqual(due);
  expect(reviewQueue(db,new Date(+due-1))).toHaveLength(0);
  expect(reviewQueue(db,due).map(item=>item.id)).toEqual([card.id]);
 });
 it('reinforces a first-ever correct answer once without using another daily slot',()=>{
  const db=fixture();
  const card=reviewQueue(db,now)[0];
  card.createdAt='2026-08-01T12:00:00Z';
  const first={id:'first',sessionId:'s',cardId:card.id,at:now.toISOString(),known:true};
  expect(applyReview(db,first)).toBe(true);
  expect(db.reviews?.[0]).toMatchObject({known:true,introduced:true,log:{rating:Rating.Good}});
  expect(reviewQueue(db,now)).toHaveLength(0);

  const later=new Date('2026-09-13T12:05:00Z');
  const retry={...first,id:'retry',retryOf:first.id,at:later.toISOString()};
  const expected=scheduler.next(card.memory!,later,Rating.Good).card.due;
  expect(()=>applyReview(db,{...retry,sessionId:'different'})).toThrow('conflict');
  expect(applyReview(db,retry)).toBe(false);
  expect(db.reviews?.[1]).toMatchObject({known:true,introduced:false,log:{rating:Rating.Good}});
  expect(()=>applyReview(db,{...retry,id:'third'})).toThrow('conflict');
  expect(dailyProgress(db,later)).toEqual({cards:1,attempts:2,correct:2});
  expect(card.memory!.due).toEqual(startStudyDay(expected,db.preferences.timezone));
  expect(card.memory!.due>nextStudyDay(now,db.preferences.timezone)).toBe(true);
 });

 it.each([true,false])('keeps the prior retry policy for a previously studied card (known=%s)',known=>{
  const db=fixture();
  const card=reviewQueue(db,now)[0];
  applyReview(db,{id:'historical',cardId:card.id,at:'2026-09-05T12:00:00Z',known:true});
  const first={id:'first',sessionId:'s',cardId:card.id,at:now.toISOString(),known};
  expect(applyReview(db,first)).toBe(!known);
  expect(db.reviews?.[1].introduced).toBe(false);
  const retry={...first,id:'retry',retryOf:first.id,known:true};
  if(known)expect(()=>applyReview(db,retry)).toThrow('conflict');
  else expect(applyReview(db,retry)).toBe(false);
 });

 it('allows one failed-card retry only in its original session',()=>{const db=fixture();const c=reviewQueue(db,now)[0];applyReview(db,{id:'first',sessionId:'s',cardId:c.id,at:now.toISOString(),known:false});expect(reviewQueue(db,new Date('2026-09-13T23:59:59Z'))).toHaveLength(0);expect(()=>applyReview(db,{id:'wrong',sessionId:'other',retryOf:'first',cardId:c.id,at:now.toISOString(),known:true})).toThrow('conflict');applyReview(db,{id:'retry',sessionId:'s',retryOf:'first',cardId:c.id,at:now.toISOString(),known:false});expect(c.memory!.due>=nextStudyDay(now,'UTC')).toBe(true);expect(()=>applyReview(db,{id:'third',sessionId:'s',retryOf:'first',cardId:c.id,at:now.toISOString(),known:false})).toThrow('conflict');expect(db.reviews).toHaveLength(2)});
 it('does not schedule a successful card again today',()=>{const db=fixture();const c=reviewQueue(db,now)[0];applyReview(db,{id:'good',cardId:c.id,at:now.toISOString(),known:true});expect(c.memory!.due>=nextStudyDay(now,'UTC')).toBe(true)});
 it('handles local midnight and daylight saving boundaries',()=>{expect(nextStudyDay(new Date('2026-09-17T02:59:00Z'),'America/Sao_Paulo').toISOString()).toBe('2026-09-17T03:00:00.000Z');expect(nextStudyDay(new Date('2026-03-08T06:30:00Z'),'America/New_York').toISOString()).toBe('2026-03-09T04:00:00.000Z')});
 it('does not revive a legacy intraday card already reviewed today',()=>{const db=fixture();const c=reviewQueue(db,now)[0];applyReview(db,{id:'legacy',cardId:c.id,at:now.toISOString(),known:false});c.memory!.due=new Date(now.getTime()+60000);expect(reviewQueue(db,new Date(now.getTime()+120000)).some(x=>x.id===c.id)).toBe(false)});
});

describe('calendar-day availability',()=>{
 it('releases legacy afternoon reviews at local midnight, not before',()=>{
  const db=fixture();db.preferences.timezone='America/Sao_Paulo';const c=reviewQueue(db,now)[0];
  applyReview(db,{id:'old',cardId:c.id,at:now.toISOString(),known:true});
  c.memory!.due=new Date('2026-09-22T18:47:00Z');
  expect(effectiveDue(db,c)?.toISOString()).toBe('2026-09-22T03:00:00.000Z');
  expect(reviewQueue(db,new Date('2026-09-22T02:59:59Z')).some(x=>x.id===c.id)).toBe(false);
  expect(reviewQueue(db,new Date('2026-09-22T03:00:00Z')).some(x=>x.id===c.id)).toBe(true);
  applyReview(db,{id:'today',cardId:c.id,at:'2026-09-22T13:00:00Z',known:true});
  expect(reviewQueue(db,new Date('2026-09-22T23:00:00Z')).some(x=>x.id===c.id)).toBe(false);
  expect(c.memory!.due).toEqual(startStudyDay(new Date(c.memory!.due),db.preferences.timezone));
 });
 it('normalizes both ratings to midnight while preserving the future calendar date',()=>{
  for(const known of [true,false]){const db=fixture();db.preferences.timezone='Asia/Kolkata';const c=reviewQueue(db,now)[0];applyReview(db,{id:'r',cardId:c.id,at:now.toISOString(),known});expect(c.memory!.due).toEqual(startStudyDay(new Date(c.memory!.due),db.preferences.timezone));expect(c.memory!.due>=nextStudyDay(now,db.preferences.timezone)).toBe(true)}
 });
 it('finds midnight across short and long DST days',()=>{
  expect(startStudyDay(new Date('2026-03-08T18:00:00Z'),'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
  expect(startStudyDay(new Date('2026-11-01T18:00:00Z'),'America/New_York').toISOString()).toBe('2026-11-01T04:00:00.000Z');
 });
});
