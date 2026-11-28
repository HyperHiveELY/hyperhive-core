import React,{useEffect,useState} from 'react';
import {formatEther,formatUnits,type Address} from 'viem';
import {contractExplorer} from '../../../../packages/core/chain.js';
import {uiText} from '../i18n/language.js';
import {activeExternalWallet,ownerWalletStatus} from '../wallet.js';
import {checkCrewBridge,crewBridgeLink,fundingKey,payCrewQuote,pendingCrewBridge,quoteCrewFunding,type CrewQuote} from '../crew-bridge.js';
import {ArrowUpRight} from '../ui/ProductIcons.js';

type Props={crew:Address;owner:Address;amount:string;preview:boolean;checkAmount:()=>Promise<string>;onRefresh:()=>void;onWallet:()=>void};
export function ElysiumFunding({crew,owner,amount,preview,checkAmount,onRefresh,onWallet}:Props){
 const [quote,setQuote]=useState<CrewQuote|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [record,setRecord]=useState(()=>pendingCrewBridge(crew));
 const [status,setStatus]=useState(''),[delivered,setDelivered]=useState(false),[expired,setExpired]=useState(false);
 const external=activeExternalWallet(),saved=ownerWalletStatus(),payer=(external?.address??owner) as Address;
 const refresh=React.useRef(onRefresh);refresh.current=onRefresh;
 const connected=!!external||(saved.unlocked&&saved.address?.toLowerCase()===payer.toLowerCase());
 useEffect(()=>{setQuote(null);setError('');setExpired(false);},[crew,payer,amount]);
 useEffect(()=>{
  if(!quote)return;
  const timer=setTimeout(()=>setExpired(true),Math.max(0,quote.expires-Date.now()));return ()=>clearTimeout(timer);
 },[quote]);
 useEffect(()=>{
  const sync=()=>setRecord(pendingCrewBridge(crew));
  window.addEventListener('storage',sync);return ()=>window.removeEventListener('storage',sync);
 },[crew]);
 useEffect(()=>{
  if(!record||delivered)return;
  let alive=true;
  async function poll(){
   const result=await checkCrewBridge(record!).catch(()=>'pending');
   if(!alive)return;
   if(result==='success'){setDelivered(true);setStatus('Bridge delivered to the crew.');refresh.current();return;}
   if(['failure','failed','refund','refunded'].includes(result)){
    if(pendingCrewBridge(crew)?.requestId===record!.requestId)localStorage.removeItem(fundingKey(crew));
    setRecord(null);setQuote(null);setStatus('The transfer failed or was refunded. Check the receipt before trying again.');
   }
  }
  void poll();const interval=setInterval(poll,12000);return ()=>{alive=false;clearInterval(interval);};
 },[crew,record?.requestId,record?.hash,delivered]);
 async function reviewOrPay(){
  if(busy||preview||record)return;
  setBusy(true);setError('');setStatus('');
  try{
   if(!current||expired||short){
    if(await checkAmount()!==amount)throw Error('Your crew balance changed. Review the new amount.');
    setQuote(await quoteCrewFunding(payer,crew,amount));setExpired(false);
   }else if(connected&&current)await payCrewQuote(current,checkAmount);
   else onWallet();
  }catch(e){setError((e as Error).message);}
  finally{setRecord(pendingCrewBridge(crew));setBusy(false);}
 }
 const current=quote&&quote.crew===crew&&quote.payer===payer&&quote.amount===amount?quote:null;
 const short=current&&(current.usdcMissing>0n||current.hypeMissing>0n);
 return <div>
  <p>{uiText('Pay with USDC on Elysium. Relay delivers USDC directly to your crew on HyperCore. Network fees are paid in HYPE.')}</p>
  {record?<><b>{uiText(status||'Waiting for your crew deposit…')}</b> <a className="inline-link" href={'https://relay.link/transaction/'+record.requestId} target="_blank" rel="noreferrer">{uiText('Track bridge')}</a>
   {delivered&&<button className="inline-link" onClick={()=>{if(pendingCrewBridge(crew)?.requestId===record.requestId)localStorage.removeItem(fundingKey(crew));setRecord(pendingCrewBridge(crew));setDelivered(false);setQuote(null);setStatus('');onRefresh();}}>{uiText('Done')}</button>}
   {record.hash&&<> · <a className="inline-link" href={contractExplorer('transaction',record.hash)} target="_blank" rel="noreferrer">{uiText('View receipt')}</a></>}</>:
   <>{current&&!expired&&<dl className="funding-signers"><dt>{uiText('You pay on Elysium · bridge fee included')}</dt><dd><b>{formatUnits(current.debit,6)} USDC</b></dd><dt>{uiText('Maximum network fee')}</dt><dd>{formatEther(current.gasLimit*current.gasPrice)} HYPE</dd><dt>{uiText('Crew receives on HyperCore')}</dt><dd>{amount} USDC</dd><dt>{uiText('To · trading account')}</dt><dd><code>{crew}</code></dd>
    {short&&<><dt>{uiText('Add to your paying wallet on Elysium')}</dt><dd><code>{payer}</code></dd>{current.usdcMissing>0n&&<dd>{formatUnits(current.usdcMissing,6)} USDC</dd>}{current.hypeMissing>0n&&<dd>{formatEther(current.hypeMissing)} HYPE</dd>}</>}
    </dl>}
    <button className="primary" disabled={preview||busy} onClick={reviewOrPay}>{uiText(busy?'Waiting for wallet or network…':!current?'Review Elysium deposit':expired?'Refresh bridge quote':short?'Check wallet balance':connected?'Sign Elysium USDC transfer':'Connect wallet to sign')}</button>
    {!preview&&<a className="inline-link funding-route" href={crewBridgeLink(crew,amount)} target="_blank" rel="noreferrer">{uiText('Pay from another wallet on Relay')}<ArrowUpRight size={13}/></a>}
    {status&&<p role="status">{uiText(status)}</p>}</>}
  {error&&<p role="alert">{uiText(error)}</p>}
 </div>;
}
