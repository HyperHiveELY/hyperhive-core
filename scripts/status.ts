import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPublicClient,http,parseAbi,zeroAddress,type Hex} from 'viem';
import {z} from 'zod';
import {contractRpc,CONTRACT_CHAIN_ID} from '../packages/core/chain.js';
import {readArchiveChain} from '../packages/core/archive-status.js';

export const PUBLIC_ORIGIN='https://hyperhive.tech';
export const ROOT_CONTRACT='0x705d93541aaf4719d792540ebb92aaf75c4d7275' as const;
export const HIVE_CONTRACT='0xeb53b31d32efeded72d72711f8c318dbcb415834' as const;
const address=z.string().regex(/^0x[\da-f]{40}$/i);
const measurement=z.string().regex(/^0x[\da-f]{64}$/i);
const count=z.number().int().nonnegative();
const abi=parseAbi([
 'function auditor() view returns(address)',
 'function registry() view returns(address)',
 'function owner() view returns(address)',
 'function getMinDelay() view returns(uint256)',
 'function crewCount() view returns(uint256)',
 'function posterMeasurement(address) view returns(bytes32)',
 'function posterQuote(address) view returns(bytes32)',
 'function approved(address) view returns(bool)',
 'function active(bytes32) view returns(bool)',
 'function proposedAt(bytes32) view returns(uint256)',
 'function symbol() view returns(string)',
 'function decimals() view returns(uint8)',
 'function totalSupply() view returns(uint256)',
]);
type Row={check:string;state:'ok'|'unavailable';detail:string;data?:unknown};
export type StatusReport={checkedAt:string;complete:boolean;rows:Row[]};
const hourUtc=(hour:number)=>new Date(hour*3600000).toISOString();

