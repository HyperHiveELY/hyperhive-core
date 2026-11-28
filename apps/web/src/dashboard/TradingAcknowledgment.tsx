import React,{useEffect,useRef,useState} from 'react';
import {countryCodes} from '../../../../packages/core/countries.js';
import {getLanguage,uiText} from '../i18n/language.js';
import {useResource,type Api} from './ResearchPages.js';

/** The server supplies both the statement and whether regional eligibility is required. */
export function TradingAcknowledgment({api,onEligibility}:{api:Api;onEligibility?:(eligible:boolean)=>void}){
 const resource=useResource('/access',api);
 const [country,setCountry]=useState(''),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const callback=useRef(onEligibility),reload=useRef(resource.reload);
 callback.current=onEligibility;reload.current=resource.reload;
 const state=resource.data,eligible=state?.eligible===true;
 useEffect(()=>{callback.current?.(eligible);},[eligible]);
 useEffect(()=>{
  const update=()=>reload.current();
  window.addEventListener('hyperhive:access-refresh',update);
  return ()=>window.removeEventListener('hyperhive:access-refresh',update);
 },[]);
 if(resource.error)return <div role="alert">{uiText(resource.error)} <button type="button" onClick={resource.reload}>{uiText('Try again')}</button></div>;
 if(!state)return <small role="status">{uiText('Loading trading acknowledgment…')}</small>;
 if(eligible)return state.enabled?<small role="status">{uiText('Trading acknowledgment accepted for this wallet.')}</small>:null;
 if(!state.enabled)return <p role="status">{uiText('Trading enrollment is currently closed.')}</p>;
 const text=state.termsText||'I have read and accept the published trading terms.';
 async function accept(){
  setSaving(true);setError('');
  try{
   const accepted=await api('/access/accept',{accepted:true,version:state.version,...(state.requiresCountry?{country}:{})});
   if(!accepted?.eligible)throw Error('Review the current trading acknowledgment.');
   resource.reload();
  }catch(e){setError((e as Error).message);resource.reload();}
  finally{setSaving(false);}
 }
 const names=state.requiresCountry?new Intl.DisplayNames([getLanguage()],{type:'region'}):null;
 return <div className="inline-consent">
  {names&&<label>{uiText('Country of residence')}<select disabled={saving} value={country} onChange={e=>setCountry(e.target.value)}><option value="">{uiText('Select country')}</option>{countryCodes.map(c=><option key={c} value={c}>{names.of(c)}</option>)}</select></label>}
  <label className="checkbox"><input type="checkbox" checked={false} disabled={saving||(state.requiresCountry&&!country)} onChange={e=>{if(e.target.checked)void accept();}}/>{uiText(text)}</label>
  {uiText(text)!==text&&<details><summary>{uiText('Original terms in English')}</summary><p lang="en">{text}</p></details>}
  {state.termsUrl&&<a href={state.termsUrl} target="_blank" rel="noreferrer">{uiText('Read the published terms')}</a>}
  {saving&&<small role="status">{uiText('Saving…')}</small>}{error&&<p role="alert">{uiText(error)}</p>}
 </div>;
}
