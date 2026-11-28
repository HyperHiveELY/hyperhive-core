import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {zeroAddress,zeroHash,type Hex} from 'viem';
import {readArchiveChain,archiveRootStatus} from '../packages/core/archive-status.js';
import {archiveRoots} from '../apps/api/records.js';
import {Database} from '../packages/core/db.js';
import {createServer} from '../apps/api/server.js';
const h=vi.hoisted(()=>({read:vi.fn(),chain:vi.fn(),settings:vi.fn()}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>({readContract:h.read,getChainId:h.chain,getBlockNumber:async()=>123n})}));
vi.mock('../packages/core/integration-settings.js',async original=>({...await original<typeof import('../packages/core/integration-settings.js')>(),integrationSettings:h.settings}));
const rootContract='0x'+'11'.repeat(20) as Hex;
let contractNumber=1;
beforeEach(()=>{
 h.chain.mockResolvedValue(99901);
 h.settings.mockResolvedValue({roots:'0x'+String(contractNumber++).padStart(40,'0')});
 h.read.mockImplementation(async({functionName,args,blockNumber})=>{
  expect(blockNumber).toBe(123n);
  if(functionName==='lastHour')return 400003n;
  return [zeroHash,zeroHash,0,args[0]>=400000n&&args[0]<=400003n?1800000000n:0n,zeroAddress];
 });
});
afterEach(()=>vi.resetAllMocks());
it('finds the first posted hour without a launch date and preserves posted zero roots',async()=>{
 const chain=await readArchiveChain('https://rpc.example.invalid',rootContract);
 expect(chain.firstHour).toBe(400000);
 expect(h.read.mock.calls.length).toBeLessThan(24);
 const [before,first,after]=await Promise.all([399999,400000,400004].map(hour=>archiveRootStatus({hour,root:zeroHash,count:0},chain)));
 expect(before).toMatchObject({status:'PRE_CHAIN',postedAt:0,anchoringStartHour:400000,chainBlock:'123'});
 expect(first).toMatchObject({status:'ANCHORED',chainRoot:zeroHash});
 expect(after.status).toBe('PENDING');
});
it('does not claim pre-chain before any hour has been posted',async()=>{
 h.read.mockImplementation(async({functionName})=>functionName==='lastHour'?0n:[zeroHash,zeroHash,0,0n,zeroAddress]);
 const chain=await readArchiveChain('https://rpc.example.invalid',rootContract);
 expect(chain.firstHour).toBeNull();
 expect((await archiveRootStatus({hour:399999,root:zeroHash,count:0},chain)).status).toBe('PENDING');
});
it('reports digest and count mismatches even if the database says anchored',async()=>{
 const chain=await readArchiveChain('https://rpc.example.invalid',rootContract);
 expect((await archiveRootStatus({hour:400000,root:zeroHash,count:1,status:'ANCHORED'},chain)).status).toBe('MISMATCH');
 expect((await archiveRootStatus({hour:400000,root:'0x'+'11'.repeat(32) as Hex,count:0},chain)).status).toBe('MISMATCH');
});
it('rejects a different chain and an inconsistent latest root',async()=>{
 h.chain.mockResolvedValue(1);
 await expect(readArchiveChain('https://rpc.example.invalid',rootContract)).rejects.toThrow('99901');
 h.chain.mockResolvedValue(99901);
 h.read.mockImplementation(async({functionName})=>functionName==='lastHour'?3n:[zeroHash,zeroHash,0,0n,zeroAddress]);
 await expect(readArchiveChain('https://rpc.example.invalid',rootContract)).rejects.toThrow('Latest root');
});
it('shares chain reads, preserves the archive, and labels failed hour reads unknown',async()=>{
 const rows=[{hour:399999,root:zeroHash,count:0,status:'PENDING',tx:null},{hour:400000,root:zeroHash,count:0,status:'PENDING',tx:null}];
 const result=await Promise.all([archiveRoots(rows),archiveRoots(rows)]);
 expect(h.chain).toHaveBeenCalledTimes(1);
 expect(result[0].map(r=>r.status)).toEqual(['PRE_CHAIN','ANCHORED']);
 expect(rows.every(r=>r.status==='PENDING')).toBe(true);
 h.read.mockRejectedValue(Error('RPC offline'));
 expect((await archiveRoots([{hour:400005,root:zeroHash,count:0}]))[0].status).toBe('UNKNOWN');
});
it('keeps failed snapshots unknown and missing configuration explicit',async()=>{
 h.chain.mockRejectedValue(Error('RPC offline'));
 const rows=[{hour:399999,root:zeroHash,count:0,status:'ANCHORED'}];
 expect((await archiveRoots(rows))[0].status).toBe('UNKNOWN');
 expect((await archiveRoots(rows))[0].status).toBe('UNKNOWN');
 expect(h.chain).toHaveBeenCalledTimes(1);
 h.settings.mockResolvedValue({});
 expect((await archiveRoots(rows))[0].status).toBe('UNCONFIGURED');
});
it('returns pre-chain labels in both existing public archive exports without changing stored roots',async()=>{
 const db=await new Database('memory').init();const app=await createServer(db);
 try{
  await db.query('INSERT INTO roots(hour,root,count) VALUES($1,$2,$3)',[399999,zeroHash,0]);
  const hour=await app.inject({url:'/api/archive/hours/399999'});
  expect(hour.statusCode).toBe(200);expect(hour.json().root.status).toBe('PRE_CHAIN');
  const record=await app.inject({url:'/api/records/11111111-1111-4111-8111-111111111111/slips'});
  expect(record.statusCode).toBe(200);expect(record.json().roots[0].status).toBe('PRE_CHAIN');
  expect((await db.query<{status:string}>('SELECT status FROM roots WHERE hour=399999')).rows[0].status).toBe('PENDING');
 }finally{await app.close();await db.close();}
});
