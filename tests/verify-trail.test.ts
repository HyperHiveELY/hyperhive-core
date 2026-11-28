import {it,expect} from 'vitest';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {type Hex} from 'viem';
import {hash,ZERO} from '../packages/core/domain.js';
import {ackMessage,signSlip,merkleRoot} from '../packages/core/proof.js';
import {merkleProof,verifyMerkleProof} from '../packages/core/merkle-proof.js';
import {DEFAULT_ROOT,selectFill,verifyTrail,type TrailEvidence} from '../scripts/verify-trail.js';

async function evidence():Promise<TrailEvidence>{
  const key=privateKeyToAccount(generatePrivateKey()),now=1800000000000,hour=Math.floor(now/3600000),account=key.address;
  const slip=await signSlip({v:1,crewId:'11111111-1111-4111-8111-111111111111',account,seq:1,previous:ZERO,kind:'ENTRY',policyHash:hash('policy'),cardHash:hash('card'),measurement:hash('measurement'),agent:account,createdAt:now,expiresAt:now+30000,order:{a:0,b:true,p:'101',s:'1',r:false,market:'BTC'}},key,DEFAULT_ROOT);
  const response={filled:{oid:42,totalSz:'1',avgPx:'100'}};slip.ack={response,signature:await key.signMessage({message:ackMessage(slip.digest,response)})};
  return {v:1,network:'mainnet',rootContract:DEFAULT_ROOT,fetchedAt:new Date(now).toISOString(),record:{crewId:slip.body.crewId,account,createdAt:now-1000},slips:[slip],fills:[{coin:'BTC',side:'B',px:'100',sz:'1',time:now+100,oid:42,tid:7,dir:'Open Long'}],order:{status:'order',order:{status:'filled',order:{oid:42,cloid:slip.cloid,timestamp:now+100,coin:'BTC',side:'B'}}},archive:{hour,slips:[slip],root:{hour,root:slip.digest,count:1}},chain:{chainId:99901,blockNumber:'1',blockHash:hash('block'),hour,root:slip.digest,previous:ZERO,count:1,postedAt:String(now/1000+3600),poster:account,membership:true,registry:account,measurement:slip.body.measurement,quoteHash:hash('quote'),active:true,auditor:account,matchRoot:hash('match'),auditorRoots:DEFAULT_ROOT,round:{hour:String(hour),finalized:true,total:'1',revealEnd:'1'}}};
}
it('builds compatible paths for empty, singleton, odd, even and duplicate leaf trees',()=>{
  expect(()=>merkleProof([],ZERO)).toThrow('absent');
  for(let count=1;count<=17;count++){
    const leaves=Array.from({length:count},(_,i)=>hash(i)),root=merkleRoot(leaves);
    for(const leaf of leaves){const proof=merkleProof([...leaves].reverse(),leaf);expect(verifyMerkleProof(leaf,proof,root)).toBe(true);expect(verifyMerkleProof(hash('different'),proof,root)).toBe(false);}
  }
  const leaves=[hash(1),hash(1),hash(2)];expect(verifyMerkleProof(leaves[0],merkleProof(leaves,leaves[0]),merkleRoot(leaves))).toBe(true);
  expect(()=>merkleProof(['0x12'],ZERO)).toThrow('bytes32');expect(verifyMerkleProof(ZERO,['0x12'],ZERO)).toBe(false);
});
it('verifies the full bundle and labels saved chain claims as offline evidence',async()=>{
  const result=await verifyTrail(await evidence());expect(result.ok).toBe(true);expect(result.steps).toHaveLength(10);expect(result.independentReads).toBe(false);expect(result.steps.find(s=>s.step==='on-chain-root')?.detail).toContain('not checked offline');
});
it('selects latest or an explicit order/trade ID without ambiguous bare numbers',async()=>{
  const e=await evidence(),first=e.fills![0],last={...first,oid:43,tid:8,time:first.time+1};
  expect(selectFill([first,last],'latest')).toEqual(last);expect(selectFill([first,last],'oid:42')).toEqual(first);expect(selectFill([first,last],'tid:8')).toEqual(last);
  expect(()=>selectFill([first],'42')).toThrow('Use latest');expect(()=>selectFill([],'latest')).toThrow('No public fills');
});
it.each([
  ['signed-slip',(e:TrailEvidence)=>{e.slips![0].body.account='0x'+'11'.repeat(20) as Hex;}],
  ['previous-slip-chain',(e:TrailEvidence)=>{e.slips!.push(structuredClone(e.slips![0]));}],
  ['signed-acknowledgement',(e:TrailEvidence)=>{(e.slips![0].ack as any).response.filled.oid=99;}],
  ['signed-acknowledgement',(e:TrailEvidence)=>{e.fills!.push({...e.fills![0],tid:8,sz:'.1'});}],
  ['hourly-archive',(e:TrailEvidence)=>{e.archive!.root!.count=2;}],
  ['on-chain-root',(e:TrailEvidence)=>{e.chain!.root=ZERO;}],
  ['on-chain-root',(e:TrailEvidence)=>{e.chain!.poster='0x'+'22'.repeat(20) as Hex;}],
  ['auditor-hour',(e:TrailEvidence)=>{e.chain!.round!.finalized=false;}],
  ['poster-measurement',(e:TrailEvidence)=>{e.chain!.active=false;}],
] as const)('fails %s on altered evidence',async(step,mutate)=>{const e=await evidence();mutate(e);const r=await verifyTrail(e);expect(r.ok).toBe(false);expect(r.steps.find(s=>s.step===step)?.status).toBe('fail');});
it('reports an unset auditor without claiming a completed trail',async()=>{
  const e=await evidence();e.chain!.auditor=('0x'+'0'.repeat(40)) as Hex;const r=await verifyTrail(e);expect(r.ok).toBe(false);expect(r.steps.find(s=>s.step==='auditor-hour')?.status).toBe('not yet wired');
});
it('prints every missing step rather than passing an empty journal',async()=>{
  const e=await evidence();delete e.slips;delete e.fills;delete e.order;delete e.archive;delete e.chain;const r=await verifyTrail(e);expect(r.steps).toHaveLength(10);expect(r.steps.every(s=>s.status==='fail')).toBe(true);
});
it('runs the actual offline CLI from an evidence directory',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'trail-test-'));
  try{await writeFile(join(dir,'evidence.json'),JSON.stringify(await evidence()));const result=execFileSync(process.execPath,['--import','tsx','scripts/verify-trail.ts','--bundle',dir,'--json'],{encoding:'utf8',timeout:20000});expect(JSON.parse(result)).toMatchObject({ok:true,source:'bundle',independentReads:false});}finally{await rm(dir,{recursive:true,force:true});}
});
