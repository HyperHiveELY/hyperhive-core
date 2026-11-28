import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {Database,Sql} from './db.js';
import {telegramToken} from './integration-settings.js';
import {config} from './config.js';
import {saveIntegrationSecrets} from './secrets.js';
import {uiText} from '../../apps/web/src/i18n/language.js';

export const postKinds=['entry','exit','stop_moved','killed','daily'] as const;
export const TelegramPostSettings=z.strictObject({chatId:z.string().trim().max(64).refine(v=>v===''||/^(?:-?[1-9]\d{0,19}|@[a-zA-Z][a-zA-Z0-9_]{4,31})$/.test(v)),enabled:z.boolean(),kinds:z.array(z.enum(postKinds)).max(5).transform(v=>[...new Set(v)])}).refine(v=>!v.enabled||!!v.chatId&&v.kinds.length>0);
export type PostSettings=z.infer<typeof TelegramPostSettings>;
type Settings={crew_id:string;chat_id:string;enabled:boolean;kinds:string[];cursor:string;summary_day:string;enabled_at:number};
type Activity={id:string;crew_id:string;kind:string;message:string;data?:Record<string,unknown>|null;created_at:number};
type Delivery={id:string;crew_id:string;chat_id:string;kind:string;message:string;attempts:number};
export const POST_GAP_MS=4000,MAX_POST_ATTEMPTS=5;
const day=(now:number)=>new Date(now).toISOString().slice(0,10);
const kindOf=(kind:string)=>kind==='rejected'||kind==='card_rejected'?'killed':postKinds.includes(kind as any)?kind:null;
export const postsUnavailable=()=>uiText('Telegram posts are not set up yet');
async function botToken(){try{return await telegramToken();}catch{throw Error(uiText('Telegram posts are temporarily unavailable.'));}}

