import {z} from 'zod';
import {formatPrice,formatSize} from '@nktkas/hyperliquid/utils';
import {liquidationRoom} from './rescue.js';

export const WATCH_LIFETIME=180*86400000,WATCH_INTERVAL=15000,WATCH_COOLDOWN=60000,WATCH_MAX_AGE=30000;
export const WATCH_NAME='HyperHive watch';
export const WatchCoin=z.string().regex(/^(?:[a-zA-Z0-9_-]{1,30}:)?[a-zA-Z0-9._-]{1,30}$/);
export const WatchSettings=z.strictObject({enabled:z.boolean(),line:z.union([z.literal(10),z.literal(15),z.literal(25)]).default(15),step:z.union([z.literal(25),z.literal(50),z.literal(100)]).default(25),markets:z.union([z.literal('all'),z.array(WatchCoin).min(1).max(100).refine(v=>new Set(v).size===v.length)]).default('all')});
export type WatchSettings=z.infer<typeof WatchSettings>;
export const WATCH_DEFAULTS:WatchSettings={enabled:false,line:15,step:25,markets:'all'};
export interface WatchPosition {coin:string;dex:string;asset:number;szi:string;liquidationPx:string|null;mark:number;szDecimals:number;timestamp:number}
export function watchFresh(timestamp:number,now=Date.now()){return Number.isFinite(timestamp)&&timestamp>0&&now-timestamp<=WATCH_MAX_AGE&&timestamp<=now+1000;}
export function watchCoin(dex:string,coin:string){
 const name=dex&&!coin.includes(':')?`${dex}:${coin}`:coin;
 if(!WatchCoin.safeParse(name).success||(dex?name.split(':')[0]!==dex:name.includes(':')))throw Error('Watch market data is unavailable.');
 return name;
}
export function watchAsset(dexIndex:number,index:number){
 if(!Number.isSafeInteger(dexIndex)||dexIndex<0||!Number.isSafeInteger(index)||index<0||index>=10000)throw Error('Watch market data is unavailable.');
 return dexIndex===0?index:100000+dexIndex*10000+index;
}
export function watchDistance(p:WatchPosition){
 const size=Math.abs(Number(p.szi)),liquidation=Number(p.liquidationPx);
 if(![p.mark,size,liquidation].every(v=>Number.isFinite(v)&&v>0)||p.liquidationPx===null)return null;
 return Math.max(0,liquidationRoom({side:Number(p.szi)>0?'long':'short',size,mark:p.mark,liquidation,maxLeverage:1})/p.mark*100);
}
/** Round down the cut; never increase a user's selected step to meet a venue minimum. */
export function watchOrder(p:WatchPosition,settings:WatchSettings,lastAttempt:number|null,now=Date.now()){
 if(!settings.enabled||!watchFresh(p.timestamp,now)||lastAttempt!==null&&now-lastAttempt<WATCH_COOLDOWN||settings.markets!=='all'&&!settings.markets.includes(p.coin))return null;
 const distance=watchDistance(p);
 if(distance===null||distance>=settings.line)return null;
 if(!Number.isSafeInteger(p.asset)||p.asset<0||!Number.isInteger(p.szDecimals)||p.szDecimals<0||p.szDecimals>6)return null;
 let s:string,price:string;const b=Number(p.szi)<0;
 try{s=formatSize(Math.abs(Number(p.szi))*settings.step/100,p.szDecimals);price=formatPrice(p.mark*(b?1.02:.98),p.szDecimals);}catch{return null;}
 if(!(Number(s)>0)||Number(s)>Math.abs(Number(p.szi))||Number(price)<=0||Number(s)*Math.min(p.mark,Number(price))<10)return null;
 return {a:p.asset,b,p:price,s,r:true as const,t:{limit:{tif:'Ioc' as const}}};
}
