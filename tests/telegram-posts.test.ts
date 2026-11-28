import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {Database,event} from '../packages/core/db.js';
import {collectTelegramPosts,deliverTelegramPosts,formatTelegramPost,MAX_POST_ATTEMPTS,POST_GAP_MS,saveTelegramPosts,sendTelegramPost,telegramPostsStatus,telegramPostsTick,testTelegramPost} from '../packages/core/telegram-posts.js';
const state=vi.hoisted(()=>({token:'123456:demo_token_for_tests_abcdefghijklmnop'}));
vi.mock('../packages/core/integration-settings.js',()=>({telegramToken:async()=>state.token}));
const token='123456:demo_token_for_tests_abcdefghijklmnop',now=Date.UTC(2026,10,28,12);
let db:Database;
beforeAll(async()=>{db=await new Database('memory').init();});
afterAll(async()=>{await db.close();});
beforeEach(async()=>{
 state.token=token;
 for(const table of ['telegram_post_outbox','telegram_post_chats','crew_telegram_posts','events','fills','crews'])await db.query('DELETE FROM '+table);
 for(const id of ['crew-one','crew-two'])await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$1,$3,$4,$5)',[id,'demo-account','{}','demo-signature',now]);
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({ok:true,result:{message_id:1}}))));
});
afterEach(()=>vi.unstubAllGlobals());
const settings={chatId:'-100123456789',enabled:true,kinds:['entry','exit','stop_moved','killed','daily']};
const data={coin:'BTC',side:'long',price:65000,sizeUsd:650};
async function enable(id='crew-one'){await saveTelegramPosts(db,id,settings,now);}
async function activity(kind='entry',id='crew-one'){await event(db,id,kind,'BTC: example reason',data);}
const rows=()=>db.query<any>('SELECT * FROM telegram_post_outbox ORDER BY created_at,id');
it('formats exact observed trade facts, plain text and public crew links',()=>{
 for(const kind of ['entry','exit','stop_moved','rejected']){
  const message=formatTelegramPost({id:'1',crew_id:'crew-one',kind,message:'BTC: risk limit',data:{...data,reason:'Risk limit reached'},created_at:now})!;
  expect(message).toContain('BTC · Long');expect(message).toContain('Size in USD: $650');expect(message).toContain('Price: $65,000');expect(message).toContain('/dashboard/records?crew=crew-one');expect(message).toContain('Not financial advice.');
  if(kind==='rejected')expect(message).toContain('Reason: Risk limit reached');
 }
 expect(formatTelegramPost({id:'1',crew_id:'crew-one',kind:'idea',message:'',created_at:now})).toBeNull();
 expect(formatTelegramPost({id:'1',crew_id:'crew-one',kind:'rejected',message:'BTC: risk limit',created_at:now})).toContain('Size in USD: Not recorded');
});
it('redacts credentials from content and discards provider, transport and JSON errors',async()=>{
 await sendTelegramPost(token,'-100123456789','Reason: '+token);
 expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string).text).not.toContain(token);
 for(const response of [async()=>{throw Error(token);},async()=>new Response(token,{status:502}),async()=>new Response(JSON.stringify({ok:false,description:token}),{status:400})]){
  vi.mocked(fetch).mockImplementation(response);expect(JSON.stringify(await sendTelegramPost(token,'-1','test'))).not.toContain(token);
 }
});
it('does nothing without a token and never enables posts accidentally',async()=>{
 await enable();await activity();state.token='';await telegramPostsTick(db);
 expect(fetch).not.toHaveBeenCalled();expect((await rows()).rows).toHaveLength(0);expect((await telegramPostsStatus(db,'crew-one')).configured).toBe(false);
 await expect(saveTelegramPosts(db,'crew-two',settings,now)).rejects.toThrow('not set up');await expect(testTelegramPost(db,'crew-one',now)).rejects.toThrow('not set up');
});
it('starts with new activity, deduplicates collection, and cancels after disabling or changing chats',async()=>{
 await activity();await enable();await activity();await collectTelegramPosts(db,now);await collectTelegramPosts(db,now);
 expect((await rows()).rows).toHaveLength(1);
 await saveTelegramPosts(db,'crew-one',{...settings,enabled:false},now+1);await deliverTelegramPosts(db,now+1);expect(fetch).not.toHaveBeenCalled();expect((await rows()).rows[0].status).toBe('CANCELLED');
 await saveTelegramPosts(db,'crew-one',settings,now+2);await activity();await collectTelegramPosts(db,now+3);
 await saveTelegramPosts(db,'crew-one',{...settings,chatId:'-100999999'},now+4);await deliverTelegramPosts(db,now+5);expect(fetch).not.toHaveBeenCalled();
});
it('honors selected event kinds and summarizes the previous UTC day only once',async()=>{
 await saveTelegramPosts(db,'crew-one',{...settings,kinds:['exit','daily']},now);await activity();await activity('exit');
 await db.query('UPDATE events SET created_at=$1',[now+1]);await collectTelegramPosts(db,now+2);expect((await rows()).rows.map(r=>r.kind)).toEqual(['exit']);
 await collectTelegramPosts(db,now+86400000);await collectTelegramPosts(db,now+86400000);
 const daily=(await rows()).rows.filter(r=>r.kind==='daily');expect(daily).toHaveLength(1);expect(daily[0].message).toContain('Entries: 1');expect(daily[0].message).toContain('Exits: 1');
});
it('does not lose an event committed after a later event was collected',async()=>{
 await enable();await activity();const e=(await db.query<any>('DELETE FROM events RETURNING *')).rows[0];await activity();await collectTelegramPosts(db,now);
 await db.query('INSERT INTO events(id,crew_id,kind,message,created_at,data) VALUES($1,$2,$3,$4,$5,$6)',[e.id,e.crew_id,e.kind,e.message,e.created_at,JSON.stringify(e.data)]);await collectTelegramPosts(db,now);
 expect((await rows()).rows).toHaveLength(2);
});
it('persists per-chat spacing across crews, tests and simultaneous delivery runs',async()=>{
 await enable();await enable('crew-two');await activity();await activity('entry','crew-two');await testTelegramPost(db,'crew-one',now);
 await collectTelegramPosts(db,now);
 await Promise.all([deliverTelegramPosts(db,now),deliverTelegramPosts(db,now)]);expect(fetch).toHaveBeenCalledTimes(1);
 await deliverTelegramPosts(db,now+POST_GAP_MS-1);expect(fetch).toHaveBeenCalledTimes(1);
 await deliverTelegramPosts(db,now+POST_GAP_MS);expect(fetch).toHaveBeenCalledTimes(2);
 const url=vi.mocked(fetch).mock.calls[0][0];expect(url).toBe('https://api.telegram.org/bot'+token+'/sendMessage');
 const body=JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);expect(body.parse_mode).toBeUndefined();expect(body.link_preview_options.is_disabled).toBe(true);
});
it('backs off, honors retry_after, and drops after five failed attempts without leaking errors',async()=>{
 await enable();await activity();await collectTelegramPosts(db,now);
 vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ok:false,description:token,parameters:{retry_after:60}}),{status:429}));
 await deliverTelegramPosts(db,now);let row=(await rows()).rows[0];expect(Number(row.next_at)).toBe(now+60000);expect(row.last_error).not.toContain(token);
 await deliverTelegramPosts(db,now+59999);expect(fetch).toHaveBeenCalledTimes(1);
 vi.mocked(fetch).mockImplementation(async()=>{throw Error(token);});
 for(let i=1;i<MAX_POST_ATTEMPTS;i++){await deliverTelegramPosts(db,Number(row.next_at));row=(await rows()).rows[0];}
 expect(row.status).toBe('DROPPED');expect(row.attempts).toBe(5);await deliverTelegramPosts(db,now+86400000);expect(fetch).toHaveBeenCalledTimes(5);
});
it('recovers an interrupted delivery and limits test messages independently of IP',async()=>{
 await enable();await testTelegramPost(db,'crew-one',now);await expect(testTelegramPost(db,'crew-one',now+1)).rejects.toMatchObject({statusCode:429});
 await db.query("UPDATE telegram_post_outbox SET status='SENDING',attempts=1,next_at=$1",[now]);await deliverTelegramPosts(db,now+1);expect((await rows()).rows[0].status).toBe('SENT');
});
it('does not mutate trading tables when a delivery fails',async()=>{
 await enable();await activity();const before=(await db.query('SELECT * FROM crews')).rows;
 vi.mocked(fetch).mockRejectedValue(Error('offline'));await telegramPostsTick(db);
 expect((await db.query('SELECT * FROM crews')).rows).toEqual(before);
 for(const table of ['controls','cards','positions','slips'])expect((await db.query('SELECT * FROM '+table)).rows).toHaveLength(0);
});
it('waits for recorded exchange close fills and combines partial fills from the final order',async()=>{
 await enable();await event(db,'crew-one','exit','BTC: position closed on the exchange',{coin:'BTC',side:'long',openedAt:now});await db.query('UPDATE events SET created_at=$1',[now+100]);
 await collectTelegramPosts(db,now+101);expect((await rows()).rows).toHaveLength(0);
 for(const [tid,oid,px,sz,time] of [[1,10,100,2,10],[2,20,200,1,90],[3,20,300,1,91]])await db.query('INSERT INTO fills VALUES($1,$2,$3,$4,NULL,$5)',['crew-one',String(tid),JSON.stringify({coin:'BTC',dir:'Close Long',oid,px:String(px),sz:String(sz)}),'MATCHED',now+time]);
 await collectTelegramPosts(db,now+102);const message=(await rows()).rows[0].message;expect(message).toContain('Price: $250');expect(message).toContain('Size in USD: $500');
});
