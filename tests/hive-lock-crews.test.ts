import {afterAll,beforeAll,beforeEach,it,expect,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {privateKeyToAccount,generatePrivateKey} from 'viem/accounts';
import {Database} from '../packages/core/db.js';
import {createServer} from '../apps/api/server.js';
import {policyMessage,type Policy} from '../packages/core/domain.js';
import {policy} from './fixtures.js';
const state=vi.hoisted(()=>({limit:3}));
vi.mock('../packages/core/hive-lock.js',async original=>({...await original<typeof import('../packages/core/hive-lock.js')>(),crewLimitFor:async()=>state.limit}));
vi.mock('../packages/core/access.js',()=>({requireAccess:async()=>{}}));
vi.mock('../packages/core/venue.js',async original=>{const actual=await original<typeof import('../packages/core/venue.js')>();return {...actual,markets:async()=>[{name:'BTC'},{name:'ETH'}],accountState:async()=>({assetPositions:[]}),info:{...actual.info,frontendOpenOrders:async()=>[]}};});
vi.mock('../packages/core/secrets.js',async original=>({...await original<typeof import('../packages/core/secrets.js')>(),secrets:async()=>({})}));
let db:Database,app:Awaited<ReturnType<typeof createServer>>;
const request={headers:{origin:'http://localhost:5188'},cookies:{hh_session:'crew-limit-session'}};
beforeAll(async()=>{db=await new Database('memory').init();app=await createServer(db);await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update('crew-limit-session').digest('hex'),policy.owner,Date.now()+600000]);});
beforeEach(async()=>{await db.query('DELETE FROM crews');state.limit=3;});
afterAll(async()=>{await app.close();await db.close();});
async function add(plan:Policy['plan']='pro'){
 const signer=privateKeyToAccount(generatePrivateKey()),next={...policy,crewId:randomUUID(),account:signer.address.toLowerCase() as `0x${string}`,plan};
 const signature=await signer.signMessage({message:policyMessage(next)});
 return {next,signer,signature,result:await app.inject({...request,method:'POST',url:'/api/crews',payload:{policy:next,signature}})};
}
it('allows the fourth pro crew only with the tier capacity, serializing simultaneous admissions',async()=>{
 for(let i=0;i<3;i++){const added=await add();expect(added.result.statusCode,added.result.body).toBe(200);}
 expect((await add()).result.json().error).toContain('crew limit');state.limit=4;
 const attempts=await Promise.all([add(),add()]);expect(attempts.map(a=>a.result.statusCode).sort()).toEqual([200,400]);
 expect(Number((await db.query<{n:string}>('SELECT count(*)::text n FROM crews')).rows[0].n)).toBe(4);
});
it('checks the same capacity during upgrades and preserves existing crews after a tier decrease',async()=>{
 for(let i=0;i<3;i++)await add();const existing=await add('crew');
 const next={...existing.next,plan:'pro' as const,generation:1},signature=await existing.signer.signMessage({message:policyMessage(next)});
 const renew=()=>app.inject({...request,method:'POST',url:'/api/crews/'+next.crewId+'/renew',payload:{policy:next,signature}});
 expect((await renew()).json().error).toContain('crew limit');state.limit=4;expect((await renew()).statusCode).toBe(200);
 state.limit=3;expect((await add()).result.json().error).toContain('crew limit');
 expect(Number((await db.query<{n:string}>('SELECT count(*)::text n FROM crews')).rows[0].n)).toBe(4);
});
