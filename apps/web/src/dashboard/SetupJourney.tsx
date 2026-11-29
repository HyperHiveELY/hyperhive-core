import {uiText} from "../i18n/language.js";
import {MIN_CREW_EQUITY_USDC} from '../../../../packages/core/domain.js';
import {TradingAcknowledgment} from './TradingAcknowledgment.js';
import {CrewProgress} from './CrewProgress.js';
import {FundingStep} from './FundingStep.js';
import {TokensPage} from './TokensPage.js';
import {type Api} from './ResearchPages.js';
import {ArrowUpRight as UiExternal,Check as UiCheck,Circle as UiPending,Square as UiStatus} from '../ui/ProductIcons.js';
import {nextCrewStep,type ReadinessCheck} from './crew-journey.js';
import React,{useEffect,useRef,useState} from 'react';
import {ArrowRight,Check,ChevronRight,ShieldCheck,Wallet} from '../ui/ProductIcons.js';

/** The five roles, in the order an idea moves through them. Shared by the newcomer home. */
export const crewRoles=[
 {name:'Scouts',kind:'AI · idea finders',text:'Watch your markets and suggest a trade, with the price that would prove it wrong.'},
 {name:'Skeptic',kind:'AI · second opinion',text:'A different AI tries to reject each idea. It can block a trade, never change one.'},
 {name:'Sizer',kind:'Plain code',text:'Turns your weekly risk budget and current market swings into a size. No leverage slider.'},
 {name:'Executor',kind:'Signer · no AI',text:'Places each order with a take-profit and a stop, then runs every exit. It cannot withdraw.'},
 {name:'Auditor',kind:'Record checker',text:'Matches every fill to a signed slip. Anything unmatched stays visible on your record.'},
] as const;

export function CrewExplainer(){
 return <section className="crew-explainer" aria-labelledby="crew-explainer-title">
  <div className="crew-explainer-heading"><h2 id="crew-explainer-title">{uiText("How your crew works")}</h2><a href="/docs">{uiText("Read the docs ")}<UiExternal size={13} className="hh-inline-icon"/></a></div>
  <ol className="crew-roles">{crewRoles.map(r=><li key={r.name}><b>{uiText(r.name)}</b><small>{uiText(r.kind)}</small><p>{uiText(r.text)}</p></li>)}</ol>
  <p className="crew-risk-note" role="note"><ShieldCheck size={17}/><span>{uiText("Trading perps can lose money, up to everything in the crew account. HyperHive shows ")}<i>{uiText("how")}</i>{uiText(" your account was traded, not what it will make. ")}<a href="/risks">{uiText("Risks & limits")}</a></span></p>
 </section>;
}

export function FirstCrewJourney({owner,signerOnline,onWallet,onCreate,onSetup,tour=false,starter}:{starter?:React.ReactNode;owner:string;signerOnline:boolean;onWallet:()=>void;onCreate:()=>void;onSetup:()=>void;tour?:boolean}){
 const steps=['Connect wallet','Build your crew','Fund & start'];
 return <div className="first-crew">
  <section className="journey-card welcome-crew" aria-label={uiText("Set up your first crew")}>
   <ol className="welcome-progress">{steps.map((label,i)=><li key={label} aria-current={i===(owner?1:0)?'step':undefined}>{i===0&&owner?<Check size={15}/>:<span>{i+1}</span>}{uiText(label)}</li>)}</ol>
   {starter?<div className="welcome-express"><img className="welcome-scout" src="/art/sketches/scout-setup.png" alt="" width="300" height="220"/>{starter}</div>:<div className="welcome-layout"><div className="welcome-task">
    <h1>{uiText(owner?'Build your first crew.':'Connect your wallet.')}</h1>
    <p>{uiText(owner?'Choose markets and set limits for your AI scouts. You decide when real trading starts.':'Connect the wallet you want to use with HyperHive. You’ll choose your markets and limits before adding funds.')}</p>
    {owner&&<div className="journey-wallet"><Wallet size={16}/>{uiText('Wallet connected')} <code>{owner.slice(0,8)}…{owner.slice(-5)}</code></div>}
    <button className="primary" onClick={owner?onCreate:onWallet}>{uiText(owner?'Build a crew':'Connect wallet')}<ArrowRight size={17}/></button>
    <small>{uiText('Trading funds come from your wallet in Elysium USDC.')}</small>
   </div><img className="welcome-scout" src="/art/sketches/scout-setup.png" alt="" width="300" height="220"/></div>}
 </section><div className="journey-support"><button onClick={onWallet}><Wallet size={16}/>{owner?uiText("Manage wallet"):uiText("Wallet options")}<ChevronRight size={14}/></button><button onClick={onSetup}><span className={signerOnline?'positive':'muted'}><UiStatus size={9} fill="currentColor" strokeWidth={0}/></span>{uiText("Trading service · ")}{signerOnline?uiText("Online"):uiText("Setup needed")}<ChevronRight size={14}/></button><a href="/docs">{uiText("Read the guide ")}<UiExternal size={13} className="hh-inline-icon"/></a></div>
 {tour&&<a className="tour-invite" href="/demo"><span className="tour-invite-play"><ArrowRight size={18}/></span><span><b>{uiText("Start the demo")}</b><small>{uiText("A 1-minute guided demo with sample money. No wallet needed.")}</small></span></a>}
 <CrewExplainer/></div>;
}

