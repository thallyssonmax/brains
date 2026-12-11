import {plainCardText} from '../shared/card-format.js';
import {createClient} from '@supabase/supabase-js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {learnedVocabulary} from '../shared/learned-vocabulary.js';

const APP_ORIGIN='https://www.heybrains.app';
const MAX_BODY=64*1024;
const MAX_BATCH=20;

const canonical=value=>plainCardText(value).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();

const areaIdSchema=z.string().min(1).max(100);
const frontSchema=z.string().trim().min(1).max(200);
const cardSchema=z.object({
 front:frontSchema.describe("Front text; preserve inline Markdown highlights using **bold**, *italic*, or ~~strikethrough~~ when approved."),
 back:z.string().trim().min(1).max(800).describe('Back text; preserve inline Markdown highlights using **bold**, *italic*, or ~~strikethrough~~ when approved.'),
 pronunciationText:frontSchema.optional().describe('For a front that mixes languages, copy only the exact contiguous text in the study area language. Omit when the entire front is in that language.')
}).strict().refine(card=>!card.pronunciationText||plainCardText(card.front).includes(plainCardText(card.pronunciationText)),{
 path:['pronunciationText'],message:'Pronunciation text must be copied from the front.'
});

function activeCardsForArea(library,areaId){
 const deckIds=new Set(library.decks.filter(deck=>deck.areaId===areaId&&!deck.deleted&&!deck.archived).map(deck=>deck.id));
 return library.cards.filter(card=>deckIds.has(card.deckId)&&!card.deleted&&!card.archived);
}

function cardsByFront(library,areaId){
 const index=new Map();
 for(const card of activeCardsForArea(library,areaId)){
  const front=canonical(card.front.text);
  if(!index.has(front))index.set(front,new Set());
  index.get(front).add(canonical(card.back.text));
 }
 return index;
}

function flashcard(deck,{front,back,pronunciationText},now){
 return {
  id:crypto.randomUUID(),deckId:deck.id,
  front:{text:front,mode:'reference',language:deck.language,audioText:'',...(pronunciationText?{pronunciationText}:{})},
  back:{text:back,mode:'reference',language:'pt-BR',audioText:''},
  version:0,createdAt:now,updatedAt:now,archived:false,deleted:false
 };
}

function errorResult(error){
 const code=error instanceof Error?error.message:'SAVE_FAILED';
 const messages={
  MISSING_AREA:'No active area matches that choice. Call list_areas and ask the user which area to use.',
  MISSING_LIBRARY:'This account has no active Brains area yet. Ask the user to create an area in Brains first.',
  DUPLICATE_CARD:'A card with this front and back already exists in this area. Do not create another copy.',
  DUPLICATE_FRONT:'This front already exists in this area or appears twice in the batch. Run check_duplicate_fronts and present only new cards for approval.',
  CONFLICT:'The Brains library changed during this request. Nothing was overwritten. Call list_areas and retry after confirming the cards with the user.',
  CLOUD_UNAVAILABLE:'Brains could not read the user library. No cards were saved; ask the user to retry later.',
  SAVE_FAILED:'Brains could not confirm the save. Check the library before retrying to avoid duplicates.',
  INVALID_LIBRARY:'The Brains library has an unsupported structure. No data was changed; contact Brains support.'
 };
 return {isError:true,content:[{type:'text',text:`${code}: ${messages[code]??'The cards could not be created. No library data was overwritten.'}`}]};
}

