import {uiText} from "./i18n/language.js";
import {CrewOnboarding,type StrategyDraft} from './dashboard/CrewOnboarding.js';
import type {CrewSetup} from '../../../packages/core/entry-strategy.js';
import {CrewSetupJourney} from './dashboard/SetupJourney.js';
import {ModelPicker} from './dashboard/ModelPicker.js';
import {X as UiClose,ArrowRight as UiArrow} from './ui/ProductIcons.js';
import {subscribeWalletChanges,lockOwnerWallet,ownerWalletStatus,activeExternalWallet} from './wallet.js';
import {canonicalView,exitSelection,rescueSelection} from './dashboard/navigation.js';
import {LiquidationWatch} from './dashboard/LiquidationWatch.js';
import {AutoExits} from './dashboard/AutoExits.js';
import {Rescue} from './dashboard/Rescue.js';
import {HostingPage} from './dashboard/HostingPage.js';
import {DeploymentPage} from './dashboard/DeploymentPage.js';
import {AccessPage} from './dashboard/AccessPage.js';
import React,{useEffect,useState,useRef} from 'react';
import {createPublicClient,http,parseAbi,type Hex} from 'viem';
import type {PrivateKeyAccount} from 'viem/accounts';
import {Policy,policyMessage,controlMessage,hash,subscriptionKey} from '../../../packages/core/domain.js';
import {formatUsd} from '../../../packages/eko/format.js';
import {connect,newCrewKey,restoreAccount,exchange,download,downloadCrewBackup,evmWallet,emergencyClose} from './wallet.js';
import {agentName} from '../../../packages/core/agent-name.js';
import {launchReviewedCrew} from './dashboard/crew-journey.js';
import {starterLimits} from './dashboard/CrewBuilder.js';
import type {QuickStartInput} from './dashboard/QuickStart.js';
import {startCardLimits} from './dashboard/quick-start.js';
import {sealProofMessage} from '../../../packages/core/seal-proof.js';
const backupFlag=(crewId:string)=>'hyperhive.crew-backup.v1.'+crewId;
const rememberBackup=(crewId:string)=>{try{localStorage.setItem(backupFlag(crewId),'1');}catch{}};
const backupSaved=(crewId:string)=>{try{return localStorage.getItem(backupFlag(crewId))==='1';}catch{return false;}};
import {OwnerWallet} from './OwnerWallet.js';
import {Dashboard,ActivityPage,WalletPage} from './dashboard/Dashboard.js';
import {CrewDetail} from './dashboard/CrewDetail.js';
import type {DashboardData} from '../../../packages/core/dashboard-view.js';
import {CrewDialogContent,type DialogFields} from './dashboard/CrewDialogs.js';
import {loadCrewSeal,saveCrewSeal,sealCrewKey,unsealCrewKey,unsealCrewKeyBytes,OTHER_HOST,WALLET_CANNOT_SEAL,type CrewSeal} from './crew-unlock.js';
import {WorkspaceShell} from './dashboard/WorkspaceShell.js';
import {TradingDesk} from './dashboard/TradingDesk.js';
import {TradeBuilder,readTradeIntent,saveTradeIntent,type TradeIntent} from './dashboard/TradeBuilder.js';
import {TradeCards,RiskPage,RecordsPage} from './dashboard/ResearchPages.js';
import {SettingsPage,PlansPage,IntegrationsPage,NetworkPage,AuditorPage} from './dashboard/SettingsPages.js';
import {CheckoutSettings} from './dashboard/CheckoutSettings.js';
import './dashboard/theme.css';import './dashboard/brand.css';
import './dashboard/workspace-light.css';
async function api(path:string,body?:unknown){const r=await fetch(`/api${path}`,{credentials:'same-origin',...(body!==undefined?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error??'Request failed'),{status:r.status});if(body!==undefined&&path.startsWith('/setup/'))window.dispatchEvent(new Event('hyperhive-config-updated'));return data;}
const short=(s:string)=>s?`${s.slice(0,6)}…${s.slice(-4)}`:'—';
// Keep the app in a refresh boundary so edits preserve the current workspace view.
export default function App(){
 const [view,setViewState]=useState(()=>exitSelection(location.search)!==null?'exits':rescueSelection(location.search)!==null?'rescue':canonicalView(location.pathname.split('/')[2])),[cfg,setCfg]=useState<any>(null),[owner,setOwner]=useState(''),[crews,setCrews]=useState<any[]>([]),[selected,setSelected]=useState(''),[detail,setDetail]=useState<any>(null),[markets,setMarkets]=useState<any[]>([]),[modal,setModal]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[key,setKey]=useState(''),[models,setModels]=useState<any[]>([]),[scout,setScout]=useState(''),[skeptic,setSkeptic]=useState(''),[crewWallet,setCrewWallet]=useState<PrivateKeyAccount|null>(null),[password,setPassword]=useState(''),[backup,setBackup]=useState<File|null>(null),[name,setName]=useState('My crew'),[budget,setBudget]=useState(starterLimits.budget),[cap,setCap]=useState(starterLimits.cap),[chosen,setChosen]=useState(['HYPE']),[plan,setPlan]=useState<'crew'|'pro'>(()=>new URLSearchParams(location.search).get('plan')==='pro'?'pro':'crew'),[amount,setAmount]=useState(''),[accepted,setAccepted]=useState(false);
 const [exitCoins,setExitCoins]=useState(()=>exitSelection(location.search)??'all'),exitLink=useRef(exitSelection(location.search)!==null);
 const [rescueCoins,setRescueCoins]=useState(()=>rescueSelection(location.search)??'all'),rescueLink=useRef(exitSelection(location.search)===null&&rescueSelection(location.search)!==null);
 const [seal,setSeal]=useState<CrewSeal|null>(),[sealOffer,setSealOffer]=useState(false),heldKey=useRef<{crewId:string;key:Uint8Array}|null>(null);
 function setView(next:string){next=canonicalView(next);setViewState(next);history.pushState(null,'',next==='overview'?'/dashboard':`/dashboard/${next==='setup'?'settings':next}`);window.scrollTo({top:0});}
 useEffect(()=>{const back=()=>{const path=location.pathname.split('/')[2],exits=exitSelection(location.search);const rescue=rescueSelection(location.search);if(exits===null&&rescue!==null){setRescueCoins(rescue);setViewState('rescue');const url=new URL(location.href);url.searchParams.delete('rescue');url.pathname='/dashboard/rescue';history.replaceState(null,'',url.pathname+url.search);}else if(exits!==null){setExitCoins(exits);setViewState('exits');const url=new URL(location.href);url.searchParams.delete('exits');url.pathname='/dashboard/exits';history.replaceState(null,'',url.pathname+url.search);}else {const link=new URLSearchParams(location.search),id=link.get('crew');if(path==='crew'&&link.get('launch')==='1'&&id){selectedRef.current=id;setSelected(id);}setViewState(canonicalView(path));}};window.addEventListener('popstate',back);return()=>window.removeEventListener('popstate',back);},[]);
 const [dashboard,setDashboard]=useState<DashboardData|null>(null),[loading,setLoading]=useState(true),[connected,setConnected]=useState(false);
 useEffect(()=>{if(!rescueLink.current||loading)return;rescueLink.current=false;const url=new URL(location.href);url.searchParams.delete('rescue');url.pathname='/dashboard/rescue';history.replaceState(null,'',url.pathname+url.search);if(!owner||!ownerWalletStatus().unlocked&&!activeExternalWallet())setModal('owner');},[loading,owner]);
 useEffect(()=>{if(!exitLink.current||loading)return;exitLink.current=false;const url=new URL(location.href);url.searchParams.delete('exits');url.pathname='/dashboard/exits';history.replaceState(null,'',url.pathname+url.search);if(!owner||!ownerWalletStatus().unlocked&&!activeExternalWallet())setModal('owner');},[loading,owner]);
 useEffect(()=>{
  if(view!=='access'||loading||!cfg||cfg.localSetup)return;
  const next=owner&&crews.length?'crew':'overview';
  history.replaceState(null,'',next==='crew'?'/dashboard/crew':'/dashboard');
  setViewState(next);
 },[view,loading,cfg,owner,crews.length]);
 const returnToFunding=useRef<{id:string;owner:string}|null>(null);
 const [recordId,setRecordId]=useState(()=>new URLSearchParams(location.search).get('crew')??'');
 const [tradeIntent,setTradeIntent]=useState<TradeIntent|null>(readTradeIntent);
 const [chartMarket,setChartMarket]=useState<string|null>(()=>tradeIntent?.market||new URLSearchParams(location.search).get('market')||'HYPE');
 function openTrade(intent:TradeIntent={}){saveTradeIntent(intent);setTradeIntent(intent);}
 function closeTrade(){saveTradeIntent(null);setTradeIntent(null);}
 const [crewTab,setCrewTab]=useState<'overview'|'account'|'activity'>('overview'),[marketTime,setMarketTime]=useState<number>(),[marketError,setMarketError]=useState('');
 const refreshGeneration=useRef(0),modelsInitialized=useRef(false);
 const selectedRef=useRef(selected);selectedRef.current=selected;
 async function refresh(){
  const generation=++refreshGeneration.current;
  try{
   const c=await api('/config');if(generation!==refreshGeneration.current)return;setCfg(c);setConnected(true);
   if(!modelsInitialized.current){setScout(c.models.scout);setSkeptic(c.models.skeptic);modelsInitialized.current=true;}
   const response=await fetch('/api/me',{credentials:'same-origin'});
   if(generation!==refreshGeneration.current)return;
   if(response.status===401){setOwner('');setCrews([]);setDashboard(null);setDetail(null);setSelected('');return;}
   if(!response.ok)throw Error('Could not load your wallet session');
   const me=await response.json();if(generation!==refreshGeneration.current)return;setOwner(me.owner);
   const d:DashboardData=await api('/dashboard');if(generation!==refreshGeneration.current)return;
   setDashboard(d);setCrews(d.bots.map(b=>b.crew));
   const linked=new URLSearchParams(location.search).get('crew'),currentSelected=selectedRef.current||(linked&&d.bots.some(b=>b.crew.id===linked)?linked:d.bots[0]?.crew.id);
   if(currentSelected&&!selectedRef.current){selectedRef.current=currentSelected;setSelected(currentSelected);}
   if(currentSelected){try{const result=await api(`/crews/${currentSelected}`);if(generation===refreshGeneration.current&&selectedRef.current===currentSelected)setDetail(result);}catch(e){if(generation===refreshGeneration.current){setDetail(null);setError((e as Error).message);}}}
  }catch(e){if(generation===refreshGeneration.current){setConnected(false);throw e;}}finally{if(generation===refreshGeneration.current)setLoading(false);}
 }
 useEffect(()=>{const update=()=>refresh().catch(e=>setError(e.message));window.addEventListener('hyperhive-config-updated',update);return()=>window.removeEventListener('hyperhive-config-updated',update);},[]);
 useEffect(()=>{refresh().catch(e=>setError(e.message));const t=setInterval(()=>{if(!document.hidden)refresh().catch(e=>setError(e.message));},30000);return()=>{clearInterval(t);refreshGeneration.current++;};},[]);
 useEffect(()=>{let cancelled=false;setDetail((current:any)=>current?.crew.id===selected?current:null);if(selected)api(`/crews/${selected}`).then(d=>{if(!cancelled)setDetail(d);}).catch(e=>{if(!cancelled)setError(e.message);});return()=>{cancelled=true;};},[selected]);
 useEffect(()=>{let cancelled=false;const update=()=>api('/markets').then(r=>{if(!cancelled){setMarkets(r.markets);setMarketTime(Date.now());setMarketError('');}}).catch(e=>{if(!cancelled)setMarketError(e.message);});update();const t=setInterval(()=>{if(!document.hidden)update();},30000);return()=>{cancelled=true;clearInterval(t);};},[]);
 useEffect(()=>{const change=()=>{lockOwnerWallet();forgetKey();refreshGeneration.current++;api('/auth/logout',{}).catch(()=>{}).finally(()=>{setOwner('');setSelected('');setCrews([]);setDetail(null);setDashboard(null);setCrewWallet(null);setNotice('Wallet account changed. Connect again to continue.');});};return subscribeWalletChanges(change);},[]);
 // Sealed copies are cached per crew for this session, so the crew page, dialogs and actions all see the same answer.
 // undefined means "not checked yet or could not check"; null means the crew has no wallet-unlock copy.
 const sealCache=useRef(new Map<string,CrewSeal|null>());
 async function sealOf(id:string){if(sealCache.current.has(id))return sealCache.current.get(id)!;const s=await loadCrewSeal(id);sealCache.current.set(id,s);return s;}
 useEffect(()=>{sealCache.current.clear();},[owner]);
 useEffect(()=>{let live=true;setSeal(selected?sealCache.current.get(selected):undefined);if(selected&&owner)sealOf(selected).then(s=>{if(live&&selectedRef.current===selected)setSeal(s);}).catch(()=>{});return()=>{live=false;};},[selected,owner]);
 const busyRef=useRef(busy);busyRef.current=busy;
 useEffect(()=>{
  if(!modal)return;
  const previous=document.activeElement as HTMLElement|null;
  const dialog=document.querySelector<HTMLElement>('[role="dialog"]');
  const focusable=()=>Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],summary,textarea:not(:disabled),[tabindex="0"]')??[]).filter(el=>el.getClientRects().length>0);
  const target=modal==='create'?dialog?.querySelector<HTMLElement>('#dialog-title'):focusable().find(el=>['INPUT','SELECT'].includes(el.tagName))??focusable()[0];target?.focus();
  const close=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&!busyRef.current){returnToFunding.current=null;pendingQuickAmount.current=null;setModal('');setKey('');setPassword('');}
   if(event.key==='Tab'){
    const elements=focusable(),first=elements[0],last=elements.at(-1);
    if(event.shiftKey&&(document.activeElement===first||!elements.includes(document.activeElement as HTMLElement))){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
   }
  };
  document.addEventListener('keydown',close);return()=>{document.removeEventListener('keydown',close);previous?.focus();};
 },[modal]);
 // After a backup-file unlock, the raw key is kept only while the wallet-unlock offer is open.
 function forgetKey(){heldKey.current?.key.fill(0);heldKey.current=null;setSealOffer(false);}
 useEffect(()=>{if(modal!=='restore')forgetKey();},[modal]);
 function changeDialogField<K extends keyof DialogFields>(field:K,value:DialogFields[K]){const setters={name:setName,budget:setBudget,cap:setCap,chosen:setChosen,plan:setPlan,password:setPassword,amount:setAmount,key:setKey,accepted:setAccepted,backup:setBackup};(setters[field] as (v:DialogFields[K])=>void)(value);}
 async function submitDialog(){
  // The start-card amount is kept only while the builder still has the start card's limits.
  if(modal==='create'){const amount=pendingQuickAmount.current,limits=amount?startCardLimits(amount):null;await createCrew({name,budget,cap,chosen,plan,password,startAmount:limits&&Number(budget)===limits.weeklyBudget&&Number(cap)===limits.maxAccountValue?amount!:undefined});pendingQuickAmount.current=null;return;}
  if(modal==='pause')await control('pause');
  else if(modal==='start')await control('resume');
  else if(modal==='renew')await renew();
  else if(modal==='approve')await approve();

  else if(modal==='close')await control('close');
  else if(modal==='key'){await api('/setup/ai',{key});setKey('');setNotice('AI service key saved privately. Choose your models in Settings.');}
  else if(modal==='restore'){await unlockCrew();if(heldKey.current)return;}
  else if(modal==='backup')await saveBackupWithWallet();
  else if(modal==='withdraw'){await exchange(await crewKey()).withdraw3({destination:owner as Hex,amount});setAmount('');setNotice('Transfer submitted to Hyperliquid.');}
  else if(modal==='revoke'){await exchange(await crewKey()).approveAgent({agentAddress:'0x0000000000000000000000000000000000000000',agentName:agentName(selected)});setNotice('Agent revocation submitted.');}
  setModal('');
 }
 const pendingQuickAmount=useRef<number|null>(null);
 function createBot(preset?:{name:string;markets:string[];budget?:string;cap?:string},startAmount?:number){if(!preset&&startAmount===undefined){setView('new');return;}pendingQuickAmount.current=startAmount??null;if(startAmount)setPlan('crew');setBudget(preset?.budget??starterLimits.budget);setCap(preset?.cap??starterLimits.cap);setName(preset?.name??'My crew');setChosen(preset?.markets??['HYPE']);setAccepted(false);setPassword('');setModal(owner?'create':'owner');}
 function openBot(id:string){setCrewTab('overview');selectedRef.current=id;setSelected(id);setView('crew');}
 function closeDialog(){if(busy)return;returnToFunding.current=null;pendingQuickAmount.current=null;setModal('');setKey('');setPassword('');setBackup(null);setAmount('');}
 async function openAction(action:string,id:string){
  if(busy)return;
  if(action==='owner'){setModal('owner');return;}
  if(action==='models'){selectedRef.current=id;setSelected(id);setView('models');return;}
  if(action==='pay'){setView('tokens');return;}
  if(['account','positions','decision','activity'].includes(action)){setCrewTab(action==='account'?'account':action==='activity'?'activity':'overview');selectedRef.current=id;setSelected(id);setView(action==='positions'?'trading':'crew');return;}
  const allowed=['start','pause','fund','withdraw','restore','backup','approve','renew','revoke','close','pay'];if(!allowed.includes(action))return;
  setBusy(true);setError('');
  try{const [d,s]=await Promise.all([api('/crews/'+id),sealOf(id).catch(()=>undefined)]);selectedRef.current=id;setSelected(id);setDetail(d);setSeal(s);setPassword('');setBackup(null);setAmount('');
   if(action==='renew'){setName(d.crew.policy.name);setBudget(String(d.crew.policy.weeklyBudget));setCap(String(d.crew.policy.maxAccountValue));setChosen([...d.crew.policy.markets]);setPlan(d.crew.policy.plan);}
   setModal(action);
  }catch(e){setError((e as Error).message.slice(0,300));}finally{setBusy(false);}
 }
 /** Re-read the open crew without the busy state, toasts or a full refresh. Used while the signer sets up a new crew. */
 async function pollCrew(){const id=selectedRef.current;if(!id)return;try{const d=await api('/crews/'+id);if(selectedRef.current===id)setDetail(d);}catch{}}
 async function run(fn:()=>Promise<void>){setBusy(true);setError('');setNotice('');try{await fn();await refresh();}catch(e){setError((e as Error).message.slice(0,300));}finally{setBusy(false);}}
 async function signIn(){const {address,client}=await connect();const {message}=await api('/auth/challenge',{address});const signature=await client.signMessage({message});await api('/auth/verify',{message,signature});setOwner(address);}
 async function createCrew(input:Pick<DialogFields,'name'|'budget'|'cap'|'chosen'|'plan'|'password'>&{startAmount?:number;setup?:CrewSetup}={name,budget,cap,chosen,plan,password}){
  const {name:crewName,budget:riskBudget,cap:accountLimit,chosen:marketsToTrade,plan:crewPlan,password:backupPassword,startAmount}=input;
  const {address}=await connect();if(!owner)await signIn();if(owner&&owner.toLowerCase()!==address.toLowerCase())throw Error('Sign in with the wallet that will own this crew');const access=await api('/access');if(!access.eligible){window.dispatchEvent(new Event('hyperhive:access-refresh'));throw Error('Review the current trading acknowledgment.');}Policy.pick({name:true,markets:true,weeklyBudget:true,maxAccountValue:true,plan:true}).parse({name:crewName,markets:marketsToTrade,weeklyBudget:Number(riskBudget),maxAccountValue:Number(accountLimit),plan:crewPlan});
  // The crew key is sealed to the owner wallet before the crew exists, so a declined or inconsistent signature leaves nothing behind.
  // A wallet that cannot seal (it signs differently each time) can still create a crew when a backup password is set; the crew then relies on that file.
  const {account:wallet,key:crewKey}=newCrewKey();
  try{
   const now=Date.now();const p:Policy={v:1,network:'mainnet',owner:address,account:wallet.address.toLowerCase() as Hex,crewId:crypto.randomUUID(),name:crewName,markets:marketsToTrade,weeklyBudget:Number(riskBudget),maxAccountValue:Number(accountLimit),plan:crewPlan,generation:0,issuedAt:now,expiresAt:now+180*86400000,origin:cfg.origin};Policy.parse(p);
   let sealed:CrewSeal|null=null;
   try{sealed=await sealCrewKey({id:p.crewId,owner:address,account:p.account,issuedAt:p.issuedAt},crewKey,await ownerSigner(address));}
   catch(e){if(!backupPassword||(e as {code?:string}).code!==WALLET_CANNOT_SEAL)throw e;}
   if(backupPassword)await downloadCrewBackup(crewKey,backupPassword);
   const signature=await wallet.signMessage({message:policyMessage(p)});const r=await api('/crews',{policy:p,signature,...(sealed?{sealed}:{}),...(startAmount?{startAmount}:{}),...(input.setup?{setup:input.setup}:{})});
   if(backupPassword)rememberBackup(r.id);
   sealCache.current.set(r.id,sealed);
   setPassword('');setCrewWallet(wallet);setSeal(sealed);selectedRef.current=r.id;setSelected(r.id);setModal('');
   if(input.setup){setChartMarket(p.markets[0]);setDetail(null);setView('crew');history.replaceState(null,'','/dashboard/crew?'+new URLSearchParams({crew:r.id,launch:'1'}));}
   else setView('crew');
   setNotice(input.setup&&sealed&&!backupPassword?'':!sealed?'Crew account created with its backup file only, because your wallet cannot unlock it. Keep the file and its password safe.':backupPassword?'Crew account created. Keep the downloaded backup file as a spare; your wallet also unlocks it.':'Crew account created. Your wallet unlocks it on any device.');
   return r.id as string;
  }finally{crewKey.fill(0);}
 }
 async function ownerSigner(expected:string){const {address,client}=await connect();if(address.toLowerCase()!==expected.toLowerCase())throw Error('Connect the owner wallet');return (message:string)=>client.signMessage({message});}
 /** Start card: accept the terms if needed, then create the crew with starter rules and go to its funding step. */
 async function quickStart({amount,rules,country,accept,version}:QuickStartInput,setup:CrewSetup){
  if(accept){
   // Accept the terms version the owner was shown. If it changed meanwhile, the card reloads it and asks again.
   const accepted=await api('/access/accept',{accepted:true,version,...(country?{country}:{})}).catch(()=>null);
   if(!accepted?.eligible){window.dispatchEvent(new Event('hyperhive:access-refresh'));throw Error('Review the current trading acknowledgment.');}
  }
  await createCrew({name:rules.name,budget:String(rules.weeklyBudget),cap:String(rules.maxAccountValue),chosen:rules.markets,plan:rules.plan,password:'',startAmount:amount,setup});
 }
 async function unlockCrew(){
  const {account:w,key:crewKey}=await restoreAccount(backup!,password);
  if(w.address.toLowerCase()!==detail.crew.account){crewKey.fill(0);throw Error('This backup belongs to another crew');}
  setCrewWallet(w);setPassword('');setNotice('Crew account unlocked in this tab.');
  if(modal==='restore'&&seal===null){heldKey.current?.key.fill(0);heldKey.current={crewId:detail.crew.id,key:crewKey};setSealOffer(true);}else crewKey.fill(0);
 }
 async function unlockWithWallet(close=true){if(!seal||!detail||detail.crew.id!==selected)throw Error('Crew data is refreshing. Try again.');setCrewWallet(await unsealCrewKey(detail.crew,seal,await ownerSigner(detail.crew.owner)));if(close)setModal('');setNotice('Crew account unlocked in this tab.');}
 async function enableWalletUnlock(){
  const held=heldKey.current;if(!held||!detail||held.crewId!==detail.crew.id)throw Error('Unlock with your backup file again to turn on wallet unlock.');
  if(!crewWallet||crewWallet.address.toLowerCase()!==detail.crew.account)throw Error('Unlock with your backup file again to turn on wallet unlock.');
  let sealed:CrewSeal;
  try{sealed=await sealCrewKey({id:detail.crew.id,owner:detail.crew.owner,account:detail.crew.account,issuedAt:detail.crew.policy.issuedAt},held.key,await ownerSigner(detail.crew.owner));}
  catch(e){if((e as {code?:string}).code===WALLET_CANNOT_SEAL)throw Error('Your wallet signs this message differently each time, so wallet unlock cannot work with it. Keep using your backup file.');throw e;}
  await saveCrewSeal(sealed,await crewWallet.signMessage({message:sealProofMessage(sealed)}));sealCache.current.set(detail.crew.id,sealed);forgetKey();setSeal(sealed);setModal('');setNotice('Wallet unlock is on. Next time, unlock this crew with your owner wallet.');
 }
 /** Write an optional encrypted backup file for a wallet-sealed crew. One owner-wallet signature opens the sealed copy for this. */
 async function saveBackupWithWallet(){
  if(!seal||!detail||detail.crew.id!==selected)throw Error('Crew data is refreshing. Try again.');
  const key=await unsealCrewKeyBytes(detail.crew,seal,await ownerSigner(detail.crew.owner));
  try{await downloadCrewBackup(key,password);}finally{key.fill(0);}
  rememberBackup(detail.crew.id);
  setPassword('');setNotice('Backup file downloaded. Keep it and its password somewhere safe.');
 }
 /** The crew key for an action: the one unlocked in this tab, or one owner-wallet signature on the sealed copy. Crews without a sealed copy still need their backup file. */
 async function crewKey(){
  if(!detail||detail.crew.id!==selected)throw Error('Crew data is refreshing. Try again.');
  if(crewWallet&&crewWallet.address.toLowerCase()===detail.crew.account)return crewWallet;
  const stored=await sealOf(detail.crew.id);
  if(!stored)throw Error('Unlock this crew’s encrypted wallet backup first');
  if(stored.host!==location.host)throw Error(OTHER_HOST);
  const wallet=await unsealCrewKey(detail.crew,stored,await ownerSigner(detail.crew.owner));setCrewWallet(wallet);return wallet;
 }
 async function approve(given?:PrivateKeyAccount){const wallet=given??await crewKey();if(!detail.identity)throw Error('The signer must be running before agent approval');const verified=await api(`/crews/${selected}/attestation`);if(verified.agent.toLowerCase()!==detail.identity.agent.toLowerCase())throw Error('Verified agent changed; refresh before approving');await exchange(wallet).approveAgent({agentAddress:detail.identity.agent,agentName:`${agentName(selected)} valid_until ${detail.crew.policy.expiresAt}`});if(cfg.builder)await exchange(wallet).approveBuilderFee({builder:cfg.builder,maxFeeRate:'0.05%'});setNotice('Trading-agent approval submitted to Hyperliquid.');}
 async function control(action:'pause'|'resume'|'close'){if(!detail||detail.crew.id!==selected)throw Error('Crew data is refreshing. Try again.');const {address,client}=await connect();if(address!==owner)throw Error('Connect the owner wallet');const nonce=crypto.randomUUID(),issuedAt=Date.now();const signature=await client.signMessage({message:controlMessage(selected,action,nonce,hash(detail.crew.policy),issuedAt)});await api(`/crews/${selected}/control`,{action,nonce,issuedAt,signature});setNotice(`${action==='resume'?'Start':action==='pause'?'Stand down':'Close positions'} instruction signed and queued for the signer.`);}
 const launchContext=useRef('');
 launchContext.current=JSON.stringify([view,selected,owner,modal,detail?.crew?.signature,detail?.identity?.agent,cfg?.builder]);
 async function launch(allowApproval:boolean){
  if((view!=='crew'&&view!=='trading')||!detail?.crew.paused||detail.crew.id!==selected)return;
  const reviewed=launchContext.current;
  function assertCurrent(){if(launchContext.current!==reviewed)throw Error('Crew or wallet changed. Review your crew again.');}
  await navigator.locks.request('hyperhive.launch.'+selected,{ifAvailable:true},async lock=>{
   if(!lock)throw Error('This crew is already being started.');
   await launchReviewedCrew(allowApproval,async()=>{
    assertCurrent();
    const fresh=await api('/crews/'+selected);
    assertCurrent();
    if(fresh.crew.id!==selected||!fresh.crew.paused||fresh.crew.signature!==detail.crew.signature||fresh.identity?.agent!==detail.identity?.agent)
     throw Error('Crew or wallet changed. Review your crew again.');
    if(fresh.startPending)throw Error('Your start request is already queued.');
    return fresh.readiness;
   },async()=>{assertCurrent();await approve(await crewKey());assertCurrent();},async()=>{assertCurrent();await control('resume');},()=>new Promise(resolve=>setTimeout(resolve,1500)));
  });
 }
 async function renew(){const wallet=await crewKey(),now=Date.now();const policy=Policy.parse({...detail.crew.policy,name,markets:chosen,weeklyBudget:Number(budget),maxAccountValue:Number(cap),plan,generation:detail.crew.policy.generation+1,issuedAt:now,expiresAt:now+180*86400000});const signature=await wallet.signMessage({message:policyMessage(policy)});await api(`/crews/${selected}/renew`,{policy,signature});setNotice('New policy signed. Wait for the new enclave identity, then approve its new agent key and start the crew.');}

 
 const setup=[['HyperHive AI',cfg?.aiConfigured,cfg?.aiConfigured?'Key saved':'Add your private AI service key'],['Models',cfg?.models?.scout&&cfg?.models?.skeptic,'Choose Scout and Skeptic models'],['Database',cfg?.postgres,'Persistent Postgres connection'],[cfg?.signerMode==='local'?'Local signer':'Enclave',cfg?.services?.some((s:any)=>s.role==='signer'&&s.details?.mode===cfg?.signerMode&&Date.now()-s.updated_at<90000),cfg?.signerMode==='local'?'Agent keys on this Mac · no public port':'Phala signer and attestation'],['Token checkout',Boolean(cfg?.integrations?.tokenPayTo),'Operator receiving wallet configured'],['Trading',cfg?.liveEnabled,'Mainnet enabled · each bot still needs approval and Start']];
 const savedOwnerWallet=ownerWalletStatus();
 const ownerNeedsConnection=!!owner&&!activeExternalWallet()&&!savedOwnerWallet.unlocked&&(savedOwnerWallet.saved||!window.ethereum);
 const signerOnline=Boolean(cfg?.services?.some((s:any)=>s.role==='signer'&&s.details?.mode===cfg?.signerMode&&s.details?.liveEnabled&&Date.now()-s.updated_at<90000));
 async function approveSetup(draft:StrategyDraft,setup:CrewSetup){
  setBusy(true);setError('');
  try{
   await createCrew({name:draft.name,budget:String(draft.weeklyBudget),cap:String(draft.maxAccountValue),chosen:draft.markets,plan:draft.plan,password:'',startAmount:draft.startingAmount,setup});
   await refresh();
  }finally{setBusy(false);}
 }
 const onboarding=<CrewOnboarding key={owner} api={api} connected={!!owner&&!ownerNeedsConnection} busy={busy||loading||!connected} onWallet={()=>setModal('owner')} onCreate={approveSetup} markets={markets} onFund={async(input,setup)=>{setBusy(true);try{await quickStart(input,setup);await refresh();}finally{setBusy(false);}}} onAdvanced={()=>createBot({name:'My crew',markets:['HYPE']})}/>;
 const firstCrew=(view==='overview'||view==='bots')&&!loading&&(!owner||!!dashboard&&!dashboard.bots.length);
 const params=new URLSearchParams(location.search);
 const guided=view==='crew'&&params.get('launch')==='1'&&!!params.get('crew');
 const guidedDetail=detail?.crew.id===params.get('crew')&&detail?.crew.owner===owner?detail:null;
 const chartSetup=detail?.crew.id===selected&&detail.crew.entry_strategy&&detail.crew.paused?<CrewSetupJourney api={api} cfg={cfg} detail={detail} busy={busy} ownerNeedsConnection={ownerNeedsConnection} unlocked={crewWallet?.address.toLowerCase()===detail.crew.account} sealed={!!seal&&seal.host===location.host} onPoll={pollCrew} onRefresh={()=>run(refresh)} onLaunch={allow=>ownerNeedsConnection?setModal('owner'):run(()=>launch(allow))} onModal={m=>openAction(m,selected)} onNavigate={setView}/>:null;
 return <WorkspaceShell operator={!!cfg?.localSetup} view={view} owner={owner} local={cfg?.signerMode==='local'} connected={connected} busy={busy} modalOpen={!!modal||!!tradeIntent} crews={crews} onNavigate={setView} onWallet={()=>setModal('owner')} onCreate={()=>createBot()} onOpen={openBot} onAction={openAction}>
 {error&&<div role="alert" className="toast error">{uiText(error)}<button aria-label={uiText("Dismiss error")} onClick={()=>setError('')}><UiClose size={18}/></button></div>}{notice&&<div role="status" className="toast">{uiText(notice)}<button aria-label={uiText("Dismiss notification")} onClick={()=>setNotice('')}><UiClose size={18}/></button></div>}
 <section className={'content '+(view==='trading'?'trading-content':'')}>{!connected&&!loading&&<div className="connection-warning" role="status">{uiText("Connection interrupted. Balances may be out of date.")}<button onClick={()=>run(refresh)}>{uiText("Reconnect")}</button></div>}
 {!firstCrew&&!guided&&!loading&&['overview','bots','crew','trading'].includes(view)&&<div className="trade-builder-launch"><button className="primary" disabled={busy||loading} onClick={()=>openTrade(view==='trading'?{crewId:selected,market:chartMarket??''}:readTradeIntent()??{crewId:selected})}>{uiText("+ New trade")}</button></div>}
 {(view==='new'||firstCrew)&&onboarding}
 {(!firstCrew&&(view==='overview'||view==='bots'))&&<Dashboard tour={!!cfg?.walkthrough} inspectDetail={detail} onInspect={setSelected} data={dashboard} owner={owner} loading={loading} live={!!cfg?.liveEnabled} local={cfg?.signerMode==='local'} signerOnline={signerOnline&&connected} busy={busy||!connected} onCreate={createBot} onWallet={()=>setModal('owner')} onOpen={openBot} onControl={(crew,action)=>openAction(action==='pause'?'pause':'start',crew.id)} onNavigate={setView} onSetup={()=>setView('setup')} mode={view} onAction={openAction}/>}
 {view==='trading'&&<TradingDesk setup={chartSetup} initialMarket={chartMarket} onChartMarket={setChartMarket} onRefresh={()=>run(refresh)} markets={markets} data={dashboard} detail={detail} selected={selected} onSelect={setSelected} onAction={openAction} onOpen={openBot} onCreate={()=>createBot()} api={api} busy={busy||!connected} marketTime={marketTime} marketError={marketError}/>}
 {view==='exits'&&<AutoExits key={owner} owner={owner} coins={exitCoins} api={api} onWallet={()=>setModal('owner')} onBusy={setBusy} onActivity={()=>refresh().catch(e=>setError(e.message))} onRescue={coins=>{setRescueCoins(coins);setView('rescue');}}/>}
 {view==='rescue'&&<Rescue key={owner} owner={owner} coins={rescueCoins} api={api} onWallet={()=>setModal('owner')} onBusy={setBusy} onExits={coin=>{setExitCoins(coin);setView('exits');}}/>}
 {view==='watch'&&<LiquidationWatch key={owner} owner={owner} api={api} onWallet={()=>setModal('owner')} onBusy={setBusy}/>}
 {view==='activity'&&<ActivityPage data={dashboard} onOpen={openBot} onCreate={()=>createBot()} onTrading={()=>setView('trading')}/>}
 {view==='wallet'&&<WalletPage owner={owner} data={dashboard} onManage={()=>setModal('owner')} onOpen={id=>openAction('account',id)} onCreate={()=>createBot()}/>}
 {guided&&(guidedDetail?<CrewSetupJourney key={guidedDetail.crew.id} guided onChart={()=>{setChartMarket(guidedDetail.crew.policy.markets[0]);setView('trading');}} api={api} cfg={cfg} detail={guidedDetail} busy={busy} ownerNeedsConnection={ownerNeedsConnection} unlocked={crewWallet?.address.toLowerCase()===guidedDetail.crew.account} sealed={!!seal&&seal.crewId===guidedDetail.crew.id&&seal.host===location.host} onLaunch={allow=>ownerNeedsConnection?setModal('owner'):run(()=>launch(allow))} onModal={action=>openAction(action,selected)} onNavigate={setView} onPoll={pollCrew} onRefresh={()=>run(refresh)}/>:<div role="status">{!loading&&!owner?<button onClick={()=>setModal('owner')}>{uiText('Connect wallet')}</button>:!loading&&dashboard&&!dashboard.bots.some(b=>b.crew.id===params.get('crew'))?<button onClick={()=>setView('overview')}>{uiText('Back to dashboard')}</button>:<>{uiText('Loading crew…')} <button disabled={busy} onClick={()=>run(refresh)}>{uiText('Refresh checks')}</button></>}</div>)}
 {view==='crew'&&!guided&&<CrewDetail onLaunch={allowApproval=>ownerNeedsConnection?setModal('owner'):run(()=>launch(allowApproval))} ownerNeedsConnection={ownerNeedsConnection} api={api} onNavigate={setView} onRefresh={()=>run(refresh)} summary={dashboard?.bots.find(b=>b.crew.id===selected)} detail={detail} crews={crews} selected={selected} cfg={cfg} busy={busy} unlocked={!!crewWallet&&crewWallet.address.toLowerCase()===detail?.crew.account} sealed={!!seal&&seal.crewId===detail?.crew.id&&seal.host===location.host} backupSaved={!!detail&&backupSaved(detail.crew.id)} onPoll={pollCrew} onSelect={setSelected} onBack={()=>setView('bots')} onCreate={()=>createBot()} onModal={action=>openAction(action,selected)} onPause={()=>openAction('pause',selected)} onRenew={()=>openAction('renew',selected)} initialTab={crewTab}/>}
 {view==='cards'&&<TradeCards onNavigate={setView} activity={dashboard?.activity??[]} crews={crews} api={api} onOpen={openBot} onCreate={()=>createBot()}/>}
 {view==='policy'&&<RiskPage crews={crews} onOpen={openBot} onCreate={()=>createBot()} onAction={openAction}/>}
 {view==='records'&&<RecordsPage initialId={recordId} crews={crews} api={api} download={download} onNavigate={setView}/>}
 {['tokens','access','setup'].includes(view)&&detail?.crew?.paused&&<div className="continue-crew"><span>{uiText("Setting up ")}<b>{detail.crew.policy.name}</b></span><button onClick={()=>setView('crew')}>{uiText("Continue crew setup ")}<UiArrow size={15}/></button></div>}
 {view==='models'&&<ModelPicker key={owner} api={api} owner={owner} crews={crews} selected={selected} onSelect={setSelected} onMarkets={id=>openAction('renew',id)} onBack={()=>setView('setup')} onOpen={openBot} onCreate={()=>createBot()} onConnect={()=>setModal('owner')}/>}
 {view==='setup'&&<SettingsPage cfg={cfg} setup={setup} models={models} scout={scout} skeptic={skeptic} busy={busy} onKey={()=>setModal('key')} onCatalog={()=>run(async()=>{setModels((await api('/models')).models);})} onScout={setScout} onSkeptic={setSkeptic} onSave={()=>run(async()=>{await api('/setup/models',{scout,skeptic});setNotice('Model routing saved.');})} onNavigate={setView}/>}
 {(view==='tokens'||view==='plans')&&<PlansPage onConnect={()=>setModal('owner')} api={api} owner={owner} cfg={cfg} crews={crews} selected={selected} onSelect={setSelected} onAction={openAction} onCreate={()=>createBot()} onNavigate={setView}/>}
 {view==='checkout'&&<CheckoutSettings api={api} cfg={cfg} onBack={()=>setView('setup')}/>}
 {view==='integrations'&&<IntegrationsPage owner={owner} cfg={cfg} api={api} onNavigate={setView}/>}
 {view==='network'&&<NetworkPage cfg={cfg} api={api} onNavigate={setView} onRecord={id=>{setRecordId(id);setView('records');}}/>}
 {view==='hosted'&&<HostingPage api={api} cfg={cfg} onNavigate={setView}/>}
 {view==='deployment'&&<DeploymentPage api={api} owner={owner} cfg={cfg} onNavigate={setView}/>}
 {view==='access'&&cfg?.localSetup&&<AccessPage key={owner} api={api} cfg={cfg} owner={owner} onNavigate={setView}/>}
 {view==='auditor'&&<AuditorPage api={api} owner={owner} onNavigate={setView}/>}
 <footer><span>HyperHive</span><div><a href="/risks">{uiText("Risk & limits")}</a><a href="/privacy">{uiText("Privacy")}</a><a href="/docs">{uiText("Documentation")}</a></div></footer></section>
 {tradeIntent&&!modal&&!loading&&<TradeBuilder key={owner} api={api} owner={owner} crews={crews} selected={selected} intent={tradeIntent} onClose={closeTrade} onWallet={intent=>{openTrade(intent);setModal('owner');}} onCreate={intent=>{openTrade(intent);createBot(intent.market?{name:'My crew',markets:[intent.market]}:undefined);}} onSetup={intent=>{saveTradeIntent(intent);setTradeIntent(null);openBot(intent.crewId||selected);}} onCrew={openBot}/>}
 {modal&&<div className="modal-backdrop" onClick={closeDialog}><section className={'modal '+(['create','renew'].includes(modal)?'crew-form':'')} data-kind={modal} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={e=>e.stopPropagation()}><button disabled={busy} className="modal-close" aria-label={uiText("Close dialog")} onClick={closeDialog}><UiClose size={18}/></button>
 {modal==='owner'?<OwnerWallet onBusyChange={setBusy} onReady={async()=>{await signIn();await refresh();const resume=returnToFunding.current;returnToFunding.current=null;if(resume){const {address}=await connect();if(address.toLowerCase()===resume.owner.toLowerCase()){selectedRef.current=resume.id;setSelected(resume.id);setModal('fund');}else setModal('');}else if(tradeIntent||['new','trading','exits','rescue','watch','crew','overview','bots'].includes(view))setModal('');setNotice('Wallet connected.');}} onLocked={async()=>{refreshGeneration.current++;setCrewWallet(null);await api('/auth/logout',{});setOwner('');setDetail(null);setSelected('');setCrews([]);setDashboard(null);}}/>:
 <CrewDialogContent key={modal+selected} startOnForm={pendingQuickAmount.current!==null} api={api} onRefresh={()=>run(refresh)} onOwnerWallet={()=>{returnToFunding.current={id:selected,owner};setModal('owner');}} onCancel={closeDialog} kind={modal} fields={{name,budget,cap,chosen,plan,password,amount,key,accepted,backup}} change={changeDialogField} detail={detail} cfg={cfg} markets={markets} owner={owner} busy={busy} error={error} unlocked={!!crewWallet&&crewWallet.address.toLowerCase()===detail?.crew.account} onSubmit={()=>run(submitDialog)} onUnlock={()=>run(unlockCrew)} walletUnlock={{seal,offer:sealOffer,onUnlock:()=>run(()=>unlockWithWallet()),onUnlockHere:()=>run(()=>unlockWithWallet(false)),onEnable:()=>run(enableWalletUnlock),onRetry:()=>run(async()=>{sealCache.current.delete(selected);setSeal(await sealOf(selected));})}} onDirectClose={()=>run(async()=>{await emergencyClose(await crewKey(),selected);setModal('');setNotice('Agent revoked and account confirmed flat on Hyperliquid.');})}/>}
 {modal!=='owner'&&busy&&<p role="status">{uiText("Waiting for wallet or network…")}</p>}{modal!=='owner'&&error&&<p className="negative" role="alert">{uiText(error)}</p>}
 </section></div>}
 </WorkspaceShell>;
}
