import {uiText,getLanguage} from "../i18n/language.js";
import React from 'react';

export const money=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:value<1?6:2}).format(value);

/** One scan read: direction, exit price, reason, Skeptic verdict and the trade link. Shared by /scan and the quick scan panel. */
export function ScanResult({result,headingRef=undefined,className='',children=null}){
 return <article className={'scan-result'+(result.side?'':' scan-result--quiet')+(className?' '+className:'')}>
  <div className="scan-result__top"><p>{result.market} <span>{uiText("on Hyperliquid")}</span></p><p>{money(result.mark)}</p></div>
  <h2 ref={headingRef} tabIndex={-1}>{result.side?uiText(result.side.toUpperCase()):uiText("No trade right now")}</h2>
  {result.side&&<div className="scan-levels"><p>{uiText("Wrong ")}{result.side==='long'?uiText("below"):uiText("above")} <strong>{money(result.invalidationPx)}</strong><span>({result.distancePct.toFixed(2)}{uiText("% away)")}</span></p><p>{uiText("Time frame ")}<strong>{uiText(result.horizonH)}{uiText(" hours")}</strong></p></div>}
  <p className="scan-why">{uiText(result.why)}</p>
  <section className="scan-skeptic" aria-label={uiText("Skeptic review")}><h3>{uiText("Skeptic ")}<span>{result.skeptic.verdict==='PASS'?uiText("Passed"):uiText("Rejected")}</span></h3><ul>{result.skeptic.reasons.map((reason,index)=><li key={index}>{uiText(reason)}</li>)}</ul></section>
  <p className="scan-asof">{uiText("As of ")}<time dateTime={new Date(result.scannedAt).toISOString()}>{new Date(result.scannedAt).toLocaleString(getLanguage(), {month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</time>{result.cached&&<span>{uiText(" · cached")}</span>}</p>
  {result.side&&<a className="scan-trade" href={`/dashboard?${new URLSearchParams({trade:result.market,side:result.side,stop:String(result.invalidationPx)})}`}>{uiText("Trade this with a stop and take-profit →")}</a>}
  {children}
  <p className="scan-disclaimer">{uiText("AI reads can be wrong. Not financial advice.")}</p>
 </article>;
}
