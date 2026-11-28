import type {Hex} from 'viem';
import {info} from './venue.js';
import {WATCH_LIFETIME,WATCH_NAME,watchAsset,watchCoin,watchFresh,type WatchPosition} from './watch.js';

export async function verifyWatchApproval(owner:Hex,agent:string,expiresAt:number){
 const approved=(await info.extraAgents({user:owner})).find(a=>a.address.toLowerCase()===agent.toLowerCase());
 const now=Date.now();
 if(!approved||![WATCH_NAME,`${WATCH_NAME} valid_until ${expiresAt}`].includes(approved.name)||approved.validUntil===null||approved.validUntil<=now||approved.validUntil>expiresAt||expiresAt>now+WATCH_LIFETIME)throw Error('Approve HyperHive watch with your wallet before turning it on.');
 return approved.validUntil;
}
export async function watchDexes(){
 const dexes=await info.perpDexs();
 if(dexes[0]!==null)throw Error('Watch market data is unavailable.');
 return dexes.flatMap((dex,index)=>index===0?[{dex:'',index:0}]:dex?[{dex:dex.name,index}]:[]);
}
/** No candles or entry-universe filters: watch every open perp in each venue. */
export async function loadWatchDex(owner:Hex,dex:string,index:number):Promise<WatchPosition[]>{
 const started=Date.now(),state=await info.clearinghouseState({user:owner,dex});
 if(!watchFresh(state.time)||!watchFresh(started))throw Error('Watch skipped out-of-date position data.');
 const positions=state.assetPositions.map(p=>p.position).filter(p=>Number(p.szi)!==0);
 if(!positions.length)return [];
 const pricesStarted=Date.now(),[meta,contexts]=await info.metaAndAssetCtxs({dex});
 return positions.map(p=>{
  const coin=watchCoin(dex,p.coin),i=meta.universe.findIndex(m=>watchCoin(dex,m.name)===coin),market=meta.universe[i];
  if(!market||!contexts[i])throw Error('Watch market data is unavailable.');
  return {coin,dex,asset:watchAsset(index,i),szi:p.szi,liquidationPx:p.liquidationPx,mark:Number(contexts[i].markPx),szDecimals:market.szDecimals,timestamp:Math.min(started,state.time,pricesStarted)};
 });
}
