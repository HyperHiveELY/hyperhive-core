import {uiText,getLanguage} from "../i18n/language.js";
import React,{useRef,useState} from 'react';
import {ArrowRight,Check} from '../ui/ProductIcons.js';
import type {CrewDraft,DraftNote} from '../../../../packages/ai/crew-draft.js';
import type {DialogFields} from './CrewDialogs.js';
import type {Api} from './ResearchPages.js';
import './crew-sentence.css';

export type {CrewDraft};
export const sentenceExamples=['Trade BTC and ETH trends, risk $50 a week','Short crowded coins when funding gets extreme','Catch breakouts on SOL, HYPE and ETH with $25 a week'];
const styleLabels:Record<string,string>={trend:'Trends',crowding:'Crowded trades',levels:'Breakouts',reversion:'Pullbacks to normal',volbreak:'Sudden big moves'};
const noteCopy:Record<DraftNote['id'],string>={
 markets_unknown:'Not in the market list, so I left out: {value}.',
 markets_default:'You didn’t name any markets I could use, so I picked {value}.',
 markets_trimmed:'This setup watches up to {value} markets, so I kept the first {value}.',
 plan_pro:'That trading style needs 5 scouts, so I picked the 5-scout setup. It can use more Tokens.',
 budget_default:'You didn’t give a budget, so I used {value} a week.',
 budget_invalid:'I couldn’t use that budget, so I used {value} a week.',
 budget_high:'The highest weekly budget is {value}, so I lowered yours to that.',
 cap_default:'You didn’t give an account limit, so I set it to {value}.',
 cap_low:'A crew needs an account limit of at least {value}, so I raised it.',
 cap_high:'The highest account limit is {value}, so I lowered it.',
};
// Server messages shown as is. Anything else, such as a network failure, gets the plain fallback.
const knownErrors=['AI drafting is unavailable right now. Try again soon, or set it up yourself.','You’ve made 10 drafts this hour. Try again later, or set it up yourself.','Describe how you want to trade in a sentence or two.','I couldn’t turn that into a crew. Try one of the examples, or set it up yourself.'];
const fill=(template:string,values:Record<string,string>)=>template.replace(/\{(\w+)\}/g,(_,key)=>values[key]??'');
const usd=(n:number|string)=>Number(n).toLocaleString(getLanguage(),{style:'currency',currency:'USD',maximumFractionDigits:2});
export const noteText=(note:DraftNote)=>noteCopy[note.id]?fill(uiText(noteCopy[note.id]),{value:note.id.startsWith('budget')||note.id.startsWith('cap')?usd(note.value):String(note.value)}):note.text;

type Heading=React.RefObject<HTMLHeadingElement|null>;
/** The first screen of crew creation: one sentence in, a reviewable draft out. Nothing is signed here. */
export function CrewSentence({api,heading,busy,onDraft,onManual}:{api:Api;heading:Heading;busy:boolean;onDraft:(draft:CrewDraft)=>void;onManual:()=>void}){
 const [text,setText]=useState(''),[working,setWorking]=useState(false),[error,setError]=useState('');
 const box=useRef<HTMLTextAreaElement>(null),ready=text.trim().length>=3&&!working&&!busy;
 async function build(){
  if(!ready)return;
  setWorking(true);setError('');
  try{const result=await api('/crews/draft',{text:text.trim()});setWorking(false);onDraft(result.draft);}
  catch(e){const message=(e as Error).message;setError(message==='Session expired'?'Your session expired. Connect your wallet again to continue.':knownErrors.includes(message)?message:knownErrors[0]);setWorking(false);}
 }
 return <div className="builder-stage crew-sentence">
  <h2 id="dialog-title" ref={heading} tabIndex={-1}>{uiText('Describe how you want to trade')}</h2>
  <p className="stage-intro">{uiText('Describe how you’d trade. Get an AI crew that trades it. You review every setting before anything is signed.')}</p>
  <textarea ref={box} aria-labelledby="dialog-title" aria-describedby="crew-sentence-hint" rows={4} maxLength={500} value={text} disabled={working} placeholder={uiText('For example: trade BTC trends and risk $30 a week')} onChange={e=>{setText(e.target.value);setError('');}} onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();void build();}}}/>
  <small id="crew-sentence-hint" className="crew-sentence-hint">{uiText('Name markets, a weekly amount you’re willing to risk, and how you like to trade. Any language works.')}</small>
  <div className="crew-sentence-examples" role="group" aria-label={uiText('Example sentences')}>{sentenceExamples.map(example=><button type="button" key={example} disabled={working} onClick={()=>{setText(uiText(example));setError('');box.current?.focus();}}>{uiText(example)}</button>)}</div>
  <p className="crew-sentence-status" role="status" aria-live="polite">{working?uiText('Building your crew… this can take a few seconds.'):''}</p>
  {error&&<p className="negative" role="alert">{uiText(error)}</p>}
  <div className="builder-footer"><button type="button" className="inline-link crew-sentence-manual" disabled={working} onClick={onManual}>{uiText('Set it up myself')}</button><button className="primary" disabled={!ready} onClick={()=>void build()}>{working?uiText('Building…'):uiText('Build my crew')}<ArrowRight size={15}/></button></div>
 </div>;
}

/** Show the prefilled settings and every assumption before the normal password, terms and signing steps. */
export function DraftReview({draft,fields:f,heading,onAccept,onEdit}:{draft:CrewDraft;fields:DialogFields;heading:Heading;onAccept:()=>void;onEdit:()=>void}){
 const scouts=f.plan==='pro'?'5 scouts':'3 scouts',styles=(f.plan==='pro'?['trend','crowding','levels','reversion','volbreak']:['trend','crowding','levels']).map(s=>uiText(styleLabels[s])).join(' · ');
 const rows:[string,string][]=[['Crew name',f.name],['Markets',f.chosen.join(' · ')],['Weekly risk budget',usd(f.budget)],['Account limit',usd(f.cap)],['Scouts',uiText(scouts)],['Scouts look for',styles]];
 return <div className="builder-stage crew-draft-review">
  <h2 id="dialog-title" ref={heading} tabIndex={-1}>{uiText('Here’s what I set up')}</h2>
  <p className="stage-intro">{fill(uiText('{scouts} watch {markets}, risking up to {budget} a week.'),{scouts:uiText(scouts),markets:f.chosen.join(', '),budget:usd(f.budget)})}</p>
  <div className="builder-review">{rows.map(([label,value])=><div className="review-line" key={label}><span>{uiText(label)}</span><b>{value}</b></div>)}</div>
  <div className="crew-draft-notes" aria-labelledby="crew-draft-notes-title"><h3 id="crew-draft-notes-title">{uiText('What I assumed or changed')}</h3>{draft.notes.length?<ul>{draft.notes.map(note=><li key={note.id}>{noteText(note)}</li>)}</ul>:<p><Check size={14}/>{uiText('Nothing. Every setting came from what you wrote.')}</p>}</div>
  <small className="crew-draft-next">{uiText('Nothing is signed yet. Next, you confirm the trading terms and sign with your wallet. Losses can exceed your weekly risk budget.')}</small>
  <div className="builder-footer"><button type="button" onClick={onEdit}>{uiText('Change something')}</button><button className="primary" onClick={onAccept}>{uiText('Looks good')}<ArrowRight size={15}/></button></div>
 </div>;
}
