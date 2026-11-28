import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {zeroAddress,zeroHash} from 'viem';
import {collectStatus,formatStatus,ROOT_CONTRACT} from '../scripts/status.js';
const h=vi.hoisted(()=>({read:vi.fn(),chain:vi.fn()}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>({getChainId:h.chain,getBlockNumber:async()=>123n,readContract:h.read})}));
const request=vi.fn<typeof fetch>();
const registry='0x'+'22'.repeat(20),poster='0x'+'33'.repeat(20),code='0x'+'44'.repeat(32);
beforeEach(()=>{
 h.chain.mockResolvedValue(99901);
 h.read.mockImplementation(async({functionName,args,blockNumber})=>{
  expect(blockNumber).toBe(123n);
  const values:Record<string,unknown>={lastHour:100n,auditor:zeroAddress,registry,owner:registry,crewCount:0n,getMinDelay:172800n,posterMeasurement:code,posterQuote:code,approved:true,active:true,proposedAt:0n,symbol:'HIVE',decimals:18,totalSupply:1000000000000000000000000000n};
  if(functionName==='slips')return [zeroHash,zeroHash,0,args[0]>=98n?1800000000n:0n,poster];
  if(!(functionName in values))throw Error('Unexpected read');return values[functionName];
 });
 request.mockImplementation(async(url,init)=>{
  const path=new URL(String(url)).pathname;
  const values:Record<string,unknown>={
   '/api/health':{ok:true,chainId:99901},
   '/api/config':{chainId:99901,signerMode:'phala',liveEnabled:true,aiConfigured:true,measurement:code,roots:ROOT_CONTRACT,localProjectFolder:'omit-this-field'},
   '/api/records':{records:[]},'/api/crew-registry':{crews:[],nextOffset:null},'/info':{universe:[{name:'BTC'}]},
  };
  if(path==='/info')expect(JSON.parse(String(init?.body))).toEqual({type:'meta'});
  else expect(init?.method).toBeUndefined();
  return Response.json(values[path]);
 });
});
afterEach(()=>vi.resetAllMocks());
it('reports public reads, zero Auditor, empty hours and registry measurements with JSON-safe chain values',async()=>{
 const report=await collectStatus(request,()=>new Date('2026-01-01T00:00:00Z'));
 expect(report.complete).toBe(true);expect(report.rows).toHaveLength(7);
 const chain=report.rows.find(r=>r.check==='Elysium roots and registry');
 expect(chain?.data).toMatchObject({blockNumber:'123',auditor:zeroAddress,crews:'0',firstHour:98,lastHour:100,emptyHours:3,sampledHours:3,measurements:[{measurement:code,active:true,activationAt:'0'}],publishedRootMatches:true});
 const serialized=JSON.stringify(report);expect(serialized).not.toContain('localProjectFolder');expect(serialized).not.toContain('omit-this-field');
 expect(formatStatus(report)).toContain('2026-01-01T00:00:00.000Z');expect(formatStatus(report)).toContain('Auditor unset');
});
it('retains successful reads while failed, malformed and wrong-chain reads remain unavailable',async()=>{
 const original=request.getMockImplementation()!;
 request.mockImplementation(async(url,init)=>{
  if(String(url).includes('/api/records'))return Response.json({records:[]},{status:503});
  if(String(url).includes('/api/crew-registry'))return Response.json({crews:[],nextOffset:0});
  return original(url,init);
 });
 h.chain.mockResolvedValue(1);
 const report=await collectStatus(request);
 expect(report.complete).toBe(false);
 expect(report.rows.filter(r=>r.state==='unavailable').map(r=>r.check)).toEqual(['Public records','Public crew registry','Elysium roots and registry','$HIVE contract']);
 expect(report.rows.find(r=>r.check==='Hyperliquid')?.state).toBe('ok');
});
it('counts all registry pages and rejects duplicate crews',async()=>{
 const original=request.getMockImplementation()!;
 let duplicate=false;
 request.mockImplementation(async(url,init)=>{
  if(!String(url).includes('/api/crew-registry'))return original(url,init);
  const offset=Number(new URL(String(url)).searchParams.get('offset'));
  return Response.json(offset===0?{crews:Array.from({length:100},(_,i)=>({id:String(i),account:poster})),nextOffset:100}:{crews:[{id:duplicate?'0':'100',account:poster}],nextOffset:null});
 });
 expect((await collectStatus(request)).rows.find(r=>r.check==='Public crew registry')?.data).toEqual({crews:101});
 duplicate=true;
 expect((await collectStatus(request)).rows.find(r=>r.check==='Public crew registry')?.state).toBe('unavailable');
});