/** Store only the secret; setup makes no inbound or bot-identity requests. */
export async function configureTelegramPosts(token:string){
 if(token&&!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token))throw Error(uiText('Invalid Telegram bot token'));
 if(process.env.TELEGRAM_BOT_TOKEN)throw Error(uiText('The bot token is managed by the deployment environment.'));
 try{await saveIntegrationSecrets({TELEGRAM_BOT_TOKEN:token});}catch{throw Error(uiText('Telegram posts are temporarily unavailable.'));}return {configured:!!token};
}
/** Never retain provider text: even malformed responses and transport errors may contain credentials. */
export function redactTelegramPostText(value:string,token=''){
 return (token?value.replaceAll(token,'[redacted]'):value).replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g,'[redacted]');
}
const clean=(value:unknown)=>redactTelegramPostText(String(value??'')).replace(/https?:\/\/\S+|\S+@\S+|@[\w]+/g,'').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\b(?:APY|APR|yield|earn|learn|passive income|guaranteed|partner|protected|insured|covered|receipt|mandate|guard|thesis)\b/gi,'…').trim().slice(0,180);
const usd=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0?'$'+v.toLocaleString('en-US',{maximumFractionDigits:8}):uiText('Not recorded');
export function crewRecordLink(id:string){return new URL('/dashboard/records?crew='+encodeURIComponent(id),config.PUBLIC_ORIGIN).href;}
/** Format observed facts only; missing values are explicit, never inferred from current positions. */
export function formatTelegramPost(e:Activity){
 const kind=kindOf(e.kind);if(!kind||kind==='daily')return null;
 const d=e.data??{},legacy=e.kind==='entry'?/^(LONG|SHORT) (\S+) • ([\d.e+-]+) at ([\d.e+-]+)$/i.exec(e.message):null;
 const coin=clean(d.coin??legacy?.[2]??e.message.split(':')[0])||uiText('Not recorded'),side=d.side??legacy?.[1]?.toLowerCase(),price=d.price??(legacy?Number(legacy[4]):null),sizeUsd=d.sizeUsd??(legacy?Number(legacy[3])*Number(legacy[4]):null);
 const label={entry:uiText('Entry placed'),exit:uiText('Position exited'),stop_moved:uiText('Stop moved'),killed:uiText('Card stopped')}[kind as 'entry'|'exit'|'stop_moved'|'killed'];
 const direction=side==='long'?uiText('Long'):side==='short'?uiText('Short'):uiText('Not recorded');
 const reason=kind==='killed'?uiText('Reason')+': '+(clean(d.reason??e.message)||uiText('This idea did not pass the crew checks.')):null;
 return [uiText('HyperHive'),label,coin+' · '+direction,uiText('Size in USD')+': '+usd(sizeUsd),uiText('Price')+': '+usd(price),reason,crewRecordLink(e.crew_id),uiText('Not financial advice.')].filter(Boolean).join('\n');
}
export async function telegramPostsStatus(db:Sql,id:string){
 const s=(await db.query<Settings>('SELECT * FROM crew_telegram_posts WHERE crew_id=$1',[id])).rows[0];
 const latest=(await db.query('SELECT status,attempts,last_error,sent_at,kind FROM telegram_post_outbox WHERE crew_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[id])).rows[0]??null;
 return {configured:!!await botToken(),settings:{chatId:s?.chat_id??'',enabled:s?.enabled??false,kinds:s?.kinds??[...postKinds]},latest};
}
export async function saveTelegramPosts(db:Database,id:string,input:unknown,now=Date.now()){
 const parsed=TelegramPostSettings.safeParse(input);if(!parsed.success)throw Error(uiText('Enter a valid chat ID or @channel and choose at least one post type.'));
 const s=parsed.data;if(s.enabled&&!await botToken())throw Error(postsUnavailable());
 await db.transaction(async tx=>{
  // Serialize collection and edits without ever locking a trading row.
  await tx.query('INSERT INTO crew_telegram_posts(crew_id,chat_id,enabled,kinds,cursor,summary_day,enabled_at,updated_at) VALUES($1,$2,false,$3,0,$4,$5,$5) ON CONFLICT(crew_id) DO NOTHING',[id,s.chatId,JSON.stringify(s.kinds),day(now),now]);
  const old=(await tx.query<Settings>('SELECT * FROM crew_telegram_posts WHERE crew_id=$1 FOR UPDATE',[id])).rows[0];
  const reset=!old.enabled||old.chat_id!==s.chatId||JSON.stringify(old.kinds)!==JSON.stringify(s.kinds);
  const cursor=reset?(await tx.query<{id:string}>('SELECT coalesce(max(id),0)::text id FROM events')).rows[0].id:old.cursor;
  await tx.query('UPDATE crew_telegram_posts SET chat_id=$2,enabled=$3,kinds=$4,cursor=$5,summary_day=$6,enabled_at=$7,updated_at=$8 WHERE crew_id=$1',[id,s.chatId.toLowerCase(),s.enabled,JSON.stringify(s.kinds),cursor,reset?day(now):old.summary_day,reset?now:old.enabled_at,now]);
  await tx.query("UPDATE telegram_post_outbox SET status='CANCELLED' WHERE crew_id=$1 AND status IN ('PENDING','SENDING')",[id]);
 });return telegramPostsStatus(db,id);
}
async function enqueue(db:Sql,id:string,s:Settings,kind:string,message:string,now:number){
 await db.query('INSERT INTO telegram_post_outbox(id,crew_id,chat_id,kind,message,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING',[id,s.crew_id,s.chat_id,kind,message,now]);
}
export async function testTelegramPost(db:Database,id:string,now=Date.now()){
 if(!await botToken())throw Error(postsUnavailable());
 return db.transaction(async tx=>{
  const s=(await tx.query<Settings>('SELECT * FROM crew_telegram_posts WHERE crew_id=$1 FOR UPDATE',[id])).rows[0];
  if(!s?.chat_id)throw Error(uiText('Save a chat ID before sending a test.'));
  if((await tx.query('SELECT id FROM telegram_post_outbox WHERE crew_id=$1 AND kind=$2 AND created_at>$3',[id,'test',now-60000])).rows.length)throw Object.assign(Error(uiText('Wait a minute before sending another test.')),{statusCode:429});
  const key='test:'+randomUUID();await enqueue(tx,key,s,'test',[uiText('HyperHive'),uiText('Telegram posts are connected. This is a test message.'),crewRecordLink(id)].join('\n'),now);return {status:'PENDING'};
 });
}
/** Consume committed activity once; keep the activation floor so late commits cannot be skipped. */
export async function collectTelegramPosts(db:Database,now=Date.now()){
 if(!await botToken())return;
 const crews=(await db.query<{crew_id:string}>('SELECT crew_id FROM crew_telegram_posts WHERE enabled=true')).rows;
 for(const {crew_id} of crews)await db.transaction(async tx=>{
  const s=(await tx.query<Settings>('SELECT * FROM crew_telegram_posts WHERE crew_id=$1 FOR UPDATE',[crew_id])).rows[0];if(!s?.enabled)return;
  const selected=s.kinds.flatMap(k=>k==='killed'?['rejected','card_rejected','killed']:k==='daily'?[]:[k]);
  const events=(await tx.query<Activity>("SELECT e.* FROM events e WHERE e.crew_id=$1 AND e.id>$2 AND e.kind=ANY($3::text[]) AND NOT EXISTS(SELECT 1 FROM telegram_post_outbox o WHERE o.id='event:'||e.id::text) ORDER BY e.id LIMIT 200",[crew_id,s.cursor,selected])).rows;
  for(const e of events){
   const kind=kindOf(e.kind);if(!kind||!s.kinds.includes(kind))continue;
   if(kind==='exit'&&e.data?.openedAt&&!e.data.price){
    // The public fill collector may run after the signer observes the close.
    const fills=(await tx.query<{price:string;size_usd:string}>("SELECT sum((body->>'px')::numeric*(body->>'sz')::numeric)/nullif(sum((body->>'sz')::numeric),0) price,sum((body->>'px')::numeric*(body->>'sz')::numeric) size_usd FROM fills WHERE crew_id=$1 AND body->>'coin'=$2 AND body->>'dir'=$3 AND created_at>=$4 AND created_at<=$5 AND body->>'oid'=(SELECT body->>'oid' FROM fills WHERE crew_id=$1 AND body->>'coin'=$2 AND body->>'dir'=$3 AND created_at>=$4 AND created_at<=$5 ORDER BY created_at DESC,tid DESC LIMIT 1) HAVING count(*)>0",[crew_id,e.data.coin,e.data.side==='long'?'Close Long':'Close Short',e.data.openedAt,e.created_at])).rows;
    if(!fills.length&&now-Number(e.created_at)<120000)continue;
    if(fills.length)e.data={...e.data,price:Number(fills[0].price),sizeUsd:Number(fills[0].size_usd)};
   }
   const message=formatTelegramPost(e);if(message)await enqueue(tx,'event:'+e.id,s,kind,message,now);
  }
  if(s.summary_day!==day(now)){
   const start=Math.max(Date.parse(day(now))-86400000,Number(s.enabled_at)),end=Date.parse(day(now));
   if(s.kinds.includes('daily')){
    const counts=(await tx.query<{kind:string;n:string}>('SELECT kind,count(*)::text n FROM events WHERE crew_id=$1 AND created_at>=$2 AND created_at<$3 GROUP BY kind',[crew_id,start,end])).rows;
    const count=(kind:string)=>counts.filter(c=>kindOf(c.kind)===kind).reduce((n,c)=>n+Number(c.n),0);
    await enqueue(tx,'daily:'+crew_id+':'+day(now),s,'daily',[uiText('HyperHive'),uiText('Daily summary')+' · '+day(end-1)+' UTC',uiText('Entries')+': '+count('entry'),uiText('Exits')+': '+count('exit'),uiText('Stop moves')+': '+count('stop_moved'),uiText('Cards stopped')+': '+count('killed'),crewRecordLink(crew_id),uiText('Not financial advice.')].join('\n'),now);
   }
   await tx.query('UPDATE crew_telegram_posts SET summary_day=$2 WHERE crew_id=$1',[crew_id,day(now)]);
  }
 });
}
/** The only network capability in this module is sending plain text to a fixed endpoint. */
export async function sendTelegramPost(token:string,chatId:string,message:string){
 try{
  const response=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chatId,text:redactTelegramPostText(message,token),link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(10000)});
  const data=await response.json() as {ok?:boolean;parameters?:{retry_after?:number}};
  if(response.ok&&data.ok===true)return {ok:true,retryAfter:0};
  const delay=Number(data.parameters?.retry_after);
  return {ok:false,retryAfter:Number.isFinite(delay)&&delay>0?Math.min(delay,86400)*1000:0};
 }catch{return {ok:false,retryAfter:0};}
}
/** Claims and chat spacing survive restarts and concurrent API instances. */
export async function deliverTelegramPosts(db:Database,at?:number){
 let now=at??Date.now();
 const token=await botToken();if(!token)return;
 await db.query("UPDATE telegram_post_outbox SET status=CASE WHEN attempts>=$2 THEN 'DROPPED' ELSE 'PENDING' END WHERE status='SENDING' AND next_at<=$1",[now,MAX_POST_ATTEMPTS]);
 const candidates=(await db.query<{id:string}>("SELECT id FROM telegram_post_outbox WHERE status='PENDING' AND next_at<=$1 ORDER BY created_at,id LIMIT 10",[now])).rows;
 for(const {id} of candidates){
  now=at??Date.now();
  const item=await db.transaction(async tx=>{
   const d=(await tx.query<Delivery>("SELECT * FROM telegram_post_outbox WHERE id=$1 AND status='PENDING' AND next_at<=$2 FOR UPDATE SKIP LOCKED",[id,now])).rows[0];if(!d)return;
   const s=(await tx.query<Settings>('SELECT * FROM crew_telegram_posts WHERE crew_id=$1',[d.crew_id])).rows[0];
   if(!s||s.chat_id!==d.chat_id||d.kind!=='test'&&(!s.enabled||!s.kinds.includes(d.kind))){await tx.query("UPDATE telegram_post_outbox SET status='CANCELLED' WHERE id=$1",[id]);return;}
   await tx.query('INSERT INTO telegram_post_chats(chat_id) VALUES($1) ON CONFLICT(chat_id) DO NOTHING',[d.chat_id]);
   const chat=(await tx.query<{next_at:number}>('SELECT next_at FROM telegram_post_chats WHERE chat_id=$1 FOR UPDATE',[d.chat_id])).rows[0];if(Number(chat.next_at)>now)return;
   await tx.query('UPDATE telegram_post_chats SET next_at=$2 WHERE chat_id=$1',[d.chat_id,now+POST_GAP_MS]);
   await tx.query("UPDATE telegram_post_outbox SET status='SENDING',attempts=attempts+1,next_at=$2 WHERE id=$1",[id,now+30000]);return {...d,attempts:d.attempts+1};
  });
  if(!item)continue;
  const result=await sendTelegramPost(token,item.chat_id,item.message);now=at??Date.now();const next=now+Math.max(result.retryAfter,10000*2**(item.attempts-1));
  await db.query("UPDATE telegram_post_outbox SET status=$2,next_at=$3,last_error=$4,sent_at=$5 WHERE id=$1 AND status='SENDING' AND attempts=$6",[id,result.ok?'SENT':item.attempts>=MAX_POST_ATTEMPTS?'DROPPED':'PENDING',next,result.ok?null:uiText('Telegram could not deliver the post. Check the chat ID and bot access.'),result.ok?now:null,item.attempts]);
  if(result.retryAfter)await db.query('UPDATE telegram_post_chats SET next_at=greatest(next_at,$2) WHERE chat_id=$1',[item.chat_id,next]);
 }
}
export async function telegramPostsTick(db:Database){if(!await botToken())return;await collectTelegramPosts(db);await deliverTelegramPosts(db);}
