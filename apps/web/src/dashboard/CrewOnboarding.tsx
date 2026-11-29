import React,{useRef,useState} from 'react';
import type {CrewDraft} from '../../../../packages/ai/crew-draft.js';
import type {ModelChoice} from '../../../../packages/ai/crew-models.js';
import type {CrewSetup,EntryStrategy} from '../../../../packages/core/entry-strategy.js';
import {uiText} from '../i18n/language.js';
import {ArrowRight,Check} from '../ui/ProductIcons.js';
import {QuickStart,type QuickStartInput} from './QuickStart.js';
import {CrewProgress} from './CrewProgress.js';
import {ModelLogo} from './ModelPicker.js';
import {noteText} from './CrewSentence.js';
import {TradingAcknowledgment} from './TradingAcknowledgment.js';
import {useResource,type Api} from './ResearchPages.js';
import './crew-onboarding.css';

export type StrategyDraft=CrewDraft & {strategy:EntryStrategy;startingAmount:number};
const examples=['Watch HYPE only. Buy a breakout when a 15m candle closes above $39.80. Start with 25 USDC and risk 5 USDC a week.','Follow BTC and ETH trends with 50 USDC. Risk 10 USDC a week.'];
const lensNames={trend:'Trends',crowding:'Crowded trades',levels:'Breakouts',reversion:'Pullbacks to normal',volbreak:'Sudden big moves'};
export function strategyLines(rule:EntryStrategy){
 const trigger=rule.trigger;
 return [rule.lenses.map(s=>uiText(lensNames[s])).join(' · '),uiText(rule.side==='long'?'Long only':rule.side==='short'?'Short only':'Long or short'),trigger?[trigger.interval,uiText(trigger.direction==='above'?'candle crosses above':'candle crosses below'),'$'+trigger.price].join(' '):uiText('No price trigger')].join(' · ');
}
type Turn={user:string;answer:string};
type Props={api:Api;connected:boolean;busy:boolean;onWallet:()=>void;markets:{name:string}[];onFund:(input:QuickStartInput,setup:CrewSetup)=>Promise<void>;onAdvanced:()=>void;onCreate:(draft:StrategyDraft,setup:CrewSetup)=>Promise<void>};
export function CrewOnboarding({api,connected,busy,onWallet,markets,onFund,onAdvanced,onCreate}:Props){
 const collection=useResource(connected?'/onboarding/models':null,api);
 const models:ModelChoice[]=collection.data?.models??[];
 const [chosen,choose]=useState(''),[chat,setChat]=useState(false),[turns,setTurns]=useState<Turn[]>([]),[input,setInput]=useState(''),[draft,setDraft]=useState<StrategyDraft|null>(null);
 const [error,setError]=useState(''),[working,setWorking]=useState(false),[eligible,setEligible]=useState(false);
 const lock=useRef(false),box=useRef<HTMLTextAreaElement>(null);
 const scout=models.find(m=>m.id===(chosen||collection.data?.defaults.scout))??models[0];
 const reviewers=models.filter(m=>m.provider!==scout?.provider);
 const reviewer=reviewers.find(m=>m.id===collection.data?.defaults.skeptic)??reviewers[0];
 const pair=scout&&reviewer?{scout:scout.id,skeptic:reviewer.id,quote:collection.data.quote}:null;
 const [amountStep,setAmountStep]=useState(false);
 const step=!connected?0:amountStep||chat?2:1;
 async function fund(input:QuickStartInput){
  if(!pair||lock.current)return;
  lock.current=true;setWorking(true);setError('');
  try{await onFund(input,{models:pair,strategy:{lenses:['trend','crowding','levels'],side:'either',trigger:null}});}
  catch(e){setError((e as Error).message);if((e as {status?:number}).status===409){collection.reload();setAmountStep(false);}}
  finally{lock.current=false;setWorking(false);}
 }
 function clear(){setTurns([]);setDraft(null);setInput('');setError('');}
 async function send(){
  const text=input.trim();if(!text||!pair||lock.current||busy||turns.length>=8)return;
  lock.current=true;setWorking(true);setError('');setDraft(null);
  try{
   const result=await api('/crews/draft',{messages:[...turns.map(t=>t.user),text],models:pair});
   const next:StrategyDraft=result.draft;
   const answer=next.markets.join(' · ')+' — '+strategyLines(next.strategy);
   setTurns([...turns,{user:text,answer}]);setDraft(next);setInput('');
  }catch(e){const ex=e as Error & {status?:number};
   if(ex.status===422){setTurns([...turns,{user:text,answer:ex.message}]);setInput('');}else setError(ex.message);
   if(ex.status===409){collection.reload();setChat(false);}
  }finally{lock.current=false;setWorking(false);}
 }
 async function approve(){
  if(!draft||!pair||!eligible||lock.current||input.trim())return;
  lock.current=true;setWorking(true);setError('');
  try{await onCreate(draft,{models:pair,strategy:draft.strategy});}catch(e){setError((e as Error).message);if((e as {status?:number}).status===409){collection.reload();setChat(false);setDraft(null);}}
  finally{lock.current=false;setWorking(false);}
 }
 const blocked=busy||working;
 return <section className="crew-flow"><CrewProgress step={step}/>
 <div className="flow-layout"><div className="flow-intro"><h1>{uiText(['Connect your wallet.','Choose your AI crew.',chat?'Tell it how to trade.':'Fund your crew'][step])}</h1>
 <p>{uiText(['Your wallet is your HyperHive account. Sign in to build your first crew.','Your Scout looks for trades. A Skeptic from a different provider reviews each idea.',chat?'Describe the markets, entry signal and budget. You can revise the draft before approving it.':'Your crew trades from its own account. You control how much goes into it.'][step])}</p>
 <img src={'/art/sketches/'+['cube-print','skeptic-review','scout-setup'][step]+'.png'} alt=""/></div>
 <div className="flow-panel">{!connected?<button className="primary" onClick={onWallet} disabled={busy}>{uiText('Connect wallet')}<ArrowRight size={16}/></button>:amountStep?<><div className="flow-chathead"><b>{scout?.name} + {reviewer?.name}</b><button className="inline-link" disabled={blocked} onClick={()=>setAmountStep(false)}>{uiText('Change crew')}</button></div><QuickStart api={api} markets={markets} busy={blocked} onStart={fund}/></>:!chat?<><h2>{uiText('Choose your Scout')}</h2>
 {collection.loading&&<p role="status">{uiText('Loading models…')}</p>}
 {(collection.error||(!collection.loading&&!pair))&&<p role="alert">{uiText(collection.error||'An independent model pair is unavailable.')} <button onClick={collection.reload}>{uiText('Try again')}</button></p>}
 <div className="flow-models">{models.map(m=><button type="button" disabled={blocked} key={m.id} aria-pressed={m.id===scout?.id} onClick={()=>{choose(m.id);setDraft(null);setTurns([]);}}><ModelLogo provider={m.provider}/><span><b>{m.name}</b><small>{m.exampleTokens} {uiText('Tokens / example analysis')}</small></span>{m.id===scout?.id&&<Check size={17}/>}</button>)}</div>
 <p>{uiText('The starter crew watches available BTC, ETH and HYPE markets for trends, crowding and breakouts.')}</p>{reviewer&&<p>{uiText('Skeptic')} · {reviewer.name}</p>}<button className="primary" disabled={blocked||!pair} onClick={()=>{setAmountStep(true);setError('');}}>{uiText('Choose amount')}<ArrowRight size={16}/></button><button className="inline-link" disabled={blocked} onClick={()=>{setChat(true);setError('');}}>{uiText('Customize strategy')}</button><button className="inline-link" disabled={blocked} onClick={onAdvanced}>{uiText('Advanced crew builder')}</button></>:<>
 <div className="flow-chathead"><h2>{uiText('Strategy chat')}</h2><button className="inline-link" disabled={blocked} onClick={()=>setChat(false)}>{scout?.name}</button></div>
 {!turns.length&&<div className="flow-examples">{examples.map(example=><button disabled={blocked} key={example} onClick={()=>{setInput(uiText(example));box.current?.focus();}}>{uiText(example)}</button>)}</div>}
 <div aria-live="polite" className="flow-turns">{turns.map((t,i)=><React.Fragment key={i}><p className="flow-user"><small>{uiText('You')}</small>{t.user}</p><p><small>{uiText('Scout')}</small>{uiText(t.answer)}</p></React.Fragment>)}</div>
 {turns.length<8?<form onSubmit={e=>{e.preventDefault();void send();}}><textarea ref={box} aria-label={uiText('Strategy message')} placeholder={uiText(turns.length?'Change a rule…':'What should your crew look for?')} maxLength={500} value={input} disabled={blocked} onChange={e=>setInput(e.target.value)}/><button disabled={!input.trim()||blocked} type="submit">{uiText(working?'Waiting…':'Send')}</button></form>:<button disabled={blocked} onClick={clear}>{uiText('Start a new draft')}</button>}
 {draft&&<div className="flow-review"><h3>{draft.name}</h3><p>{draft.markets.join(' · ')} · {strategyLines(draft.strategy)}</p><dl>{[['Plan',draft.plan==='pro'?'Pro':'Crew'],['Starting funds',draft.startingAmount+' USDC'],['Weekly risk budget',draft.weeklyBudget+' USDC'],['Account limit',draft.maxAccountValue+' USDC']].map(([k,v])=><div key={k}><dt>{uiText(k)}</dt><dd>{v}</dd></div>)}</dl>
 {draft.notes.length>0&&<details><summary>{uiText('What I assumed or changed')}</summary>{draft.notes.map(n=><p key={n.id}>{noteText(n)}</p>)}</details>}
 <TradingAcknowledgment api={api} onEligibility={setEligible}/><p>{uiText('Review funding next. Your crew starts after you sign Start trading.')}</p>
 <button className="primary" disabled={blocked||!eligible||!!input.trim()} onClick={()=>void approve()}>{uiText('Review funding')}<ArrowRight size={16}/></button></div>}</>}
 {error&&<p role="alert" className="negative">{uiText(error)}</p>}</div></div></section>;
}
