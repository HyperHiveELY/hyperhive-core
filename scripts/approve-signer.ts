import {pathToFileURL} from 'node:url';
import {createPublicClient,createWalletClient,http,keccak256,parseAbi,type Hex} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {CONTRACT_CHAIN_ID,contractChain,contractRpc} from '../packages/core/chain.js';
import {verifySignerAttestation,type SignerIdentity} from '../packages/core/attestation.js';

const abi=parseAbi(['function registry() view returns(address)','function owner() view returns(address)','function posterMeasurement(address) view returns(bytes32)','function active(bytes32) view returns(bool)','function setPoster(address,bytes32,bytes32)']);

/** Read the running signer's published identity, check its hardware quote, then approve it in one registry call. */
export async function approveSigner(env:NodeJS.ProcessEnv=process.env,fetcher:typeof fetch=fetch){
  const ownerKey=env.OWNER_KEY;
  const dry=env.DRY_RUN==='1';
  if(!dry&&(!ownerKey||!/^0x[0-9a-fA-F]{64}$/.test(ownerKey)))throw Error('Set OWNER_KEY to the registry owner wallet key in the environment');
  const origin=env.API_ORIGIN||'https://hyperhive.tech';
  const response=await fetcher(new URL('/api/signer/identity',origin),{headers:{accept:'application/json'}});
  if(!response.ok)throw Error('The running signer has not published its identity yet. Wait a minute after it starts, then run this again.');
  const identity=await response.json() as SignerIdentity;
  await verifySignerAttestation(identity);
  if(env.EXPECTED_IMAGE&&identity.imageDigest!==env.EXPECTED_IMAGE)throw Error(`The running signer image is ${identity.imageDigest}, not ${env.EXPECTED_IMAGE}`);
  const root=(env.ROOT_CONTRACT||(await (await fetcher(new URL('/api/config',origin))).json()).roots) as Hex;
  if(!/^0x[0-9a-fA-F]{40}$/.test(root??''))throw Error('Could not find the SlipRoot address; set ROOT_CONTRACT');
  const rpc=createPublicClient({chain:contractChain,transport:http(contractRpc)});
  if(await rpc.getChainId()!==CONTRACT_CHAIN_ID)throw Error('Wrong chain: expected Elysium 99901');
  const registry=await rpc.readContract({address:root,abi,functionName:'registry'});
  const owner=await rpc.readContract({address:registry,abi,functionName:'owner'});
  const account=dry?null:privateKeyToAccount(ownerKey as Hex);
  if(account&&owner.toLowerCase()!==account.address.toLowerCase())throw Error(`OWNER_KEY is not the registry owner (${owner})`);
  const poster=identity.slipSigner,measurement=identity.measurement,quoteHash=keccak256(identity.quote.startsWith('0x')?identity.quote as Hex:`0x${identity.quote}`);
  const current=await rpc.readContract({address:registry,abi,functionName:'posterMeasurement',args:[poster]});
  if(current===measurement&&await rpc.readContract({address:registry,abi,functionName:'active',args:[measurement]}))return {registry,poster,measurement,transaction:null as Hex|null,already:true};
  if(!account)return {registry,poster,measurement,transaction:null as Hex|null,already:false,dryRun:{owner,quoteHash}};
  const wallet=createWalletClient({account,chain:contractChain,transport:http(contractRpc)});
  const hash=await wallet.writeContract({address:registry,abi,functionName:'setPoster',args:[poster,measurement,quoteHash]});
  const receipt=await rpc.waitForTransactionReceipt({hash});
  if(receipt.status!=='success')throw Error('Approval transaction failed: '+hash);
  return {registry,poster,measurement,transaction:hash,already:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  approveSigner().then(r=>{
    console.log(r.already?`Signer ${r.poster} is already approved for ${r.measurement}.`:`Approved signer ${r.poster} for measurement ${r.measurement} (transaction ${r.transaction}).`);
    console.log(`Set on Railway (hyperhive-api and hyperhive-worker): MEASUREMENT_HASH=${r.measurement}`);
  }).catch(e=>{console.error(e instanceof Error?e.message:'Signer approval failed');process.exitCode=1;});
}
