import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {InfoClient,HttpTransport} from '@nktkas/hyperliquid';
import {createPublicClient,http,parseAbi,verifyMessage,type Hex} from 'viem';
import {CONTRACT_CHAIN_ID,contractRpc} from '../packages/core/chain.js';
import {rootsAbi,auditorAbi} from '../packages/core/contract-abis.js';
import {ackMessage,verifyChain,verifySlip,merkleRoot,type SignedSlip} from '../packages/core/proof.js';
import {merkleProof,verifyMerkleProof} from '../packages/core/merkle-proof.js';
import {matchesFill,type PublicFill} from '../packages/core/matching.js';
import {ZERO} from '../packages/core/domain.js';

export const DEFAULT_ROOT='0x705d93541aaf4719d792540ebb92aaf75c4d7275' as const;
const address=/^0x[0-9a-fA-F]{40}$/;
const registryReadAbi=parseAbi(['function posterMeasurement(address) view returns(bytes32)','function posterQuote(address) view returns(bytes32)','function active(bytes32) view returns(bool)']);
const membershipAbi=parseAbi(['function verifySlip(uint64,bytes32,bytes32[]) view returns(bool)']);
type Ack={response:unknown;signature:Hex};
type OrderEvidence={status:string;order?:{status:string;order:{oid:number;cloid:Hex|null;timestamp:number;coin:string;side:string}}};
export interface TrailEvidence {
  v:1;network:'mainnet'|'testnet';fetchedAt:string;rootContract:Hex;
  record?:{crewId:string;account:Hex;createdAt:number};slips?:SignedSlip[];
  fills?:PublicFill[];order?:OrderEvidence;
  archive?:{hour:number;slips:SignedSlip[];root:{hour:string|number;root:Hex;count:number}|null};
  chain?:{chainId:number;blockNumber:string;blockHash:Hex;hour:number;root:Hex;previous:Hex;count:number;postedAt:string;poster:Hex;membership:boolean;registry:Hex;measurement:Hex;quoteHash:Hex;active:boolean;auditor:Hex;matchRoot:Hex;round?:{hour:string;finalized:boolean;total:string;revealEnd:string};auditorRoots?:Hex};
  acquisitionErrors?:Record<string,string>;
}
export type TrailStep={step:string;status:'pass'|'fail'|'not yet wired';detail:string};
function need(condition:unknown,message:string):asserts condition{if(!condition)throw Error(message);}
/** Select deterministically; a bare number is deliberately rejected as ambiguous. */
export function selectFill(fills:PublicFill[],selector:string):PublicFill{
  need(Array.isArray(fills)&&fills.length,'No public fills found');
  const sorted=[...fills].sort((a,b)=>b.time-a.time||String(b.tid).localeCompare(String(a.tid)));
  if(selector==='latest')return sorted[0];
  const match=/^(oid|tid):(\d+)$/.exec(selector);need(match,'Use latest, oid:NUMBER or tid:NUMBER');
  const fill=sorted.find(f=>String(match[1]==='oid'?f.oid:f.tid)===match[2]);need(fill,'Requested fill was not found');return fill;
}
/** Extract order IDs from a direct acknowledgement, orderStatus or modify response. */
export function acknowledgementOids(value:unknown):number[]{
  if(!value||typeof value!=='object')return [];
  const v=value as Record<string,any>;
  const direct=v.filled?.oid??v.resting?.oid??v.oid??(v.status==='order'?v.order?.order?.oid:undefined);
  const statuses=v.response?.data?.statuses;
  return [...(Number.isSafeInteger(direct)?[direct]:[]),...(Array.isArray(statuses)?statuses.flatMap(acknowledgementOids):[])];
}
/** Evaluate each link independently so missing evidence is visible in the report. */
export async function verifyTrail(e:TrailEvidence,selector='latest',source:'live'|'bundle'='bundle'){
  const steps:TrailStep[]=[];let fill:PublicFill|undefined,slip:SignedSlip|undefined,proof:Hex[]|undefined;
  const check=async(step:string,fn:()=>string|Promise<string>)=>{try{steps.push({step,status:'pass',detail:await fn()});}catch(error){steps.push({step,status:'fail',detail:(error as Error).message});}};
  await check('public-fill',()=>{
    need(e.v===1&&['mainnet','testnet'].includes(e.network),'Invalid evidence version or network');
    need(e.record&&address.test(e.record.account),'Crew account metadata missing');
    fill=selectFill(e.fills??[],selector);
    need(Number.isSafeInteger(fill.oid)&&Number.isFinite(fill.time)&&Number(fill.sz)>0&&Number(fill.px)>0,'Invalid fill');
    return `${e.network}: oid ${fill.oid}, tid ${fill.tid}, account ${e.record.account}; ${source==='live'?'read from Hyperliquid':'saved response only'}`;
  });
  await check('order-cloid',()=>{
    need(fill&&e.order?.status==='order'&&e.order.order,'Order status missing');
    const order=e.order.order.order;
    need(order.oid===fill.oid&&order.coin===fill.coin&&order.side===fill.side,'Order does not match the fill');
    need(order.cloid&&/^0x[0-9a-f]{32}$/.test(order.cloid),'Order has no valid client ID');return order.cloid;
  });
  await check('signed-slip',async()=>{
    const cloid=e.order?.order?.order.cloid;need(cloid,'Client ID missing');
    const found=e.slips?.filter(s=>s.cloid===cloid);need(found?.length===1,'Expected exactly one slip for the client ID');slip=found[0];
    need(e.record&&slip.body.crewId===e.record.crewId&&slip.body.account?.toLowerCase()===e.record.account.toLowerCase(),'Slip account or crew binding differs');
    need(slip.body.chainId===CONTRACT_CHAIN_ID&&slip.body.rootContract?.toLowerCase()===e.rootContract.toLowerCase(),'Slip chain or contract differs');
    need(await verifySlip(slip),'Slip signature or digest is invalid');return slip.digest;
  });
  await check('previous-slip-chain',async()=>{
    need(slip&&e.slips?.length&&e.record,'Signed journal missing');
    need(e.slips.every(s=>s.body.crewId===e.record!.crewId&&s.body.account?.toLowerCase()===e.record!.account.toLowerCase()),'Journal has a different crew or account');
    need(await verifyChain(e.slips),'Sequence, predecessor or signature check failed');return `${e.slips.length} signatures and links checked from sequence 1`;
  });
  await check('signed-acknowledgement',async()=>{
    need(slip&&fill,'Slip or fill missing');const ack=slip.ack as Ack|undefined;
    need(ack?.signature,'Signed acknowledgement missing');
    need(await verifyMessage({address:slip.signer,message:ackMessage(slip.digest,ack.response),signature:ack.signature}),'Acknowledgement signature is invalid');
    need(acknowledgementOids(ack.response).includes(fill.oid),'Acknowledgement does not identify the filled order');
    const order=e.order?.order?.order;need(order&&order.timestamp>=slip.body.createdAt-1000&&order.timestamp<=slip.body.expiresAt,'Order timestamp is outside the signed submission window');
    let size=0;const parts=e.fills!.filter(f=>f.oid===fill!.oid).sort((a,b)=>a.time-b.time);
    for(const part of parts){need(matchesFill(slip,part,size),'Fill price, side, market, time or cumulative size differs from the intent');size+=Number(part.sz);}
    return `Signer acknowledged oid ${fill.oid}; ${parts.length} fill parts match the intent`;
  });
  await check('hourly-archive',async()=>{
    need(slip&&e.archive?.root,'Completed hourly archive missing');const a=e.archive,hour=Math.floor(slip.body.createdAt/3600000);
    need(a.hour===hour&&Number(a.root!.hour)===hour,'Archive hour differs');
    need(a.slips.filter(s=>s.digest===slip!.digest).length===1,'Archive does not contain exactly one target slip');
    need(new Set(a.slips.map(s=>s.digest)).size===a.slips.length,'Archive has duplicate digests');
    need(a.root!.count===a.slips.length&&a.root!.root===merkleRoot(a.slips.map(s=>s.digest)),'Archive count or root differs');
    for(const s of a.slips)need(Math.floor(s.body.createdAt/3600000)===hour&&s.body.chainId===CONTRACT_CHAIN_ID&&s.body.rootContract?.toLowerCase()===e.rootContract.toLowerCase()&&await verifySlip(s),'Archive contains an invalid slip');
    return `Hour ${hour}, ${a.slips.length} signed slips, root ${a.root!.root}`;
  });
  await check('merkle-inclusion',()=>{
    need(slip&&e.archive?.root,'Slip or hourly root missing');proof=merkleProof(e.archive.slips.map(s=>s.digest),slip.digest);
    need(verifyMerkleProof(slip.digest,proof,e.archive.root.root),'Merkle path does not reach the archive root');return `${proof.length} sibling hashes`;
  });
  await check('on-chain-root',()=>{
    const c=e.chain;need(c&&slip&&proof&&e.archive?.root,'Chain snapshot or inclusion proof missing');
    need(c.chainId===CONTRACT_CHAIN_ID&&c.hour===e.archive.hour&&BigInt(c.postedAt)>0n,'Wrong chain, hour or unposted root');
    need(c.root===e.archive.root.root&&c.count===e.archive.slips.length,'Chain root or count differs');
    need(e.archive.slips.every(s=>s.signer.toLowerCase()===c.poster.toLowerCase()),'Archive signer differs from root poster');
    need(c.membership&&verifyMerkleProof(slip.digest,proof,c.root),'SlipRoot membership failed');
    return `Elysium block ${c.blockNumber}, hash ${c.blockHash}; ${source==='live'?'RPC getters and verifySlip checked':'saved RPC claims; chain authenticity not checked offline'}`;
  });
  if(e.chain&&/^0x0{40}$/.test(e.chain.auditor))steps.push({step:'auditor-hour',status:'not yet wired',detail:'not yet wired: SlipRoot.auditor is unset'});
  else await check('auditor-hour',()=>{
    const c=e.chain;need(c?.round,'Auditor round missing');need(c.auditorRoots?.toLowerCase()===e.rootContract.toLowerCase(),'Auditor points to another SlipRoot');
    need(Number(c.round.hour)===c.hour&&c.round.finalized&&c.matchRoot!==ZERO,'Hour has no finalized match root');return `Auditor ${c.auditor}, match root ${c.matchRoot}; consensus is not a rerun of the audit`;
  });
  await check('poster-measurement',()=>{
    const c=e.chain;need(c&&slip&&address.test(c.registry),'Measurement registry evidence missing');
    need(c.measurement!==ZERO&&c.quoteHash!==ZERO&&c.active&&c.measurement===slip.body.measurement,'Poster measurement is inactive or differs from the slip');
    return `Registry ${c.registry}, measurement ${c.measurement}, quote hash ${c.quoteHash}; state at the sampled block, no hardware quote validation`;
  });
  return {v:1,source,network:e.network,ok:steps.every(s=>s.status==='pass'),independentReads:source==='live',selector,steps,proof,acquisitionErrors:e.acquisitionErrors??{}};
}

