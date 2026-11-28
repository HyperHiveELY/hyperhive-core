import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import {Database} from '../packages/core/db.js';
import {appendDecision,decisionInput,decisionPage,archiveDecisions,decisionHour,decisionLeaf,verifyDecisionRows,recordCardStatus} from '../packages/core/decision-log.js';
import {merkleRoot,signSlip} from '../packages/core/proof.js';
import {merkleProof,verifyMerkleProof} from '../packages/core/merkle-proof.js';
import {registerDecisions} from '../apps/api/decisions.js';
import {verifyDecisions} from '../scripts/verify-decisions.js';
import {hash,ZERO} from '../packages/core/domain.js';
import {crew,wallet,policy} from './fixtures.js';
const rpc=vi.hoisted(()=>({getChainId:vi.fn(),getBlockNumber:vi.fn(),readContract:vi.fn()}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>rpc}));
let db:Database;
const hour=500000,at=hour*3600000+1000;
const input=(id:string)=>decisionInput(policy.crewId,id,hash(id),{card:{market:'BTC',side:'long'},model:'test/scout',skepticModel:'test/skeptic',promptHash:hash('prompt'),policyHash:hash(policy)},null,at,'PROPOSED','SCOUT_PROPOSED','The Scout suggested this idea.');
const append=(id:string)=>db.transaction(tx=>appendDecision(tx,input(id)));
beforeEach(async()=>{db=await new Database('memory').init();const c=await crew();await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,JSON.stringify(c.policy),c.signature,c.created_at]);vi.spyOn(Date,'now').mockReturnValue(at);});
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllGlobals();await db.close();});
it('allocates gapless card numbers under concurrency, retries and rollback',async()=>{
  const records=await Promise.all(Array.from({length:24},(_,i)=>append('idea-'+i)));
  expect(records.map(r=>r.seq).sort((a,b)=>a-b)).toEqual(Array.from({length:24},(_,i)=>i+1));
  const retries=await Promise.all(Array.from({length:6},()=>append('same-idea')));expect(new Set(retries.map(r=>r.seq))).toEqual(new Set([25]));
  await expect(db.transaction(async tx=>{await appendDecision(tx,input('rolled-back'));throw Error('rollback');})).rejects.toThrow('rollback');
  expect((await append('next-idea')).seq).toBe(26);
  const killed=await db.transaction(tx=>appendDecision(tx,{...input('idea-0'),outcome:'KILLED',reasonCode:'SKEPTIC_KILLED',reason:'Price evidence is weak.'}));
  expect(killed.seq).toBe(records[0].seq);expect(killed.revision).toBe(2);
});
it('freezes hourly trees, proves odd leaves and keeps later outcomes in a new hour',async()=>{
  const a=await append('a'),b=await append('b'),c=await append('c');
  vi.spyOn(Date,'now').mockReturnValue((hour+1)*3600000+6*60000);await archiveDecisions(db);
  const archive=await decisionHour(db,hour);expect(archive.root).toMatchObject({count:3,root:merkleRoot([a.leaf,b.leaf,c.leaf])});
  for(const r of [a,b,c])expect(verifyMerkleProof(r.leaf,merkleProof([a.leaf,b.leaf,c.leaf],r.leaf),archive.root!.root)).toBe(true);
  await db.transaction(tx=>appendDecision(tx,{...input('a'),outcome:'PASSED',reasonCode:'SKEPTIC_PASSED',reason:'Valid price evidence.'}));
  await archiveDecisions(db);expect((await decisionHour(db,hour)).root).toEqual(archive.root);
  expect((await decisionHour(db,hour+1)).entries).toHaveLength(1);
  vi.spyOn(Date,'now').mockReturnValue(at);await expect(append('late')).rejects.toThrow('closed archive');
});
it('does not accept a card leaf in the signed slip tree or a changed outcome in the card tree',async()=>{
  const card=await append('a');const slip=await signSlip({v:1,crewId:policy.crewId,seq:1,previous:ZERO,kind:'ENTRY',policyHash:hash(policy),cardHash:card.cardHash,measurement:ZERO,agent:wallet.address,createdAt:at,expiresAt:at+30000,order:{}},wallet);
  expect(verifyMerkleProof(card.leaf,[],merkleRoot([slip.digest]))).toBe(false);
  expect(verifyMerkleProof(slip.digest,[],merkleRoot([card.leaf]))).toBe(false);
  const {leaf,...entry}=card;expect(decisionLeaf({...entry,outcome:'EXECUTED'})).not.toBe(leaf);
});
it('records execution status and rejection in the same transaction, without duplicating recovered fills',async()=>{
  const proposal=await append('entry');await db.transaction(tx=>appendDecision(tx,{...input('entry'),outcome:'PASSED',reasonCode:'SKEPTIC_PASSED',reason:'Valid price evidence.'}));
  await db.query("INSERT INTO cards(id,crew_id,body,lens,evidence,verdict,status,created_at,updated_at) VALUES($1,$2,'{}','trend','{}','{}','READY',$3,$3)",[proposal.cardId,policy.crewId,at]);
  await recordCardStatus(db,proposal.cardId,'REJECTED','SIZING_LIMIT','Weekly risk budget exhausted');
  expect((await decisionPage(db,policy.crewId)).decisions[0]).toMatchObject({seq:1,outcome:'REJECTED_BY_SIZER',reasonCode:'SIZING_LIMIT'});
  await recordCardStatus(db,proposal.cardId,'FILLED','ENTRY_FILLED','The entry was filled.');
  await recordCardStatus(db,proposal.cardId,'FILLED','ENTRY_FILLED','The entry was filled.');
  expect((await decisionPage(db,policy.crewId)).decisions[0].history).toHaveLength(4);
});
it('serves inclusive, bounded public pages with all outcome revisions and enforces rate limits',async()=>{
  await Promise.all(['a','b','c'].map(append));await db.transaction(tx=>appendDecision(tx,{...input('b'),outcome:'KILLED',reasonCode:'SKEPTIC_KILLED',reason:'Weak evidence.'}));
  const app=Fastify();await app.register(rateLimit,{max:120,timeWindow:'1 minute'});registerDecisions(app,db);
  try{
    const path='/api/crews/'+policy.crewId+'/decisions';
    const first=await app.inject({url:path+'?limit=2'});expect(first.statusCode).toBe(200);expect(first.json().decisions.map((r:any)=>r.seq)).toEqual([1,2]);expect(first.json().nextFrom).toBe(3);expect(first.json().decisions[1].history).toHaveLength(2);
    const next=(await app.inject({url:path+'?from=3&limit=2'})).json();expect(next.decisions.map((r:any)=>r.seq)).toEqual([3]);expect(next.nextFrom).toBeNull();
    expect((await app.inject({url:path+'?from=99'})).json().decisions).toEqual([]);
    for(const query of ['from=0','from=-1','from=1.5','limit=101','limit=0','from=abc'])expect((await app.inject({url:path+'?'+query})).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({url:'/api/crews/22222222-2222-4222-8222-222222222222/decisions'})).statusCode).toBe(404);
    for(let i=0;i<121;i++)await app.inject({url:path});expect((await app.inject({url:path})).statusCode).toBe(429);
  }finally{await app.close();}
});
it('verifies public pages and rejects missing sequences, altered leaves and missing hourly roots',async()=>{
  await Promise.all(['a','b','c'].map(append));
  expect(()=>verifyDecisionRows([] ,policy.crewId)).not.toThrow();
  const open=await decisionPage(db,policy.crewId);expect(()=>verifyDecisionRows(open.decisions,policy.crewId)).toThrow('proof');
  vi.spyOn(Date,'now').mockReturnValue((hour+1)*3600000+6*60000);await archiveDecisions(db);
  const page=await decisionPage(db,policy.crewId);expect(verifyDecisionRows(page.decisions,policy.crewId)).toBe(3);
  expect(()=>verifyDecisionRows([page.decisions[0],page.decisions[2]],policy.crewId)).toThrow('gap');
  const tampered=structuredClone(page.decisions);tampered[0].history[0].outcome='EXECUTED';expect(()=>verifyDecisionRows(tampered,policy.crewId)).toThrow('content');
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...page,cardRootsEnabled:false})));
  expect(await verifyDecisions({origin:'http://localhost:8788',crew:policy.crewId})).toMatchObject({ok:true,cards:3,outcomes:3,hours:1,chain:'disabled'});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...page,cardRootsEnabled:true})));
  await expect(verifyDecisions({origin:'http://localhost:8788',crew:policy.crewId})).rejects.toThrow('--root');
});
it('compares enabled roots and membership with one pinned Elysium block',async()=>{
  await append('chain');vi.spyOn(Date,'now').mockReturnValue((hour+1)*3600000+6*60000);await archiveDecisions(db);
  const page=await decisionPage(db,policy.crewId),root=page.decisions[0].root!;
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...page,cardRootsEnabled:true})));
  rpc.getChainId.mockResolvedValue(99901);rpc.getBlockNumber.mockResolvedValue(77n);
  rpc.readContract.mockImplementation(async({functionName,blockNumber})=>{expect(blockNumber).toBe(77n);return functionName==='cardRoots'?[root.root,root.count,1n,wallet.address]:true;});
  const options={origin:'http://localhost:8788',crew:policy.crewId,root:wallet.address};
  expect(await verifyDecisions(options)).toMatchObject({chain:'verified',blockNumber:'77'});
  rpc.readContract.mockResolvedValue([ZERO,1,1n,wallet.address]);await expect(verifyDecisions(options)).rejects.toThrow('Chain root mismatch');
  rpc.getChainId.mockResolvedValue(999);await expect(verifyDecisions(options)).rejects.toThrow('Wrong Elysium chain');
});
