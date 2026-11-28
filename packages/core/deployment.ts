import {CONTRACT_CHAIN_ID,ELYSIUM_USDC} from './chain.js';
import {readFile} from 'node:fs/promises';
import {createPublicClient,http,parseUnits,encodeDeployData,encodeFunctionData,getContractAddress,toHex,type Hex} from 'viem';
import {z} from 'zod';
import {Address,hash} from './domain.js';
import {config} from './config.js';
import {tokenAbi,rootsAbi} from './contract-abis.js';
const nonzero=Address.refine(s=>!/^0x0{40}$/.test(s),'Use a nonzero address');
const Amount=z.string().regex(/^\d+(\.\d{1,18})?$/).refine(s=>parseUnits(s,18)>0n);
export const DeploymentInput=z.strictObject({deployer:nonzero,governanceProposer:nonzero,guardian:nonzero,treasury:nonzero,workers:nonzero,tokenRecipient:nonzero,usdc:nonzero.refine(v=>v===ELYSIUM_USDC,'Use canonical USDC on Elysium'),hiveSupply:Amount,minimumAuditorStake:Amount}).refine(i=>parseUnits(i.minimumAuditorStake,18)*2n<=parseUnits(i.hiveSupply,18),'Supply must cover at least two minimum auditor bonds');
export const deploymentNames=['Governance','HIVE','MeasurementRegistry','SlipRoot','AuditorStake','BuyBurn','FeeSplitter'] as const;
export const CoreDeploymentInput = z.strictObject({
 phase: z.literal('core'), deployer: nonzero, governanceProposer: nonzero, guardian: nonzero,
 usdc: z.literal(ELYSIUM_USDC),
});
export const HiveLockDeploymentInput=z.strictObject({phase:z.literal('hive-lock'),deployer:nonzero,token:nonzero});
export const SavedDeploymentInput = z.union([CoreDeploymentInput,HiveLockDeploymentInput, DeploymentInput]);

/** Build only the core infrastructure for launch, preserving legacy plan nonce ordering. */
export async function reviewedDeployment(input: unknown, nonce: number) {
 const values = SavedDeploymentInput.parse(input);
 if (!('phase' in values)) return buildDeployment(values, nonce);
 if (!Number.isSafeInteger(nonce) || nonce < 0) throw Error('Invalid deployment nonce');
 if(values.phase==='hive-lock'){
  const address=getContractAddress({from:values.deployer,nonce:BigInt(nonce)});
  return {version:3,phase:'hive-lock' as const,chainId:CONTRACT_CHAIN_ID,createdAt:Date.now(),input:values,
   addresses:{HiveLock:address},transactions:[await encodeStep('HiveLock',[values.token],address,values.deployer,nonce)],governance:null};
 }
 const names = ['Governance', 'MeasurementRegistry', 'SlipRoot'] as const;
 const predicted = (index: number) => getContractAddress({from: values.deployer, nonce: BigInt(nonce + index)});
 const addresses = {Governance: predicted(0), MeasurementRegistry: predicted(1), SlipRoot: predicted(2)};
 const args = {
  Governance: [[values.governanceProposer], ['0x0000000000000000000000000000000000000000']],
  MeasurementRegistry: [values.governanceProposer, values.guardian],
  SlipRoot: [addresses.Governance, addresses.MeasurementRegistry],
 };
 const transactions = await Promise.all(names.map((name, index) =>
  encodeStep(name, args[name], addresses[name], values.deployer, nonce + index)));
 return {version: 2, phase: 'core' as const, chainId: CONTRACT_CHAIN_ID, createdAt: Date.now(),
  input: values, addresses, transactions, governance: null};
}

async function encodeStep(name: typeof deploymentNames[number]|'HiveLock', args: unknown[], expectedAddress: Hex, from: Hex, nonce: number) {
 const artifact = JSON.parse(await readFile(new URL('../../contracts/out/' + name + '.json', import.meta.url), 'utf8'));
 const data = encodeDeployData({abi: artifact.abi, bytecode: `0x${artifact.evm.bytecode.object}`, args});
 return {name, expectedAddress, from, chainId: CONTRACT_CHAIN_ID, nonce, data, value: '0'};
}

/** Encode seven reviewed deployments and the delayed auditor wiring from a starting nonce. */
export async function buildDeployment(input:unknown,nonce:number){
 if(!Number.isSafeInteger(nonce)||nonce<0)throw Error('Invalid deployment nonce');
 const values=DeploymentInput.parse(input),names=deploymentNames;
 const addresses=Object.fromEntries(names.map((name,i)=>[name,getContractAddress({from:values.deployer,nonce:BigInt(nonce+i)})])) as Record<typeof names[number],Hex>;
 const args:Record<typeof names[number],unknown[]>={Governance:[[values.governanceProposer],['0x0000000000000000000000000000000000000000']],HIVE:[values.tokenRecipient,parseUnits(values.hiveSupply,18)],MeasurementRegistry:[values.governanceProposer,values.guardian],SlipRoot:[addresses.Governance,addresses.MeasurementRegistry],AuditorStake:[addresses.HIVE,addresses.SlipRoot,parseUnits(values.minimumAuditorStake,18),values.usdc],BuyBurn:[addresses.Governance,values.usdc,addresses.HIVE],FeeSplitter:[values.usdc,values.workers,values.treasury,addresses.AuditorStake,addresses.BuyBurn]};
 const transactions=await Promise.all(names.map((name,index)=>encodeStep(name,args[name],addresses[name],values.deployer,nonce+index)));
 const governance={target:addresses.SlipRoot,value:'0',data:encodeFunctionData({abi:rootsAbi,functionName:'setAuditor',args:[addresses.AuditorStake]}),predecessor:toHex(0,{size:32}),salt:hash({purpose:'HyperHive/setAuditor',addresses}),delay:0};
 return {version:1,chainId:CONTRACT_CHAIN_ID,createdAt:Date.now(),input:values,addresses,transactions,governance};
}
/** Check the chain and canonical USDC, then quote a plan using the pending deployer nonce. */
export async function prepareDeployment(input:unknown){
 const values=z.union([CoreDeploymentInput,HiveLockDeploymentInput]).parse(input),rpc=createPublicClient({transport:http(config.ELYSIUM_RPC)});if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Deployment requires Elysium mainnet');
 const token=values.phase==='hive-lock'?values.token:values.usdc,decimals=values.phase==='hive-lock'?18:6;
 const code=await rpc.getCode({address:token});
 if(!code||code==='0x'||await rpc.readContract({address:token,abi:tokenAbi,functionName:'decimals'})!==decimals)throw Error('Deployment token must be deployed with the expected decimals');
 const nonce=await rpc.getTransactionCount({address:values.deployer,blockTag:'pending'}),plan=await reviewedDeployment(values,nonce);
 return {...plan,balance:String(await rpc.getBalance({address:values.deployer})),gasPrice:String(await rpc.getGasPrice())};
}