async function getJson(origin:string,path:string){
  const base=new URL(origin);need((base.protocol==='https:'||base.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(base.hostname))&&!base.username&&!base.password,'Use HTTPS or a loopback HTTP origin');
  const response=await fetch(new URL(path,base),{signal:AbortSignal.timeout(15000)});need(response.ok,`Public API returned HTTP ${response.status}`);return response.json();
}
export async function collectTrail(options:{origin:string;crew:string;selector:string;root:Hex;rpc:string;network:'mainnet'|'testnet'}):Promise<TrailEvidence>{
  const e:TrailEvidence={v:1,network:options.network,fetchedAt:new Date().toISOString(),rootContract:options.root,acquisitionErrors:{}};
  const collect=async(name:string,fn:()=>Promise<void>)=>{try{await fn();}catch(error){e.acquisitionErrors![name]=(error as Error).message;}};
  let id=options.crew;
  await collect('record',async()=>{
    if(address.test(id)){
      const matches:string[]=[];let offset:number|null=0;
      while(offset!==null){const page=await getJson(options.origin,`/api/crew-registry?offset=${offset}`);need(Array.isArray(page.crews)&&page.crews.length<=100,'Invalid crew registry');for(const c of page.crews)if(c.account?.toLowerCase()===options.crew.toLowerCase())matches.push(c.id);
        need(page.nextOffset===null||Number.isSafeInteger(page.nextOffset)&&page.nextOffset>offset&&page.nextOffset<=1000000,'Invalid registry pagination');offset=page.nextOffset;}
      need(matches.length===1,'Account must identify exactly one public crew');id=matches[0];
    }
    need(/^[0-9a-f-]{36}$/i.test(id),'Use a crew UUID or account address');e.record=await getJson(options.origin,`/api/records/${encodeURIComponent(id)}`);
    const journal=await getJson(options.origin,`/api/records/${encodeURIComponent(id)}/slips`);e.slips=journal.slips;
  });
  const info=new InfoClient({transport:new HttpTransport({isTestnet:options.network==='testnet',timeout:15000})});
  let selected:PublicFill|undefined;
  await collect('fill',async()=>{
    need(e.record&&address.test(e.record.account),'No crew account');let cursor=e.record.createdAt;need(Number.isFinite(cursor)&&cursor>0,'Invalid crew start time');
    const fills:PublicFill[]=[];
    for(let page=0;page<10;page++){
      const rows=await info.userFillsByTime({user:e.record.account,startTime:cursor,aggregateByTime:false});fills.push(...rows);
      if(rows.length<2000)break;const last=Math.max(...rows.map(r=>r.time));need(last>cursor&&page<9,'Fill history cannot be fully paged');cursor=last;
    }
    e.fills=[...new Map(fills.map(f=>[String(f.tid),f])).values()];need(e.fills.length<10000,'Venue retention limit reached; use retained evidence');selected=selectFill(e.fills,options.selector);
    e.order=await info.orderStatus({user:e.record.account,oid:selected.oid});
  });
  let target:SignedSlip|undefined;
  await collect('archive',async()=>{
    target=e.slips?.find(s=>s.cloid===e.order?.order?.order.cloid);need(target,'No slip for selected order');const hour=Math.floor(target.body.createdAt/3600000);
    e.archive=await getJson(options.origin,`/api/archive/hours/${hour}`);
  });
  await collect('chain',async()=>{
    need(target&&e.archive,'No hourly archive');const hour=e.archive.hour;
    const rpc=createPublicClient({transport:http(options.rpc,{timeout:15000,retryCount:1})});need(await rpc.getChainId()===CONTRACT_CHAIN_ID,'Wrong Elysium chain');
    const block=await rpc.getBlock();need(block.number!==null&&block.hash,'Latest block unavailable');const blockNumber=block.number;
    const root=await rpc.readContract({address:options.root,abi:rootsAbi,functionName:'slips',args:[BigInt(hour)],blockNumber});
    const registry=await rpc.readContract({address:options.root,abi:rootsAbi,functionName:'registry',blockNumber});
    const auditor=await rpc.readContract({address:options.root,abi:rootsAbi,functionName:'auditor',blockNumber});
    const proof=merkleProof(e.archive.slips.map(s=>s.digest),target.digest);
    e.chain={chainId:CONTRACT_CHAIN_ID,blockNumber:String(blockNumber),blockHash:block.hash,hour,root:root[0],previous:root[1],count:root[2],postedAt:String(root[3]),poster:root[4],registry,auditor,
      membership:await rpc.readContract({address:options.root,abi:membershipAbi,functionName:'verifySlip',args:[BigInt(hour),target.digest,proof],blockNumber}),
      measurement:await rpc.readContract({address:registry,abi:registryReadAbi,functionName:'posterMeasurement',args:[root[4]],blockNumber}),
      quoteHash:await rpc.readContract({address:registry,abi:registryReadAbi,functionName:'posterQuote',args:[root[4]],blockNumber}),active:false,
      matchRoot:await rpc.readContract({address:options.root,abi:rootsAbi,functionName:'matches',args:[BigInt(hour)],blockNumber})};
    e.chain.active=await rpc.readContract({address:registry,abi:registryReadAbi,functionName:'active',args:[e.chain.measurement],blockNumber});
    if(!/^0x0{40}$/.test(auditor))await collect('auditor',async()=>{
      e.chain!.auditorRoots=await rpc.readContract({address:auditor,abi:auditorAbi,functionName:'roots',blockNumber});
      const round=await rpc.readContract({address:auditor,abi:auditorAbi,functionName:'rounds',args:[BigInt(hour)],blockNumber});e.chain!.round={hour:String(round[0]),revealEnd:String(round[2]),total:String(round[3]),finalized:round[4]};
    });
  });return e;
}
async function main(){
  const {values,positionals}=parseArgs({allowPositionals:true,options:{crew:{type:'string'},account:{type:'string'},fill:{type:'string'},origin:{type:'string'},rpc:{type:'string'},root:{type:'string'},network:{type:'string'},bundle:{type:'string'},'save-bundle':{type:'string'},json:{type:'boolean'}}});
  const selector=values.fill??positionals[1]??'latest';const network=values.network??process.env.HYPERLIQUID_NETWORK??'mainnet';need(network==='mainnet'||network==='testnet','Unknown Hyperliquid network');
  const root=values.root??process.env.ROOT_CONTRACT??DEFAULT_ROOT;need(address.test(root),'Invalid SlipRoot address');
  const crew=values.crew??values.account??positionals[0];need(values.bundle||crew,'Usage: npm run verify:trail -- --crew UUID --fill latest --origin https://HOST [--json] [--save-bundle DIR], or --bundle DIR');
  const evidence:TrailEvidence=values.bundle?JSON.parse(await readFile(join(resolve(values.bundle),'evidence.json'),'utf8')):await collectTrail({origin:values.origin??process.env.PUBLIC_ORIGIN??'http://localhost:5188',crew:crew!,selector,root:root as Hex,rpc:values.rpc??process.env.ELYSIUM_RPC??contractRpc,network});
  if(values.bundle){if(crew)need(evidence.record?.crewId===crew||evidence.record?.account.toLowerCase()===crew.toLowerCase(),'Bundle crew differs');if(values.root)need(evidence.rootContract.toLowerCase()===root.toLowerCase(),'Bundle root differs');if(values.network)need(evidence.network===network,'Bundle network differs');}
  const report=await verifyTrail(evidence,selector,values.bundle?'bundle':'live');
  if(values['save-bundle']){const dir=resolve(values['save-bundle']);await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});}
  if(values.json)console.log(JSON.stringify(report,null,2));else{console.log(`${report.source} evidence; ${report.network}`);for(const s of report.steps)console.log(`${s.status.toUpperCase()} ${s.step}: ${s.detail}`);}
  if(!report.ok)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(JSON.stringify({ok:false,error:(error as Error).message}));process.exitCode=1;});
