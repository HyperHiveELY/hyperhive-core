import {uiText} from "../i18n/language.js";
import React,{useEffect,useId,useMemo,useRef,useState} from 'react';
import {ScanLine,X} from '../ui/ProductIcons.js';
import {ScanResult} from '../marketing/ScanResult.jsx';
import {readPaste} from './read-paste.js';
import './quick-scan.css';

const saved='hyperhive.quickScan',savedMarkets='hyperhive.quickScan.markets',fresh=600_000,quick=['BTC','ETH','SOL','HYPE'];
// Fixed bottom elements the launcher steps above instead of covering.
const avoid='.toast,.tu-toast,.cookie-notice,[data-cookie-notice],[data-quick-scan-avoid]';
const read=key=>{try{return JSON.parse(sessionStorage.getItem(key)??'null');}catch{return null;}};
const write=(key,value)=>{try{sessionStorage.setItem(key,JSON.stringify(value));}catch{/* The panel still works without session memory. */}};
let marketRequest=null;
function loadMarkets(){
 const cached=read(savedMarkets);if(cached?.markets?.length&&Date.now()-cached.at<fresh)return Promise.resolve(cached.markets);
 marketRequest??=fetch('/api/scan/markets',{signal:AbortSignal.timeout(15000)}).then(async response=>{
  const body=await response.json().catch(()=>({}));if(!response.ok||!body.markets?.length)throw Error();
  write(savedMarkets,{at:Date.now(),markets:body.markets});return body.markets;
 }).finally(()=>{marketRequest=null;});
 return marketRequest;
}
const limited='You have used this hour’s free scans. Try again later.';
const problem=error=>error.name==='TimeoutError'?'This scan took too long. Try again.':error.status===429?limited:error.status===400?'That coin is not on the scan list right now. Try another.':error.status?'Scans are busy right now. Try again in a minute.':'Could not reach HyperHive. Check your connection and try again.';

