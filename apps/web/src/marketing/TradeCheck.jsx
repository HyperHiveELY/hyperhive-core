import {uiText,getLanguage} from "../i18n/language.js";
import React,{useEffect,useRef,useState} from 'react';
import './trade-check.css';

const quick=['BTC','ETH','SOL','HYPE'];
const fallbackCap=50;
const money=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:value<1?6:2}).format(value);
const percent=value=>value.toFixed(value<1?2:1);
const stopValue=text=>text.trim()===''?null:Number(text.trim().replace(/[$,\s]/g,''));
async function request(url,options={}){
 const response=await fetch(url,{...options,signal:options.signal??AbortSignal.timeout(45000)});
 const body=await response.json();
 if(!response.ok)throw Error(response.status===429?'Too many checks. Try again in an hour.':body.error??'The Skeptic is busy, try again soon');
 return body;
}
/** Read a prefilled trade from /scan?mode=check&m=COIN&side=long|short&lev=5&stop=PRICE. */
export function prefilledTrade(search){
 const query=new URLSearchParams(search),lev=Number(query.get('lev')),stop=Number(query.get('stop'));
 return {market:query.get('m'),side:query.get('side')==='short'?'short':'long',leverage:Number.isInteger(lev)&&lev>=1?lev:5,stop:stop>0?String(stop):''};
}

function StopLine({result:r}){
 const at=r.stopPx===null?'':money(r.stopPx);
 if(r.stopWarning==='missing')return <li className="is-warning"><strong>{uiText("You have no stop.")}</strong><span>{uiText("Without one, a bad move can run all the way to liquidation.")}</span></li>;
 if(r.stopWarning==='wrong-side')return <li className="is-warning"><strong>{uiText("Your stop at ")}{at}{uiText(" is on the wrong side.")}</strong><span>{r.side==='long'?uiText("For a long, the stop must be below the current price."):uiText("For a short, the stop must be above the current price.")}</span></li>;
 if(r.stopWarning==='beyond-liquidation')return <li className="is-warning"><strong>{uiText("Your stop at ")}{at}{uiText(" is past your liquidation price.")}</strong><span>{uiText("You would be liquidated before it fires.")}</span></li>;
 if(r.stopWarning==='inside-noise')return <li className="is-warning"><strong>{uiText("Your stop at ")}{at}{uiText(" is only ")}{percent(r.stopPct)}{uiText("% away.")}</strong><span>{uiText("That is inside one hour of normal price swings, so noise alone could close you out.")}</span></li>;
 return <li><strong>{uiText("Your stop at ")}{at}{uiText(" is ")}{percent(r.stopPct)}{uiText("% away.")}</strong><span>{uiText("It sits outside normal one-hour price swings.")}</span></li>;
}

