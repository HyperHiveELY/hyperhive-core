import {it,expect} from 'vitest';
import {signSlip,verifySlip,verifyChain,merkleRoot,type SlipBody} from '../packages/core/proof.js';
import {ZERO,hash} from '../packages/core/domain.js';
import {wallet,policy} from './fixtures.js';
const body:SlipBody={v:1,crewId:policy.crewId,seq:1,previous:ZERO,kind:'ENTRY',policyHash:hash(policy),cardHash:ZERO,measurement:ZERO,agent:wallet.address,createdAt:1,expiresAt:30001,order:{a:0,b:true,s:'0.01',p:'60000'}};
it('binds the order, policy and chain to a recoverable signature',async()=>{const s=await signSlip(body,wallet);expect(await verifySlip(s)).toBe(true);expect(s.cloid.length).toBe(34);expect(await verifySlip({...s,body:{...body,order:{...body.order,s:'1'}}})).toBe(false);});
it('rejects a removed or reordered sequence',async()=>{const a=await signSlip(body,wallet),b=await signSlip({...body,seq:2,previous:a.digest},wallet),c=await signSlip({...body,seq:3,previous:b.digest},wallet);expect(await verifyChain([a,b,c])).toBe(true);expect(await verifyChain([a,c])).toBe(false);expect(await verifyChain([{...a,body:{...body,seq:2}}])).toBe(false);});
it('roots are order independent and change when a leaf changes',()=>{const a=hash('a'),b=hash('b'),c=hash('c');expect(merkleRoot([a,b,c])).toBe(merkleRoot([c,a,b]));expect(merkleRoot([a,b])).not.toBe(merkleRoot([a,c]));expect(merkleRoot([])).toBe(ZERO);});

it('requires the anchored cutover prefix and rejects other records signed under a retired domain',async()=>{
 const {matchesCheckpoint,matchesSlipDomain,verifyCrewJournal}=await import('../packages/core/slip-domain.js');
 const old='0x705d93541aaf4719d792540ebb92aaf75c4d7275',current='0x14f40859807282e3a1cff1be0d4eb1f93ba2739b';
 const leaves=['0xbd46600c0471a976082e736584a9b401f2703d3eef0de8dc7311a42df3513720','0x03c15ca062e28df6e1e2aa88c7f43293c7d25225a2bcaec8e6a2c571d7400dfc'] as const;
 expect(matchesCheckpoint(current,498856,[...leaves])).toBe(true);
 expect(matchesCheckpoint(current,498856,[])).toBe(false);
 expect(matchesCheckpoint(current,498856,[leaves[0],leaves[0]])).toBe(false);
 const crew={id:body.crewId,account:wallet.address},slip=await signSlip({...body,account:crew.account},wallet,current);
 expect(await verifyCrewJournal([slip],crew,current)).toBe(true);
 expect(await verifyCrewJournal([slip],{...crew,id:'different'},current)).toBe(false);
 const retired=await signSlip({...body,account:crew.account},wallet,old);
 expect(matchesSlipDomain(retired,current)).toBe(false);
 expect(await verifyCrewJournal([retired],crew,current)).toBe(false);
});
