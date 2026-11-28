import React,{useEffect,useState} from 'react';
import {uiText,getLanguage} from '../i18n/language.js';
import type {decisionPage} from '../../../../packages/core/decision-log.js';
import type {Api} from './ResearchPages.js';
import './decision-list.css';

type Row=Awaited<ReturnType<typeof decisionPage>>['decisions'][number];
const labels={PROPOSED:'Proposed',PASSED:'Passed',KILLED:'Killed by Skeptic',REJECTED_BY_SIZER:'Rejected by Sizer',EXECUTED:'Executed'};
const reasons:Record<string,string>={SCOUT_PROPOSED:'The Scout suggested this idea.',SKEPTIC_PASSED:'The Skeptic approved this idea.',SKEPTIC_KILLED:'The Skeptic did not approve this idea.',MARKET_NOT_ALLOWED:'This market is outside the crew settings.',DUPLICATE_IDEA:'The daily limit for this idea was reached.',OWNER_TRADE_PENDING:'An owner trade is already waiting.',AUTHORIZATION_CHANGED:'Trade approval changed or expired.',SIGNATURE_INVALID:'The card signature could not be verified.',DAILY_ENTRY_LIMIT:'The daily entry limit was reached.',POSITION_OPEN:'A position is already open.',SIZING_LIMIT:'This idea did not fit the crew limits.',ORDER_LIMIT:'The order exceeded the size limit.',IDEA_EXPIRED:'This idea expired before execution.',ENTRY_NOT_FILLED:'The entry was not filled.',ENTRY_FILLED:'The entry was filled.'};
function reasonText(row:Row){
  const fallback=uiText(reasons[row.reasonCode]??'No additional reason recorded.'),translated=uiText(row.reason);
  if(/\b(apy|apr|yield|earn|learn|passive income|guaranteed|partner|protected|insured|covered|receipt|mandate|guard|thesis)\b/i.test(row.reason))return fallback;
  return getLanguage()==='zh-CN'&&translated===row.reason?fallback:translated||fallback;
}
export function DecisionList({crewId,api}:{crewId:string;api:Api}){
  const [rows,setRows]=useState<Row[]>([]),[from,setFrom]=useState(1),[next,setNext]=useState<number|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{let cancelled=false;setLoading(true);setError(false);
    api('/crews/'+encodeURIComponent(crewId)+'/decisions?from='+from).then(page=>{if(cancelled)return;setRows(old=>from===1?page.decisions:[...old.filter(r=>r.seq<from),...page.decisions]);setNext(page.nextFrom);}).catch(()=>{if(!cancelled)setError(true);}).finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;};
  },[crewId,api,from,retry]);
  return <section className="decision-list" aria-label={uiText('Decisions')} aria-busy={loading}>
    <p>{uiText('Every idea keeps its number, including ideas that were stopped.')}</p>
    <p className="decision-note">{uiText('Not financial advice')}</p>
    <ol>{rows.map(row=><li key={row.seq}>
      <div className="decision-line"><b>{uiText('Idea #')}{row.seq} · {row.coin} · {uiText(row.direction==='long'?'Long':'Short')}</b><span className="badge">{uiText(labels[row.outcome])}</span></div>
      <time dateTime={new Date(row.timestamp).toISOString()}>{new Date(row.timestamp).toLocaleString(getLanguage())}</time>
      <p>{reasonText(row)}</p>
      <details className="policy-rules"><summary>{uiText('Decision history')}</summary>{row.history.map(item=><div className="decision-history" key={item.revision}><span>{uiText(labels[item.outcome])}</span><time dateTime={new Date(item.timestamp).toISOString()}>{new Date(item.timestamp).toLocaleString(getLanguage())}</time><small>{uiText(item.root?.status==='ANCHORED'?'Hourly record posted':item.root?'Hourly record ready':'Waiting for the hour to close')}</small></div>)}</details>
    </li>)}</ol>
    {loading&&<p role="status">{uiText('Loading decisions…')}</p>}
    {error&&<div className="connection-warning" role="alert"><span>{uiText('Decisions could not be loaded.')}</span><button onClick={()=>setRetry(n=>n+1)}>{uiText('Retry')}</button></div>}
    {!loading&&!error&&!rows.length&&<p>{uiText('No decisions recorded yet.')}</p>}
    {!loading&&!error&&next!==null&&<button onClick={()=>setFrom(next)}>{uiText('Show more decisions')}</button>}
  </section>;
}
