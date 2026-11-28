import {getCollateralAndVerify} from '@phala/dcap-qvl';
import {bytesToHex,type Hex} from 'viem';
import {hash} from './domain.js';
export interface Identity {agent:Hex;signer:Hex;measurement:Hex;quote:{quote:string;reportData:Hex;policyHash:Hex;measurement:Hex;composeHash?:string}}
/** Validate TDX collateral status and bind the quote to the expected measurement and keys. */
export async function verifyAttestation(identity:Identity,expectedMeasurement:Hex){
  const result=await getCollateralAndVerify(Buffer.from(identity.quote.quote.replace(/^0x/,''),'hex'));
  if(result.status!=='UpToDate')throw Error(`Hardware TCB is not UpToDate: ${result.status}`);
  const td=result.report.asTd10()??result.report.asTd15()?.base??result.report.asTd15Ex()?.base.base;
  if(!td)throw Error('Expected an Intel TDX quote');
  const bound=hash({agent:identity.agent.toLowerCase(),signer:identity.signer.toLowerCase(),policyHash:identity.quote.policyHash,measurement:identity.measurement});
  if(bytesToHex(td.reportData)!==`${bound}${'0'.repeat(64)}`||bound!==identity.quote.reportData)throw Error('Quote does not bind these keys and policy');
  if(identity.measurement!==expectedMeasurement)throw Error('Measurement is not the independently approved deployment');
  if(!identity.quote.composeHash)throw Error('Compose measurement missing');
  const value=(b:Uint8Array)=>bytesToHex(b).slice(2);
  const measurement=hash({mrtd:value(td.mrTd),rtmr0:value(td.rtMr0),rtmr1:value(td.rtMr1),rtmr2:value(td.rtMr2),rtmr3:value(td.rtMr3),composeHash:identity.quote.composeHash});
  if(measurement!==expectedMeasurement)throw Error('Hardware measurements differ from the approved code');
  return {status:result.status,measurement,signer:identity.signer,agent:identity.agent};
}

/** The service identity is separate from a crew's policy-bound identity. */
export interface SignerIdentity {
  version:1;
  quote:string;
  eventLog:import('@phala/dstack-sdk').EventLog[];
  reportData:Hex;
  composeHash:string;
  measurement:Hex;
  slipSigner:Hex;
  imageDigest:string|null;
  keyProviderInfo:string;
  issuedAt:number;
}

import {createHash} from 'node:crypto';
import {createPublicClient,http,parseAbi} from 'viem';
import type {DstackClient,EventLog} from '@phala/dstack-sdk';
import {event,type Sql} from './db.js';
import {CONTRACT_CHAIN_ID} from './chain.js';

export const SIGNER_IDENTITY_MAX_AGE=2*3600000;
const runtimeEventType=0x08000001;
function unhex(value:string,bytes?:number){
  const hex=value.replace(/^0x/,'');
  if(!/^(?:[0-9a-fA-F]{2})*$/.test(hex)||(bytes!==undefined&&hex.length!==bytes*2))throw Error('Invalid hexadecimal evidence');
  return Buffer.from(hex,'hex');
}
export function signerReportData(identity:Omit<SignerIdentity,'quote'|'eventLog'|'reportData'>):Hex {
  return hash({purpose:'hyperhive/signer-identity/v1',version:identity.version,slipSigner:identity.slipSigner.toLowerCase(),measurement:identity.measurement,composeHash:identity.composeHash,imageDigest:identity.imageDigest,keyProviderInfo:identity.keyProviderInfo,issuedAt:identity.issuedAt});
}

/** dstack runtime events hash their payload; never trust an unauthenticated digest field. */
export function replayEventLog(events:EventLog[]){
  if(!Array.isArray(events)||!events.length)throw Error('TDX event log missing');
  const registers:Buffer[]=Array.from({length:4},()=>Buffer.alloc(48));
  for(const entry of events){
    if(!Number.isInteger(entry.imr)||entry.imr<0||entry.imr>3)throw Error('Invalid RTMR index');
    let digest:Buffer;
    if(entry.event_type===runtimeEventType){
      if(entry.imr!==3||typeof entry.event!=='string')throw Error('Invalid dstack runtime event');
      const kind=Buffer.alloc(4);kind.writeUInt32LE(entry.event_type);
      digest=createHash('sha384').update(Buffer.concat([kind,Buffer.from(':'+entry.event+':'),unhex(entry.event_payload)])).digest();
      if(entry.digest&& !digest.equals(unhex(entry.digest,48)))throw Error('Runtime event digest differs from its payload');
    }else digest=unhex(entry.digest,48);
    registers[entry.imr]=createHash('sha384').update(registers[entry.imr]).update(digest).digest();
  }
  return registers.map(value=>value.toString('hex'));
}

