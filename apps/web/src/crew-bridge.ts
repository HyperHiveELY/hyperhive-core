import {createPublicClient,encodeFunctionData,erc20Abi,http,isAddress,parseUnits,zeroAddress,type Address,type Hex} from 'viem';
import {CONTRACT_CHAIN_ID,contractChain,ELYSIUM_USDC} from '../../../packages/core/chain.js';
import {chainWallet} from './wallet.js';

// Relay uses an eight-decimal, 16-byte asset ID for HyperCore perpetuals USDC.
const perpsUsdc='0x00000000000000000000000000000000';
const relay='https://api.relay.link';
const rpc=createPublicClient({chain:contractChain,transport:http()});
const matches=(value:unknown,address:string)=>typeof value==='string'&&value.toLowerCase()===address.toLowerCase();
const validAddress=(value:unknown):value is Address=>typeof value==='string'&&isAddress(value)&&!matches(value,zeroAddress);
export const fundingKey=(crew:Address)=>'hyperhive.elysium-crew.v1.'+crew.toLowerCase();
export function crewBridgeLink(crew:Address,amount:string){
 if(!validAddress(crew)||!/^\d+(\.\d{1,6})?$/.test(amount)||parseUnits(amount,6)<=0n)throw Error('Invalid crew or funding amount.');
 const params=new URLSearchParams({fromChainId:String(CONTRACT_CHAIN_ID),fromCurrency:ELYSIUM_USDC,toCurrency:perpsUsdc,toAddress:crew,amount,tradeType:'EXACT_OUTPUT'});
 return 'https://relay.link/bridge/hyperliquid?'+params;
}
export function validateCrewQuote(body:any,payer:Address,crew:Address,amount:string){
 const {details,steps,requestId}=body,step=steps?.[0],tx=step?.items?.[0]?.data;
 const source=details?.currencyIn,dest=details?.currencyOut,output=parseUnits(amount,8);
 const order=body.protocol?.v2?.orderData,refunds=order?.inputs?.[0]?.refunds;
 const payment=order?.output?.payments?.[0];
 const invalid=()=>Error('The bridge quote changed. Request a new quote.');
 if(!validAddress(payer)||!validAddress(crew)||output<=0n||!matches(details?.sender,payer)||!matches(details?.recipient,crew)
  ||source?.currency?.chainId!==CONTRACT_CHAIN_ID||!matches(source.currency.address,ELYSIUM_USDC)||source.currency.decimals!==6
  ||!/^\d{1,18}$/.test(source.amount)||BigInt(source.amount)<=0n||dest?.currency?.chainId!==1337||dest.currency.decimals!==8
  ||dest.currency.address!==perpsUsdc||dest.amount!==String(output)||dest.minimumAmount!==String(output)
  ||order?.output?.chainId!=='hyperliquid'||order.output.payments?.length!==1||!matches(payment?.recipient,crew)
  ||payment.currency!==perpsUsdc||payment.minimumAmount!==String(output)||order.output.calls?.length!==0
  ||!Array.isArray(refunds)||!refunds.some(r=>r.chainId==='elysium'&&matches(r.recipient,payer)&&matches(r.currency,ELYSIUM_USDC))
  ||refunds.some(r=>r.chainId==='elysium'?!matches(r.recipient,payer):r.chainId!=='hyperliquid'||!matches(r.recipient,crew)))throw invalid();
 if(steps?.length!==1||step.id!=='deposit'||step.kind!=='transaction'||step.items?.length!==1||!validAddress(step.depositAddress)
  ||!/^0x[\da-f]{64}$/i.test(requestId)||step.requestId!==requestId||tx?.chainId!==CONTRACT_CHAIN_ID
  ||!matches(tx.from,payer)||!matches(tx.to,ELYSIUM_USDC)||tx.value!=='0')throw invalid();
 const debit=BigInt(source.amount),data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[step.depositAddress,debit]});
 if(!matches(tx.data,data))throw invalid();
 return {payer,crew,amount,debit,data,requestId:requestId as Hex,expires:Date.now()+60000};
}
export async function quoteCrewFunding(payer:Address,crew:Address,amount:string){
 const res=await fetch(relay+'/quote/v2',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
  user:payer,refundTo:payer,recipient:crew,originChainId:CONTRACT_CHAIN_ID,originCurrency:ELYSIUM_USDC,destinationChainId:1337,
  destinationCurrency:perpsUsdc,tradeType:'EXACT_OUTPUT',amount:String(parseUnits(amount,8)),useDepositAddress:true,strict:true,
 })});
 if(!res.ok)throw Error('A bridge quote is unavailable. Try again or use Relay.');
 const quote=validateCrewQuote(await res.json(),payer,crew,amount);
 const [price,balance,hype]=await Promise.all([rpc.getGasPrice(),rpc.readContract({address:ELYSIUM_USDC,abi:erc20Abi,functionName:'balanceOf',args:[payer]}),rpc.getBalance({address:payer})]);
 const gasPrice=price*2n,gasLimit=100000n;
 return {...quote,gasPrice,gasLimit,usdcMissing:quote.debit>balance?quote.debit-balance:0n,hypeMissing:gasLimit*gasPrice>hype?gasLimit*gasPrice-hype:0n};
}
export type CrewQuote=Awaited<ReturnType<typeof quoteCrewFunding>>;
export type PendingCrewBridge={requestId:Hex;hash?:Hex;payer:Address};
export function pendingCrewBridge(crew:Address):PendingCrewBridge|null{return JSON.parse(localStorage.getItem(fundingKey(crew))||'null');}
export async function payCrewQuote(q:CrewQuote,checkAmount:()=>Promise<string>){
 const key=fundingKey(q.crew);
 return navigator.locks.request(key,async()=>{
  if(pendingCrewBridge(q.crew))throw Error('A crew deposit is already pending.');
  const wallet=await chainWallet();
  if(!matches(wallet.account.address,q.payer))throw Error('Reconnect the wallet that reviewed this quote.');
  const [amount,id,balance,nonce]=await Promise.all([checkAmount(),rpc.getChainId(),rpc.readContract({address:ELYSIUM_USDC,abi:erc20Abi,functionName:'balanceOf',args:[q.payer]}),rpc.getTransactionCount({address:q.payer,blockTag:'pending'})]);
  if(balance<q.debit)throw Error('Insufficient Elysium USDC for this quote.');
  if(id!==CONTRACT_CHAIN_ID||amount!==q.amount||Date.now()>=q.expires)throw Error('The bridge quote changed. Request a new quote.');
  const tx={account:wallet.account,to:ELYSIUM_USDC,data:q.data,nonce,chain:contractChain};
  const gas=await rpc.estimateGas(tx);
  const {gasPrice,gasLimit}=q;
  if(gas>gasLimit)throw Error('The network fee changed. Review a fresh quote.');
  if(await rpc.getBalance({address:q.payer,blockTag:'pending'})<gasLimit*gasPrice)throw Error('Add HYPE to your Elysium wallet for the network fee.');
  if(Date.now()>=q.expires)throw Error('The bridge quote changed. Request a new quote.');
  const record:PendingCrewBridge={payer:q.payer,requestId:q.requestId};
  localStorage.setItem(key,JSON.stringify(record));
  try{
   const hash=await wallet.sendTransaction({...tx,gas:gasLimit,gasPrice});
   localStorage.setItem(key,JSON.stringify({...record,hash}));
  }catch(e){
   // Only an explicit refusal proves that the wallet did not broadcast.
   let cause:any=e;while(cause){if(cause.code===4001){localStorage.removeItem(key);break;}cause=cause.cause;}
   throw e;
  }
 });
}
export async function checkCrewBridge(record:PendingCrewBridge){
 if(record.hash){
  const receipt=await rpc.getTransactionReceipt({hash:record.hash}).catch(()=>null);
  if(receipt?.status==='reverted')return 'failure';
 }
 const res=await fetch(relay+'/intents/status/v3?requestId='+encodeURIComponent(record.requestId));
 if(!res.ok)return 'pending';
 const {status}=await res.json();return String(status);
}