export default function TradeCheck({markets,loadingMarkets,marketError,reloadMarkets}){
 const [initial]=useState(()=>prefilledTrade(location.search));
 const [market,setMarket]=useState(initial.market?.toUpperCase()??'BTC'),[search,setSearch]=useState('');
 const [side,setSide]=useState(initial.side),[leverage,setLeverage]=useState(initial.leverage),[stop,setStop]=useState(initial.stop);
 const [caps,setCaps]=useState({}),[stopError,setStopError]=useState(''),[error,setError]=useState('');
 const [busy,setBusy]=useState(false),[step,setStep]=useState(0),[result,setResult]=useState(null);
 const active=useRef(null),progress=useRef(null),picker=useRef(null),resultTitle=useRef(null),stopInput=useRef(null);
 const cap=caps[market]??fallbackCap,lev=Math.min(leverage,cap);
 useEffect(()=>{
  const controller=new AbortController();
  request('/api/second-opinion/markets',{signal:controller.signal}).then(data=>setCaps(Object.fromEntries((data.markets??[]).map(m=>[m.name,m.maxLeverage])))).catch(()=>{});
  return()=>{controller.abort();active.current?.abort();clearTimeout(progress.current);};
 },[]);
 useEffect(()=>{
  // Fall back to BTC when a linked coin is not in the current list.
  if(markets.length&&!markets.includes(market)){
   const match=markets.find(coin=>coin.toUpperCase()===market.toUpperCase());
   if(match)setMarket(match);else{setMarket(markets.includes('BTC')?'BTC':markets[0]);if(initial.market)setError('That coin is not in the current list. Choose another coin.');}
  }
 },[markets]);
 useEffect(()=>{if(result)resultTitle.current?.focus();},[result]);
 function reset(){setResult(null);setError('');}
 function choose(coin){setMarket(coin);reset();}
 async function check(){
  if(active.current||!markets.includes(market))return;
  const stopPx=stopValue(stop);
  if(stopPx!==null&&!(stopPx>0&&Number.isFinite(stopPx))){setStopError('Enter a price above 0, or leave it empty.');stopInput.current?.focus();return;}
  setStopError('');
  const controller=new AbortController();active.current=controller;
  setBusy(true);setStep(0);reset();
  const url=new URL(location.href);
  for(const [key,value] of Object.entries({mode:'check',m:market,side,lev:String(lev),stop:stopPx===null?'':String(stopPx)}))value?url.searchParams.set(key,value):url.searchParams.delete(key);
  history.replaceState(null,'',url);
  progress.current=setTimeout(()=>setStep(1),1500);
  try{
   const data=await request('/api/second-opinion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({market,side,leverage:lev,stop:stopPx}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])});
   if(!controller.signal.aborted)setResult(data);
  }catch(e){if(!controller.signal.aborted)setError(e.name==='TimeoutError'?'This check took too long. Try again.':e.message||'The Skeptic is busy, try again soon');}
  finally{clearTimeout(progress.current);if(active.current===controller){active.current=null;setBusy(false);}}
 }
 function another(){reset();picker.current?.focus();}
 const filtered=markets.filter(coin=>coin.toLowerCase().includes(search.trim().toLowerCase()));
 const take=result?.verdict==='Would take it';
 return <div className="scan-workbench">
  <form className={'scan-picker'+(result?' scan-picker--result':'')} onSubmit={event=>{event.preventDefault();void check();}} noValidate>
   <fieldset disabled={busy||loadingMarkets||Boolean(marketError)}>
    <legend>{uiText("Your trade")}</legend>
    <div className="scan-quick">{quick.map(coin=><button key={coin} type="button" aria-pressed={market===coin} disabled={!markets.includes(coin)} onClick={()=>choose(coin)}>{coin}</button>)}</div>
    <label htmlFor="check-search">{uiText("Find a coin")}</label>
    <input ref={picker} id="check-search" type="search" placeholder={uiText("Search coins")} value={search} onChange={event=>setSearch(event.target.value)} autoComplete="off"/>
    <label htmlFor="check-market" className="site-sr">{uiText("Coin to check")}</label>
    <select id="check-market" value={market} onChange={event=>choose(event.target.value)}>
     {!filtered.includes(market)&&markets.includes(market)&&<option value={market}>{market}{uiText(" (selected)")}</option>}
     {filtered.map(coin=><option key={coin} value={coin}>{coin}</option>)}
    </select>
    {search&&<p className="scan-hint" role="status">{filtered.length?("" + String(filtered.length) + uiText(" matching coins")):uiText("No matching coins. Try another search.")}</p>}
    <p className="check-label" id="check-side-label">{uiText("Direction")}</p>
    <div className="check-sides" role="group" aria-labelledby="check-side-label">
     <button type="button" aria-pressed={side==='long'} onClick={()=>{setSide('long');reset();}}>{uiText("Long")}<span>{uiText("Price goes up")}</span></button>
     <button type="button" aria-pressed={side==='short'} onClick={()=>{setSide('short');reset();}}>{uiText("Short")}<span>{uiText("Price goes down")}</span></button>
    </div>
    <label htmlFor="check-leverage" className="check-label check-label--split"><span>{uiText("Leverage")}</span><strong>{lev}×</strong></label>
    <input id="check-leverage" className="check-range" type="range" min="1" max={cap} step="1" value={lev} aria-valuetext={`${lev}×`} onChange={event=>{setLeverage(Number(event.target.value));reset();}}/>
    <p className="check-range-ends" aria-hidden="true"><span>1×</span><span>{cap}×</span></p>
    <label htmlFor="check-stop" className="check-label">{uiText("Your stop price")} <span>{uiText("(optional)")}</span></label>
    <input ref={stopInput} id="check-stop" type="text" inputMode="decimal" placeholder={uiText("Leave empty if you have none")} value={stop} onChange={event=>{setStop(event.target.value);setStopError('');reset();}} autoComplete="off" aria-invalid={Boolean(stopError)} aria-describedby={stopError?'check-stop-error':'check-stop-help'}/>
    {stopError?<p className="check-field-error" id="check-stop-error" role="alert">{uiText(stopError)}</p>:<p className="scan-hint check-hint-tight" id="check-stop-help">{uiText("The price where you would close to cut the loss.")}</p>}
    <button className="scan-submit" type="submit" disabled={!markets.includes(market)}>{busy?uiText("Checking…"):uiText("Check my trade")}<span aria-hidden="true">↗</span></button>
   </fieldset>
   {loadingMarkets&&<p role="status" className="scan-hint">{uiText("Loading coins…")}</p>}
   {marketError&&<div role="alert" className="scan-error"><p>{uiText(marketError)}</p><button type="button" onClick={()=>void reloadMarkets()}>{uiText("Reload coins")}</button></div>}
   <p className="scan-hint">{uiText("Free. No signup. Usually ready in about 10 seconds.")}</p>
  </form>
  <div className="scan-read" aria-busy={busy}>
   {busy?<div className="scan-progress" role="status" aria-live="polite">
    <p className="scan-eyebrow">{uiText("Checking ")}{market} {side==='long'?uiText("Long"):uiText("Short")} · {lev}×</p>
    <h2>{step===0?uiText("Reading the market…"):uiText("The Skeptic is checking your trade…")}</h2>
    <ol aria-hidden="true"><li className={step===0?'is-current':'is-done'}><span>01</span>{uiText("Read the market")}</li><li className={step===1?'is-current':''}><span>02</span>{uiText("Try to talk you out of it")}</li></ol>
    <p>{uiText("A verdict. Plain reasons. Where you would be liquidated.")}</p>
   </div>:error?<div className="scan-error scan-error--main" role="alert"><h2>{uiText("Try again soon")}</h2><p>{uiText(error)}</p><p>{uiText("Your check is free. Press Check my trade to retry.")}</p></div>:result?<article className={'scan-result check-result'+(take?'':' check-result--pass')}>
    <div className="scan-result__top"><p>{result.market} <span>{result.side==='long'?uiText("Long"):uiText("Short")} · {result.leverage}×</span></p><p>{money(result.mark)}</p></div>
    <p className="check-says">{uiText("The Skeptic says")}</p>
    <h2 ref={resultTitle} tabIndex={-1}>{uiText(result.verdict)}</h2>
    <section className="scan-skeptic" aria-label={uiText("Skeptic’s reasons")}><h3>{uiText("Why")}</h3><ul>{result.reasons.map((reason,index)=><li key={index}>{uiText(reason)}</li>)}</ul></section>
    <ul className="check-numbers" aria-label={uiText("Your numbers")}>
     <li className={result.liquidationPct<10?'is-warning':''}><strong>{uiText("At ")}{result.leverage}{result.side==='long'?uiText("×, a drop of "):uiText("×, a rise of ")}{percent(result.liquidationPct)}{uiText("% liquidates you.")}</strong><span>{uiText("Estimated liquidation price: ")}{money(result.liquidationPx)}</span></li>
     <StopLine result={result}/>
     <li className={result.suggestedStopBeyondLiquidation?'is-warning':''}><strong>{uiText("Suggested stop: ")}{money(result.suggestedStopPx)}, {percent(result.suggestedStopPct)}{uiText("% away.")}</strong><span>{result.suggestedStopBeyondLiquidation?uiText("At this leverage, even this stop is past liquidation. Lower the leverage."):uiText("That is twice the normal one-hour price swing.")}</span></li>
    </ul>
    <p className="scan-asof">{uiText("As of ")}<time dateTime={new Date(result.checkedAt).toISOString()}>{new Date(result.checkedAt).toLocaleString(getLanguage(), {month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</time>{result.cached&&<span>{uiText(" · cached")}</span>}</p>
    <a className="scan-trade" href={`/dashboard?${new URLSearchParams({trade:result.market,side:result.side,stop:String(result.tradeStopPx)})}`}>{uiText("Take it with a stop and take-profit →")}</a>
    <p className="scan-hint check-trade-note">{uiText("Opens the trade builder with a stop at ")}{money(result.tradeStopPx)}{uiText(". You still review it before anything is placed.")}</p>
    <button className="scan-another" type="button" onClick={another}>{uiText("Check another trade")}</button>
    <p className="scan-disclaimer">{uiText("AI reads can be wrong. Liquidation is an estimate before fees and funding. Not financial advice.")}</p>
   </article>:<div className="scan-empty"><p className="scan-eyebrow">{uiText("Before you click buy")}</p><h2>{uiText("Let an AI try to")}<br/>{uiText("talk you out of it.")}</h2><p>{uiText("Pick your coin, direction and leverage. The Skeptic checks it against the market and shows where you would be liquidated.")}</p><div className="scan-empty__roles"><span>{uiText("01 / Your trade")}</span><span>{uiText("02 / Skeptic")}</span></div><p className="scan-disclaimer">{uiText("AI reads can be wrong. Not financial advice.")}</p></div>}
  </div>
 </div>;
}