export function createImportServer(store,account={id:'',email:null}){
 const server=new McpServer({name:'brains-flashcard-import',title:'Brains — Criar flashcard',version:'0.3.6',websiteUrl:APP_ORIGIN,description:'Crie cards de texto no Brains depois de aprovar o conteúdo nesta conversa.',icons:[{src:`${APP_ORIGIN}/brains-icon.svg`,mimeType:'image/svg+xml',sizes:['1000x1000']}]},{instructions:"This MCP is connected to a Brains account selected by ChatGPT through OAuth. Whenever the user asks which Brains account is connected, who is signed in, or asks for the account email or ID, ALWAYS call get_connected_account before answering. State the returned email; if no email is available, state the stable account ID. Never say that this integration cannot provide account identity, and never offer listing areas as a substitute. When the user names a target Brains account or says they have multiple connected accounts, also call get_connected_account first and confirm whether this OAuth connection matches the requested account before listing areas or creating cards. If the requested account is not connected, do not use the current account as a substitute; guide the user to ChatGPT Settings > Plugins or Apps > Brains > Connected accounts > Connect another account, when available. After connection, call get_connected_account again and confirm the account. Never claim to switch accounts yourself or access another account through the current connection. If no account is specified, use the OAuth connection selected by ChatGPT. If the user asks which account it is, call get_connected_account and state the result. Call list_areas when the target area is unclear. For language-learning examples, call get_learned_vocabulary for the selected area and reuse one or two returned terms only when they fit naturally. Call check_duplicate_fronts on the requested fronts in the selected area before presenting any cards for approval. Report existing fronts and repeated entries, then draft and show only the new cards with their exact front, back and target area, and wait for the user to explicitly approve before create_flashcards. Never infer approval from a request to prepare a proposal. Only active, non-archived cards count as duplicates; deleted or archived cards may be recreated. Never save a duplicate front even with a different back. Keep the front in the selected area language and put translations on the back by default. If the user wants a mixed-language front, automatically copy the exact contiguous passage in the study language into pronunciationText. Show that passage with the card proposal, and save only the exact approved content. Preserve inline Markdown highlights precisely: **bold**, *italic*, and ~~strikethrough~~ in front and back strings. This integration does not transfer images or audio files. Reference voice playback is provided by Brains; recordings are made in the Brains app."});

 server.registerTool('get_connected_account',{
  title:'Identificar conta Brains conectada',
  description:'SEMPRE chame esta ferramenta antes de responder se o usuário perguntar qual conta Brains está conectada, quem está conectado ou pedir o e-mail/ID da conta. Informe o e-mail retornado ou, se ausente, o ID estável. Nunca diga que a integração não disponibiliza essa identidade. A ferramenta retorna somente a identidade autenticada nesta conexão; não enumera nem acessa outras contas.',
  inputSchema:{},outputSchema:{account:z.object({accountId:z.string(),email:z.string().email().nullable()})},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
 },async()=>{
  const profile={accountId:String(account.id??''),email:typeof account.email==='string'&&account.email?account.email:null};
  const response={account:profile};
  return {structuredContent:response,content:[{type:'text',text:`Conta Brains conectada: ${profile.email??`ID ${profile.accountId}`}.`}]};
 });

 server.registerTool('list_areas',{
  title:'Listar áreas do Brains',
  description:'Lista apenas as áreas ativas desta conexão. Se houver várias contas conectadas ou uma conta específica for solicitada, confirme a conta com get_connected_account antes de listar.',
  inputSchema:{},outputSchema:{areas:z.array(z.object({id:z.string(),name:z.string(),language:z.string(),cardCount:z.number()}))},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
 },async()=>{
  try{
   const row=await store.read();
   if(!row)return {structuredContent:{areas:[]},content:[{type:'text',text:'Nenhuma área ativa foi encontrada. Crie uma área no Brains antes de importar cards.'}]};
   const library=row.document;
   if(!Array.isArray(library?.areas)||!Array.isArray(library?.decks)||!Array.isArray(library?.cards))throw Error('INVALID_LIBRARY');
   const areas=library.areas.filter(area=>!area.deleted&&!area.archived).flatMap(area=>{
    const decks=library.decks.filter(deck=>deck.areaId===area.id&&!deck.deleted&&!deck.archived);
    if(!decks.length)return [];
    return [{id:area.id,name:area.name,language:decks[0].language,cardCount:activeCardsForArea(library,area.id).length}];
   });
   return {structuredContent:{areas},content:[{type:'text',text:areas.length?JSON.stringify(areas):'Nenhuma área ativa foi encontrada. Crie uma área no Brains antes de importar cards.'}]};
  }catch(error){return errorResult(error)}
 });

 server.registerTool('get_learned_vocabulary',{
  title:'Consultar vocabulário consolidado',
  description:'Retorna até 20 termos de cards ativos da área com intervalo de pelo menos 30 dias e três revisões recentes bem-sucedidas. Use um ou dois somente quando couberem naturalmente na frase de exemplo. Não retorna o histórico de revisões.',
  inputSchema:{areaId:areaIdSchema,limit:z.number().int().min(1).max(20).optional()},
  outputSchema:{terms:z.array(z.object({term:z.string(),language:z.string()}))},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
 },async({areaId,limit=20})=>{
  try{
   const row=await store.read();
   if(!row)throw Error('MISSING_LIBRARY');
   const library=row.document;
   if(!Array.isArray(library?.areas)||!Array.isArray(library?.decks)||!Array.isArray(library?.cards))throw Error('INVALID_LIBRARY');
   if(!library.areas.some(area=>area.id===areaId&&!area.deleted&&!area.archived))throw Error('MISSING_AREA');
   const terms=learnedVocabulary(library,{areaId,limit}).map(({term,language})=>({term,language}));
   return {structuredContent:{terms},content:[{type:'text',text:JSON.stringify({terms})}]};
  }catch(error){return errorResult(error)}
 });

 server.registerTool('check_duplicate_fronts',{
  title:'Conferir frentes repetidas no Brains',
  description:'Chame antes de apresentar cards para aprovação. Confere até 20 frentes inteiras nos cards ativos da área escolhida e na própria lista. Os resultados seguem a ordem das frentes enviadas. Informe quais já existem e apresente apenas as marcadas como new para aprovação.',
  inputSchema:{areaId:areaIdSchema,fronts:z.array(frontSchema).min(1).max(MAX_BATCH)},
  outputSchema:{results:z.array(z.enum(['new','existing','repeated_in_batch']))},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
 },async({areaId,fronts})=>{
  try{
   const row=await store.read();
   if(!row)throw Error('MISSING_LIBRARY');
   const library=row.document;
   if(!Array.isArray(library?.areas)||!Array.isArray(library?.decks)||!Array.isArray(library?.cards))throw Error('INVALID_LIBRARY');
   const area=library.areas.find(item=>item.id===areaId&&!item.deleted&&!item.archived);
   if(!area||!library.decks.some(deck=>deck.areaId===areaId&&!deck.deleted&&!deck.archived))throw Error('MISSING_AREA');
   const existing=new Set(activeCardsForArea(library,areaId).map(card=>canonical(card.front.text)));
   const seen=new Set();
   const results=fronts.map(front=>{
    const key=canonical(front);
    const status=existing.has(key)?'existing':seen.has(key)?'repeated_in_batch':'new';
    seen.add(key);
    return status;
   });
   const response={results};
   return {structuredContent:response,content:[{type:'text',text:JSON.stringify(response)}]};
  }catch(error){return errorResult(error)}
 });

 server.registerTool('create_flashcards',{
  title:'Salvar cards aprovados no Brains',
  description:'Salva de 1 a 20 cards de texto na área escolhida da conta autenticada. Use check_duplicate_fronts antes de apresentar os cards. IMPORTANTE: só chame depois de mostrar ao usuário a área e o texto exato de todos os cards e receber aprovação explícita nesta conversa. Esta ação grava os cards imediatamente no Brains. Não recebe imagem nem arquivo de áudio; a voz de referência do app funciona nos dois lados.',
  inputSchema:{areaId:areaIdSchema,cards:z.array(cardSchema).min(1).max(MAX_BATCH),allowDifferentMeaning:z.boolean().optional().describe("Deprecated. Duplicate fronts are always blocked.")},
  outputSchema:{saved:z.boolean(),areaName:z.string(),count:z.number(),cards:z.array(z.object({front:z.string(),back:z.string()}))},
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
 },async({areaId,cards})=>{
  try{
   if(!cards.length||cards.length>MAX_BATCH)throw Error('SAVE_FAILED');
   for(let attempt=0;attempt<3;attempt++){
    const row=await store.read();
    if(!row)throw Error('MISSING_LIBRARY');
    const library=row.document;
    if(!Array.isArray(library?.areas)||!Array.isArray(library?.decks)||!Array.isArray(library?.cards)||!Array.isArray(library?.reviews)){
     if(!Array.isArray(library?.reviews)&&library?.reviews===undefined)library.reviews=[];
     else throw Error('INVALID_LIBRARY');
    }
    const area=library.areas.find(item=>item.id===areaId&&!item.deleted&&!item.archived);
    if(!area)throw Error('MISSING_AREA');
    const decks=library.decks.filter(item=>item.areaId===area.id&&!item.deleted&&!item.archived);
    const deck=decks[0];
    if(!deck)throw Error('MISSING_AREA');
    const seen=cardsByFront(library,area.id);
    for(const card of cards){
     const front=canonical(card.front),back=canonical(card.back);
     const matches=seen.get(front);
     if(matches?.has(back))throw Error('DUPLICATE_CARD');
     if(matches)throw Error('DUPLICATE_FRONT');
     seen.set(front,new Set([back]));
    }
    const now=new Date().toISOString();
    const updated=structuredClone(library);
    const created=cards.map(card=>flashcard(deck,card,now));
    updated.cards.push(...created);
    const operationId=crypto.randomUUID();
    try{
     await store.save(row.version,operationId,updated);
     const response={saved:true,areaName:area.name,count:created.length,cards:created.map(({front,back})=>({front:front.text,back:back.text}))};
     return {structuredContent:response,content:[{type:'text',text:`Salvei ${response.count} ${response.count===1?'card':'cards'} na área “${response.areaName}”. O Brains usará a voz de referência para a frente e o verso. Nenhum arquivo de imagem ou áudio foi importado.`}]};
    }catch(error){
     if(error instanceof Error&&error.message==='CONFLICT'&&attempt<2)continue;
     throw error;
    }
   }
   throw Error('CONFLICT');
  }catch(error){return errorResult(error)}
 });
 return server;
}

