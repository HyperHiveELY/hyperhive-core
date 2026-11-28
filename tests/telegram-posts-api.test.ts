import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {Database} from '../packages/core/db.js';
import {config} from '../packages/core/config.js';
import {createServer} from '../apps/api/server.js';
import {startTelegramPosts} from '../apps/api/telegram-posts.js';
import * as posts from '../packages/core/telegram-posts.js';
const stored=vi.hoisted(()=>({TELEGRAM_BOT_TOKEN:'123456:demo_token_for_tests_abcdefghijklmnop'}));
vi.mock('../packages/core/secrets.js',async original=>({...await original<any>(),secrets:async()=>stored,saveIntegrationSecrets:vi.fn(async(values:any)=>{Object.assign(stored,values);})}));
let db:Database,app:Awaited<ReturnType<typeof createServer>>;
const id='00000000-0000-4000-8000-000000000001',url='/api/crews/'+id+'/telegram-posts',headers={origin:config.PUBLIC_ORIGIN,cookie:'hh_session=demo-session'};
beforeAll(async()=>{
 db=await new Database('memory').init();await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,'demo-account','demo-crew','{}','demo-signature',Date.now()]);
 await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update('demo-session').digest('hex'),'demo-account',Date.now()+3600000]);
 await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update('other-session').digest('hex'),'other-account',Date.now()+3600000]);
 app=await createServer(db);
});
afterAll(async()=>{await app.close();await db.close();});
beforeEach(()=>{vi.stubEnv('TELEGRAM_BOT_TOKEN','');vi.stubGlobal('fetch',vi.fn());stored.TELEGRAM_BOT_TOKEN='123456:demo_token_for_tests_abcdefghijklmnop';});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('requires the crew owner for read, write and test requests',async()=>{
 for(const [method,path] of [['GET',url],['POST',url],['POST',url+'/test']] as const){
  expect((await app.inject({method,url:path,headers:{origin:config.PUBLIC_ORIGIN}})).statusCode).toBe(401);
  expect((await app.inject({method,url:path,headers:{...headers,cookie:'hh_session=other-session'}})).statusCode).toBe(404);
 }
});
it('saves only validated output settings and applies origin checks',async()=>{
 const payload={chatId:'-100123456789',enabled:true,kinds:['entry','daily']};
 expect((await app.inject({method:'POST',url,headers:{cookie:headers.cookie},payload})).statusCode).toBe(400);
 for(const bad of [{...payload,chatId:'https://example.com'}, {...payload,kinds:['trade']},{...payload,command:'buy'}])expect((await app.inject({method:'POST',url,headers,payload:bad})).statusCode).toBe(400);
 const response=await app.inject({method:'POST',url,headers,payload});expect(response.statusCode).toBe(200);expect(response.json().settings).toEqual(payload);expect(response.body).not.toContain(stored.TELEGRAM_BOT_TOKEN);
 const test=await app.inject({method:'POST',url:url+'/test',headers});expect(test.statusCode).toBe(200);expect(test.json().status).toBe('PENDING');expect(fetch).not.toHaveBeenCalled();
 expect((await app.inject({method:'POST',url:url+'/test',headers})).statusCode).toBe(429);
});
it('stores the operator secret without identity requests or reflecting it in errors',async()=>{
 const token='654321:another_demo_token_abcdefghijklmnop';
 const response=await app.inject({method:'POST',url:'/api/setup/telegram-posts',headers,payload:{token},remoteAddress:'127.0.0.1'});
 expect(response.statusCode).toBe(200);expect(response.json()).toEqual({configured:true});expect(response.body).not.toContain(token);expect(fetch).not.toHaveBeenCalled();
 const denied=await app.inject({method:'POST',url:'/api/setup/telegram-posts',headers,payload:{token},remoteAddress:'203.0.113.1'});expect(denied.statusCode).toBe(403);
 const invalid=await app.inject({method:'POST',url:'/api/setup/telegram-posts',headers,payload:{token:'not-valid-'+token},remoteAddress:'127.0.0.1'});expect(invalid.statusCode).toBe(400);expect(invalid.body).not.toContain(token);
});
it('does not overlap API ticks and drains the loop on shutdown',async()=>{
 vi.useFakeTimers();let finish!:()=>void,close!:()=>Promise<void>;
 const tick=vi.spyOn(posts,'telegramPostsTick').mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
 try{
  startTelegramPosts({log:{warn:vi.fn()},addHook:(_name:string,fn:()=>Promise<void>)=>{close=fn;}} as any,db);
  expect(tick).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(8000);expect(tick).toHaveBeenCalledOnce();
  const closing=close();finish();await closing;await vi.advanceTimersByTimeAsync(8000);expect(tick).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
 }finally{tick.mockRestore();vi.useRealTimers();}
});
it('attaches the poster shutdown hook to the real API before listening',async()=>{
 const instance=await createServer(db),tick=vi.spyOn(posts,'telegramPostsTick').mockResolvedValue();
 try{startTelegramPosts(instance,db);await instance.ready();expect(tick).toHaveBeenCalledOnce();}finally{await instance.close();tick.mockRestore();}
});
