import React,{useEffect,useState} from 'react';
import {uiText} from '../i18n/language.js';
import type {Api} from './ResearchPages.js';
import './telegram-posts.css';

const kinds=[['entry','Entry placed'],['exit','Position exited'],['stop_moved','Stop moved'],['killed','Card stopped'],['daily','Daily summary']] as const;
type Settings={chatId:string;enabled:boolean;kinds:string[]};
type Status={configured:boolean;settings:Settings;latest:{status:string;last_error:string|null;kind:string}|null};
export function TelegramPosts({api,crewId,local}:{api:Api;crewId:string;local:boolean}){
 const path='/crews/'+encodeURIComponent(crewId)+'/telegram-posts';
 const [status,setStatus]=useState<Status|null>(null),[form,setForm]=useState<Settings|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[token,setToken]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let active=true;setError('');api(path).then(r=>{if(active){setStatus(r);setForm(r.settings);}}).catch(()=>{if(active)setError('Could not load Telegram posts. Try again.');});return()=>{active=false;};},[api,path,reload]);
 useEffect(()=>{if(!status)return;let active=true;const timer=setInterval(()=>{api(path).then(r=>{if(active)setStatus(r);}).catch(()=>{});},5000);return()=>{active=false;clearInterval(timer);};},[api,path,!!status]);
 async function run(action:()=>Promise<void>){setBusy(true);setError('');setNotice('');try{await action();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const dirty=!!form&&JSON.stringify(form)!==JSON.stringify(status?.settings),valid=!!form?.chatId.trim()&&(!form.enabled||form.kinds.length>0),latest=status?.latest;
 return <section className="panel setup-panel telegram-posts" aria-labelledby="telegram-posts-heading">
  <div className="panel-heading"><h2 id="telegram-posts-heading">{uiText('Telegram posts')}</h2><span className="badge">{status?.settings.enabled&&status.configured?uiText('On'):uiText('Off')}</span></div>
  <p>{uiText('Share what this crew did with a channel or group. Posts cannot place or change trades.')}</p>
  {error&&<p role="alert" className="connection-warning">{uiText(error)}<button type="button" disabled={busy} onClick={()=>setReload(n=>n+1)}>{uiText('Retry')}</button></p>}
  {notice&&<p role="status">{uiText(notice)}</p>}
  {!status&&!error&&<p role="status">{uiText('Loading Telegram posts…')}</p>}
  {status&&!status.configured&&<p role="status" className="connection-warning">{uiText('Telegram posts are not set up yet')}</p>}
  {local&&<details><summary>{uiText('Bot setup')}</summary><p>{uiText('Add a bot token here or set TELEGRAM_BOT_TOKEN on the server. The token stays on the server.')}</p><label>{uiText('Bot token')}<input type="password" value={token} autoComplete="new-password" spellCheck={false} onChange={e=>setToken(e.target.value)}/></label><button type="button" disabled={busy||!token} onClick={()=>run(async()=>{await api('/setup/telegram-posts',{token});setToken('');const r=await api(path);setStatus(r);setNotice('Bot token saved.');})}>{uiText('Save token securely')}</button></details>}
  {form&&status&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{const r=await api(path,form);setStatus(r);setForm(r.settings);setNotice('Telegram post settings saved.');});}}>
   <fieldset disabled={busy}>
    <label htmlFor="telegram-chat-id">{uiText('Chat ID or @channel')}</label><input id="telegram-chat-id" value={form.chatId} onChange={e=>setForm({...form,chatId:e.target.value})} maxLength={64} autoComplete="off" spellCheck={false} aria-describedby="telegram-chat-help"/>
    <p id="telegram-chat-help">{uiText('Add the bot to your group or channel and allow it to post. Use the numeric chat ID for a private group, or @channel for a public channel.')}</p>
    <label className="checkbox"><input type="checkbox" checked={form.enabled} disabled={!status.configured&&!form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>{uiText('Turn on Telegram posts')}</label>
    <fieldset className="check-options"><legend>{uiText('What to post')}</legend>{kinds.map(([kind,label])=><label key={kind}><input type="checkbox" checked={form.kinds.includes(kind)} onChange={e=>setForm({...form,kinds:e.target.checked?[...form.kinds,kind]:form.kinds.filter(k=>k!==kind)})}/>{uiText(label)}</label>)}</fieldset>
    <p>{uiText('Only new activity is posted after saving. Daily summaries use UTC. Unsized ideas show size as not recorded.')}</p>
    <div className="actions"><button className="primary" type="submit" disabled={!dirty||(!valid&&form.enabled)}>{busy?uiText('Saving…'):uiText('Save post settings')}</button><button type="button" disabled={!status.configured||!valid||dirty} onClick={()=>run(async()=>{await api(path+'/test',{});setStatus(await api(path));setNotice('Test message queued. Delivery status updates below.');})}>{uiText('Send test message')}</button></div>
    {dirty&&<small>{uiText('Save your changes before sending a test.')}</small>}
   </fieldset>
   <div className="telegram-post-status" role="status" aria-live="polite">{!latest?uiText('No posts sent yet.'):latest.status==='SENT'?uiText('Latest message delivered.'):latest.status==='DROPPED'?uiText('Delivery stopped after five attempts. Check bot access and send a test.'):latest.status==='CANCELLED'?uiText('Queued message cancelled.'):latest.last_error?uiText('Delivery failed. Retrying automatically.'):uiText('Message queued for delivery.')}</div>
  </form>}
 </section>;
}
