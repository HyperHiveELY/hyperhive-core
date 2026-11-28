import React,{useEffect,useState} from 'react';
import {uiText} from '../i18n/language.js';
import {ElysiumFunding} from './ElysiumFunding.js';
import {type FundingSnapshot} from './funding-plan.js';
import type {Api} from './ResearchPages.js';
import type {Address} from 'viem';

type Crew={id:string;owner:Address;account:Address;policy:{maxAccountValue:number}};
export function CrewTopUp({crew,api,preview,onWallet}:{crew:Crew;api:Api;preview:boolean;onWallet:()=>void}){
 const [snapshot,setSnapshot]=useState<FundingSnapshot|null>(null),[amount,setAmount]=useState<string|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const path='/crews/'+crew.id+'/funding';
 useEffect(()=>{let live=true;
  const read=()=>api(path).then(s=>{if(live){setSnapshot(s);setError('');}}).catch(()=>{if(live){setSnapshot(null);setError('Balance unavailable');}});
  void read();window.addEventListener('focus',read);return ()=>{live=false;window.removeEventListener('focus',read);};
 },[api,path,revision]);
 function room(s:FundingSnapshot){
  if(s.account.toLowerCase()!==crew.account.toLowerCase()||s.owner.toLowerCase()!==crew.owner.toLowerCase()||!Number.isFinite(s.equity))return 0;
  return Math.floor((crew.policy.maxAccountValue-s.equity)*1e6+1e-8)/1e6;
 }
 if(!snapshot)return <p role="status">{uiText(error||'Checking your crew balance…')}{error&&<button onClick={()=>setRevision(n=>n+1)}>{uiText('Try again')}</button>}</p>;
 const limit=room(snapshot),suggested=Math.min(limit,Math.max(0,Math.ceil((13-snapshot.equity)*1e6)/1e6));
 const value=amount??String(suggested||''),valid=/^\d+(\.\d{1,6})?$/.test(value)&&Number(value)>0&&Number(value)<=limit;
 return <><label>{uiText('Crew receives on HyperCore')}<input type="number" min="0.000001" max={limit} step="0.000001" placeholder={suggested?String(suggested):'USDC'} value={value} onChange={e=>setAmount(e.target.value)}/></label>
  {valid?<ElysiumFunding crew={crew.account} owner={crew.owner} amount={value} preview={preview} onWallet={onWallet} onRefresh={()=>setRevision(n=>n+1)} checkAmount={async()=>{
   const fresh=await api(path) as FundingSnapshot;
   if(room(fresh)<Number(value)||fresh.crewActivation!==snapshot.crewActivation||fresh.equity!==snapshot.equity)throw Error('Your crew balance changed. Review the new amount.');
   return value;
  }}/>:<p>{uiText(limit<=0?'Your crew has reached its signed account limit.':'Enter a funding amount within your signed account limit.')}</p>}</>;
}
