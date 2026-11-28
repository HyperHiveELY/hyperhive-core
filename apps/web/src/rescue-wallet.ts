import {ApiRequestError} from '@nktkas/hyperliquid';
import {formatPrice,formatSize} from '@nktkas/hyperliquid/utils';
import type {Hex} from 'viem';
import {exchange} from './wallet.js';
import {agent,assertOwner,exclusive,info} from './auto-exits-wallet.js';
import {orderResult} from '../../../packages/core/execution.js';
import {planRescue,RESCUE_SLIPPAGE,type RescueKind,type RescuePosition} from '../../../packages/core/rescue.js';

export interface RescueOutcome {coin:string;kind:RescueKind;closed:number;added:number;size:number;liquidation:number|null;distancePct:number|null}
/** Re-read the venue, re-plan, and act only if the fresh step is no larger than the one the owner reviewed. */
export async function applyRescue(owner:Hex,password:string,reviewed:RescuePosition,kind:RescueKind,current:()=>boolean=()=>true):Promise<RescueOutcome>{
 return exclusive(owner,async()=>{
  const coin=reviewed.coin,account=await agent(owner,password,current);
  const [state,[meta,contexts]]=await Promise.all([info.clearinghouseState({user:owner}),info.metaAndAssetCtxs()]);
  const position=state.assetPositions.find(x=>x.position.coin===coin&&Number(x.position.szi)!==0)?.position;
  if(!position)throw Error(`${coin}: position is now closed.`);
  const asset=meta.universe.findIndex(m=>m.name===coin),side=Number(position.szi)>0?'long':'short',size=Math.abs(Number(position.szi));
  if(asset<0||asset!==reviewed.asset||side!==reviewed.side||size!==reviewed.size||position.leverage.type!==reviewed.marginMode||reviewed.atr===null)throw Error(`${coin}: position changed. Refresh and review the new numbers.`);
  const mark=Number(contexts[asset].markPx),szDecimals=meta.universe[asset].szDecimals;
  const fresh=planRescue(position,{mark,atr:reviewed.atr,asset,szDecimals},{withdrawable:Number(state.withdrawable),hasStop:reviewed.hasStop});
  if(fresh.error)throw Error(`${coin}: ${fresh.error}`);
  if(fresh.status!=='rescue')throw Error(`${coin}: already at a safe distance. Refresh to see the latest numbers.`);
  const expiresAfter=Date.now()+30000,moved=`${coin}: prices moved and this rescue would be larger than you reviewed. Refresh and review the new numbers.`;
  let closed=0,added=0;
  if(kind==='cut'){
   const cut=fresh.cut;
   if(!cut||!reviewed.cut)throw Error(`${coin}: cutting the size is not available for this position.`);
   if(cut.closeSize>reviewed.cut.closeSize)throw Error(moved);
   if(!(cut.closeSize>0)||cut.closeSize>size)throw Error(`${coin}: the close size is invalid. Refresh and try again.`);
   // Reduce-only IOC at a bounded worse price: fills now or cancels, and can never open or flip a position.
   const order={a:asset,b:side==='short',p:formatPrice(mark*(side==='short'?1+RESCUE_SLIPPAGE:1-RESCUE_SLIPPAGE),szDecimals),s:formatSize(cut.closeSize,szDecimals),r:true,t:{limit:{tif:'Ioc' as const}}};
   await assertOwner(owner,current);
   let result;
   try{result=await orderResult(()=>exchange(account).order({orders:[order],grouping:'na'},{expiresAfter}),1);}
   catch{throw Error(`${coin}: order status is uncertain. Refresh before trying again.`);}
   const status=result.response.data.statuses[0];
   if(typeof status==='object'&&'error' in status)throw Error(`${coin}: ${status.error}`);
   if(typeof status!=='object'||!('filled' in status))throw Error(`${coin}: the order needs a fresh status check. Refresh before trying again.`);
   closed=Number(status.filled.totalSz);
  }else{
   const margin=fresh.addMargin;
   if(fresh.marginMode!=='isolated'||!margin||!reviewed.addMargin)throw Error(`${coin}: adding margin works only for isolated positions with free USDC.`);
   if(margin.amount>reviewed.addMargin.amount)throw Error(moved);
   await assertOwner(owner,current);
   try{await exchange(account).updateIsolatedMargin({asset,isBuy:side==='long',ntli:Math.round(margin.amount*1e6)},{expiresAfter});}
   catch(e){throw Error(e instanceof ApiRequestError?`${coin}: ${e.message}`:`${coin}: margin status is uncertain. Refresh before trying again.`);}
   added=margin.amount;
  }
  // The venue's re-read state is the only confirmation of what changed.
  const after=(await info.clearinghouseState({user:owner})).assetPositions.find(x=>x.position.coin===coin&&Number(x.position.szi)!==0)?.position;
  const liquidation=after?.liquidationPx&&Number(after.liquidationPx)>0?Number(after.liquidationPx):null;
  return {coin,kind,closed,added,size:after?Math.abs(Number(after.szi)):0,liquidation,distancePct:liquidation===null?null:Math.max(0,(mark-liquidation)*(side==='long'?1:-1)/mark*100)};
 });
}
