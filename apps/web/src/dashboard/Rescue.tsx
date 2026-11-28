import {uiText} from "../i18n/language.js";
import React,{useEffect,useRef,useState} from 'react';
import type {Hex} from 'viem';
import type {RescueCut,RescueKind,RescueMargin,RescuePlan,RescuePosition} from '../../../../packages/core/rescue.js';
import {exitAgentStatus,lockExitAgent} from '../auto-exits-wallet.js';
import {applyRescue} from '../rescue-wallet.js';
import {ArrowRight,Check,Crosshair,RefreshCw,Wallet} from '../ui/ProductIcons.js';
import './auto-exits.css';import './rescue.css';
type Props={owner:string;coins:string;api:(path:string)=>Promise<any>;onWallet:()=>void;onBusy:(busy:boolean)=>void;onExits:(coin:string)=>void};
const money=(value:number|null)=>value===null||!Number.isFinite(value)?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:value<1?6:2}).format(value);
const price=(value:number|null)=>value===null?'—':'$'+new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(value);
const pct=(value:number|null)=>value===null||!Number.isFinite(value)?'—':new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(value)+'%';
const amount=(value:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(value);
const choices=(p:RescuePosition):RescueKind[]=>[...(p.addMargin?['margin' as const]:[]),...(p.cut?['cut' as const]:[])];
const outcome=(p:RescuePosition,kind:RescueKind):RescueCut|RescueMargin|null=>kind==='cut'?p.cut:p.addMargin;
const fixable=(p:RescuePosition)=>p.status==='rescue'&&choices(p).length>0;
export function Rescue({owner,coins,api,onWallet,onBusy,onExits}:Props){
 const [plan,setPlan]=useState<RescuePlan|null>(null),[filter,setFilter]=useState(coins),[selected,setSelected]=useState(''),[picked,setPicked]=useState<Record<string,RescueKind>>({});
 const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[password,setPassword]=useState(''),[tick,setTick]=useState(0);
 const [access,setAccess]=useState<ReturnType<typeof exitAgentStatus>>({saved:false,expired:false,unlocked:false,expiresAt:undefined});
 const generation=useRef(0),active=useRef(owner),working=useRef(false),filterRef=useRef(coins);active.current=owner;filterRef.current=filter;
 const current=()=>active.current===owner&&!!owner;
 const shown=(p:RescuePosition,f=filterRef.current)=>f==='all'||f.split(',').includes(p.coin.toUpperCase());
 function readAccess(){if(owner)try{setAccess(exitAgentStatus(owner));}catch(e){setError((e as Error).message);}}
 async function refresh(){
  const version=++generation.current;setLoading(true);
  try{
   const next:RescuePlan=await api('/rescue/plan?coins=all');
   if(version!==generation.current||!current())return null;
   if(next.owner.toLowerCase()!==owner.toLowerCase())throw Error('Wallet session changed. Connect again.');
   setPlan(next);setPicked({});setSelected(previous=>next.positions.some(p=>p.coin===previous&&fixable(p)&&shown(p))?previous:next.positions.find(p=>fixable(p)&&shown(p))?.coin??'');readAccess();return next;
  }finally{if(version===generation.current)setLoading(false);}
 }
 useEffect(()=>{setFilter(coins);},[coins]);
 useEffect(()=>{
  active.current=owner;setPlan(null);setPassword('');setError('');setNotice('');setAccess({saved:false,expired:false,unlocked:false,expiresAt:undefined});
  if(owner)refresh().catch(e=>{if(current())setError(e.message);});
  const hide=()=>lockExitAgent();window.addEventListener('pagehide',hide);
  return()=>{active.current='';generation.current++;lockExitAgent();window.removeEventListener('pagehide',hide);};
 },[owner]);
 useEffect(()=>{const timer=setInterval(()=>setTick(v=>v+1),5000);return()=>clearInterval(timer);},[]);
 const positions=(plan?.positions??[]).filter(p=>shown(p,filter));
 const target=positions.find(p=>p.coin===selected&&fixable(p))??null;
 const kindOf=(p:RescuePosition)=>{const k=picked[p.coin]??p.recommended??choices(p)[0];return k&&outcome(p,k)?k:choices(p)[0];};
 const kind=target?kindOf(target):null;
 const needsPassword=!access.unlocked||access.expired,stale=!!plan&&Date.now()-plan.checkedAt>60000;
 async function rescue(){
  if(working.current||!target||!kind)return;working.current=true;setBusy(true);onBusy(true);setError('');setNotice('');
  try{
   if(stale)throw Error('Prices are over a minute old. Refresh before rescuing.');
   const result=await applyRescue(owner as Hex,password,target,kind,current);
   if(!current())return;
   setNotice(!result.size?uiText("Rescue applied. The position is now closed."):result.distancePct===null?uiText("Rescue applied. Hyperliquid shows no liquidation price now."):uiText("Rescue applied. New distance to liquidation:")+' '+pct(result.distancePct));
   await refresh();
  }catch(e){if(current())setError((e as Error).message.slice(0,600));}
  finally{working.current=false;onBusy(false);if(current()){setBusy(false);setPassword('');readAccess();}}
 }
 function choose(p:RescuePosition,k?:RescueKind){setNotice('');setError('');setSelected(p.coin);if(k)setPicked(v=>({...v,[p.coin]:k}));}
 const needing=positions.filter(p=>p.status==='rescue');
 return <div className="auto-exits rescue" data-refresh-tick={tick}>
  <div className="page-heading"><div><span className="exits-eyebrow"><Crosshair size={15}/>{uiText("Rescue · Your wallet")}</span><h1>{uiText("Pull a position back from liquidation")}</h1><p className="muted">{uiText("Pick a position, check the numbers, then tap Rescue it.")}</p></div></div>
  <p className="exits-explainer">{uiText("Rescue aims to keep the liquidation price at least 15% from the current price, or three usual hourly moves away if that is more. The numbers use Hyperliquid’s margin rules and lean cautious. ")}<span>{uiText("Not financial advice.")}</span></p>
  {!owner?<section className="panel exits-empty"><Wallet size={30}/><h2>{uiText("Connect your trading wallet")}</h2><p>{uiText("Use the wallet where you opened your Hyperliquid positions.")}</p><button className="primary" onClick={onWallet}>{uiText("Connect wallet")}</button></section>:<>
   <div className="exits-toolbar"><span className="rescue-count">{plan?(needing.length?needing.length+uiText(" need a rescue"):uiText("Nothing needs a rescue")):''}</span><button disabled={busy||loading} onClick={()=>{setError('');setNotice('');refresh().catch(e=>setError(e.message));}}><RefreshCw size={15}/>{uiText("Refresh")}</button></div>
   {error&&<div className="exits-message exits-error" role="alert">{uiText(error)}</div>}
   {notice&&<div className="exits-message exits-success" role="status"><Check size={19}/>{notice}</div>}
   {loading&&!plan&&<section className="panel exits-empty" role="status">{uiText("Loading your Hyperliquid positions…")}</section>}
   {!loading&&plan&&!positions.length&&<section className="panel exits-empty"><Crosshair size={30}/><h2>{plan.positions.length?uiText("No open positions match this selection."):uiText("No open positions on this wallet.")}</h2><p>{uiText("Rescue shows here when a position gets close to liquidation.")}</p>{filter!=='all'&&<button onClick={()=>setFilter('all')}>{uiText("Show all positions")}</button>}</section>}
   {plan&&!!positions.length&&!needing.length&&<p className="exits-message rescue-calm" role="status">{uiText("Every position here is at a safe distance from liquidation. Check again when prices move.")}</p>}
   <div className="exits-list" aria-busy={busy||loading}>{positions.map(p=>{
    const open=target?.coin===p.coin,k=fixable(p)?kindOf(p):null,after=k?outcome(p,k):null;
    return <article className={'panel exit-position rescue-position'+(open?' is-selected':'')} key={p.coin} aria-label={p.coin+' '+(p.side==='long'?uiText("Long"):uiText("Short"))}>
     <header><div><h2>{p.coin} <span>{p.side==='long'?uiText("Long"):uiText("Short")}</span></h2><p>{amount(p.size)} {p.coin}{uiText(" · Now ")}{price(p.mark)}{' · '}{p.marginMode==='isolated'?uiText("Isolated margin"):uiText("Cross margin")}</p></div><span className={'exit-status '+(p.status==='safe'?'is-set':p.status==='rescue'?'is-risk':'')}>{p.status==='safe'?uiText("Safe distance"):p.status==='rescue'?uiText("Close to liquidation"):uiText("Check on Hyperliquid")}</span></header>
     <div className="rescue-gauge"><div><span>{uiText("Distance to liquidation")}</span><strong>{pct(p.distancePct)}</strong><small>{p.liquidation===null?uiText("No liquidation price"):uiText("Liquidation at ")+price(p.liquidation)}</small></div><div><span>{uiText("Rescue aims for")}</span><strong>{pct(p.targetPct)}</strong><small>{uiText("15% or three usual hourly moves, whichever is more")}</small></div></div>
     {p.error&&<p className="negative" role="status">{uiText(p.error)}</p>}
     {p.status==='rescue'&&!!choices(p).length&&<fieldset className="rescue-options" disabled={busy}><legend>{uiText("Ways to fix it")}</legend>{choices(p).map(option=>{const o=outcome(p,option)!;return <label className="rescue-option" key={option}><input type="radio" name={'rescue-'+p.coin} checked={k===option} onChange={()=>choose(p,option)}/><span><b>{option==='cut'?uiText("Cut the size"):uiText("Add margin")}{option===p.recommended&&<small>{uiText("Recommended")}</small>}</b>
      <span>{option==='cut'?(p.cut!.closesAll?uiText("Closes the whole position at the market price."):uiText("Closes this much at the market price:")+' '+amount(p.cut!.closeSize)+' '+p.coin+' (≈ '+money(p.cut!.notional)+')'):uiText("Moves this much of your free USDC into the position:")+' '+money(p.addMargin!.amount)}</span>
      <span className="rescue-after">{o.distancePct===null?uiText("After: no liquidation price"):uiText("After, distance to liquidation:")+' '+pct(o.distancePct)}{!o.reachesTarget&&uiText(" · still short of the aim")}</span></span></label>;})}</fieldset>}
     {p.note&&<p className="rescue-note">{uiText(p.note)}</p>}
     {!p.hasStop&&<div className="rescue-stop"><span>{uiText("This position has no stop.")}</span><button disabled={busy} onClick={()=>onExits(p.coin.toUpperCase())}>{uiText("Add a stop")} <span aria-hidden="true">→</span></button></div>}
     {fixable(p)&&!open&&<div className="exit-row-footer"><span>{uiText("Review the numbers before anything changes.")}</span><button disabled={busy} onClick={()=>choose(p)}>{uiText("Review this one")}</button></div>}
     {open&&k&&after&&<section className="rescue-review" aria-label={uiText("Review before you rescue")}>
      <h3>{uiText("Review before you rescue")}</h3>
      <dl className="rescue-compare">
       <div><dt>{uiText("Distance to liquidation")}</dt><dd>{pct(p.distancePct)} <ArrowRight size={15} aria-hidden="true"/> {pct(after.distancePct)}</dd></div>
       <div><dt>{uiText("Liquidation price")}</dt><dd>{price(p.liquidation)} <ArrowRight size={15} aria-hidden="true"/> {after.liquidation===null?uiText("None"):price(after.liquidation)}</dd></div>
       {k==='cut'?<><div><dt>{uiText("Most it closes")}</dt><dd>{amount(p.cut!.closeSize)} {p.coin}</dd><small>≈ {money(p.cut!.notional)}</small></div><div><dt>{uiText("Size after")}</dt><dd>{amount(p.cut!.newSize)} {p.coin}</dd></div></>
       :<><div><dt>{uiText("USDC moved")}</dt><dd>{money(p.addMargin!.amount)}</dd></div><div><dt>{uiText("Free USDC left")}</dt><dd>{money(Math.max(0,(plan?.withdrawable??0)-p.addMargin!.amount))}</dd></div></>}
      </dl>
      <p>{k==='cut'?(p.cut!.closesAll?uiText("This closes the whole position at the market price, right now."):uiText("This closes part of the position at the market price, right now."))+' '+uiText("The fill can be up to 2% worse than the current price, plus a trading fee. It never opens or flips a position."):uiText("This moves USDC inside your Hyperliquid account into this position. It stays in your account, but your other positions have less free USDC to use.")}</p>
      <p className="muted">{uiText("“After” numbers are cautious estimates. Price moves and your other positions can change them.")}</p>
      {needsPassword&&<label className="exits-password">{access.saved&&!access.expired?uiText("Unlock with your auto exits password"):uiText("Set an auto exits password")}<input type="password" autoComplete={access.saved&&!access.expired?'current-password':'new-password'} minLength={12} maxLength={1024} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} aria-describedby="rescue-password-note"/><small id="rescue-password-note">{access.saved&&!access.expired?uiText("Use the password you set on this browser."):uiText("At least 12 characters. This encrypts the trading key on this browser.")}</small></label>}
      <p className="exits-access-note">{!access.saved||access.expired?uiText("Your wallet will approve “HyperHive exits” for up to 180 days. Auto exits and Rescue share this trading key. It can place orders and move margin inside your account. It cannot withdraw."):uiText("Your trading key stays encrypted on this browser. It signs this rescue here.")}</p>
      {stale&&<p role="status">{uiText("Prices are over a minute old. Refresh before rescuing.")}</p>}
      <button className="primary exits-primary" disabled={busy||loading||stale||(needsPassword&&password.length<12)} onClick={rescue}>{busy?uiText("Waiting for wallet or Hyperliquid…"):uiText("Rescue it")}</button>
     </section>}
    </article>;
   })}</div>
  </>}
 </div>;
}
