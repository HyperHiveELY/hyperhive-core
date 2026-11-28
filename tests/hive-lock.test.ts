import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {parseUnits} from 'viem';
import {config} from '../packages/core/config.js';
import {defaultLockTiers,LockTiers} from '../packages/core/hive-lock-config.js';
import {lockTier,lockPerks,bestBuilderFee,dailyAiCap,readHiveLock,hiveLockBenefit,crewLimitFor,dailyAiCapFor} from '../packages/core/hive-lock.js';
import {builderFeeFor} from '../packages/core/entitlements.js';
const state=vi.hoisted(()=>({weight:0n,balance:0n,failLock:false,failHolder:false}));
const token='0x'+'11'.repeat(20),lock='0x'+'22'.repeat(20),owner='0x'+'33'.repeat(20);
vi.mock('../packages/core/integration-settings.js',()=>({integrationSettings:async()=>({token:'0x'+'11'.repeat(20),tokenThreshold:'100000'})}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>client()}));
function client(){return {getChainId:vi.fn(async()=>99901),getBlock:vi.fn(async(a?:any)=>({number:a?.blockNumber??100n,timestamp:BigInt(Math.floor(Date.now()/1000)-10)})),readContract:vi.fn(async(a:any)=>{
 if(a.address===lock&&state.failLock||a.functionName==='balanceOf'&&state.failHolder)throw Error('offline');
 if(a.functionName==='token')return token;
 if(a.functionName==='decimals')return 18;
 if(a.functionName==='symbol')return 'HIVE';
 if(a.functionName==='balanceOf')return state.balance;
 if(a.functionName==='positions')return [parseUnits('3000000',18),1,0n,0];
 if(a.functionName==='weight')return state.weight;
 throw Error('Unexpected read');
 })};}
const original={address:config.HIVE_LOCK_ADDRESS,depth:config.HIVE_LOCK_CONFIRMATIONS,tiers:config.HIVE_LOCK_TIERS};
beforeEach(()=>{Object.assign(config,{HIVE_LOCK_ADDRESS:lock,HIVE_LOCK_CONFIRMATIONS:12,HIVE_LOCK_TIERS:defaultLockTiers});Object.assign(state,{weight:0n,balance:0n,failLock:false,failHolder:false});});
afterEach(()=>{Object.assign(config,{HIVE_LOCK_ADDRESS:original.address,HIVE_LOCK_CONFIRMATIONS:original.depth,HIVE_LOCK_TIERS:original.tiers});vi.useRealTimers();});
it('uses exact 18-decimal thresholds, increasing capacity and daily limits',()=>{
 for(const [i,t] of defaultLockTiers.entries()){
  const n=parseUnits(t.threshold,18);expect(lockTier(n)).toBe(i);if(i)expect(lockTier(n-1n)).toBe(i-1);
  expect(lockPerks(i).maxCrews).toBe([3,4,6,13][i]);expect(lockPerks(i).earlyAccess).toBe(i>=2);
  expect(dailyAiCap('crew',i)).toBe([.4,.6,.8,1.2][i]);expect(dailyAiCap('pro',i)).toBe([.7,1.05,1.4,2.1][i]);
 }
});
it('always chooses the lower holder or lock fee within the existing 30 approval cap',()=>{
 expect([0,1,2,3].map(t=>bestBuilderFee(false,t))).toEqual([30,20,17,15]);
 expect([0,1,2,3].map(t=>bestBuilderFee(true,t))).toEqual([20,20,17,15]);
 expect(LockTiers.safeParse(defaultLockTiers.map((t,i)=>({...t,fee:i===1?31:t.fee}))).success).toBe(false);
 expect(LockTiers.safeParse(defaultLockTiers.map((t,i)=>({...t,threshold:i===2?'500':t.threshold}))).success).toBe(false);
});
it('pins continuous weight, position and token validation to one recent past block',async()=>{
 state.weight=parseUnits('500000',18);const rpc=client();
 expect(await readHiveLock(owner,rpc as any)).toMatchObject({tier:2,weight:'500000',blockNumber:'88',perks:{maxCrews:6,earlyAccess:true}});
 expect(rpc.readContract.mock.calls.every(([c])=>c.blockNumber===88n)).toBe(true);
 expect(rpc.readContract.mock.calls.some(([c])=>c.functionName==='balanceOf')).toBe(false);
});
it('leaves all existing limits unchanged and does no chain reads when disabled',async()=>{
 config.HIVE_LOCK_ADDRESS='';const rpc=client();
 expect(await readHiveLock(owner,rpc as any)).toMatchObject({configured:false,tier:0,locked:'0'});expect(rpc.getBlock).not.toHaveBeenCalled();
 expect(await crewLimitFor(owner)).toBe(3);expect(await dailyAiCapFor(owner,'crew')).toBe(.4);
});
it('rejects the wrong chain, token, future or stale blocks, and impossible weight',async()=>{
 const wrongChain=client();wrongChain.getChainId.mockResolvedValue(1);await expect(readHiveLock(owner,wrongChain as any)).rejects.toThrow('Elysium');
 const stale=client();stale.getBlock.mockResolvedValue({number:100n,timestamp:1n});await expect(readHiveLock(owner,stale as any)).rejects.toThrow('not current');
 const wrongToken=client(),read=wrongToken.readContract.getMockImplementation()!;wrongToken.readContract.mockImplementation(async a=>a.functionName==='token'?owner:read(a));await expect(readHiveLock(owner,wrongToken as any)).rejects.toThrow('match HIVE');
 state.weight=parseUnits('3000001',18);await expect(readHiveLock(owner,client() as any)).rejects.toThrow('Invalid lock weight');
});
it('wires the fee and capacity helpers, retaining the other benefit when one lookup fails',async()=>{
 const {tokenBenefit}=await import('../packages/core/entitlements.js');state.weight=parseUnits('2000000',18);
 await hiveLockBenefit(owner,true);expect(await builderFeeFor(owner)).toBe(15);expect(await crewLimitFor(owner)).toBe(13);expect(await dailyAiCapFor(owner,'pro')).toBe(2.1);
 state.balance=parseUnits('100000',18);state.weight=parseUnits('100000',18);await tokenBenefit(owner,true);await hiveLockBenefit(owner,true);expect(await builderFeeFor(owner)).toBe(20);
 vi.useFakeTimers();vi.advanceTimersByTime(31000);state.failLock=true;expect(await builderFeeFor(owner)).toBe(20);expect(await crewLimitFor(owner)).toBe(3);
 state.failHolder=true;vi.advanceTimersByTime(31000);expect(await builderFeeFor(owner)).toBe(30);
 state.failLock=false;state.weight=parseUnits('2000000',18);expect(await builderFeeFor(owner)).toBe(15);
});
