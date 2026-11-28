import React,{useCallback,useEffect,useRef,useState} from 'react';
import {MIN_CREW_EQUITY_USDC} from '../../../../packages/core/domain.js';
import {getLanguage,uiText} from '../i18n/language.js';
import {ArrowRight,ArrowUpRight,Check,Copy} from '../ui/ProductIcons.js';
import {activeExternalWallet,ownerWalletStatus} from '../wallet.js';
import {useResource,type Api} from './ResearchPages.js';
import {ElysiumFunding} from './ElysiumFunding.js';
import {minimumTransfer,starterBridgeAmount,type FundingSnapshot} from './funding-plan.js';

const venue='https://app.hyperliquid.xyz/trade';
const format=(value:number)=>value.toLocaleString(getLanguage(),{maximumFractionDigits:6})+' USDC';
type Props={api:Api;detail:any;busy:boolean;preview:boolean;onWallet:()=>void;onFund:(amount:string)=>Promise<void>;onRefresh:()=>void};

export function FundingStep({api,detail,busy,preview,onWallet,onFund,onRefresh}:Props){
 const crew=detail.crew, path='/crews/'+crew.id+'/funding';
 const [snapshot,setSnapshot]=useState<FundingSnapshot|null>(null);
 const [error,setError]=useState(''),[revision,setRevision]=useState(0);
 const [opened,setOpened]=useState(false),[copied,setCopied]=useState(false);
 const [reviewing,setReviewing]=useState(false),[submitted,setSubmitted]=useState(false);
 const [otherSource,setOtherSource]=useState<boolean|null>(null);
 const [useVenue,setUseVenue]=useState(false);
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
 const needsTokens=!detail.readiness?.aiTestingExempt&&!detail.readiness?.checks?.find((c:any)=>c.id==='tokens')?.ok;
 const pricing=useResource(needsTokens?'/tokens/pricing':null,api);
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
 if(!snapshot)return <div className="funding-step" role="status"><h2>{uiText(error?'Balance unavailable':'Checking your Hyperliquid balance…')}</h2>{error&&<><p>{uiText(error)}</p><button className="primary" onClick={retry}>{uiText('Try again')}</button></>}</div>;
 const plan=minimumTransfer(snapshot,crew);
 const external=activeExternalWallet();
 const same=(address?:string|null)=>address?.toLowerCase()===crew.owner.toLowerCase();
 const saved=ownerWalletStatus();
 const builtIn=!same(external?.address)&&same(saved.address);
 const canSign=preview||same(external?.address)||(builtIn&&saved.unlocked);
 const deposit=plan.shortfall>0;
 const direct=deposit&&(otherSource??(builtIn&&snapshot.available===0));
 const elysium=plan.transfer>0&&!useVenue;
 const bridgeAmount=starterBridgeAmount(snapshot,crew);
 const recipient=direct?crew.account:crew.owner;
 async function sign(){
  if(!canSign||reviewing||submitted||deposit)return;
  setReviewing(true);setError('');
  try{
   await onFund(String(plan.transfer));
   if(mounted.current){setSubmitted(true);onRefresh();}
  }catch(e){if(mounted.current){setError((e as Error).message);}}
  finally{if(mounted.current)setReviewing(false);}
 }
 return <section className="funding-step" aria-label={uiText('Fund your crew')}>
  <div className="funding-main">
   <span className="guided-eyebrow">{uiText(elysium?'Elysium USDC':'HyperCore USDC')}</span>
   <h2>{uiText(elysium?'Fund your crew from Elysium':direct?'Send directly to your crew':deposit?'Fund your Hyperliquid balance':plan.transfer?'Transfer to your crew':'Trading balance ready')}</h2>
   <p className="funding-amount">{format(elysium?Number(bridgeAmount):direct?plan.transfer:deposit?plan.incoming:plan.transfer||snapshot.equity)}</p>
   {elysium?<ElysiumFunding crew={crew.account} owner={crew.owner} amount={bridgeAmount} preview={preview} onWallet={onWallet} onRefresh={retry}
    checkAmount={async()=>starterBridgeAmount(await api(path),crew)}/>:deposit?<><p>{uiText(direct?'In your funded Hyperliquid account, choose Send, select USDC, and send the displayed amount on HyperCore. Your crew detects the deposit automatically.':builtIn?'Connect MetaMask or sign in on Hyperliquid. Deposit USDC if needed, then choose Send and use the owner address below.':'On Hyperliquid, connect the wallet shown below and choose Deposit. Return here once your USDC is available for perpetuals trading.')}</p>
    <div className="funding-recipient"><span>{uiText(direct?'Send to this crew on HyperCore':builtIn?'Send to this owner on HyperCore':'Use this wallet on Hyperliquid')}</span>
     <code>{recipient}</code><button type="button" className="inline-link" onClick={async()=>{try{await navigator.clipboard.writeText(recipient);setCopied(true);}catch{setError('Copy unavailable. Select the address to copy it.');}}}>{copied?<Check size={14}/>:<Copy size={14}/>}{uiText(copied?'Address copied':'Copy address')}</button>
    </div>
    <a className="primary" href={venue} target="_blank" rel="noreferrer" onClick={()=>setOpened(true)}>{uiText(opened?'Reopen Hyperliquid':direct||builtIn?'Open Hyperliquid to send':'Open Hyperliquid to deposit')}<ArrowUpRight size={16}/></a>
    <small role="status">{uiText(opened?'Waiting for your deposit. Your balance updates automatically.':'We check your balance when you return.')}</small>
    <button type="button" className="inline-link funding-route" onClick={()=>{setOtherSource(!direct);setOpened(false);setCopied(false);}}>{uiText(direct?'Use my owner balance instead':'Send from another Hyperliquid account')}</button>
   </>:plan.transfer>0?<><p>{uiText('Your owner wallet will send this amount on HyperCore. Trading starts after you approve access and sign Start.')}</p>
    <dl className="funding-signers"><dt>{uiText('From · owner')}</dt><dd><code>{crew.owner}</code></dd><dt>{uiText('To · trading account')}</dt><dd><code>{crew.account}</code></dd></dl>
    <button className="primary" disabled={busy||reviewing||submitted} onClick={canSign?sign:onWallet}>{uiText(!canSign?(builtIn?'Unlock owner wallet':'Connect owner wallet'):submitted?'Waiting for the crew balance…':reviewing?'Waiting for wallet or network…':'Sign crew transfer')}<ArrowRight size={16}/></button></>:<button className="primary" disabled={busy} onClick={onRefresh}>{uiText('Continue')}<ArrowRight size={16}/></button>}
   {plan.transfer>0&&<button className="inline-link funding-route" onClick={()=>setUseVenue(!useVenue)}>{uiText(elysium?'Use an existing HyperCore balance':'Fund with Elysium USDC')}</button>}
   {error&&<p role="alert">{uiText(error)}</p>}
  </div>
  <aside className="funding-receipt"><h3>{uiText('Starting balance')}</h3>
   <dl><div><dt>{uiText('Crew minimum')}</dt><dd>{format(MIN_CREW_EQUITY_USDC)}</dd></div>
    <div><dt>{uiText('Already in crew')}</dt><dd>{format(snapshot.equity)}</dd></div>
    {!elysium&&<div><dt>{uiText('Available on Hyperliquid')}</dt><dd>{format(snapshot.available)}</dd></div>}
    {elysium&&<div><dt>{uiText('Balance after activation')}</dt><dd>{format(snapshot.equity+Number(bridgeAmount))}</dd></div>}
    {!elysium&&!direct&&plan.ownerActivation>0&&<div><dt>{uiText('Owner activation')}</dt><dd>{format(plan.ownerActivation)}</dd></div>}
    {!elysium&&plan.crewActivation>0&&<div><dt>{uiText('Crew activation')}</dt><dd>{format(plan.crewActivation)}</dd></div>}
   </dl>
   {needsTokens&&<p className="funding-credit-note">{uiText('Paid AI credits start at 5 USDC on Elysium, plus gas.')}</p>}
   <details><summary>{uiText('What else do I need?')}</summary><p>{uiText('Orders start at 10 USDC. At 1× leverage the bot uses up to 80% of free margin, so an order needs at least 12.50 USDC before size rounding. You can add more under Account & risk.')}</p>
    {!needsTokens&&<p>{uiText('Your AI scans are already covered.')}</p>}
    {needsTokens&&pricing.data?.elysiumCheckoutReady===false&&<p>{uiText('AI checkout is currently unavailable.')}</p>}
    <a href="https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading" target="_blank" rel="noreferrer">{uiText('Official deposit guide ↗')}</a>
   </details>
  </aside>
 </section>;
}
