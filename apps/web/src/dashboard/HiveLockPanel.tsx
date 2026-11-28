import React,{useEffect,useRef,useState} from 'react';
import {formatUnits,parseUnits,type Hex} from 'viem';
import {uiText,getLanguage} from '../i18n/language.js';
import {contractWrite,networkClient} from '../integration-wallet.js';
import {hiveLockAbi} from '../../../../packages/core/hive-lock-abi.js';
import {tokenAbi} from '../../../../packages/core/contract-abis.js';
import {contractExplorer} from '../../../../packages/core/chain.js';
import type {readHiveLock} from '../../../../packages/core/hive-lock.js';
import type {Api} from './ResearchPages.js';
import './hive-lock.css';
type Status=Awaited<ReturnType<typeof readHiveLock>>&{builderFee:number;tiers:Awaited<ReturnType<typeof readHiveLock>>['perks'][]};
type Action='lock'|'requestUnlock'|'withdraw';
const number=(v:string|number)=>Number(v).toLocaleString(getLanguage(),{maximumFractionDigits:3});
const fee=(v:number)=>number(v/1000)+'%';
const pendingKey=(owner:string)=>'hyperhive.lock.pending.'+owner.toLowerCase();
export function HiveLockPanel({api,owner,enabled,onConnect}:{api:Api;owner:string;enabled?:boolean;onConnect:()=>void}){
 const [data,setData]=useState<Status|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[amount,setAmount]=useState(''),[review,setReview]=useState<Action|null>(null),[tx,setTx]=useState<Hex|null>(null),[now,setNow]=useState(Date.now());
 const currentOwner=useRef(owner),inFlight=useRef(false);currentOwner.current=owner;
 async function refresh(){if(!owner)return;try{const result=await api('/hive-lock');if(currentOwner.current===owner){setData(result);setError('');}}catch{if(currentOwner.current===owner){setData(null);setError('Lock details are unavailable. Try again shortly.');}}}
 useEffect(()=>{setData(null);setReview(null);setAmount('');setNotice('');setError('');const saved=localStorage.getItem(pendingKey(owner));setTx(saved&&/^0x[\da-fA-F]{64}$/.test(saved)?saved as Hex:null);if(enabled&&owner)void refresh();const timer=setInterval(()=>{setNow(Date.now());if(enabled&&owner)void refresh();},15000);return()=>clearInterval(timer);},[owner,enabled,api]);
 let units=0n;try{if(/^\d+(\.\d{1,18})?$/.test(amount)&&amount.length<=60)units=parseUnits(amount,18);}catch{/* Invalid input stays disabled. */}
 const waiting=data&&Number(data.unlocking)>0,ready=!!waiting&&now>=data.unlockAt;
 const active=!!data?.configured&&!busy&&!tx;
 async function execute(){
  if(inFlight.current||!data?.address||!data.token||!review||currentOwner.current!==owner)return;
  inFlight.current=true;setBusy(true);setError('');setNotice('');const action=review,lock=data.address as Hex,token=data.token as Hex;
  const submitted=(hash:Hex)=>{localStorage.setItem(pendingKey(owner),hash);if(currentOwner.current===owner)setTx(hash);};
  const clear=()=>{localStorage.removeItem(pendingKey(owner));if(currentOwner.current===owner)setTx(null);};
  try{
   if(action==='lock'){
    if(units<=0n)throw Error('amount');
    const [actualToken,balance,allowance]=await Promise.all([networkClient.readContract({address:lock,abi:hiveLockAbi,functionName:'token'}),networkClient.readContract({address:token,abi:tokenAbi,functionName:'balanceOf',args:[owner as Hex]}),networkClient.readContract({address:token,abi:tokenAbi,functionName:'allowance',args:[owner as Hex,lock]})]);
    if(actualToken.toLowerCase()!==token.toLowerCase()||units>balance){setError('Check your HIVE balance and try a smaller amount.');return;}
    if(allowance<units){await contractWrite(owner,token,tokenAbi,'approve',[lock,units],submitted);clear();}
    if(currentOwner.current!==owner)return;
   }
   await contractWrite(owner,lock,hiveLockAbi,action,action==='withdraw'?[]:[units],submitted);clear();
   if(currentOwner.current===owner){setReview(null);setAmount('');setNotice('Transaction confirmed. Your lock details update after a few blocks.');await refresh();}
  }catch{if(currentOwner.current===owner)setError('The transaction did not finish. Check its status before trying again.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function checkTransaction(){if(!tx||inFlight.current)return;inFlight.current=true;setBusy(true);try{await networkClient.getTransactionReceipt({hash:tx});localStorage.removeItem(pendingKey(owner));if(currentOwner.current===owner){setTx(null);setReview(null);setNotice('Transaction checked. Refresh your lock details before continuing.');await refresh();}}catch{if(currentOwner.current===owner)setError('Your transaction is still pending. Check again shortly.');}finally{inFlight.current=false;setBusy(false);}}
 return <section className="panel setup-panel hive-lock" aria-labelledby="hive-lock-title" aria-busy={busy}>
  <div className="panel-heading"><h2 id="hive-lock-title">{uiText('Lock $HIVE')}</h2>{data?.configured&&<span className="badge">{uiText('Tier')} {data.tier}</span>}</div>
  <p>{uiText('Locking $HIVE unlocks lower HyperHive fees, more crew capacity and early access. It is not a claim on revenue or profits.')}</p>
  {enabled===undefined?<p role="status">{uiText('Loading lock details…')}</p>:!enabled?<p className="muted">{uiText('Locking opens soon')}</p>:!owner?<button className="primary" onClick={onConnect}>{uiText('Connect wallet')}</button>:<>
   {error&&<p className="caution" role="alert">{uiText(error)}</p>}{notice&&<p role="status">{uiText(notice)}</p>}
   {tx&&<div className="hive-lock-pending"><a href={contractExplorer('transaction',tx)} target="_blank" rel="noreferrer">{uiText('View transaction')}</a><button disabled={busy} onClick={()=>void checkTransaction()}>{uiText('Check transaction')}</button></div>}
   {!data?<><p role="status">{uiText(error?'Your lock details could not be loaded.':'Loading lock details…')}</p>{error&&<button onClick={()=>void refresh()} disabled={busy}>{uiText('Try again')}</button>}</>:!data.configured?<p>{uiText('Locking opens soon')}</p>:<>
    <div className="hive-lock-stats"><div><span>{uiText('Locked $HIVE')}</span><strong>{number(data.locked)}</strong></div><div><span>{uiText('Current weight')}</span><strong>{number(data.weight)}</strong></div><div><span>{uiText('Your trading fee')}</span><strong>{fee(data.builderFee)}</strong></div></div>
    <progress aria-label={uiText('Lock weight progress')} value={Number(data.weight)} max={Math.max(1,Number(data.locked))}/>
    <p className="muted">{uiText('Weight grows over 14 days. Adding HIVE blends the age of your locked amount. Unlocking removes its weight right away.')}</p>
    {data.fullWeightAt>now&&<small>{uiText('Full weight on')} {new Date(data.fullWeightAt).toLocaleString(getLanguage())}</small>}
    {Number(data.locked)===0&&!waiting&&<p>{uiText('No HIVE locked yet. Choose an amount to get started.')}</p>}
    <div className="hive-lock-tiers" role="list" aria-label={uiText('Lock levels and perks')}>{data.tiers.map((t,i)=><div role="listitem" key={i} className={i===data.tier?'is-current':''}>
     <b>{uiText('Tier')} {i}{i===data.tier&&<small>{uiText('Your tier')}</small>}</b>
     <dl><div><dt>{uiText('Weight needed')}</dt><dd>{number(t.threshold)}</dd></div><div><dt>{uiText('Trading fee')}</dt><dd>{fee(t.fee)}</dd></div><div><dt>{uiText('5-scout crews')}</dt><dd>{t.maxCrews}</dd></div><div><dt>{uiText('Daily AI limit')}</dt><dd>{number(t.dailyAiMultiplier)}×</dd></div><div><dt>{uiText('Early access')}</dt><dd>{uiText(t.earlyAccess?'Yes':'No')}</dd></div></dl>
    </div>)}</div>
    <p className="muted">{uiText('Your lower fee wins: the holder fee or your lock level. AI use still needs Tokens after any free access ends. Holding perks use HIVE in your wallet, separate from locked HIVE.')}</p>
    {waiting&&<div className="hive-lock-exit"><strong>{number(data.unlocking)} {uiText('$HIVE waiting to unlock')}</strong><p>{ready?uiText('Ready to withdraw'):uiText('Time left')+': '+Math.floor(Math.max(0,data.unlockAt-now)/86400000)+' '+uiText('days')+' '+Math.floor(Math.max(0,data.unlockAt-now)%86400000/3600000)+' '+uiText('hours')}</p><small>{new Date(data.unlockAt).toLocaleString(getLanguage())}</small><button disabled={!active||!ready} onClick={()=>setReview('withdraw')}>{uiText('Withdraw')}</button></div>}
    {!review?<><label htmlFor="hive-lock-amount">{uiText('Amount · $HIVE')}</label><input id="hive-lock-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={e=>setAmount(e.target.value)} placeholder={uiText('0')} disabled={busy||!!tx}/><div className="hive-lock-actions"><button className="primary" disabled={!active||units<=0n} onClick={()=>setReview('lock')}>{uiText('Lock')}</button><button disabled={!active||units<=0n||units>parseUnits(data.locked,18)||!!waiting} onClick={()=>setReview('requestUnlock')}>{uiText('Unlock')}</button></div></>:<div className="hive-lock-review"><h3>{uiText('Review HIVE transaction')}</h3><p><b>{number(review==='withdraw'?data.unlocking:formatUnits(units,18))} $HIVE</b></p><p>{uiText(review==='lock'?'Approve only this amount, then lock it on Elysium. Your wallet may ask for two confirmations.':review==='requestUnlock'?'This amount stops counting toward perks now. Wait 7 days, then return here to withdraw.':'Return your unlocked HIVE to your wallet.')}</p><p className="muted">{uiText('Your wallet uses HYPE for network fees.')}</p><div className="hive-lock-actions"><button className="primary" disabled={!active} onClick={()=>void execute()}>{uiText(busy?'Working…':'Confirm in wallet')}</button><button disabled={busy||!!tx} onClick={()=>setReview(null)}>{uiText('Cancel')}</button></div></div>}
    <small>{uiText('Complete a pending withdrawal before starting another unlock.')}</small>
   </>}
  </>}
 </section>;
}
