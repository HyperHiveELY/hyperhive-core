import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createPublicClient,createWalletClient,http,type Hex} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {CONTRACT_CHAIN_ID,contractChain,contractRpc} from '../packages/core/chain.js';
import {config} from '../packages/core/config.js';

/** Deploy HiveLock for the live $HIVE token. HiveLock has no owner, so the deployer keeps no power afterwards. */
export async function deployHiveLock(env:NodeJS.ProcessEnv=process.env){
  const deployerKey=env.DEPLOYER_KEY;
  if(!deployerKey||!/^0x[0-9a-fA-F]{64}$/.test(deployerKey))throw Error('Set DEPLOYER_KEY to a funded Elysium wallet key in the environment');
  const token=(env.TOKEN_CA||config.TOKEN_CA||'') as Hex;
  if(!/^0x[0-9a-fA-F]{40}$/.test(token))throw Error('Set TOKEN_CA to the $HIVE contract address');
  const rpc=createPublicClient({chain:contractChain,transport:http(contractRpc)});
  if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Wrong chain: expected Elysium 99901');
  if(((await rpc.getCode({address:token}))??'0x')==='0x')throw Error('No contract at TOKEN_CA');
  const artifact=JSON.parse(await readFile(new URL('../contracts/out/HiveLock.json',import.meta.url),'utf8'));
  const account=privateKeyToAccount(deployerKey as Hex);
  const wallet=createWalletClient({account,chain:contractChain,transport:http(contractRpc)});
  const hash=await wallet.deployContract({abi:artifact.abi,bytecode:`0x${artifact.evm.bytecode.object}`,args:[token]});
  const receipt=await rpc.waitForTransactionReceipt({hash});
  if(receipt.status!=='success'||!receipt.contractAddress)throw Error('HiveLock deployment failed: '+hash);
  const deployed=receipt.contractAddress;
  const code=(await rpc.getCode({address:deployed}))??'0x';
  if(!artifact.evm.deployedBytecode?.object||code.length<4)throw Error('HiveLock has no code after deployment');
  const bound=await rpc.readContract({address:deployed,abi:artifact.abi,functionName:'token'}) as Hex;
  if(bound.toLowerCase()!==token.toLowerCase())throw Error('HiveLock is bound to the wrong token');
  return {address:deployed,transaction:hash,block:String(receipt.blockNumber),deployer:account.address};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  deployHiveLock().then(r=>{
    console.log(`HiveLock deployed at ${r.address} (transaction ${r.transaction}, block ${r.block}).`);
    console.log(`Set on Railway (hyperhive-api and hyperhive-worker): HIVE_LOCK_ADDRESS=${r.address}`);
  }).catch(e=>{console.error(e instanceof Error?e.message:'HiveLock deployment failed');process.exitCode=1;});
}