function setting(...names){for(const name of names){const value=process.env[name];if(value)return value}return ''}
// Read this claim only after Supabase Auth has verified the token with getUser.
export function clientIdFromToken(token){
 try{const parts=token.split('.');if(parts.length!==3)return '';return JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8')).client_id??''}catch{return ''}
}

export function allowedChatGPTClientIds(env=process.env){
 return [...new Set([
  env.BRAINS_CHATGPT_CLIENT_ID,
  env.VITE_BRAINS_CHATGPT_CLIENT_ID,
  env.BRAINS_PUBLIC_CHATGPT_CLIENT_ID
 ].flatMap(value=>String(value??'').split(',')).map(value=>value.trim()).filter(Boolean))];
}

export function isAllowedChatGPTClientId(clientId,env=process.env){
 return Boolean(clientId)&&allowedChatGPTClientIds(env).includes(clientId);
}

async function authenticatedStore(req){
 const match=/^Bearer\s+(.+)$/i.exec(String(req.headers.authorization??''));
 if(!match)return {error:'unauthorized'};
 const url=setting('SUPABASE_URL','VITE_SUPABASE_URL');
 const key=setting('SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_PUBLISHABLE_KEY');
 const allowedClientIds=allowedChatGPTClientIds();
 if(!url||!key||!allowedClientIds.length)return {error:'configuration'};
 const token=match[1];
 const client=createClient(url,key,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const {data,error}=await client.auth.getUser(token);
 if(error||!data.user)return {error:'unauthorized'};
 if(!isAllowedChatGPTClientId(clientIdFromToken(token)))return {error:'forbidden'};
 return {account:{id:data.user.id,email:data.user.email??null},store:{
  async read(){
   const result=await client.from('brains_cloud').select('version,document').eq('user_id',data.user.id).maybeSingle();
   if(result.error)throw Error('CLOUD_UNAVAILABLE');
   return result.data;
  },
  async save(version,operationId,document){
   const args={expected_version:version,operation_id:operationId,payload:document};
   let result=await client.rpc('brains_cloud_save',args);
   if(result.error&&!result.error.message.includes('conflict'))result=await client.rpc('brains_cloud_save',args);
   if(result.error)throw Error(result.error.message.includes('conflict')?'CONFLICT':'SAVE_FAILED');
   return result.data;
  }
 }};
}

export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.statusCode=405;res.setHeader('Allow','POST');return res.end()}
 if(Number(req.headers['content-length']||0)>MAX_BODY){res.statusCode=413;return res.end()}
 let store,account;
 try{
  const auth=await authenticatedStore(req);
  if(auth.error){
   if(auth.error==='configuration'){res.statusCode=503;return res.end('Brains authentication is not configured.')}
   if(auth.error==='forbidden'){res.statusCode=403;return res.end('This OAuth client is not authorized for Brains.')}
   const resourceMetadata=`${APP_ORIGIN}/.well-known/oauth-protected-resource`;
   res.statusCode=401;res.setHeader('WWW-Authenticate',`Bearer realm="Brains", resource_metadata="${resourceMetadata}"`);return res.end('Authentication required.');
  }
  store=auth.store;account=auth.account;
 }catch{res.statusCode=401;res.setHeader('WWW-Authenticate',`Bearer realm="Brains", resource_metadata="${APP_ORIGIN}/.well-known/oauth-protected-resource"`);return res.end('Authentication required.')}
 const server=createImportServer(store,account),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true,maxPostBodySize:MAX_BODY});
 try{await server.connect(transport);await transport.handleRequest(req,res,req.body)}catch{if(!res.headersSent){res.statusCode=500;res.end('MCP request failed.')}}finally{await server.close().catch(()=>{})}
}
