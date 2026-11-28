import {createPublicClient,http,parseAbi,type Hex} from 'viem';
import {CONTRACT_CHAIN_ID} from './chain.js';

const abi=parseAbi([
 'function lastHour() view returns(uint64)',
 'function slips(uint64) view returns(bytes32 digest,bytes32 previous,uint32 count,uint64 postedAt,address poster)',
]);
export type ArchiveRoot={hour:string|number;root:Hex;count:number;status?:string};

/** Read a single chain snapshot. SlipRoot enforces consecutive hours after its first post. */
export async function readArchiveChain(rpcUrl:string,address:Hex){
 const rpc=createPublicClient({transport:http(rpcUrl,{timeout:5000,retryCount:0})});
 if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Expected Elysium chain 99901');
 const blockNumber=await rpc.getBlockNumber();
 const lastHour=Number(await rpc.readContract({address,abi,functionName:'lastHour',blockNumber}));
 const held=new Map<number,ReturnType<typeof read>>();
 function read(hour:number){return rpc.readContract({address,abi,functionName:'slips',args:[BigInt(hour)],blockNumber});}
 function slipAt(hour:number){
  const hit=held.get(hour);if(hit)return hit;
  const value=read(hour);if(held.size<1024)held.set(hour,value);return value;
 }
 let firstHour:number|null=null;
 if(lastHour){
  if(!(await slipAt(lastHour))[3])throw Error('Latest root is missing');
  let low=1,high=lastHour;
  while(low<high){const middle=Math.floor((low+high)/2);if((await slipAt(middle))[3])high=middle;else low=middle+1;}
  firstHour=low;
 }
 return {blockNumber,lastHour,firstHour,slipAt};
}
export type ArchiveChain=Awaited<ReturnType<typeof readArchiveChain>>;

/** A zero digest can be a posted empty hour. Only postedAt establishes presence. */
export async function archiveRootStatus(root:ArchiveRoot,chain:ArchiveChain){
 const anchor=await chain.slipAt(Number(root.hour));
 const status=anchor[3]>0n
  ?anchor[0].toLowerCase()===root.root.toLowerCase()&&anchor[2]===root.count?'ANCHORED':'MISMATCH'
  :chain.firstHour!==null&&Number(root.hour)<chain.firstHour?'PRE_CHAIN':'PENDING';
 return {...root,status,anchoringStartHour:chain.firstHour,chainBlock:String(chain.blockNumber),postedAt:Number(anchor[3]),chainRoot:anchor[3]>0n?anchor[0]:null};
}
