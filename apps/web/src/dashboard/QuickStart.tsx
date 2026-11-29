import React,{useEffect,useRef,useState} from 'react';
import {countryCodes} from '../../../../packages/core/countries.js';
import {getLanguage,uiText} from '../i18n/language.js';
import {ArrowRight,ShieldCheck} from '../ui/ProductIcons.js';
import {useResource,type Api} from './ResearchPages.js';
import {QUICK_AMOUNTS,QUICK_MIN,quickRules,type QuickRules} from './quick-start.js';

export type QuickStartInput={amount:number;rules:QuickRules;country:string;accept:boolean;version?:string};
type Props={api:Api;markets:{name:string}[];busy:boolean;onStart:(input:QuickStartInput)=>void;onCustomize:(choice:{amount:number;rules:QuickRules}|null)=>void};

/** One card from wallet to a crew that is ready to fund: an amount, the trading terms and one button. */
export function QuickStart({api,markets,busy,onStart,onCustomize}:Props){
 const [amount,setAmount]=useState('25'),[country,setCountry]=useState(''),[agreed,setAgreed]=useState(false);
 const access=useResource('/access',api),state=access.data,reload=useRef(access.reload);reload.current=access.reload;
 // Crew creation re-checks the terms; when they changed, it asks this card to show the current ones.
 useEffect(()=>{const update=()=>reload.current();window.addEventListener('hyperhive:access-refresh',update);return()=>window.removeEventListener('hyperhive:access-refresh',update);},[]);
 // A changed terms version needs a fresh tick: the owner accepts the version shown here, nothing else.
 const shownVersion=state?.version;
 useEffect(()=>{setAgreed(false);},[shownVersion]);
 const value=Number(amount);
 let rules:QuickRules|null=null,problem='';
 try{rules=quickRules(value,markets.map(m=>m.name));}catch(e){problem=(e as Error).message;}
 // Like the terms step: an eligible wallet can start even where enrollment terms are switched off.
 const accepted=state?.eligible===true,open=accepted||state?.enabled!==false,needsCountry=!accepted&&state?.requiresCountry===true;
 const ready=!!rules&&!!state&&open&&(accepted||agreed&&(!needsCountry||!!country));
 const names=needsCountry?new Intl.DisplayNames([getLanguage()],{type:'region'}):null;
 const usd=(n:number)=>n.toLocaleString(getLanguage(),{style:'currency',currency:'USD',maximumFractionDigits:2});
 const terms=state?.termsText||'I have read and accept the published trading terms.';
 return <section className="quick-start" aria-labelledby="quick-start-title">
  <h1 id="quick-start-title">{uiText('Let AI trade for you')}</h1>
  <p>{uiText('Pick an amount. HyperHive opens a separate trading account on Hyperliquid for it, and AI scouts trade it within your limits.')}</p>
  <div className="quick-amounts" role="group" aria-label={uiText('Amount')}>
   {QUICK_AMOUNTS.map(a=><button key={a} type="button" aria-pressed={value===a} disabled={busy} onClick={()=>setAmount(String(a))}>{usd(a)}</button>)}
   <span className="input-unit"><input type="number" inputMode="decimal" min={QUICK_MIN} step="any" aria-label={uiText('Other amount in USDC')} disabled={busy} value={amount} onChange={e=>setAmount(e.target.value)}/><span>USDC</span></span>
  </div>
  {rules?<p className="quick-rules"><ShieldCheck size={15}/><span>{rules.markets.join(' · ')} · {uiText('Weekly risk')} {usd(rules.weeklyBudget)} · {uiText('No new trades above')} {usd(rules.maxAccountValue)} <button type="button" className="inline-link" disabled={busy} onClick={()=>onCustomize(rules?{amount:value,rules}:null)}>{uiText('Customize')}</button></span></p>
   :<p className="negative" role="alert">{uiText(problem)}</p>}
  {access.error&&<p role="alert">{uiText(access.error)} <button type="button" onClick={access.reload}>{uiText('Try again')}</button></p>}
  {state&&!open&&<p role="status">{uiText('Trading enrollment is currently closed.')}</p>}
  {state&&open&&!accepted&&<div className="quick-consent">
   {names&&<label>{uiText('Country of residence')}<select disabled={busy} value={country} onChange={e=>setCountry(e.target.value)}><option value="">{uiText('Select country')}</option>{countryCodes.map(c=><option key={c} value={c}>{names.of(c)}</option>)}</select></label>}
   <label className="checkbox"><input type="checkbox" disabled={busy} checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>{uiText(terms)}</label>
   {uiText(terms)!==terms&&<details><summary>{uiText('Original terms in English')}</summary><p lang="en">{terms}</p></details>}
   {state.termsUrl&&<a href={state.termsUrl} target="_blank" rel="noreferrer">{uiText('Read the published terms')}</a>}
  </div>}
  <button className="primary wide" disabled={busy||!ready} onClick={()=>rules&&onStart({amount:value,rules,country:needsCountry?country:'',accept:!accepted,version:state?.version})}>{uiText(busy?'Waiting for your wallet…':'Start')}<ArrowRight size={17}/></button>
  <ol className="quick-steps">
   <li>{uiText('Sign the same unlock message twice in your wallet to open the trading account. The second signature checks that your wallet can unlock it again. No password or backup file.')}</li>
   <li>{uiText('Send the USDC from your Elysium wallet. Keep a little HYPE there for the network fee.')}</li>
   <li>{uiText('Confirm Start. The AI begins looking for trades. Losses can exceed your weekly risk.')}</li>
  </ol>
 </section>;
}
