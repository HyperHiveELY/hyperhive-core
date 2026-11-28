export type RescueKind='cut'|'margin';
export type RescueStatus='rescue'|'safe'|'unavailable';
export interface RescuePositionInput {coin:string;szi:string;entryPx:string|null;liquidationPx:string|null;leverage:{type:'cross'|'isolated';value:number};maxLeverage:number}
export interface RescueMarket {mark:number;atr:number;asset:number;szDecimals:number;timestamp?:number}
export interface RescueCut {closeSize:number;newSize:number;notional:number;liquidation:number|null;distancePct:number|null;reachesTarget:boolean;closesAll:boolean}
export interface RescueMargin {amount:number;needed:number;liquidation:number|null;distancePct:number;reachesTarget:boolean}
export interface RescuePosition {
 coin:string;side:'long'|'short';size:number;entry:number;mark:number|null;liquidation:number|null;distancePct:number|null;
 marginMode:'cross'|'isolated';leverage:number;maxLeverage:number;asset:number|null;szDecimals:number|null;atr:number|null;targetPct:number|null;
 hasStop:boolean;status:RescueStatus;cut:RescueCut|null;addMargin:RescueMargin|null;recommended:RescueKind|null;note:string|null;error:string|null;
}
export interface RescuePlan {owner:string;checkedAt:number;withdrawable:number;positions:RescuePosition[]}
/** Aim for the larger of 15% of price or three hourly ATRs between price and liquidation. */
export const RESCUE_TARGET_PCT=15,RESCUE_TARGET_ATR=3,RESCUE_NEAR_PCT=25;
/** IOC limit allowance and taker fee; both are charged in full against the estimate. */
export const RESCUE_SLIPPAGE=.02,RESCUE_TAKER_FEE=.00045,RESCUE_MIN_ORDER_USD=10;
export const RESCUE_NOTES={
 cross:'This position uses cross margin, which your whole account shares. Rescue closes part of it to move the liquidation price.',
 isolated:'For an isolated position, closing part may not move the liquidation price much. Rescue adds margin instead.',
 partial:'Your free USDC is only part of what is needed. Rescue adds all of it. Deposit more on Hyperliquid to go further.',
 noFunds:'This account has no free USDC to add. Deposit USDC on Hyperliquid, then refresh.',
 noLiquidation:'Hyperliquid shows no liquidation price for this position.',
} as const;
const TOO_SMALL='This position is below Hyperliquid’s $10 minimum order. Close it on Hyperliquid.';
export const nearLiquidation=(distancePct:number|null)=>distancePct!==null&&Number.isFinite(distancePct)&&distancePct<=RESCUE_NEAR_PCT;
/** Hyperliquid maintenance margin is half the initial margin at max leverage; tiers only raise it, so this is the lower bound. */
export function maintenanceRate(maxLeverage:number){
 if(!Number.isFinite(maxLeverage)||maxLeverage<1||maxLeverage>100)throw Error('Leverage limits are unavailable. Refresh and try again.');
 return 1/(2*maxLeverage);
}
export const rescueTarget=(mark:number,atr:number)=>Math.max(RESCUE_TARGET_ATR*atr,RESCUE_TARGET_PCT/100*mark);
export interface RescueEdge {side:'long'|'short';size:number;mark:number;liquidation:number;maxLeverage:number}
const sign=(e:Pick<RescueEdge,'side'>)=>e.side==='long'?1:-1;
export const liquidationRoom=(e:RescueEdge)=>(e.mark-e.liquidation)*sign(e);
const priceAt=(e:RescueEdge,room:number)=>{const price=e.mark-sign(e)*room;return price>0?price:null;};
// liq = mark - side × available / size / (1 - l × side). Backing available out of the venue's own
// liquidation price keeps every tier, funding and other cross position it already includes.
// Freed maintenance uses the lower-bound rate and the larger (1+l) divisor; costs use the smaller (1-l).
const cutDrag=(l:number)=>l/(1+l)-(RESCUE_SLIPPAGE+RESCUE_TAKER_FEE)/(1-l);
/** Cross estimate after closing down to newSize at the mark, holding other positions still. */
export function roomAfterCut(e:RescueEdge,newSize:number){
 if(!(newSize>0))return Infinity;
 const keep=Math.min(newSize,e.size);
 return (liquidationRoom(e)*e.size+(e.size-keep)*e.mark*cutDrag(maintenanceRate(e.maxLeverage)))/keep;
}
/** Isolated estimate after adding USDC; the (1+l) divisor understates the gain for both sides. */
export function roomAfterMargin(e:RescueEdge,amount:number){return liquidationRoom(e)+Math.max(0,amount)/(e.size*(1+maintenanceRate(e.maxLeverage)));}
/** Smallest reduce-only close, in whole size steps, that reaches target. Never closes more than the position. */
export function sizeCut(e:RescueEdge,target:number,szDecimals:number):RescueCut|null{
 const room=liquidationRoom(e);if(room>=target)return null;
 const scale=10**szDecimals,total=Math.round(e.size*scale),q=e.mark*cutDrag(maintenanceRate(e.maxLeverage));
 if(total<1)throw Error(TOO_SMALL);
 const bound=target+q>0?e.size*(room+q)/(target+q):0;
 let keep=Math.max(0,Math.min(total-1,Math.floor(bound*scale*(1-1e-12))));
 for(let i=0;i<4&&keep>0&&roomAfterCut(e,keep/scale)<target;i++)keep--;
 let close=total-keep;
 const minimum=Math.ceil(RESCUE_MIN_ORDER_USD/e.mark*scale*(1-1e-12));
 if(close<minimum)close=Math.min(total,minimum);
 if(close*e.mark/scale<RESCUE_MIN_ORDER_USD*(1-1e-9))throw Error(TOO_SMALL);
 keep=total-close;
 const newSize=keep/scale,closeSize=close/scale,after=keep?roomAfterCut(e,newSize):null;
 return {closeSize,newSize,notional:closeSize*e.mark,liquidation:after===null?null:priceAt(e,after),distancePct:after===null?null:after/e.mark*100,reachesTarget:after===null||after>=target*(1-1e-9),closesAll:keep===0};
}
/** Cents of free USDC needed to reach target, capped at what the account can move now. */
export function sizeMargin(e:RescueEdge,target:number,withdrawable:number):RescueMargin|null{
 const room=liquidationRoom(e);if(room>=target)return null;
 const needed=Math.ceil(Number(((target-room)*e.size*(1+maintenanceRate(e.maxLeverage))*100).toPrecision(12)))/100;
 const available=Number.isFinite(withdrawable)?Math.floor(Math.max(0,withdrawable)*100)/100:0,amount=Math.min(needed,available);
 if(amount<.01)return null;
 const after=roomAfterMargin(e,amount);
 return {amount,needed,liquidation:priceAt(e,after),distancePct:after/e.mark*100,reachesTarget:amount>=needed};
}
/** Plan a rescue from venue state. Fails closed on missing, stale or inconsistent inputs. */
export function planRescue(p:RescuePositionInput,market:RescueMarket|undefined,account:{withdrawable:number;hasStop:boolean},now=Date.now()):RescuePosition{
 const size=Math.abs(Number(p.szi)),side=Number(p.szi)>0?'long' as const:'short' as const;
 const liquidation=p.liquidationPx===null||Number(p.liquidationPx)===0?null:Number(p.liquidationPx);
 const row:RescuePosition={coin:p.coin,side,size,entry:Number(p.entryPx),mark:market?.mark??null,liquidation,distancePct:null,marginMode:p.leverage?.type==='isolated'?'isolated':'cross',leverage:Number(p.leverage?.value),maxLeverage:p.maxLeverage,
  asset:market?.asset??null,szDecimals:market?.szDecimals??null,atr:market?.atr??null,targetPct:null,hasStop:account.hasStop,status:'unavailable',cut:null,addMargin:null,recommended:null,note:null,error:null};
 try{
  if(!market||![size,market.mark,market.atr].every(v=>Number.isFinite(v)&&v>0)||!Number.isSafeInteger(market.asset)||market.asset<0||!Number.isInteger(market.szDecimals)||market.szDecimals<0||market.szDecimals>6)throw Error('Prices are unavailable. Refresh and try again.');
  if(market.timestamp!==undefined&&(now-market.timestamp>10000||market.timestamp>now+1000))throw Error('Prices are out of date. Refresh and try again.');
  if(p.leverage?.type!=='cross'&&p.leverage?.type!=='isolated')throw Error('Margin type is unavailable. Refresh and try again.');
  maintenanceRate(p.maxLeverage);
  const target=rescueTarget(market.mark,market.atr);row.targetPct=target/market.mark*100;
  if(liquidation===null){row.status='safe';row.note=RESCUE_NOTES.noLiquidation;return row;}
  if(!Number.isFinite(liquidation)||liquidation<0)throw Error('Liquidation price is unavailable. Refresh and try again.');
  const edge={side,size,mark:market.mark,liquidation,maxLeverage:p.maxLeverage},room=liquidationRoom(edge);
  row.distancePct=Math.max(0,room/market.mark*100);
  if(!(room>0))throw Error('This position is at its liquidation price. Act on Hyperliquid now.');
  if(room>=target){row.status='safe';return row;}
  row.status='rescue';
  if(p.leverage.type==='cross'){row.note=RESCUE_NOTES.cross;row.cut=sizeCut(edge,target,market.szDecimals);row.recommended='cut';}
  else{row.addMargin=sizeMargin(edge,target,account.withdrawable);row.recommended=row.addMargin?'margin':null;row.note=!row.addMargin?RESCUE_NOTES.noFunds:row.addMargin.reachesTarget?RESCUE_NOTES.isolated:RESCUE_NOTES.partial;}
 }catch(e){row.status='unavailable';row.cut=null;row.addMargin=null;row.recommended=null;row.error=(e as Error).message;}
 return row;
}
