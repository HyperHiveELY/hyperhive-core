import {formatPrice} from '@nktkas/hyperliquid/utils';
import type {PositionState,Snapshot} from './domain.js';

export interface ProtectionOrder {
  oid:number;coin:string;side:string;sz:string;triggerPx:string;timestamp:number;
  reduceOnly:boolean;isTrigger:boolean;isPositionTpsl:boolean;orderType:string;
}
export type ProtectionKind='sl'|'tp';
export type ProtectionReason='wrong side'|'undersized'|'wrong price'|'stale'|'not reduce-only'|'not trigger'|'crossed';
export interface ProtectionResult<T extends ProtectionOrder> {
  sl?:T;tp?:T;
  badOrders:{order:T;kind:ProtectionKind;reasons:ProtectionReason[]}[];
  passed:{sl:boolean;tp:boolean};
}

// Entry state is persisted after the venue accepts the bracket. Allow that small clock/response gap.
export const PROTECTION_TIME_ALLOWANCE_MS=1000;
const decimal=(value:string)=>typeof value==='string'&&/^(?:\d+\.?\d*|\.\d+)$/.test(value)?Number(value):NaN;
function samePrice(price:number,expected:string,szDecimals:number){
  if(!Number.isFinite(price)||price<=0)return false;
  // Use exactly the submission helper's tick/significant-digit truncation, with no percentage margin.
  try{return formatPrice(price,szDecimals)===expected;}catch{return false;}
}
function crossed(side:PositionState['side'],kind:ProtectionKind,price:number,mark:number){
  return (side==='long')===(kind==='sl')?mark<=price:mark>=price;
}

/** Match resting brackets to this position's side, remaining size, levels and opening time. */
export function classifyProtection<T extends ProtectionOrder>(p:PositionState,m:Pick<Snapshot,'market'|'mark'|'szDecimals'>,orders:readonly T[]):ProtectionResult<T>{
  if(p.market!==m.market||![p.size,p.stop,p.tp,m.mark].every(x=>Number.isFinite(x)&&x>0)||
    !Number.isFinite(p.openedAt)||p.openedAt<0||!Number.isInteger(m.szDecimals)||m.szDecimals<0||m.szDecimals>8)throw Error('Invalid bracket inputs');
  const levels={sl:formatPrice(p.stop,m.szDecimals),tp:formatPrice(p.tp,m.szDecimals)};
  const result:ProtectionResult<T>={badOrders:[],passed:{sl:crossed(p.side,'sl',Number(levels.sl),m.mark),tp:crossed(p.side,'tp',Number(levels.tp),m.mark)}};
  for(const order of orders){
    if(order.coin!==p.market)continue;
    const type=order.orderType.toLowerCase();
    const kind=type==='stop market'||type==='stop limit'?'sl':type==='take profit market'||type==='take profit limit'?'tp':null;
    // Regular entry/limit orders are not bracket candidates and must not be canceled as repairs.
    if(!kind)continue;
    const reasons:ProtectionReason[]=[],size=decimal(order.sz),price=decimal(order.triggerPx);
    if(order.reduceOnly!==true)reasons.push('not reduce-only');
    if(order.isTrigger!==true)reasons.push('not trigger');
    if(order.side!==(p.side==='long'?'A':'B'))reasons.push('wrong side');
    // Use remaining size, not origSz. A zero size is valid only for a whole-position TP/SL.
    if(!(size===0&&order.isPositionTpsl===true)&&!(Number.isFinite(size)&&size>=p.size))reasons.push('undersized');
    if(!samePrice(price,levels[kind],m.szDecimals))reasons.push('wrong price');
    if(!Number.isFinite(order.timestamp)||order.timestamp<p.openedAt-PROTECTION_TIME_ALLOWANCE_MS)reasons.push('stale');
    if(Number.isFinite(price)&&price>0&&crossed(p.side,kind,price,m.mark))reasons.push('crossed');
    if(reasons.length)result.badOrders.push({order,kind,reasons});
    else result[kind]??=order;
  }
  return result;
}
