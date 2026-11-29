import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {Database} from '../packages/core/db.js';
import {think} from '../packages/ai/crew.js';
import {decisionPage} from '../packages/core/decision-log.js';
import {hash} from '../packages/core/domain.js';
import {crew,market} from './fixtures.js';
const h=vi.hoisted(()=>({call:vi.fn()}));
vi.mock('../packages/ai/crew-models.js',()=>({crewModels:async()=>({scout:'test/scout',skeptic:'test/skeptic'}),validateCrewModels:async()=>{}}));
vi.mock('../packages/ai/inference.js',()=>({SCOUT:'scout',SKEPTIC:'skeptic',Scout:{},meteredInference:async()=>({scout:'test/scout',skeptic:'test/skeptic',call:h.call})}));
let db:Database;
beforeEach(async()=>{db=await new Database('memory').init();const c=await crew();await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,JSON.stringify(c.policy),c.signature,c.created_at]);h.call.mockReset();});
afterEach(async()=>{vi.restoreAllMocks();await db.close();});
it('reviews each fresh proposal even after two same-day proposals for the same market and side',async()=>{
  const c=await crew();h.call.mockImplementation(async(model:string)=>{
    if(model==='test/skeptic')expect((await decisionPage(db,c.id)).decisions.at(-1)?.outcome).toBe('PROPOSED');
    return {model,promptHash:hash(model),startedAt:Date.now(),finishedAt:Date.now(),value:model==='test/scout'?{card:{market:'BTC',side:'long',invalidationPx:59000,horizonH:4,why:'Price evidence'}}:{verdict:'KILL',reasons:['Weak price evidence']}};
  });
  await think(db,c,market,'trend');await think(db,c,market,'trend');await think(db,c,market,'trend');
  expect((await db.query("SELECT id FROM cards WHERE status='KILLED'")).rows).toHaveLength(3);
  const page=await decisionPage(db,c.id);expect(page.decisions.map(r=>r.seq)).toEqual([1,2,3]);expect(page.decisions.map(r=>r.outcome)).toEqual(['KILLED','KILLED','KILLED']);
  expect(page.decisions[0].history.map(r=>r.outcome)).toEqual(['PROPOSED','KILLED']);expect(page.decisions[2].reasonCode).toBe('SKEPTIC_KILLED');
});
it('retains the proposal if the reviewer is unavailable',async()=>{
  const c=await crew();h.call.mockImplementation(async(model:string)=>{if(model==='test/skeptic')throw Error('Review unavailable');return {model,promptHash:hash(model),startedAt:1,finishedAt:2,value:{card:{market:'BTC',side:'long',invalidationPx:59000,horizonH:4,why:'Price evidence'}}};});
  await expect(think(db,c,market,'trend')).rejects.toThrow('Review unavailable');expect((await decisionPage(db,c.id)).decisions[0].outcome).toBe('PROPOSED');
});
