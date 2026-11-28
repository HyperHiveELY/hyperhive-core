import {createPublicClient,http,formatUnits,parseUnits,type Hex,type PublicClient} from 'viem';
import {config} from './config.js';
import {CONTRACT_CHAIN_ID} from './chain.js';
import {integrationSettings} from './integration-settings.js';
import {hiveLockAbi} from './hive-lock-abi.js';
import {tokenAbi} from './contract-abis.js';
export const LOCK_RAMP_SECONDS=14*86400;
export function lockTier(weight:bigint){return config.HIVE_LOCK_TIERS.reduce((level,t,i)=>weight>=parseUnits(t.threshold,18)?i:level,0);}
export function lockPerks(tier:number){const t=config.HIVE_LOCK_TIERS[tier]??config.HIVE_LOCK_TIERS[0];return {...t,maxCrews:3+t.extraCrews};}
export function bestBuilderFee(holding:boolean,tier:number){return Math.min(holding?20:30,lockPerks(tier).fee);}
export function dailyAiCap(plan:string,tier:number){return Math.round((plan==='pro'?.70:.40)*lockPerks(tier).dailyAiMultiplier*1e6)/1e6;}
const disabled=()=>({configured:false,address:null as string|null,token:null as string|null,tier:0,locked:'0',weight:'0',unlocking:'0',unlockAt:0,fullWeightAt:0,blockNumber:null as string|null,checkedAt:0,perks:lockPerks(0)});

/** All entitlement reads are pinned to the same completed block, never to the live wallet balance.
 * weight() at that block includes continuous accrual between materialized weightAt checkpoints. */
export async function readHiveLock(owner:string,client?:PublicClient){
 if(!config.HIVE_LOCK_ADDRESS)return disabled();
 const rpc=client??createPublicClient({transport:http(config.ELYSIUM_RPC,{timeout:8000,retryCount:0})}) as PublicClient;
 if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Locking requires Elysium');
 const head=await rpc.getBlock({blockTag:'latest'}),depth=BigInt(config.HIVE_LOCK_CONFIRMATIONS);
 if(head.number<=depth)throw Error('Lock history is not ready');
 const blockNumber=head.number-depth,block=await rpc.getBlock({blockNumber});
 if(Number(block.timestamp)*1000<Date.now()-300000||Number(block.timestamp)*1000>Date.now()+60000)throw Error('Lock history is not current');
 const address=config.HIVE_LOCK_ADDRESS as Hex,account=owner as Hex;
 const [token,position,weight]=await Promise.all([
  rpc.readContract({address,abi:hiveLockAbi,functionName:'token',blockNumber}),
  rpc.readContract({address,abi:hiveLockAbi,functionName:'positions',args:[account],blockNumber}),
  rpc.readContract({address,abi:hiveLockAbi,functionName:'weight',args:[account],blockNumber}),
 ]);
 const settings=await integrationSettings();
 if(!settings.token||token.toLowerCase()!==settings.token.toLowerCase()||await rpc.readContract({address:token,abi:tokenAbi,functionName:'decimals',blockNumber})!==18)throw Error('Lock token does not match HIVE');
 const [locked,start,unlocking,unlockAt]=position;
 if(weight>locked||weight<0n)throw Error('Invalid lock weight');
 const tier=lockTier(weight);
 return {configured:true,address,token,tier,locked:formatUnits(locked,18),weight:formatUnits(weight,18),unlocking:formatUnits(unlocking,18),unlockAt:Number(unlockAt)*1000,fullWeightAt:locked>0n?(Number(start)+LOCK_RAMP_SECONDS)*1000:0,blockNumber:String(blockNumber),checkedAt:Number(block.timestamp)*1000,perks:lockPerks(tier)};
}
// Short bounded cache avoids a chain read per scout. Failures never reuse an expired benefit.
const cache=new Map<string,{at:number;value:Awaited<ReturnType<typeof readHiveLock>>}>();
export async function hiveLockBenefit(owner:string,refresh=false){
 if(!config.HIVE_LOCK_ADDRESS)return disabled();
 const settings=await integrationSettings(),key=[config.ELYSIUM_RPC,config.HIVE_LOCK_ADDRESS,settings.token,config.HIVE_LOCK_CONFIRMATIONS,JSON.stringify(config.HIVE_LOCK_TIERS),owner.toLowerCase()].join(':');
 const prior=cache.get(key);if(!refresh&&prior&&Date.now()-prior.at<15000)return prior.value;
 const value=await readHiveLock(owner);cache.set(key,{at:Date.now(),value});if(cache.size>200)cache.delete(cache.keys().next().value!);return value;
}
export async function safeLockTier(owner:string){try{return (await hiveLockBenefit(owner)).tier;}catch{return 0;}}
export async function crewLimitFor(owner:string){return lockPerks(await safeLockTier(owner)).maxCrews;}
export async function dailyAiCapFor(owner:string,plan:string){return dailyAiCap(plan,await safeLockTier(owner));}
