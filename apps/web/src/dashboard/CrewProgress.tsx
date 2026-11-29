import React from 'react';
import {uiText} from '../i18n/language.js';
import {Check} from '../ui/ProductIcons.js';

export function CrewProgress({step}:{step:number}){
 return <ol className="flow-progress" aria-label={uiText('Crew setup')}>
  {['Wallet','Crew','Amount','Start'].map((label,index)=>
   <li key={label} aria-current={index===step?'step':undefined}>
    {index<step?<Check size={14}/>:index+1} {uiText(label)}
   </li>)}
 </ol>;
}