// Quiet re-reads used per crew in this page load, so a flapping check cannot restart the budget.
const connectingPolls=new Map<string,number>();
/** A crew whose only open checks are its signer identity and agent is still being set up, not broken. */
function connectingStep(checks:ReadinessCheck[],next:string){
 const open=checks.filter(c=>!c.ok).map(c=>c.id);
 return next==='service'&&open.length>0&&open.every(id=>id==='identity'||id==='agent')?'connecting':next;
}
export function CrewSetupJourney({guided=false,onChart,api,cfg,onLaunch,ownerNeedsConnection,unlocked=true,sealed=false,backupSaved=true,detail,busy,onModal,onNavigate,onRefresh,onPoll}:{guided?:boolean;onChart?:()=>void;ownerNeedsConnection?:boolean;onLaunch?:(allowApproval:boolean)=>void;api?:Api;cfg?:any;unlocked?:boolean;sealed?:boolean;backupSaved?:boolean;onPoll?:()=>void;detail:any;busy:boolean;onModal:(modal:string)=>void;onNavigate:(view:string)=>void;onRefresh:()=>void}){
 const checks:ReadinessCheck[]=detail.readiness?.checks??[],calculated=nextCrewStep(checks),next=calculated==='fund'&&detail.crew.policy.maxAccountValue<MIN_CREW_EQUITY_USDC?'capMinimum':calculated==='start'&&detail.readiness?.ready!==true?'service':connectingStep(checks,calculated),[expanded,setExpanded]=useState(false);
 // While the signer registers a new crew, re-read it quietly every 10 seconds for up to 5 minutes instead of asking the owner to refresh.
 // Each read costs the API several exchange requests, so this stops on its own; "Check now" stays available.
 const poll=useRef(onPoll);poll.current=onPoll;
 const crewId=detail.crew.id;
 useEffect(()=>{if(next!=='connecting'||!poll.current)return;const timer=setInterval(()=>{if(document.hidden)return;const used=(connectingPolls.get(crewId)??0)+1;connectingPolls.set(crewId,used);if(used>30)clearInterval(timer);else poll.current?.();},10000);return()=>clearInterval(timer);},[next,crewId]);
 useEffect(()=>{
  if(!detail.startPending||!poll.current)return;
  const timer=setInterval(()=>{if(!document.hidden)poll.current?.();},5000);
  return ()=>clearInterval(timer);
 },[crewId,detail.startPending]);
 if(checks.some(c=>c.id==='paper'))return <section className="journey-card crew-activation" aria-label={uiText("Practice trading")}><div className="activation-next"><div><h2>{uiText("Your crew is set up for practice trading.")}</h2><p>{uiText("It trades 100 virtual USDC against live market data with real AI scouts, so you can see how it behaves before risking money. Mainnet trading stays blocked for this crew.")}</p></div><button className="primary" onClick={()=>onNavigate('trading')}>{uiText("Open practice trading")}<ArrowRight size={15}/></button></div></section>;
 if(guided&&!detail.crew.paused)return <section className="crew-flow"><CrewProgress step={4}/><div className="flow-panel">
  <h1>{uiText('Your crew is running.')}</h1><p>{detail.crew.policy.name} · {detail.crew.policy.markets.join(' · ')}</p>
  <p>{uiText('Your crew is looking for trades that meet its rules.')}</p>
  <button className="primary" onClick={onChart}>{uiText('View trading chart')}</button>
  <button className="inline-link" disabled={busy} onClick={()=>onModal('pause')}>{uiText('Pause trading')}</button>
 </div></section>;
 if(detail.startPending&&detail.crew.paused)return <section className="crew-flow">{guided&&<CrewProgress step={3}/>}<div className="flow-panel" role="status">
  <h2>{uiText('Starting your crew…')}</h2><p>{uiText('Your start request is signed. Waiting for the trading service to confirm.')}</p>
  <button className="inline-link" disabled={busy} onClick={onRefresh}>{uiText('Refresh checks')}</button>
  {guided&&<button className="inline-link" disabled={busy} onClick={()=>onModal('pause')}>{uiText('Pause trading')}</button>}
 </div></section>;
 if(guided&&next==='fund'&&api)return <section className="crew-flow"><CrewProgress step={2}/>
  <FundingStep key={crewId} compact api={api} detail={detail} busy={busy} preview={cfg?.designPreview===true}
   onWallet={()=>onModal('owner')} onRefresh={onRefresh}/>
 </section>;
 const done=(id:string)=>checks.find(c=>c.id===id)?.ok===true;
 const ready=detail.readiness?.ready===true&&next==='start';
 const tasks=[{key:'fund',label:'Trading balance',done:done('funded')&&done('cap')},{key:'tokens',label:detail.readiness?.aiTestingExempt||detail.readiness?.aiTrial?.active?'AI usage':'AI Tokens',done:done('tokens')},{key:'approve',label:'Trading access',done:done('agent')},{key:'start',label:'Start trading',done:!detail.crew.paused&&ready}];
 const copy:Record<string,[string,string,string,()=>void]>={
  access:['Trading acknowledgment','','',onRefresh],
  fund:['Add your trading balance','Fund with USDC on Elysium. Relay delivers your trading balance to the crew on HyperCore.','Fund trading account',()=>onModal('fund')],
  capMinimum:['Your account limit is below the crew minimum','Review a new policy with an account limit of at least 10 USDC before adding funds.','Review trading rules',()=>onModal('renew')],
  limits:['Your balance exceeds the account limit','Withdraw the excess or review a new signed policy in Account & access.','Review account',()=>onModal('account')],
  margin:['Free up trading margin','Review your positions and open orders before starting new trades.','Review account',()=>onModal('account')],
  account:['Review your trading account',checks.filter(c=>!c.ok&&['policy','journal','record'].includes(c.id)).map(c=>c.label).join(' · '),'Review account',()=>onModal('account')],
  tokens:['Add Tokens for your scouts','Tokens pay for the AI that looks for trade ideas. 1 USDC buys 1,000 Tokens, shared across all your crews.','Get Tokens',()=>onNavigate('tokens')],
  approve:[unlocked||sealed?'Give your crew trading access':'Unlock your trading account',unlocked||sealed?'You approve a trading-only key for up to 180 days. It can place and close orders within your policy. It cannot withdraw or transfer your funds.':'Use the encrypted crew backup you saved to approve trading access.',unlocked?'Review agent approval':'Unlock trading account',()=>onModal(unlocked?'approve':'restore')],
  connecting:['Connecting your AI trader','HyperHive’s signer is setting up this crew’s trading key. This usually takes a minute or two, and this page updates by itself.','Check now',onRefresh],
  service:['A check needs attention',checks.filter(c=>!c.ok).map(c=>c.label).join(' · ')||'Waiting for the latest account checks.','Review service settings',()=>onNavigate('setup')],
  start:[detail.crew.paused?'Your crew is ready.':'Trading is active.',detail.crew.paused?'Review your limits once more, then sign to start trading with real funds.':'Your crew is trading. Pausing stops new entries; stops and exits keep running.',detail.crew.paused?'Review & start trading':'Review account',()=>onModal(detail.crew.paused?'start':'account')],
 };
 const [title,description,label,action]=copy[next];
 // A sealed crew can approve from here: Start asks the owner wallet to unlock it first.
 const canLaunch=onLaunch&&detail.crew.paused&&(ready||next==='approve'&&(unlocked||sealed)&&checks.every(c=>c.ok||c.id==='agent'));
 const launchReview=canLaunch&&<div className="activation-next"><div>
  <h2>{uiText('Start your crew')}</h2>
  {guided&&detail.state?.marginSummary?.accountValue!=null&&<p>{uiText('Trading balance')} · {Number(detail.state.marginSummary.accountValue).toLocaleString(undefined,{maximumFractionDigits:2})} USDC</p>}
  <p><b>{detail.crew.policy.markets.join(' · ')}</b> · {uiText('Weekly risk budget')} {detail.crew.policy.weeklyBudget} USDC · {uiText('Account limit')} {detail.crew.policy.maxAccountValue} USDC</p>
  {next==='approve'&&<><p>{uiText('Authorize the trading agent to place and close orders until your policy expires. It cannot withdraw funds.')}</p>
   <p>{uiText('Expires')} {new Date(detail.crew.policy.expiresAt).toLocaleDateString()} {cfg?.builder&&<>· {uiText('Builder fee approval cap')} 0.05%</>}</p>
   <details><summary>{uiText('Trading agent')}</summary><code className="journey-address">{detail.identity?.agent}</code>{cfg?.builder&&<code className="journey-address">{cfg.builder}</code>}</details></>}
  <p>{uiText('Your signature starts real trading. Losses can exceed your weekly risk budget.')}</p>
 </div><button className="primary" disabled={busy} onClick={()=>onLaunch(next==='approve')}>{uiText(busy?'Waiting…':ownerNeedsConnection?'Connect or unlock wallet':guided?'Start trading':next==='approve'?'Approve & start trading':'Sign & start trading')}<ArrowRight size={15}/></button></div>;
 return <div className={guided?'crew-flow':undefined}>{guided&&<CrewProgress step={next==='fund'?2:3}/>}<section className="journey-card crew-activation" aria-label={uiText("Crew activation")}><div className="activation-heading"><span className="guided-eyebrow">{detail.crew.paused?uiText("Get your crew ready"):uiText("Crew status")}</span><button className="inline-link" disabled={busy} onClick={onRefresh}>{uiText("Refresh checks")}</button></div>{!guided&&<ol className="activation-rail">{tasks.map((task,i)=><li key={task.key} aria-current={next===task.key||next==='connecting'&&task.key==='approve'?'step':undefined} className={task.done?'complete':next===task.key||next==='connecting'&&task.key==='approve'?'current':''}><span>{task.done?<Check size={13}/>:i+1}</span>{uiText(task.label)}</li>)}</ol>}{next==='access'&&api?<div className="activation-next"><TradingAcknowledgment key={detail.crew.owner} api={api} onEligibility={eligible=>{if(eligible)onRefresh();}}/></div>:next==='fund'&&api?<FundingStep key={detail.crew.id} preview={cfg?.designPreview===true} onWallet={()=>onModal('owner')} api={api} detail={detail} busy={busy} onRefresh={onRefresh}/>:next==='tokens'&&api?<TokensPage api={api} owner={detail.crew.owner} cfg={cfg} compact onConnect={()=>onModal('owner')} onPaid={onRefresh}/>:launchReview||<div className="activation-next"><div><h2>{uiText(title)}</h2><p>{uiText(description)}</p></div><button className="primary" disabled={busy||(next==='start'&&!ready)} onClick={action}>{uiText(label)}<ArrowRight size={15}/></button></div>}<button className="journey-check-toggle" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{checks.filter(c=>c.ok).length}{uiText(" of ")}{checks.length}{uiText(" checks passed ")}<ChevronRight size={14}/></button>{expanded&&<div className="journey-checks">{checks.length?checks.map(c=><div key={c.id}><span className={c.ok?'positive':'muted'}>{c.ok?<UiCheck size={13}/>:<UiPending size={13}/>}</span>{uiText(c.label)}</div>):<p>{uiText("Waiting for readiness data.")}</p>}</div>}</section></div>;
}
