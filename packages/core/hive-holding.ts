import {createPublicClient,http,parseUnits,formatUnits,type Hex,type PublicClient} from 'viem';
import {CONTRACT_CHAIN_ID} from './chain.js';
import {config} from './config.js';
import {integrationSettings} from './integration-settings.js';
import {tokenAbi} from './contract-abis.js';

export const HOLD_WINDOW_MS=7*86400000;
export const HOLD_STEP_MS=12*3600000;

/** Fixed 00:00 and 12:00 UTC checkpoints in the last seven days. Every wallet is checked on the same grid. */
export function holdingCheckpoints(now:number){
 const out:number[]=[];
 for(let t=Math.floor(now/HOLD_STEP_MS)*HOLD_STEP_MS;t>now-HOLD_WINDOW_MS;t-=HOLD_STEP_MS)out.push(t);
 return out;
}

/** Minimum of the readable balances; undefined samples (before the token existed) are skipped. */
export function heldMinimum(live:bigint,past:(bigint|undefined)[]){
 const known=past.filter((b):b is bigint=>b!==undefined);
 if(!known.length)return null;
 return [live,...known].reduce((a,b)=>b<a?b:a);
}

type Block={number:bigint;timestamp:bigint};
const blockAt=new Map<string,bigint>();
const codeAt=new Map<string,boolean>();

/** First block whose timestamp is at or after `seconds`: estimate from `near` and the block rate, bracket, then narrow. */
async function firstBlockAtOrAfter(rpc:PublicClient,seconds:bigint,near:Block,rate:number,latest:Block){
 const key=String(seconds);const cached=blockAt.get(key);if(cached!==undefined)return cached;
 const get=async(n:bigint):Promise<Block>=>{const b=await rpc.getBlock({blockNumber:n});return {number:b.number,timestamp:b.timestamp};};
 const clamp=(n:bigint)=>n<1n?1n:n>latest.number?latest.number:n;
 const probe=await get(clamp(near.number-BigInt(Math.round(Number(near.timestamp-seconds)*rate))));
 let lo:Block|undefined,hi:Block|undefined,step=BigInt(Math.max(16,Math.round(rate*30)));
 if(probe.timestamp>=seconds){hi=probe;while(!lo){const n=clamp(hi.number-step);if(n===hi.number){lo={number:0n,timestamp:0n};break;}const b=await get(n);if(b.timestamp<seconds)lo=b;else hi=b;step*=4n;}}
 else{lo=probe;while(!hi){const n=clamp(lo.number+step);if(n===lo.number){hi=latest;break;}const b=await get(n);if(b.timestamp>=seconds)hi=b;else lo=b;step*=4n;}}
 for(let i=0;i<96&&hi.number-lo.number>1n;i++){
  const span=hi.timestamp-lo.timestamp;
  let guess=span>0n?lo.number+(hi.number-lo.number)*(seconds-lo.timestamp)/span:(lo.number+hi.number)/2n;
  if(i>=8||guess<=lo.number||guess>=hi.number)guess=(lo.number+hi.number)/2n;
  const b=await get(guess);
  if(b.timestamp>=seconds)hi=b;else lo=b;
 }
 blockAt.set(key,hi.number);if(blockAt.size>200)blockAt.delete(blockAt.keys().next().value!);
 return hi.number;
}

/** Read the wallet's $HIVE balance now and at each checkpoint; the lowest decides the weekly drop. */
export async function readHolding(owner:string,now=Date.now(),client?:PublicClient){
 const s=await integrationSettings();
 if(!s.token||!s.tokenThreshold)return {configured:false,eligible:false,threshold:s.tokenThreshold??'100000',balance:null as string|null,held:null as string|null,checkpoints:0};
 const rpc=client??createPublicClient({transport:http(config.ELYSIUM_RPC)}) as PublicClient;
 if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Token benefits require Elysium mainnet');
 const token=s.token as Hex,head=await rpc.getBlock(),latest={number:head.number,timestamp:head.timestamp};
 const read=(blockNumber?:bigint)=>rpc.readContract({address:token,abi:tokenAbi,functionName:'balanceOf',args:[owner as Hex],...(blockNumber===undefined?{}:{blockNumber})}) as Promise<bigint>;
 const [decimals,live]=await Promise.all([rpc.readContract({address:token,abi:tokenAbi,functionName:'decimals'}) as Promise<number>,read()]);
 // Genesis carries timestamp 0 on Elysium, so the block rate comes from a recent reference block.
 const refBlock=await rpc.getBlock({blockNumber:latest.number>1000001n?latest.number-1000000n:1n});
 const rate=latest.timestamp>refBlock.timestamp?Number(latest.number-refBlock.number)/Number(latest.timestamp-refBlock.timestamp):1;
 const past:bigint[]=[];let near:Block=latest;
 // Newest first, one at a time: stop at the first checkpoint from before the token existed.
 for(const t of holdingCheckpoints(now).map(t=>BigInt(t/1000)).filter(t=>t<=latest.timestamp)){
  const blockNumber=await firstBlockAtOrAfter(rpc,t,near,rate,latest),key=token+':'+blockNumber;
  let exists=codeAt.get(key);
  if(exists===undefined){exists=((await rpc.getCode({address:token,blockNumber}))??'0x')!=='0x';codeAt.set(key,exists);if(codeAt.size>400)codeAt.delete(codeAt.keys().next().value!);}
  if(!exists)break;
  past.push(await read(blockNumber));near={number:blockNumber,timestamp:t};
 }
 const held=heldMinimum(live,past);
 return {configured:true,eligible:held!==null&&held>=parseUnits(s.tokenThreshold,decimals),threshold:s.tokenThreshold,
  balance:formatUnits(live,decimals),held:held===null?null:formatUnits(held,decimals),checkpoints:past.length};
}
