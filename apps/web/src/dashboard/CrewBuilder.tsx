import {uiText,getLanguage} from "../i18n/language.js";
import {TradingMarketPicker} from './TradingMarketPicker.js';
import React,{useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Check,LockKeyhole,ShieldCheck} from '../ui/ProductIcons.js';
import {MIN_CREW_EQUITY_USDC,Policy} from '../../../../packages/core/domain.js';
import {PasswordInput} from './PasswordInput.js';
import type {DialogFields} from './CrewDialogs.js';

import {TradingAcknowledgment} from './TradingAcknowledgment.js';
import {CrewSentence,DraftReview,type CrewDraft} from './CrewSentence.js';
import type {Api} from './ResearchPages.js';

type Props={api?:Api;fields:DialogFields;change:<K extends keyof DialogFields>(key:K,value:DialogFields[K])=>void;markets:any[];busy:boolean;onSubmit:()=>void;onCancel?:()=>void;editing?:boolean;flat?:boolean;unlocked?:boolean;onUnlock?:()=>void;onWalletUnlock?:()=>void;startOnForm?:boolean};

const policyFields=Policy.pick({name:true,markets:true,weeklyBudget:true,maxAccountValue:true,plan:true});
export function CrewBuilder({api,fields:f,change,markets,busy,onSubmit,onCancel,editing=false,flat=true,unlocked=false,onUnlock,onWalletUnlock,startOnForm=false}:Props){
 const steps=['Markets','Limits','Review'];
 const limit=f.plan==='pro'?30:10,available=new Set(markets.map(m=>m.name));
 const marketsValid=f.chosen.length>0&&f.chosen.length<=limit&&f.chosen.every(c=>available.has(c));
 const [step,setStep]=useState(0),[validation,setValidation]=useState('');
 const [eligible,setEligible]=useState(false);
 const heading=useRef<HTMLHeadingElement>(null),previousStep=useRef(step);
 useEffect(()=>{if(previousStep.current!==step){heading.current?.focus();previousStep.current=step;}},[step]);
 // New crews start from one sentence when the API is available; the step-by-step form stays one tap away.
 const [stage,setStage]=useState<'describe'|'review'|'form'>(()=>!editing&&api&&!startOnForm?'describe':'form'),[draft,setDraft]=useState<CrewDraft|null>(null),[openSettings,setOpenSettings]=useState(false),previousStage=useRef(stage);
 useEffect(()=>{if(previousStage.current!==stage){heading.current?.focus();previousStage.current=stage;}},[stage]);
 useEffect(()=>setValidation(''),[f.name,f.chosen,f.budget,f.cap,f.plan]);
 const validPolicy=()=>policyFields.extend({maxAccountValue:Policy.shape.maxAccountValue.min(MIN_CREW_EQUITY_USDC)}).safeParse({name:f.name,markets:f.chosen,weeklyBudget:Number(f.budget),maxAccountValue:Number(f.cap),plan:f.plan});
 function go(next:number){setValidation('');if(next>step){if(step===0&&(!f.name.trim()||!marketsValid)){setValidation(`Name your crew and choose 1–${limit} available markets.`);return;}if(step>=1&&!marketsValid){setValidation(`Choose 1–${limit} available markets. Go back to adjust your selection.`);return;}if((!editing||step>=1)&&!validPolicy().success){setValidation('Use a positive risk budget up to 100,000 USDC and an account limit between 10 and 1,000,000 USDC.');return;}}setStep(next);}
 const usd=(n:string)=>Number(n).toLocaleString(getLanguage(),{style:'currency',currency:'USD',maximumFractionDigits:2});
 const limits=<>
    <div className="limit-fields"><label>{uiText("Weekly risk budget ")}<span className="input-unit"><input type="number" min="0.01" max="100000" step="any" value={f.budget} onChange={e=>change('budget',e.target.value)}/><span>USDC</span></span><small>{uiText("Used to size trades. Losses can exceed this budget.")}</small></label><label>{uiText("Maximum account value ")}<span className="input-unit"><input type="number" min={MIN_CREW_EQUITY_USDC} max="1000000" step="any" value={f.cap} onChange={e=>change('cap',e.target.value)}/><span>USDC</span></span><small>{uiText("New entries stop above this balance.")}</small></label></div>
    <div className="configuration-choice" aria-label={uiText("Crew configuration")}>{(['crew','pro'] as const).map(p=><button key={p} aria-pressed={f.plan===p} onClick={()=>change('plan',p)}><b>{p==='crew'?uiText("3 scouts"):uiText("5 scouts")}</b><small>{p==='crew'?uiText("Up to 10 markets"):uiText("Up to 30 markets")}</small>{f.plan===p&&<Check size={15}/>}</button>)}</div><small className="muted">{uiText("AI scans use Tokens. More scouts can use more Tokens.")}</small>
 </>;
 function applyDraft(next:CrewDraft){change('name',next.name);change('chosen',next.markets);change('budget',String(next.weeklyBudget));change('cap',String(next.maxAccountValue));change('plan',next.plan);setDraft(next);setOpenSettings(false);setStage('review');}
 const eyebrow=<div className="guided-eyebrow">{uiText("New crew")} <span>{uiText("Hyperliquid mainnet")}</span></div>;
 if(api&&stage==='describe')return <div className="crew-builder">{eyebrow}<CrewSentence api={api} heading={heading} busy={busy} onDraft={applyDraft} onManual={()=>setStage('form')}/></div>;
 if(draft&&stage==='review')return <div className="crew-builder">{eyebrow}<DraftReview draft={draft} fields={f} heading={heading} onAccept={()=>setStage('form')} onEdit={()=>{setOpenSettings(true);setStage('form');}}/></div>;
 return <div className="crew-builder">
  <div className="guided-eyebrow">{editing?uiText("Trading rules"):uiText("New crew")} <span>{uiText("Hyperliquid mainnet")}</span></div>
  {editing&&<ol className="step-rail" aria-label={editing?uiText("Trading rules progress"):uiText("Create crew progress")}>{steps.map((label,i)=><li key={label} aria-current={step===i?'step':undefined} className={i<step?'complete':i===step?'current':''}><span>{i<step?<Check size={13}/>:i+1}</span>{uiText(label)}</li>)}</ol>}
  <div className="builder-stage">
   <h2 id="dialog-title" ref={heading} tabIndex={-1}>{uiText(editing?['What will your crew trade?','Set trading limits.','Review your crew.'][step]:'Set up your crew')}</h2>
   <p className="stage-intro">{uiText(editing?['Choose the Hyperliquid markets your scouts will watch.','These limits become part of your signed policy.','Review the new policy before signing.'][step]:draft?'Your settings from your description are below. Create the crew when they look right.':'Your starter settings are ready. Create the crew when they look right.')}</p>
   <fieldset disabled={busy}>
   {step===0&&<>
    {editing?<TradingMarketPicker markets={markets} chosen={f.chosen} limit={limit} onChange={value=>change('chosen',value)}/>:<div className="crew-settings-list">
     <details open={!marketsValid||openSettings||undefined}><summary><span>{uiText('Markets')}</span><b>{f.chosen.join(' · ')||uiText('Choose markets')}</b></summary><TradingMarketPicker markets={markets} chosen={f.chosen} limit={limit} onChange={value=>change('chosen',value)}/></details>
     <details open={openSettings||undefined}><summary><span>{uiText('Trading limits')}</span><b>{f.budget} USDC {uiText('per week')} · {f.cap} USDC {uiText('account limit')}</b></summary>{limits}</details>
    </div>}
    <details className="rename-crew"><summary>{uiText("Crew name · ")}{f.name}</summary><label>{uiText("Crew name")}<input value={f.name} maxLength={40} onChange={e=>change('name',e.target.value)} placeholder={uiText("Name your crew")}/></label></details>
   </>}
   {editing&&step===1&&<>
    {limits}
   </>}
   {step===2&&<div className="builder-review"><div className="builder-review-name"><ShieldCheck size={24}/><div><h3>{f.name}</h3><span>{f.chosen.join(' · ')}</span></div></div>{[['Markets',f.chosen.join(' · '),0],['Weekly risk budget',usd(f.budget),1],['Account limit',usd(f.cap),1],['Scouts',f.plan==='crew'?'3 scouts':'5 scouts',1]].map(([label,value,target])=><div className="review-line" key={label}><span>{uiText(label)}</span><b>{uiText(value)}</b><button aria-label={uiText("Edit ")+uiText(label)} onClick={()=>go(Number(target))}>{uiText("Edit")}</button></div>)}<div className="review-line"><span>{uiText("Policy duration")}</span><b>{uiText("180 days")}</b></div><p>{editing?uiText("Signing replaces your policy and pauses new entries. Approve the new agent, then choose Start when you’re ready."):uiText("Creation signs your policy. Trading starts only after funding, agent approval and a separate Start confirmation.")}</p>{editing&&!flat&&<p className="negative">{uiText("Close existing positions and cancel open orders before changing trading rules.")}</p>}{editing&&!unlocked&&<div className="policy-unlock"><h3>{uiText("Unlock your crew wallet to sign.")}</h3>{onWalletUnlock&&<><p>{uiText("Sign one message with your owner wallet. No backup file needed.")}</p><button type="button" className="primary" disabled={busy} onClick={onWalletUnlock}><LockKeyhole size={15}/>{uiText("Unlock with wallet")}</button><p className="muted">{uiText("Or use a backup file:")}</p></>}{!onWalletUnlock&&<p>{uiText("Use this crew’s encrypted backup. Your password stays in the app.")}</p>}<label>{uiText("Encrypted backup")}<input type="file" accept=".json,application/json" onChange={e=>change('backup',e.target.files?.[0]??null)}/></label><label>{uiText("Backup password")}<PasswordInput value={f.password} autoComplete="current-password" onChange={e=>change('password',e.target.value)}/></label><button type="button" disabled={busy||!f.backup||!f.password} onClick={onUnlock}><LockKeyhole size={15}/>{uiText("Unlock crew wallet")}</button></div>}</div>}
   {!editing&&<>
    <small>{f.plan==='crew'?uiText('3 scouts'):uiText('5 scouts')} · {uiText('Policy duration')} {uiText('180 days')}. {uiText('Funding and starting your crew are separate confirmations.')}</small><label>{uiText("Backup file password (optional)")}<PasswordInput value={f.password} autoComplete="new-password" placeholder={uiText("Leave empty to skip the file")} onChange={e=>change('password',e.target.value)}/><small>{uiText("Your owner wallet unlocks this crew. Add a password of at least 12 characters only if you also want an encrypted backup file. HyperHive cannot recover that password.")}</small></label>{api&&<TradingAcknowledgment api={api} onEligibility={setEligible}/>}<small>{uiText('Creating your crew asks your owner wallet to sign the same unlock message twice. HyperHive stores only an encrypted copy of the crew key, which that signature unlocks. Trading losses can exceed your risk budget.')}</small>{api&&<button type="button" className="inline-link crew-sentence-restart" onClick={()=>setStage('describe')}>{uiText(draft?'Describe it again':'Describe it in a sentence instead')}</button>}</>}
   </fieldset>
   {validation&&<p className="negative" role="alert">{uiText(validation)}</p>}
  </div>
  <div className="builder-footer">{onCancel&&<button disabled={busy} onClick={()=>step?go(step-1):onCancel()}>{step?<><ArrowLeft size={15}/>{uiText("Back")}</>:uiText('Cancel')}</button>}{editing&&step<steps.length-1?<button className="primary" disabled={busy} onClick={()=>go(step+1)}>{uiText("Continue")}<ArrowRight size={15}/></button>:<button className="primary" disabled={busy||!marketsValid||!validPolicy().success||(editing?(!flat||!unlocked):((f.password.length>0&&f.password.length<12)||(!!api&&!eligible)))} onClick={onSubmit}>{busy?uiText("Waiting…"):editing?uiText("Sign trading rules"):(f.password?uiText("Create account & download backup"):uiText("Create account"))}</button>}</div>
 </div>;
}

export const starterLimits={budget:'0.98',cap:'12.81'};
export function StarterCrew({api,markets,busy,plan,onCreate}:{api:Api;markets:any[];busy:boolean;plan:DialogFields['plan'];onCreate:(fields:DialogFields)=>void}){
 const [fields,setFields]=useState<DialogFields>(()=>({name:'My crew',chosen:['HYPE'],plan,...starterLimits,password:'',amount:'',key:'',accepted:false,backup:null}));
 function change<K extends keyof DialogFields>(key:K,value:DialogFields[K]){setFields(current=>({...current,[key]:value}));}
 return <CrewBuilder api={api} markets={markets} fields={fields} busy={busy} change={change} onSubmit={()=>onCreate(fields)}/>;
}
