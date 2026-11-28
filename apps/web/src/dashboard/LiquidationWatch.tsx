import React,{useEffect,useRef,useState} from 'react';
import {uiText} from '../i18n/language.js';
import {approveWatch} from '../watch-wallet.js';
import {WatchSettings,WATCH_DEFAULTS} from '../../../../packages/core/watch.js';
import './auto-exits.css';
import './liquidation-watch.css';

type Status={owner:string;settings:WatchSettings;available:boolean;agent:string|null;expiresAt:number|null;lastCheckAt:number|null;positionsWatched:number;actionsTaken:number;accountMode:string|null;error:string|null;history:{id:string;message:string;created_at:number;watch_data:{coin?:string;size?:string;price?:string}}[]};
type Props={owner:string;api:(path:string,body?:unknown)=>Promise<any>;onWallet:()=>void;onBusy:(busy:boolean)=>void};
export function LiquidationWatch({owner,api,onWallet,onBusy}:Props){
 const [data,setData]=useState<Status|null>(null),[settings,setSettings]=useState<WatchSettings>(WATCH_DEFAULTS),[marketText,setMarketText]=useState(''),[all,setAll]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[now,setNow]=useState(Date.now());
 const live=useRef(true),working=useRef(false),dirty=useRef(false);
 function accept(next:Status,reset=false){
  if(!live.current)return;if(next.owner.toLowerCase()!==owner.toLowerCase())throw Error('Wallet session changed. Connect again.');
  setData(next);
  if(reset||!dirty.current){setSettings(next.settings);setAll(next.settings.markets==='all');setMarketText(next.settings.markets==='all'?'':next.settings.markets.join(', '));dirty.current=false;}
 }
 async function refresh(){try{accept(await api('/watch'));}catch{if(live.current)setError('Watch could not be loaded. Try refreshing.');}}
 useEffect(()=>{
  live.current=true;if(owner)void refresh();
  const timer=setInterval(()=>{setNow(Date.now());if(owner&&!working.current)void refresh();},15000);
  return()=>{live.current=false;clearInterval(timer);};
 },[owner]);
 // A fresh switch-on has no check yet: show it as starting, and warn only if no check arrives within a minute.
 const waitingSince=useRef<number|null>(null);
 if(data?.settings.enabled&&!data.lastCheckAt){if(waitingSince.current===null)waitingSince.current=now;}else waitingSince.current=null;
 const starting=!!data?.settings.enabled&&!data.lastCheckAt&&waitingSince.current!==null&&now-waitingSince.current<=60000;
 const stale=!!data?.settings.enabled&&!starting&&(!data.lastCheckAt||now-data.lastCheckAt>45000),expired=!!data?.expiresAt&&data.expiresAt<=now;
 async function save(enabled:boolean,approval=false){
  if(working.current)return;
  const parsed=WatchSettings.safeParse(!enabled&&data?.settings.enabled?{...data.settings,enabled:false}:{...settings,enabled,markets:all?'all':marketText.split(',').map(s=>s.trim()).filter(Boolean)});
  if(!parsed.success){setError('Choose a Watch line, cut size, and valid markets.');return;}
  working.current=true;setBusy(true);onBusy(true);setError('');
  try{
   if(approval){
    const pending:Status=await api('/watch',{action:'prepare'});if(!live.current)return;accept(pending);
    if(!pending.agent||!pending.expiresAt)throw Error();
    await approveWatch(owner,pending.agent,pending.expiresAt,()=>live.current);
   }
   if(!live.current)return;
   accept(await api('/watch',parsed.data),true);
  }catch{if(live.current)setError(approval?'Watch was not turned on. Check your wallet approval and try again.':'Watch settings could not be saved. Try again.');}
  finally{working.current=false;onBusy(false);if(live.current)setBusy(false);}
 }
 const date=(value:number|null)=>value?new Date(value).toLocaleString():uiText('Not yet');
 return <div className="auto-exits liquidation-watch">
  <div className="page-heading"><div><span className="exits-eyebrow">{uiText('Liquidation Watch')}</span><h1>{uiText('A watch on your open positions')}</h1><p className="muted">{uiText('Checks on our server about every 15 seconds, even when this page is closed.')}</p></div></div>
  <p className="exits-explainer">{uiText('Watch only reduces or closes positions. It never opens or adds to them. Hyperliquid can still liquidate a position in a sudden move.')}<span>{uiText('Not financial advice.')}</span></p>
  {!owner?<section className="panel exits-empty"><h2>{uiText('Connect your trading wallet')}</h2><p>{uiText('Use the wallet where you opened your Hyperliquid positions.')}</p><button className="primary" onClick={onWallet}>{uiText('Connect wallet')}</button></section>:<>
   {error&&<div className="exits-message exits-error" role="alert">{uiText(error)} <button disabled={busy} onClick={()=>{setError('');void refresh();}}>{uiText('Refresh')}</button></div>}
   {!data&&!error&&<section className="panel exits-empty" role="status">{uiText('Loading Liquidation Watch…')}</section>}
   {data&&<>
    <section className="panel exits-submit watch-settings" aria-label={uiText('Watch settings')}>
     <div className="watch-heading"><div><h2>{uiText('Liquidation Watch')}</h2><p role="status">{uiText(data.settings.enabled?(starting?'Starting · first check within 15 seconds':stale?'Waiting for the server':data.error?'On · Needs attention':'On · Checking positions'):'Off')}</p></div><button type="button" role="switch" aria-checked={data.settings.enabled} aria-label={uiText('Liquidation Watch')} className={data.settings.enabled?'':'primary'} disabled={busy||!data.available&&!data.settings.enabled} onClick={()=>void save(!data.settings.enabled,!data.settings.enabled)}>{uiText(busy?'Working…':data.settings.enabled?'Turn off':'Approve and turn on')}</button></div>
     {!data.available&&<p className="negative">{uiText('Liquidation Watch is not configured on this server.')}</p>}
     {stale&&<p className="negative" role="alert">{uiText('The server has not checked recently. Review your positions on Hyperliquid.')}</p>}
     {data.error&&<p className="negative" role="alert">{uiText(data.error)}</p>}
     <div className="watch-choices"><label>{uiText('Act when liquidation is closer than')}<select disabled={busy} value={settings.line} onChange={e=>{dirty.current=true;setSettings(s=>({...s,line:Number(e.target.value) as WatchSettings['line']}));}}>{[10,15,25].map(n=><option key={n} value={n}>{n}%</option>)}</select></label><label>{uiText('Reduce each position by')}<select disabled={busy} value={settings.step} onChange={e=>{dirty.current=true;setSettings(s=>({...s,step:Number(e.target.value) as WatchSettings['step']}));}}>{[25,50,100].map(n=><option key={n} value={n}>{n}%</option>)}</select></label><label>{uiText('Markets')}<select disabled={busy} value={all?'all':'list'} onChange={e=>{dirty.current=true;setAll(e.target.value==='all');}}><option value="all">{uiText('All open positions')}</option><option value="list">{uiText('Choose markets')}</option></select></label></div>
     {!all&&<label className="watch-market-input">{uiText('Market names, separated by commas')}<input disabled={busy} value={marketText} placeholder={uiText('HYPE, demo:COIN')} onChange={e=>{dirty.current=true;setMarketText(e.target.value);}}/><small>{uiText('For HIP-3, include the full dex:coin name. Names are case-sensitive.')}</small></label>}
     <p>{uiText('A cut can happen once per position per minute. Orders may fill partly or not at all. Very small cuts are skipped.')}</p>
     {dirty.current&&<button className="exits-primary" disabled={busy} onClick={()=>void save(data.settings.enabled)}>{uiText('Save settings')}</button>}
     <p>{uiText('You approve a server-held trading key. HyperHive limits it to reducing positions. The key stays encrypted on the server. Approval lasts up to 180 days.')}</p>
     <p>{uiText(expired?'Approval expired':'Approval expires')}: {date(data.expiresAt)}</p>
     {data.settings.enabled&&<small>{uiText('Turning Watch off stops new orders. Orders already sent may still finish. You can also revoke HyperHive watch on Hyperliquid.')}</small>}
    </section>
    <section className="panel watch-status" aria-label={uiText('Watch status')}><dl><div><dt>{uiText('Last check')}</dt><dd>{date(data.lastCheckAt)}</dd></div><div><dt>{uiText('Positions watched')}</dt><dd>{data.positionsWatched}</dd></div><div><dt>{uiText('Cuts completed')}</dt><dd>{data.actionsTaken}</dd></div></dl>{data.accountMode==='portfolioMargin'&&<p>{uiText('Portfolio margin detected. Watch uses reported liquidation prices and skips positions without one.')}</p>}{data.lastCheckAt&&!data.error&&data.positionsWatched===0&&<p>{uiText('No open positions match your Watch settings. New positions are checked automatically.')}</p>}</section>
    <section className="panel watch-history"><h2>{uiText('Watch activity')}</h2>{!data.history.length?<p className="muted">{uiText('No Watch activity yet. Turn it on to start checking positions.')}</p>:<ol>{data.history.map(e=><li key={e.id}><div><p>{uiText(e.message)}</p>{e.watch_data?.coin&&<small>{e.watch_data.coin}{e.watch_data.size&&<> · {uiText('Size')}: {e.watch_data.size}</>}</small>}</div><time dateTime={new Date(e.created_at).toISOString()}>{date(e.created_at)}</time></li>)}</ol>}</section>
   </>}
  </>}
 </div>;
}
