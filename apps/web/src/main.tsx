import './typography.css';
import React,{useSyncExternalStore} from 'react';
import {initializeLanguage,getLanguage,subscribeLanguage} from './i18n/language.js';
import {createRoot} from 'react-dom/client';
import {loadFlags,WALKTHROUGH_PREVIEW_PATH} from './flags.js';
import {applyTheme} from './theme.js';
applyTheme();
await initializeLanguage();
const root=createRoot(document.getElementById('root')!);
// Re-render the existing component tree so switching language preserves open forms and wallet state.
function LocalizedApp({page:Page}:{page:React.ComponentType}){
 useSyncExternalStore(subscribeLanguage,getLanguage,getLanguage);
 return <Page/>;
}
const path=location.pathname.replace(/\/+$/,'')||'/';

if(import.meta.env.DEV&&path==='/__design'){
 if(new URLSearchParams(location.search).has('icons')){
  const {default:IconReview}=await import('./dashboard/IconReview.js');root.render(<LocalizedApp page={IconReview}/>);
 }else if(new URLSearchParams(location.search).has('walkthrough')){
  const {default:WalkthroughReview}=await import('./dashboard/WalkthroughReview.js');root.render(<LocalizedApp page={WalkthroughReview}/>);
 }else{
  const {default:DesignReview}=await import('./dashboard/DesignReview.js');root.render(<LocalizedApp page={DesignReview}/>);
 }
}else if(path===WALKTHROUGH_PREVIEW_PATH||path==='/demo'&&(await loadFlags()).walkthrough){
 // The preview path always works for the team; /demo goes live with WALKTHROUGH_ENABLED.
 if(path===WALKTHROUGH_PREVIEW_PATH){const meta=document.createElement('meta');meta.name='robots';meta.content='noindex, nofollow';document.head.append(meta);}
 const {default:Demo}=await import('./demo/Demo.js');root.render(<LocalizedApp page={Demo}/>);
}else if(path.startsWith('/dashboard')){
 const {default:App}=await import('./App.js');
 root.render(<LocalizedApp page={App}/>);
}else{
 const {default:Pages}=await import('./marketing/Pages.jsx');
 root.render(<LocalizedApp page={Pages}/>);
}