/** Verify collateral, the signed metadata, all RTMRs and the measured compose event. */
export async function verifySignerAttestation(identity:SignerIdentity,now=Date.now()){
  if(identity.version!==1||!/^0x[\da-fA-F]{40}$/.test(identity.slipSigner)||!/^0x[\da-fA-F]{64}$/.test(identity.measurement))throw Error('Invalid signer identity');
  if(!Number.isSafeInteger(identity.issuedAt)||identity.issuedAt>now+60000||now-identity.issuedAt>SIGNER_IDENTITY_MAX_AGE)throw Error('Signer identity is stale or from the future');
  const result=await getCollateralAndVerify(unhex(identity.quote));
  if(result.status!=='UpToDate')throw Error(`Hardware TCB is not UpToDate: ${result.status}`);
  const td=result.report.asTd10()??result.report.asTd15()?.base??result.report.asTd15Ex()?.base.base;
  if(!td)throw Error('Expected an Intel TDX quote');
  const bound=signerReportData(identity);
  if(bound!==identity.reportData||bytesToHex(td.reportData)!==`${bound}${'0'.repeat(64)}`)throw Error('Quote does not bind the published signer identity');
  const value=(b:Uint8Array)=>bytesToHex(b).slice(2);
  const actual=[td.rtMr0,td.rtMr1,td.rtMr2,td.rtMr3].map(value);
  const replayed=replayEventLog(identity.eventLog);
  if(replayed.some((r,i)=>r!==actual[i]))throw Error('Event log does not replay to the quoted RTMRs');
  const composeEvents=identity.eventLog.filter(e=>e.imr===3&&e.event_type===runtimeEventType&&e.event==='compose-hash');
  if(composeEvents.length!==1||!unhex(composeEvents[0].event_payload,32).equals(unhex(identity.composeHash,32)))throw Error('Compose hash is not bound by the event log');
  const measurement=hash({mrtd:value(td.mrTd),rtmr0:actual[0],rtmr1:actual[1],rtmr2:actual[2],rtmr3:actual[3],composeHash:identity.composeHash});
  if(measurement!==identity.measurement)throw Error('Hardware measurements differ from the published measurement');
  return {status:result.status,measurement,slipSigner:identity.slipSigner};
}

const registryAbi=parseAbi(['function registry() view returns(address)','function active(bytes32) view returns(bool)','function approved(address) view returns(bool)','function posterMeasurement(address) view returns(bytes32)']);
/** Read the registry reached through SlipRoot on the configured chain and block. */
export async function checkActiveMeasurement(rpcUrl:string,root:Hex,measurement:Hex,poster?:Hex){
  const rpc=createPublicClient({transport:http(rpcUrl,{timeout:15000,retryCount:0})});
  if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Expected Elysium mainnet');
  const blockNumber=await rpc.getBlockNumber();
  const registry=await rpc.readContract({address:root,abi:registryAbi,functionName:'registry',blockNumber});
  if(!await rpc.readContract({address:registry,abi:registryAbi,functionName:'active',args:[measurement],blockNumber}))throw Error('Measurement is not active');
  if(poster){
    const [approved,bound]=await Promise.all([
      rpc.readContract({address:registry,abi:registryAbi,functionName:'approved',args:[poster],blockNumber}),
      rpc.readContract({address:registry,abi:registryAbi,functionName:'posterMeasurement',args:[poster],blockNumber}),
    ]);
    if(!approved||bound.toLowerCase()!==measurement.toLowerCase())throw Error('Poster is not active for this measurement');
  }
  return {registry,blockNumber:String(blockNumber)};
}

/** A timeout or publication failure is an observation failure, never a trading stop. */
export async function publishSignerIdentity(db:Sql,dstack:Pick<DstackClient,'info'|'getQuote'>,slipSigner:Hex,measurement:Hex){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const identity=await Promise.race([(async()=>{
      const details=await dstack.info(),t=details.tcb_info;
      const current=hash({mrtd:t.mrtd,rtmr0:t.rtmr0,rtmr1:t.rtmr1,rtmr2:t.rtmr2,rtmr3:t.rtmr3,composeHash:details.compose_hash});
      if(current!==measurement)throw Error('CVM measurement changed');
      // JSON is a YAML subset. The release renderer uses it to avoid parser ambiguity.
      let imageDigest:string|null=null;
      try{const manifest=JSON.parse(t.app_compose),compose=JSON.parse(manifest.docker_compose_file);const image=compose.services.signer.image;if(typeof image==='string'&&/^\S+@sha256:[a-f0-9]{64}$/.test(image))imageDigest=image;}catch{}
      const fields={version:1 as const,slipSigner:slipSigner.toLowerCase() as Hex,measurement,composeHash:details.compose_hash,imageDigest,keyProviderInfo:details.key_provider_info,issuedAt:Date.now()};
      const reportData=signerReportData(fields),quote=await dstack.getQuote(Buffer.from(reportData.slice(2),'hex'));
      return {...fields,reportData,quote:quote.quote,eventLog:JSON.parse(quote.event_log)} satisfies SignerIdentity;
    })(),new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(Error('Identity quote timed out')),30000);})]);
    await db.query('INSERT INTO signer_identities(signer,body,issued_at) VALUES($1,$2,$3) ON CONFLICT(signer) DO UPDATE SET body=excluded.body,issued_at=excluded.issued_at',[identity.slipSigner,JSON.stringify(identity),identity.issuedAt]);
  }catch{
    // Do not put upstream responses or connection strings into the public event log.
    console.error('identity_error: signer identity refresh failed');
    await event(db,null,'identity_error','Signer identity refresh failed; the previous evidence may be stale.').catch(()=>{});
  }finally{clearTimeout(timer);}
}
