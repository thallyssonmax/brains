import {webcrypto} from 'node:crypto';
globalThis.crypto??=webcrypto;
import {describe,it,expect} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import importHandler,{allowedChatGPTClientIds,clientIdFromToken,createImportServer,isAllowedChatGPTClientId} from '../api/brains-mcp-import.js';

function fixture(){
 const library={schema:1,revision:3,areas:[{id:'area-en',name:'English',archived:false,deleted:false}],decks:[{id:'deck-en',areaId:'area-en',name:'English',language:'en-US',archived:false,deleted:false}],cards:[],reviews:[],preferences:{locale:'en',goal:10,newLimit:2,timezone:'UTC'}};
 let row={version:3,document:structuredClone(library)};const saved=[];
 return {saved,store:{async read(){return structuredClone(row)},async save(version,operationId,document){if(version!==row.version)throw Error('CONFLICT');row={version:version+1,document:structuredClone(document)};saved.push({version,operationId,document:structuredClone(document)});return row}},get row(){return row}};
}
async function withClient(store,fn,account={id:'brains-user-1',email:'learner@example.com'}){
 const server=createImportServer(store,account),client=new Client({name:'brains-test',version:'1.0.0'});
 const [a,b]=InMemoryTransport.createLinkedPair();
 try{await server.connect(b);await client.connect(a);return await fn(client)}finally{await client.close();await server.close()}
}

