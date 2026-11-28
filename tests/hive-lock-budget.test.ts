import {afterAll,beforeAll,it,expect,vi} from 'vitest';
import {Database} from '../packages/core/db.js';
import {reserve} from '../packages/ai/crew.js';
import {crew} from './fixtures.js';
const state=vi.hoisted(()=>({cap:.6}));
vi.mock('../packages/core/hive-lock.js',()=>({dailyAiCapFor:async()=>state.cap}));
let db:Database,c:Awaited<ReturnType<typeof crew>>;
beforeAll(async()=>{db=await new Database('memory').init();c=await crew();await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,JSON.stringify(c.policy),c.signature,c.created_at]);});
afterAll(async()=>db.close());
it('applies the tier budget atomically without extra room from concurrent requests',async()=>{
 const outcomes=await Promise.allSettled([reserve(db,c,.3),reserve(db,c,.3),reserve(db,c,.01)]);
 expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(2);
 expect((outcomes[2] as PromiseRejectedResult).reason.message).toContain('Daily AI budget');
 state.cap=.4;await expect(reserve(db,c,.01)).rejects.toThrow('Daily AI budget');
});
