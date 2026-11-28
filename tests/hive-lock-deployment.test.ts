import {it,expect,vi} from 'vitest';
import {getContractAddress} from 'viem';
import {readFile} from 'node:fs/promises';
import {reviewedDeployment,HiveLockDeploymentInput} from '../packages/core/deployment.js';
import {verifyDeployment} from '../packages/core/deployment-verification.js';
const state=vi.hoisted(()=>({step:null as any,code:'0x',token:'0x'+'11'.repeat(20)}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>({getChainId:async()=>99901,getTransactionReceipt:async()=>({status:'success',contractAddress:state.step.expectedAddress,blockNumber:1n}),getTransaction:async()=>({to:null,chainId:99901,from:state.step.from,nonce:state.step.nonce,input:state.step.data,value:0n}),getCode:async()=>state.code,readContract:async({functionName}:any)=>functionName==='token'?state.token:functionName==='RAMP'?14n*86400n:7n*86400n})}));
it('builds and verifies a single independent lock deployment without changing legacy nonce order',async()=>{
 const deployer=('0x'+'22'.repeat(20)) as `0x${string}`,input={phase:'hive-lock',deployer,token:state.token};
 const plan=await reviewedDeployment(input,9);expect(plan.transactions).toHaveLength(1);state.step=plan.transactions[0];
 expect(state.step).toMatchObject({name:'HiveLock',nonce:9,chainId:99901,expectedAddress:getContractAddress({from:deployer,nonce:9n})});
 const artifact=JSON.parse(await readFile('contracts/out/HiveLock.json','utf8'));state.code='0x'+artifact.evm.deployedBytecode.object;
 const saved={...plan,receipts:[{tx:'0x'+'aa'.repeat(32)}]};
 expect(await verifyDeployment(saved)).toMatchObject({phase:'hive-lock',deploymentVerified:true});
 state.token=deployer;await expect(verifyDeployment(saved)).rejects.toThrow('HiveLock token');state.token=input.token;
 state.code='0x00';await expect(verifyDeployment(saved)).rejects.toThrow('deployed code differs');
 expect(HiveLockDeploymentInput.safeParse({...input,token:'0x'+'00'.repeat(20)}).success).toBe(false);
});