describe('authenticated Brains card tools',()=>{
 it('preserves formatted front and back and rejects a plain-text duplicate',async()=>{
  const db=fixture();
  await withClient(db.store,async client=>{
   const card={front:'**Mashed potatoes**',back:'**Purê de batata**\n*Example* ~~old~~'};
   const saved=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[card]}});
   expect(saved.structuredContent.cards).toEqual([card]);
   const duplicate=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'Mashed potatoes',back:'Outra definição'}]}});
   expect(duplicate.isError).toBe(true);
   expect(db.row.document.cards).toHaveLength(1);
  });
 });
 it('requires a bearer token and returns OAuth resource discovery metadata',async()=>{
  const req={method:'POST',headers:{},body:{}};
  const headers={};const res={setHeader:(key,value)=>{headers[key]=value},end(value){this.body=value}};
  await importHandler(req,res);
  expect(res.statusCode).toBe(401);
  expect(headers['WWW-Authenticate']).toContain('https://www.heybrains.app/.well-known/oauth-protected-resource');
 });
 it('extracts the client ID claim for checking only after Supabase verifies the token',()=>{
  const payload=Buffer.from(JSON.stringify({sub:'user-id',client_id:'brains-chatgpt-client'})).toString('base64url');
  expect(clientIdFromToken(`header.${payload}.signature`)).toBe('brains-chatgpt-client');
  expect(clientIdFromToken('not-a-jwt')).toBe('');
 });

 it('allows the personal and explicitly registered public OAuth clients without opening access to other clients',()=>{
  const env={BRAINS_CHATGPT_CLIENT_ID:'personal-client',BRAINS_PUBLIC_CHATGPT_CLIENT_ID:'public-client'};
  expect(allowedChatGPTClientIds(env)).toEqual(['personal-client','public-client']);
  expect(isAllowedChatGPTClientId('personal-client',env)).toBe(true);
  expect(isAllowedChatGPTClientId('public-client',env)).toBe(true);
  expect(isAllowedChatGPTClientId('unregistered-client',env)).toBe(false);
  expect(isAllowedChatGPTClientId('',env)).toBe(false);
 });

 it('exposes a read-only duplicate check and an explicitly approved text-card writer',async()=>withClient(fixture().store,async client=>{
  const {tools}=await client.listTools();
  expect(tools.map(tool=>tool.name)).toEqual(['get_connected_account','list_areas','get_learned_vocabulary','check_duplicate_fronts','create_flashcards']);
  expect(tools[2].annotations.readOnlyHint).toBe(true);
  expect(tools[3].annotations.readOnlyHint).toBe(true);
  expect(tools[4].inputSchema.properties).not.toHaveProperty('file');
  expect(tools[4].annotations).toMatchObject({readOnlyHint:false,destructiveHint:false});
 }));

 it('identifies the authenticated account without exposing library data',async()=>{
  const db=fixture();
  await withClient(db.store,async client=>{
   const result=await client.callTool({name:'get_connected_account',arguments:{}});
   expect(result.structuredContent.account).toEqual({accountId:'brains-user-1',email:'learner@example.com'});
   expect(result.content[0].text).toContain('learner@example.com');
   expect(result.content[0].text).not.toContain('English');
  });
 });
 it('returns a different account profile for each authenticated connection',async()=>{
  const first=fixture(),second=fixture();
  await withClient(first.store,async client=>{
   const result=await client.callTool({name:'get_connected_account',arguments:{}});
   expect(result.structuredContent.account.email).toBe('first@example.com');
  },{id:'user-first',email:'first@example.com'});
  await withClient(second.store,async client=>{
   const result=await client.callTool({name:'get_connected_account',arguments:{}});
   expect(result.structuredContent.account.email).toBe('second@example.com');
  },{id:'user-second',email:'second@example.com'});
 });
 it('lists only active areas and does not return cards or review history',async()=>{
  const db=fixture();
  db.row.document.areas.push({id:'area-trash',name:'Deleted',archived:false,deleted:true});
  await withClient(db.store,async client=>{
   const result=await client.callTool({name:'list_areas',arguments:{}});
   expect(result.structuredContent.areas).toEqual([{id:'area-en',name:'English',language:'en-US',cardCount:0}]);
  });
 });

 it('counts only active cards and allows recreating a trashed card without changing history',async()=>{
  const db=fixture();
  const trashed={id:'old-card',deckId:'deck-en',front:{text:'to become'},back:{text:'I want to become fluent in English.'},archived:false,deleted:true,memory:{due:'2026-02-01T00:00:00.000Z'}};
  db.row.document.cards.push(trashed);
  db.row.document.reviews=[{id:'old-review',cardId:'old-card',known:true,at:'2026-01-02T00:00:00.000Z'}];
  const original=structuredClone(db.row.document);
  await withClient(db.store,async client=>{
   const areas=await client.callTool({name:'list_areas',arguments:{}});
   expect(areas.structuredContent.areas[0].cardCount).toBe(0);
   const result=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'to become',back:'I want to become fluent in English.'}]}});
   expect(result.structuredContent).toMatchObject({saved:true,areaName:'English',count:1});
  });
  const updated=db.saved[0].document;
  expect(updated.cards[0]).toEqual(original.cards[0]);
  expect(updated.cards[1].id).not.toBe(trashed.id);
  expect(updated.reviews).toEqual(original.reviews);
 });
 it('isolates duplicate checks by account and selected area',async()=>{
  const accountA=fixture();
  accountA.row.document.cards.push({id:'account-a-card',deckId:'deck-en',front:{text:'to become'},back:{text:'I want to become fluent in English.'},archived:false,deleted:false});
  const accountB=fixture();
  accountB.row.document.areas.push({id:'area-es',name:'Español',archived:false,deleted:false});
  accountB.row.document.decks.push({id:'deck-es',areaId:'area-es',name:'Español',language:'es-ES',archived:false,deleted:false});
  accountB.row.document.cards.push({id:'other-area-card',deckId:'deck-es',front:{text:'to become'},back:{text:'I want to become fluent in English.'},archived:false,deleted:false});
  await withClient(accountA.store,async client=>{
   const result=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'to become',back:'I want to become fluent in English.'}]}});
   expect(result.isError).toBe(true);
   expect(result.content[0].text).toContain('DUPLICATE_CARD');
  });
  await withClient(accountB.store,async client=>{
   const result=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'to become',back:'I want to become fluent in English.'}]}});
   expect(result.structuredContent).toMatchObject({saved:true,areaName:'English',count:1});
  });
  expect(accountA.saved).toHaveLength(0);
  expect(accountB.saved).toHaveLength(1);
 });
 it('saves only the approved front and back while preserving existing cards and history',async()=>{
  const db=fixture();
  db.row.document.cards.push({id:'old',deckId:'deck-en',front:{text:'Existing',mode:'reference',language:'en-US',audioText:''},back:{text:'An existing card.',mode:'reference',language:'pt-BR',audioText:''},version:2,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',archived:false,deleted:false,memory:{due:'2026-02-01T00:00:00.000Z'}});
  db.row.document.reviews=[{id:'review-old',cardId:'old',known:true,at:'2026-01-02T00:00:00.000Z'}];
  const original=structuredClone(db.row.document);
  await withClient(db.store,async client=>{
   const result=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'to become',back:'I want to become fluent in English.'}]}});
   expect(result.structuredContent).toMatchObject({saved:true,areaName:'English',count:1});
  });
  const updated=db.saved[0].document;
  expect(updated.cards).toHaveLength(2);
  expect(updated.cards[0]).toEqual(original.cards[0]);
  expect(updated.reviews).toEqual(original.reviews);
  expect(updated.cards[1]).toMatchObject({front:{text:'to become',mode:'reference',language:'en-US'},back:{text:'I want to become fluent in English.',mode:'reference',language:'pt-BR'},version:0,archived:false,deleted:false});
  expect(updated.cards[1].memory).toBeUndefined();
 });

 it('rejects duplicate fronts even when an older client sends its override',async()=>{
  const db=fixture();
  const existing={id:'existing',deckId:'deck-en',front:{text:'to bet'},back:{text:'I do not like to bet.'},version:1,createdAt:'2026-01-01',updatedAt:'2026-01-01',archived:false,deleted:false};
  db.row.document.cards.push(existing);
  await withClient(db.store,async client=>{
   const duplicate=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'TO BET',back:'I do not like to bet.'}]}});
   expect(duplicate.isError).toBe(true);expect(duplicate.content[0].text).toContain('DUPLICATE_CARD');
   const meaning=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'to bet',back:'She bet on the blue horse.'}]}});
   expect(meaning.isError).toBe(true);expect(meaning.content[0].text).toContain('DUPLICATE_FRONT');
   const approved=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',allowDifferentMeaning:true,cards:[{front:'to bet',back:'She bet on the blue horse.'}]}});
   expect(approved.isError).toBe(true);
   expect(approved.content[0].text).toContain('DUPLICATE_FRONT');
   expect(db.saved).toHaveLength(0);
  });
 });

 it('checks entire active fronts in one batch without saving',async()=>{
  const db=fixture();
  db.row.document.cards.push(
   {deckId:'deck-en',front:{text:'Possessive of It'},back:{text:'Its original color.'}},
   {deckId:'deck-en',front:{text:'Figure out'},back:{text:'Understand.'}},
   {deckId:'deck-en',front:{text:'Need'},back:{text:'Require.'},deleted:true}
  );
  await withClient(db.store,async client=>{
   const result=await client.callTool({name:'check_duplicate_fronts',arguments:{
    areaId:'area-en',fronts:['Its','FIGURE   OUT','Need','its','figure']
   }});
   expect(result.structuredContent.results).toEqual(['new','existing','new','repeated_in_batch','new']);
   const save=await client.callTool({name:'create_flashcards',arguments:{areaId:'area-en',cards:[{front:'Its',back:'First.'},{front:'ITS',back:'Second.'}]}});
   expect(save.content[0].text).toContain('DUPLICATE_FRONT');
   expect(db.saved).toHaveLength(0);
  });
 });

 it('never writes to a missing or inactive area',async()=>{
  const db=fixture();
  await withClient(db.store,async client=>{
   const result=await client.callTool({name:'create_flashcards',arguments:{areaId:'unknown',cards:[{front:'Need',back:'I need help.'}]}});
   expect(result.isError).toBe(true);expect(result.content[0].text).toContain('MISSING_AREA');
   expect(db.saved).toHaveLength(0);
  });
 });
});