/** Floating "Paste anything. Get the AI read." button, bottom-right on the website and in the workspace. */
export default function QuickScan({place='site'}){
 const [open,setOpen]=useState(false),[text,setText]=useState(()=>read(saved)?.text??''),[markets,setMarkets]=useState(null),[marketsFailed,setMarketsFailed]=useState(false);
 const [result,setResult]=useState(()=>read(saved)?.result??null),[busy,setBusy]=useState(''),[step,setStep]=useState(0),[error,setError]=useState(''),[unseen,setUnseen]=useState(false),[pasted,setPasted]=useState(false),[coin,setCoin]=useState('');
 const launcher=useRef(null),panel=useRef(null),field=useRef(null),heading=useRef(null),active=useRef(null),opened=useRef(false),pasting=useRef(false),openRef=useRef(open);openRef.current=open;
 const id=useId(),found=useMemo(()=>readPaste(text,markets??[]),[text,markets]);
 function fetchMarkets(){setMarketsFailed(false);loadMarkets().then(setMarkets,()=>setMarketsFailed(true));}
 async function scan(coin){
  if(active.current)return;
  setError('');setPasted(false);setCoin(coin);
  if(result?.market===coin&&Date.now()-result.scannedAt<fresh){setResult({...result});return;}
  const controller=new AbortController();active.current=controller;setBusy(coin);setStep(0);setResult(null);
  const timer=setTimeout(()=>setStep(1),3500);
  try{
   const response=await fetch('/api/scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({market:coin}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])});
   const body=await response.json().catch(()=>null);
   if(!response.ok||!body?.market)throw Object.assign(Error('scan failed'),{status:response.ok?503:response.status});
   setResult(body);if(!openRef.current)setUnseen(true);
  }catch(e){if(!controller.signal.aborted)setError(problem(e));}
  finally{clearTimeout(timer);if(active.current===controller){active.current=null;setBusy('');}}
 }
 function close(){setOpen(false);}
 function another(){setResult(null);setError('');setText('');field.current?.focus();}
 function submit(event){
  event.preventDefault();
  if(found.coins.length)void scan(found.coins[0]);
  else if(found.wallet)location.assign(`/check?a=${found.wallet}`);
  else field.current?.focus();
 }
 useEffect(()=>()=>active.current?.abort(),[]);
 useEffect(()=>write(saved,{text,result}),[text,result]);
 useEffect(()=>{if(open&&!markets&&!marketsFailed)fetchMarkets();},[open]);
 // A paste runs straight away once the coin list is ready; several coins wait for a pick.
 useEffect(()=>{if(!pasted||!markets&&!marketsFailed)return;setPasted(false);if(found.coins.length===1)void scan(found.coins[0]);},[pasted,markets,marketsFailed,found]);
 useEffect(()=>{if(result&&openRef.current)heading.current?.focus();},[result]);
 useEffect(()=>{
  if(open){opened.current=true;setUnseen(false);requestAnimationFrame(()=>{field.current?.focus({preventScroll:true});field.current?.select();});}
  else if(opened.current){opened.current=false;launcher.current?.focus({preventScroll:true});}
  if(!open)return;
  const key=event=>{if(event.key==='Escape'){event.stopPropagation();close();}};
  document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);
 },[open]);
 // Step above toasts and notices fixed to the bottom of the screen.
 useEffect(()=>{
  let frame=0;
  const measure=()=>{frame=0;const button=launcher.current;if(!button)return;
   const style=getComputedStyle(button),bottom=innerHeight-parseFloat(style.bottom),right=innerWidth-parseFloat(style.right),left=right-button.offsetWidth;let lift=0;
   for(const element of document.querySelectorAll(avoid)){const box=element.getBoundingClientRect();if(box.height&&box.left<right&&box.right>left&&box.bottom>bottom-button.offsetHeight&&box.top<innerHeight)lift=Math.max(lift,bottom-box.top+12);}
   button.parentElement.style.setProperty('--qs-lift',lift+'px');
  };
  const schedule=()=>{frame||=requestAnimationFrame(measure);};
  const observer=new MutationObserver(schedule);observer.observe(document.body,{childList:true,subtree:true});
  addEventListener('resize',schedule);schedule();
  return()=>{observer.disconnect();removeEventListener('resize',schedule);cancelAnimationFrame(frame);};
 },[]);
 function trap(event){
  if(event.key!=='Tab')return;
  const items=[...panel.current.querySelectorAll('a[href],button:not(:disabled),textarea,[tabindex="0"]')].filter(item=>item.offsetParent!==null);
  const first=items[0],last=items.at(-1),current=document.activeElement;
  if(event.shiftKey&&(current===first||!panel.current.contains(current))){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&(current===last||!panel.current.contains(current))){event.preventDefault();first?.focus();}
 }
 const loading=open&&!markets&&!marketsFailed,typed=text.trim();
 const picks=markets?quick.filter(coin=>markets.includes(coin)):[];
 const chip=coin=><button key={coin} type="button" className="qs-chip" aria-pressed={result?.market===coin||busy===coin} disabled={!!busy} onClick={()=>void scan(coin)}>{coin}</button>;
 return <div className={'qs qs--'+place} data-open={open||undefined}>
  <button ref={launcher} type="button" className="qs-launcher" aria-label={uiText("Quick scan")} aria-haspopup="dialog" aria-expanded={open} aria-controls={id} data-state={busy?'busy':unseen?'ready':undefined} onClick={()=>setOpen(true)}>
   <ScanLine size={18}/><span className="qs-launcher__label">{uiText("Scan")}</span><span className="qs-launcher__dot" aria-hidden="true"/>
   {busy&&<span className="qs-sr">{uiText("Scanning…")}</span>}{unseen&&<span className="qs-sr">{uiText("Your read is ready")}</span>}
  </button>
  <div className="qs-scrim" aria-hidden="true" onClick={close}/>
  <section ref={panel} id={id} className="qs-panel" role="dialog" aria-modal="true" aria-labelledby={id+'-title'} inert={!open} onKeyDown={trap}>
   <header className="qs-head">
    <span className="qs-mark" aria-hidden="true"><ScanLine size={18}/></span>
    <div><h2 id={id+'-title'}>{uiText("Quick scan")}</h2><p>{uiText("Paste anything. Get the AI read.")}</p></div>
    <button type="button" className="qs-close" aria-label={uiText("Close quick scan")} onClick={close}><X size={18}/></button>
   </header>
   <div className="qs-body">
    <form className="qs-form" onSubmit={submit}>
     <label htmlFor={id+'-text'}>{uiText("Paste a coin, a post or a wallet")}</label>
     <div className="qs-field">
      <textarea ref={field} id={id+'-text'} className="qs-input" rows={2} value={text} placeholder={uiText("SOL, $hype, a whole post, or 0x…")} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={4000}
       onChange={event=>{setText(event.target.value);setError('');if(pasting.current){pasting.current=false;setPasted(true);}}} onPaste={()=>{pasting.current=true;}}
       onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing)submit(event);}}/>
      <button type="submit" className="qs-go" disabled={!!busy||!found.coins.length&&!found.wallet}>{found.coins.length?uiText("Scan ")+found.coins[0]:found.wallet?uiText("Check"):uiText("Scan")}<span aria-hidden="true">↗</span></button>
     </div>
    </form>
    <div className="qs-found" aria-live="polite">
     {loading&&typed?<p className="qs-note">{uiText("Loading coins…")}</p>
     :marketsFailed?<p className="qs-note qs-note--error">{uiText("Could not load the coin list.")} <button type="button" className="qs-text-button" onClick={fetchMarkets}>{uiText("Try again")}</button></p>
     :typed&&markets?<>
      {found.coins.length>1&&<><p className="qs-note">{uiText("Found ")}{found.coins.length}{uiText(" coins. Pick one to scan.")}</p><div className="qs-chips">{found.coins.slice(0,8).map(chip)}</div></>}
      {found.wallet&&<a className="qs-wallet" href={`/check?a=${found.wallet}`}>{uiText("Check this wallet →")}<small>{found.wallet.slice(0,6)}…{found.wallet.slice(-4)}</small></a>}
      {!found.coins.length&&!!found.unlisted.length&&<><p className="qs-note">{uiText("Not on the scan list right now: ")}<strong>{found.unlisted.join(', ')}</strong>{uiText(". Try a top coin:")}</p><div className="qs-chips">{picks.map(chip)}</div></>}
      {!found.coins.length&&!found.unlisted.length&&!found.wallet&&<p className="qs-note">{uiText("Paste a coin like SOL, or a post that mentions one.")}</p>}
     </>:null}
    </div>
    <div className="qs-read" aria-busy={!!busy}>
     {busy?<div className="qs-progress" role="status">
      <p className="qs-eyebrow">{uiText("Reading ")}{busy}</p>
      <p className="qs-progress__step">{step===0?uiText("Scouts are reading the market…"):uiText("Skeptic is checking it…")}</p>
      <span className="qs-progress__bar" aria-hidden="true"><span/></span>
      <p className="qs-note">{uiText("Usually ready in about 10 seconds. You can close this and keep browsing.")}</p>
     </div>
     :error?<div className="qs-error" role="alert"><p>{uiText(error)}</p>{coin&&error!==limited&&<button type="button" className="qs-text-button" onClick={()=>void scan(coin)}>{uiText("Try again")}</button>}</div>
     :result?<ScanResult result={result} headingRef={heading} className="qs-result">
      <div className="qs-links"><a href={`/scan?${new URLSearchParams({m:result.market})}`}>{uiText("Open full read →")}</a><button type="button" className="qs-text-button" onClick={another}>{uiText("Scan something else")}</button></div>
     </ScanResult>
     :!typed&&<div className="qs-intro">
      <p>{uiText("A direction, the price that proves it wrong, and a second opinion. Free, no signup.")}</p>
      {!!picks.length&&<div className="qs-chips" aria-label={uiText("Popular coins")}>{picks.map(chip)}</div>}
      <p className="qs-disclaimer">{uiText("AI reads can be wrong. Not financial advice.")}</p>
     </div>}
    </div>
   </div>
  </section>
 </div>;
}