/** Public reads only. No environment file, local database, wallet or signing client is loaded. */
export async function collectStatus(fetcher:typeof fetch=fetch,now=()=>new Date()):Promise<StatusReport>{
 const rows:Row[]=[];
 async function check(check:string,read:()=>Promise<{detail:string;data?:unknown}>){
  try{const result=await read();rows.push({check,state:'ok',...result});return result.data;}
  catch{rows.push({check,state:'unavailable',detail:'Read failed or response invalid. No status inferred.'});return undefined;}
 }
 async function json(url:string,body?:unknown){
  const r=await fetcher(url,{signal:AbortSignal.timeout(10000),...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error('HTTP '+r.status);return r.json();
 }
 const configSchema=z.object({chainId:z.literal(CONTRACT_CHAIN_ID),signerMode:z.enum(['phala','local']),liveEnabled:z.boolean(),aiConfigured:z.boolean(),measurement:measurement.nullable(),roots:address.nullable()});
 let publicConfig:z.infer<typeof configSchema>|undefined;
 await Promise.all([
  check('Public API',async()=>{
   z.object({ok:z.literal(true),chainId:z.literal(CONTRACT_CHAIN_ID)}).parse(await json(PUBLIC_ORIGIN+'/api/health'));
   return {detail:'Health route responded on chain 99901.'};
  }),
  check('Published configuration',async()=>{
   publicConfig=configSchema.parse(await json(PUBLIC_ORIGIN+'/api/config'));
   return {detail:`Signer mode: ${publicConfig.signerMode}; live flag: ${publicConfig.liveEnabled}; AI configured: ${publicConfig.aiConfigured}. Flags do not prove a completed trade or hardware attestation.`,data:publicConfig};
  }),
  check('Public records',async()=>{
   const {records}=z.object({records:z.array(z.object({slips:count,matched:count,unmatched:count,pending:count,venue:count})).max(100)}).parse(await json(PUBLIC_ORIGIN+'/api/records'));
   const fills=records.reduce((sum,r)=>sum+r.matched+r.unmatched+r.pending+r.venue,0),slips=records.reduce((sum,r)=>sum+r.slips,0);
   return {detail:`${records.length} records, ${slips} slips, ${fills} fills in the public list (limit 100). An empty list is not a full venue history.`,data:{records:records.length,slips,fills,limit:100}};
  }),
  check('Public crew registry',async()=>{
   let offset=0,total=0;const seen=new Set<string>();
   for(let page=0;page<100;page++){
    const data=z.object({crews:z.array(z.object({id:z.string(),account:address})).max(100),nextOffset:count.nullable()}).parse(await json(PUBLIC_ORIGIN+'/api/crew-registry?offset='+offset));
    for(const crew of data.crews){if(seen.has(crew.id))throw Error('Duplicate crew');seen.add(crew.id);}
    total+=data.crews.length;
    if(data.nextOffset===null)return {detail:`${total} public crews across all pages read.`,data:{crews:total}};
    if(data.nextOffset!==offset+100||data.crews.length!==100)throw Error('Invalid pagination');offset=data.nextOffset;
   }
   throw Error('Registry exceeds bounded read');
  }),
  check('Hyperliquid',async()=>{
   const meta=z.object({universe:z.array(z.object({name:z.string()})).nonempty()}).parse(await json('https://api.hyperliquid.xyz/info',{type:'meta'}));
   return {detail:`Mainnet market data responded: ${meta.universe.length} perps. This does not verify crew trades.`,data:{markets:meta.universe.length}};
  }),
 ]);
 await check('Elysium roots and registry',async()=>{
  const chain=await readArchiveChain(contractRpc,ROOT_CONTRACT);
  const rpc=createPublicClient({transport:http(contractRpc,{timeout:5000,retryCount:0})});
  const blockNumber=chain.blockNumber;
  const [auditor,registry,owner,crews]=await Promise.all([
   rpc.readContract({address:ROOT_CONTRACT,abi,functionName:'auditor',blockNumber}),
   rpc.readContract({address:ROOT_CONTRACT,abi,functionName:'registry',blockNumber}),
   rpc.readContract({address:ROOT_CONTRACT,abi,functionName:'owner',blockNumber}),
   rpc.readContract({address:ROOT_CONTRACT,abi,functionName:'crewCount',blockNumber}),
  ]);
  const delay=await rpc.readContract({address:owner,abi,functionName:'getMinDelay',blockNumber});
  const latest=chain.lastHour?await chain.slipAt(chain.lastHour):null;
  const first=chain.firstHour!==null?await chain.slipAt(chain.firstHour):null;
  const poster=latest?.[4]??null;
  const bound=poster?await rpc.readContract({address:registry,abi,functionName:'posterMeasurement',args:[poster],blockNumber}):null;
  const measurements=[...new Set([bound,publicConfig?.measurement].filter((v):v is Hex=>Boolean(v)))];
  const states=await Promise.all(measurements.map(async value=>{
   const [active,proposedAt]=await Promise.all([
    rpc.readContract({address:registry,abi,functionName:'active',args:[value],blockNumber}),
    rpc.readContract({address:registry,abi,functionName:'proposedAt',args:[value],blockNumber}),
   ]);return {measurement:value,active,activationAt:String(proposedAt)};
  }));
  const posterState=poster?{
   address:poster,measurement:bound,
   approved:await rpc.readContract({address:registry,abi,functionName:'approved',args:[poster],blockNumber}),
   quoteHash:await rpc.readContract({address:registry,abi,functionName:'posterQuote',args:[poster],blockNumber}),
  }:null;
  let emptyHours=0,sampledHours=0;
  if(chain.firstHour!==null)for(let hour=Math.max(chain.firstHour,chain.lastHour-23);hour<=chain.lastHour;hour++){
   if((await chain.slipAt(hour))[2]===0)emptyHours++;sampledHours++;
  }
  return {
   detail:`Latest: ${chain.lastHour?hourUtc(chain.lastHour):'none'}; first: ${chain.firstHour!==null?hourUtc(chain.firstHour):'none'}; ${emptyHours}/${sampledHours} sampled hours empty; Auditor ${auditor===zeroAddress?'unset':auditor}; ${crews} registered crews; ${states.filter(s=>s.active).length}/${states.length} checked measurements active.`,
   data:{chainId:CONTRACT_CHAIN_ID,blockNumber:String(blockNumber),rootContract:ROOT_CONTRACT,registry,owner,timelockDelaySeconds:String(delay),auditor,crews:String(crews),firstHour:chain.firstHour,firstPostedAt:first?new Date(Number(first[3])*1000).toISOString():null,lastHour:chain.lastHour||null,latestCount:latest?.[2]??null,emptyHours,sampledHours,poster:posterState,measurements:states,publishedRootMatches:publicConfig?publicConfig.roots?.toLowerCase()===ROOT_CONTRACT:null},
  };
 });
 await check('$HIVE contract',async()=>{
  const rpc=createPublicClient({transport:http(contractRpc,{timeout:5000,retryCount:0})});
  if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Wrong chain');
  const blockNumber=await rpc.getBlockNumber();
  const [symbol,decimals,supply]=await Promise.all([
   rpc.readContract({address:HIVE_CONTRACT,abi,functionName:'symbol',blockNumber}),
   rpc.readContract({address:HIVE_CONTRACT,abi,functionName:'decimals',blockNumber}),
   rpc.readContract({address:HIVE_CONTRACT,abi,functionName:'totalSupply',blockNumber}),
  ]);
  return {detail:`${symbol}; ${decimals} decimals; raw supply ${supply}.`,data:{address:HIVE_CONTRACT,blockNumber:String(blockNumber),symbol,decimals,rawSupply:String(supply)}};
 });
 return {checkedAt:now().toISOString(),complete:rows.every(row=>row.state==='ok'),rows};
}

export function formatStatus(report:StatusReport){
 return [`HyperHive public status — ${report.checkedAt}`,'Check | Read | Observation','--- | --- | ---',...report.rows.map(row=>`${row.check} | ${row.state} | ${row.detail}`),'Read success is not a launch approval or a security review.'].join('\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.slice(2).some(arg=>arg!=='--json')){console.error('Usage: npm run status -- [--json]');process.exitCode=1;}
 else{const report=await collectStatus();console.log(process.argv.includes('--json')?JSON.stringify(report,null,2):formatStatus(report));if(!report.complete)process.exitCode=1;}
}
