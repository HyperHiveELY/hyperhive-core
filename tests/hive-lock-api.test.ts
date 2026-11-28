import {afterAll,beforeAll,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {Database} from '../packages/core/db.js';
import {createServer} from '../apps/api/server.js';
import {config} from '../packages/core/config.js';
vi.mock('../packages/core/entitlements.js',()=>({tokenBenefit:async()=>({eligible:true})}));
vi.mock('../packages/core/secrets.js',async original=>({...await original<typeof import('../packages/core/secrets.js')>(),secrets:async()=>({})}));
let db:Database,app:Awaited<ReturnType<typeof createServer>>;const prior=config.HIVE_LOCK_ADDRESS;
beforeAll(async()=>{config.HIVE_LOCK_ADDRESS='';db=await new Database('memory').init();app=await createServer(db);await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update('lock-test-session').digest('hex'),'0x'+'33'.repeat(20),Date.now()+60000]);});
afterAll(async()=>{config.HIVE_LOCK_ADDRESS=prior;await app.close();await db.close();});
it('requires the real owner session and returns unchanged perks when not deployed',async()=>{
 expect((await app.inject({url:'/api/hive-lock'})).statusCode).toBe(401);
 const response=await app.inject({url:'/api/hive-lock',cookies:{hh_session:'lock-test-session'}});
 expect(response.statusCode).toBe(200);expect(response.json()).toMatchObject({configured:false,tier:0,builderFee:20,perks:{maxCrews:3,dailyAiMultiplier:1,earlyAccess:false}});
 expect(response.headers['cache-control']).toBe('no-store');
});
it('limits authenticated lock polling separately from the global API limit',async()=>{
 for(let i=0;i<20;i++)await app.inject({url:'/api/hive-lock',cookies:{hh_session:'lock-test-session'}});
 expect((await app.inject({url:'/api/hive-lock',cookies:{hh_session:'lock-test-session'}})).statusCode).toBe(429);
});
