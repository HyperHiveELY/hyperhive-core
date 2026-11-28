import React,{useEffect,useRef,useState} from 'react';
import {formatEther,formatUnits,type Address} from 'viem';
import {contractExplorer} from '../../../../packages/core/chain.js';
import {uiText} from '../i18n/language.js';
import {checkCrewBridge,fundingKey,payCrewQuote,pendingCrewBridge,quoteCrewFunding,type CrewQuote} from '../crew-bridge.js';
import {ArrowRight,Check,Copy,Wallet} from '../ui/ProductIcons.js';
import {useFundingWallet} from './useFundingWallet.js';

type Props={crew:Address;owner:Address;amount:string;preview:boolean;checkAmount:()=>Promise<string>;onRefresh:()=>void;onWallet:()=>void};
export function ElysiumFunding({crew,owner,amount,preview,checkAmount,onRefresh,onWallet}:Props){
 const wallet=useFundingWallet(owner,preview),payer=wallet.payer;
 const [quote,setQuote]=useState<CrewQuote|null>(null),[revision,setRevision]=useState(0);
 const [record,setRecord]=useState(()=>pendingCrewBridge(crew));
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[quoteError,setQuoteError]=useState('');
 const [status,setStatus]=useState(''),[delivered,setDelivered]=useState(false),[picker,setPicker]=useState(false);
 const [copied,setCopied]=useState(false);
 const refresh=useRef(onRefresh);refresh.current=onRefresh;
 const signing=useRef(false);
 useEffect(()=>{
  const sync=()=>setRecord(pendingCrewBridge(crew));
  window.addEventListener('storage',sync);return ()=>window.removeEventListener('storage',sync);
 },[crew]);
 useEffect(()=>{setError('');setStatus('');setCopied(false);},[crew,payer,amount]);
 useEffect(()=>{
  if(busy)return;
  setQuote(null);setQuoteError('');
  if(preview||record)return;
  let alive=true,reading=false,timer:ReturnType<typeof setTimeout>;
  async function read(){
   if(!alive||reading||signing.current||document.hidden)return;
   clearTimeout(timer);reading=true;
   try{
    const next=await quoteCrewFunding(payer,crew,amount);
    if(alive){setQuote(next);setQuoteError('');
     timer=setTimeout(read,next.usdcMissing||next.hypeMissing?15000:Math.max(1000,next.expires-Date.now()-5000));}
   }catch(e){if(alive){setQuote(null);setQuoteError((e as Error).message);}}
   finally{reading=false;}
  }
  timer=setTimeout(read,200);
  window.addEventListener('focus',read);document.addEventListener('visibilitychange',read);
  return ()=>{alive=false;clearTimeout(timer);window.removeEventListener('focus',read);document.removeEventListener('visibilitychange',read);};
 },[payer,crew,amount,preview,record?.requestId,busy,revision]);
 useEffect(()=>{
  if(!record||delivered)return;
  let alive=true;
  async function poll(){
   const result=await checkCrewBridge(record!).catch(()=>'pending');
   if(!alive)return;
   if(result==='success'){setDelivered(true);refresh.current();return;}
   if(['failure','failed','refund','refunded'].includes(result)){
    if(pendingCrewBridge(crew)?.requestId===record!.requestId)localStorage.removeItem(fundingKey(crew));
    setRecord(pendingCrewBridge(crew));setStatus('The transfer failed or was refunded. Check the receipt before trying again.');
   }
  }
  void poll();const interval=setInterval(poll,12000);return ()=>{alive=false;clearInterval(interval);};
 },[crew,record?.requestId,record?.hash,delivered]);
 const current=quote?.crew===crew&&quote.payer===payer&&quote.amount===amount?quote:null;
 const short=current&&(current.usdcMissing>0n||current.hypeMissing>0n);
 async function copyAddress(){
  try{await navigator.clipboard.writeText(payer);setCopied(true);}
  catch{setError('Copy unavailable. Select the address to copy it.');}
 }
 async function fund(connectOnlyWallet=false){
  if(preview||signing.current||record||!current||short||(!wallet.connected&&!connectOnlyWallet))return;
  if(current.expires<=Date.now()){setRevision(v=>v+1);return;}
  signing.current=true;setBusy(true);setError('');setStatus('');
  try{
   let provider=wallet.provider;
   if(connectOnlyWallet){
    if(wallet.choices.length!==1)return;
    const choice=wallet.choices[0],address=await wallet.choose(choice);
    if(address.toLowerCase()!==current.payer.toLowerCase())return;
    provider=choice.provider;
   }
   await payCrewQuote(current,checkAmount,provider);
  }
  catch(e){setError((e as Error).message);refresh.current();}
  finally{setRecord(pendingCrewBridge(crew));signing.current=false;setBusy(false);}
 }

 if(record)return <div className="crew-payment"><p role="status">{uiText(delivered?'Bridge delivered to the crew.':'Funding submitted. Your crew balance updates automatically.')}</p>
  {!delivered&&<p>{uiText('You can return to this crew while the transfer settles.')}</p>}
  {record.hash&&<a className="inline-link" href={contractExplorer('transaction',record.hash)} target="_blank" rel="noreferrer">{uiText('View receipt')}</a>}
  {delivered&&<button onClick={()=>{if(pendingCrewBridge(crew)?.requestId===record.requestId)localStorage.removeItem(fundingKey(crew));setRecord(pendingCrewBridge(crew));setDelivered(false);refresh.current();}}>{uiText('Done')}</button>}</div>;
 return <div className="crew-payment">
  <dl className="funding-quote">
   <div><dt>{uiText('You pay · fees included')}<small>{uiText('Elysium wallet')}</small></dt>
    <dd aria-busy={!current&&!quoteError&&!preview}>{current?formatUnits(current.debit,6):'—'} <small>USDC</small></dd></div>
   <div><dt>{uiText('Crew receives')}<small>HyperCore</small></dt><dd>{amount} <small>USDC</small></dd></div>
  </dl>
  {current&&<div className="funding-gas"><span>{uiText('Maximum network fee')}</span><b>{formatEther(current.gasLimit*current.gasPrice)} HYPE</b></div>}
  {short&&current&&<div className="payment-shortfall">
   <strong><Wallet size={17}/>{uiText('Add to your paying wallet on Elysium')}</strong>
   <p>{[current.usdcMissing>0n?formatUnits(current.usdcMissing,6)+' USDC':'',current.hypeMissing>0n?formatEther(current.hypeMissing)+' HYPE':''].filter(Boolean).join(' + ')}</p>
   <div className="payment-address"><code>{payer}</code></div>
   <small role="status">{uiText(copied?'Address copied':'Your balance refreshes automatically.')}</small>
  </div>}
  {quoteError&&<p role="alert">{uiText(quoteError)}</p>}
  {preview?<button className="primary" disabled>{uiText('Fund crew with USDC')}</button>:
   short?<button className="primary" disabled={busy} onClick={copyAddress}>{copied?<Check size={16}/>:<Copy size={16}/>} {uiText(copied?'Address copied':'Copy funding address')}</button>:
   wallet.connected||wallet.choices.length===1?<button className="primary" disabled={busy||(!quoteError&&!current)} onClick={quoteError?()=>setRevision(v=>v+1):()=>fund(!wallet.connected)}>
    {uiText(busy?'Confirm in your wallet':quoteError?'Retry quote':!current?'Getting your quote…':wallet.connected?'Fund crew with USDC':'Connect & fund crew')}<ArrowRight size={15}/></button>:
   <button className="primary" disabled={busy} onClick={()=>{if(wallet.choices.length)setPicker(true);else onWallet();}}>{uiText('Connect or unlock wallet')}</button>}
  {!picker&&!preview&&(short||wallet.connected&&wallet.choices.length>0)&&<button className="inline-link funding-route" disabled={busy} onClick={()=>wallet.choices.length?setPicker(true):onWallet()}>{uiText('Change paying wallet')}</button>}
  {picker&&<div className="funding-wallets">{wallet.choices.map(w=><button key={w.id} disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await wallet.choose(w);setPicker(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{w.name}</button>)}<button disabled={busy} onClick={onWallet}>{uiText('Use saved wallet')}</button><button disabled={busy} onClick={()=>setPicker(false)}>{uiText('Cancel')}</button></div>}
  {!preview&&!busy&&<details><summary>{uiText('Transfer details')}</summary><dl className="funding-signers"><dt>{uiText('Paying wallet')} {wallet.name}</dt><dd><code>{payer}</code></dd><dt>{uiText('Crew receives on HyperCore')}</dt><dd>{amount} USDC · <code>{crew}</code></dd></dl></details>}
  {status&&<p role="status">{uiText(status)}</p>}{error&&<p role="alert">{uiText(error)}</p>}
 </div>;
}
