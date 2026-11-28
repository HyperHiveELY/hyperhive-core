import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPublicClient,http,isAddress,type Hex} from 'viem';
import {CONTRACT_CHAIN_ID,contractRpc} from '../packages/core/chain.js';
import {cardRootsAbi} from '../packages/core/contract-abis.js';
import {verifyDecisionRows,type decisionPage} from '../packages/core/decision-log.js';

type Rows=Awaited<ReturnType<typeof decisionPage>>['decisions'];
/** Independently recompute leaves and paths; optionally compare every hourly root with Elysium. */
export async function verifyDecisions(options:{origin:string;crew:string;rpc?:string;root?:Hex;chain?:boolean}){
  const origin=new URL(options.origin);
  if((origin.protocol!=='https:'&&!(origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname)))||origin.username||origin.password)throw Error('Use HTTPS or loopback HTTP');
  if(!/^[0-9a-f-]{36}$/i.test(options.crew))throw Error('Use a crew UUID');
  const rows:Rows=[];let from:number|null=1,enabled=options.chain===true;
  while(from!==null){
    const response:Response=await fetch(new URL(`/api/crews/${options.crew}/decisions?from=${from}&limit=100`,origin),{signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error(`Decision API returned HTTP ${response.status}`);
    const page:{decisions:Rows;nextFrom:number|null;cardRootsEnabled:boolean}=await response.json();
    if(!Array.isArray(page.decisions)||page.decisions.length>100||rows.length+page.decisions.length>100000)throw Error('Invalid decision page');
    if(page.nextFrom!==null&&(!Number.isSafeInteger(page.nextFrom)||page.nextFrom<=from||page.nextFrom!==(page.decisions.at(-1)?.seq??0)+1))throw Error('Invalid decision cursor');
    rows.push(...page.decisions);from=page.nextFrom;enabled ||= page.cardRootsEnabled===true;
  }
  const count=verifyDecisionRows(rows,options.crew);
  const hours=new Map<number,Rows[number]['history'][number]>();for(const row of rows)for(const item of row.history){const old=hours.get(item.hour);if(old&&(old.root!.root!==item.root!.root||old.root!.count!==item.root!.count))throw Error('Inconsistent hourly roots');hours.set(item.hour,item);}
  let blockNumber:string|null=null;
  if(enabled){
    if(!options.root||!isAddress(options.root))throw Error('Set --root to the deployed SlipRoot address for chain verification');
    const rpc=createPublicClient({transport:http(options.rpc??contractRpc,{timeout:15000,retryCount:1})});
    if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Wrong Elysium chain');
    const block=await rpc.getBlockNumber();blockNumber=String(block);
    for(const [hour,item] of hours){
      const posted=await rpc.readContract({address:options.root,abi:cardRootsAbi,functionName:'cardRoots',args:[BigInt(hour)],blockNumber:block});
      if(posted[0]!==item.root!.root||posted[1]!==item.root!.count||posted[2]===0n)throw Error(`Chain root mismatch at hour ${hour}`);
      if(!await rpc.readContract({address:options.root,abi:cardRootsAbi,functionName:'verifyCard',args:[BigInt(hour),item.leaf,item.proof!],blockNumber:block}))throw Error(`Chain membership failed at hour ${hour}`);
    }
  }
  return {ok:true,cards:count,outcomes:rows.reduce((n,r)=>n+r.history.length,0),hours:hours.size,chain:enabled?'verified':'disabled',blockNumber};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {values}=parseArgs({options:{origin:{type:'string',default:'http://localhost:8788'},crew:{type:'string'},rpc:{type:'string',default:process.env.ELYSIUM_RPC??contractRpc},root:{type:'string',default:process.env.ROOT_CONTRACT},chain:{type:'boolean',default:process.env.CARD_ROOTS_ENABLED==='true'}}});
  try{if(!values.crew)throw Error('Use --crew UUID, with --origin URL and optionally --chain --root ADDRESS --rpc URL');console.log(JSON.stringify(await verifyDecisions({...values,crew:values.crew,root:values.root as Hex|undefined}),null,2));}
  catch(error){console.error((error as Error).message);process.exitCode=1;}
}
