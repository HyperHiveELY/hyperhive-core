import React,{useCallback,useEffect,useRef,useState} from 'react';
import {MIN_CREW_EQUITY_USDC} from '../../../../packages/core/domain.js';
import {getLanguage,uiText} from '../i18n/language.js';
import {ArrowRight,Layers} from '../ui/ProductIcons.js';
import {useResource,type Api} from './ResearchPages.js';
import {ElysiumFunding} from './ElysiumFunding.js';
import {minimumTransfer,starterBridgeAmount,type FundingSnapshot} from './funding-plan.js';
import {fundingTarget} from './quick-start.js';

const format=(value:number)=>value.toLocaleString(getLanguage(),{maximumFractionDigits:6})+' USDC';
type Props={compact?:boolean;api:Api;detail:any;busy:boolean;preview:boolean;onWallet:()=>void;onRefresh:()=>void};

export function FundingStep({compact=false,api,detail,busy,preview,onWallet,onRefresh}:Props){
 const crew=detail.crew, path='/crews/'+crew.id+'/funding';
 const [snapshot,setSnapshot]=useState<FundingSnapshot|null>(null);
 const [error,setError]=useState(''),[revision,setRevision]=useState(0);
 const needsTokens=!detail.readiness?.aiTestingExempt&&!detail.readiness?.checks?.find((c:any)=>c.id==='tokens')?.ok;
 const pricing=useResource(needsTokens&&!compact?'/tokens/pricing':null,api);
 const refresh=useRef(onRefresh);
 refresh.current=onRefresh;
 useEffect(()=>{
  let active=true,sequence=0,reportedFunded=false;
  async function read(){
   const ticket=++sequence;
   try{
    const fresh:FundingSnapshot=await api(path);
    if(!active||ticket!==sequence)return;
    const plan=minimumTransfer(fresh,crew);
    setSnapshot(fresh);setError('');
    if(plan.transfer===0&&!reportedFunded){reportedFunded=true;refresh.current();}
   }catch(e){if(active&&ticket===sequence){setSnapshot(null);setError((e as Error).message);}}
  }
  void read();
  const timer=setInterval(read,15000);
  window.addEventListener('focus',read);
  return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',read);};
 },[api,path,crew.owner,crew.account,crew.policy.maxAccountValue,revision]);
 const retry=useCallback(()=>setRevision(n=>n+1),[]);
 if(!snapshot)return <div className="funding-step" role="status"><h2>{uiText(error?'Balance unavailable':'Checking your crew balance…')}</h2>{error&&<><p>{uiText(error)}</p><button className="primary" onClick={retry}>{uiText('Try again')}</button></>}</div>;
 const plan=minimumTransfer(snapshot,crew);
 const target=fundingTarget(crew),bridgeAmount=starterBridgeAmount(snapshot,crew,target);
 const payment=plan.transfer>0?<ElysiumFunding compact={compact} crew={crew.account} owner={crew.owner} amount={bridgeAmount} preview={preview} onWallet={onWallet} onRefresh={retry}
    checkAmount={async()=>starterBridgeAmount(await api(path),crew,target)}/>:<button className="primary" disabled={busy} onClick={onRefresh}>{uiText('Continue')}<ArrowRight size={16}/></button>;
 if(compact)return <div className="guided-funding" aria-label={uiText('Fund your crew')}>{payment}</div>;
 return <section className="funding-step" aria-label={uiText('Fund your crew')}>
  <header className="funding-heading"><span className="funding-mark"><Layers size={22}/></span><div>
   <h2>{uiText(plan.transfer?'Fund your crew':'Trading balance ready')}</h2>
   <p>{uiText('USDC on Elysium')} <span aria-hidden="true">→</span> {crew.policy.name}</p>
  </div><img className="funding-print" src="/art/sketches/position-sizing.png" width="220" height="145" alt=""/></header>
  <div className="funding-main">
   {!plan.transfer&&<p className="funding-amount">{format(snapshot.equity)}</p>}
   {payment}
  </div>
  <details className="funding-receipt"><summary>{uiText('Starting balance')}</summary>
   <dl><div><dt>{uiText('Crew minimum')}</dt><dd>{format(MIN_CREW_EQUITY_USDC)}</dd></div>
    <div><dt>{uiText('Already in crew')}</dt><dd>{format(snapshot.equity)}</dd></div>
    {plan.transfer>0&&<div><dt>{uiText('Balance after activation')}</dt><dd>{format(snapshot.equity+Number(bridgeAmount))}</dd></div>}
   </dl>
   <p>{uiText('Orders start at 10 USDC. At 1× leverage the bot uses up to 80% of free margin, so an order needs at least 12.50 USDC before size rounding. You can add more under Account & risk.')}</p>
    {!needsTokens&&<p>{uiText('Your AI scans are already covered.')}</p>}
    {needsTokens&&pricing.data?.elysiumCheckoutReady===false&&<p>{uiText('AI checkout is currently unavailable.')}</p>}
  </details>
  {needsTokens&&<p className="funding-credit-note">{uiText('Paid AI credits start at 5 USDC on Elysium, plus gas.')}</p>}
 </section>;
}
