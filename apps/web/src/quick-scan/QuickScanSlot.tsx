import React,{lazy,Suspense,useEffect,useState} from 'react';
import {WALKTHROUGH_PREVIEW_PATH} from '../flags.js';

const QuickScan=lazy(()=>import('./QuickScan.jsx'));
// The full scanner page and the walkthrough already own the screen.
const hidden=(path:string)=>/^\/(scan|demo)(\/|$)/.test(path)||path.startsWith(WALKTHROUGH_PREVIEW_PATH);

/** Loads the quick scan button once the page is idle, so it never adds to first-load JavaScript. */
export function QuickScanSlot({place}:{place:'site'|'workspace'}){
 const [ready,setReady]=useState(false);
 useEffect(()=>{
  if('requestIdleCallback' in window){const id=requestIdleCallback(()=>setReady(true),{timeout:2500});return()=>cancelIdleCallback(id);}
  const id=setTimeout(()=>setReady(true),600);return()=>clearTimeout(id);
 },[]);
 return ready&&!hidden(location.pathname)?<Suspense fallback={null}><QuickScan place={place}/></Suspense>:null;
}
