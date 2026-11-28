import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import fc from 'fast-check';
import {holdingCheckpoints,heldMinimum,readHolding,HOLD_STEP_MS,HOLD_WINDOW_MS} from '../packages/core/hive-holding.js';
import {hiveDropWeek} from '../packages/core/hive-drops.js';
import {config} from '../packages/core/config.js';

vi.mock('../packages/core/secrets.js',async original=>({...await original<typeof import('../packages/core/secrets.js')>(),secrets:async()=>({}),saveIntegrationSecrets:async()=>{}}));
const token='0x'+'11'.repeat(20),bag=100000n*10n**18n,start=Date.UTC(2026,11,7);
const saved=config.TOKEN_CA;
beforeEach(()=>{config.TOKEN_CA=token;vi.stubEnv('HIVE_CONTRACT','');vi.stubEnv('HIVE_BENEFIT_THRESHOLD','');vi.stubEnv('INTEGRATION_SETTINGS','{}');});
afterEach(()=>{config.TOKEN_CA=saved;vi.unstubAllEnvs();});

it('checks every wallet on the same fixed 00:00 and 12:00 UTC grid over seven days',()=>{
 const now=start+5*3600000+123;
 const points=holdingCheckpoints(now);
 expect(points).toHaveLength(14);
 expect(points.every(t=>t%HOLD_STEP_MS===0&&t<=now&&t>now-HOLD_WINDOW_MS)).toBe(true);
 expect(holdingCheckpoints(now+60000)).toEqual(points);
});

it('ignores checkpoints from before the token existed and refuses when none can be read',()=>{
 expect(heldMinimum(bag,[undefined,bag,undefined])).toBe(bag);
 expect(heldMinimum(bag,[bag,bag-1n])).toBe(bag-1n);
 expect(heldMinimum(bag,[undefined,undefined])).toBeNull();
});

it('lets one bag of $HIVE claim at most once per week however it moves between wallets',()=>{
 const wallets=4,slots=Math.ceil((HOLD_WINDOW_MS+7*86400000)/HOLD_STEP_MS)+2,origin=start-HOLD_WINDOW_MS-HOLD_STEP_MS;
 fc.assert(fc.property(
  fc.array(fc.integer({min:0,max:wallets-1}),{minLength:slots,maxLength:slots}),
  fc.array(fc.record({wallet:fc.integer({min:0,max:wallets-1}),at:fc.integer({min:0,max:7*86400000-1})}),{minLength:1,maxLength:12}),
  (holderBySlot,claims)=>{
   const holderAt=(t:number)=>holderBySlot[Math.floor((t-origin)/HOLD_STEP_MS)];
   const eligible=new Set<number>();
   for(const c of claims){
    const now=start+c.at;
    expect(hiveDropWeek(now).week).toBe(hiveDropWeek(start).week);
    const live=holderAt(now)===c.wallet?bag:0n;
    const held=heldMinimum(live,holdingCheckpoints(now).map(t=>holderAt(t)===c.wallet?bag:0n));
    if(held!==null&&held>=bag)eligible.add(c.wallet);
   }
   return eligible.size<=1;
  }),{numRuns:500,seed:7});
});

function chain(balances:(wallet:string,seconds:number)=>bigint,deployedAt:number,now:number){
 const at=(n:bigint)=>({number:n,timestamp:n});
 return {
  getChainId:async()=>99901,
  getBlock:async(a?:{blockNumber?:bigint})=>at(a?.blockNumber??BigInt(Math.floor(now/1000))),
  getCode:async({blockNumber}:{blockNumber:bigint})=>Number(blockNumber)>=deployedAt/1000?'0x60':'0x',
  readContract:async({functionName,args,blockNumber}:any)=>functionName==='decimals'?18:balances(args[0],blockNumber===undefined?now/1000:Number(blockNumber)),
 } as any;
}

it('refuses a wallet that received the bag after the last checkpoint and accepts the wallet that held it',async()=>{
 const now=start+3*86400000+5*3600000,moved=now/1000-3600,first='0x'+'ab'.repeat(20),second='0x'+'cd'.repeat(20);
 const balances=(w:string,s:number)=>(s<moved?w===first:w===second)?bag:0n;
 const rpc=chain(balances,start-30*86400000,now);
 expect(await readHolding(second,now,rpc)).toMatchObject({eligible:false,balance:'100000',held:'0'});
 const before=chain((w,s)=>w===first&&s>=(now/1000-6*86400)?bag:0n,start-30*86400000,now);
 expect((await readHolding(first,now,before)).eligible).toBe(false);
 const steady=chain((w)=>w===first?bag:0n,start-30*86400000,now);
 expect(await readHolding(first,now,steady)).toMatchObject({eligible:true,checkpoints:14});
});

it('counts only checkpoints after the token launched and needs at least one of them',async()=>{
 const owner='0x'+'ab'.repeat(20),now=start+5*3600000;config.TOKEN_CA='0x'+'22'.repeat(20); // fresh cache key for a newer token
 expect(await readHolding(owner,now,chain(()=>bag,start-86400000,now))).toMatchObject({eligible:true,checkpoints:3});
 const later=now+14*86400000;
 expect(await readHolding(owner,later,chain(()=>bag,later-4*3600000,later))).toMatchObject({eligible:false,checkpoints:0,held:null});
});
