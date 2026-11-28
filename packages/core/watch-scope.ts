import {ExchangeClient} from '@nktkas/hyperliquid';

export type WatchClient=Readonly<Pick<ExchangeClient,'order'|'cancel'>>;
/** Scope R: the only signing boundary for Watch. No wallet or transport escapes. */
export function watchClient(options:ConstructorParameters<typeof ExchangeClient>[0]):WatchClient{
 const client=new ExchangeClient(options),placed=new Set<string>();
 return Object.freeze({
  order:async (params:Parameters<ExchangeClient['order']>[0])=>{
   const safe=structuredClone(params);
   if(safe.builder||safe.grouping!=='na'||safe.orders.length!==1||safe.orders.some(o=>o.r!==true||!('limit' in o.t)||o.t.limit.tif!=='Ioc'))throw Error('Watch only sends reduce-only immediate orders.');
   const result=await client.order({orders:safe.orders,grouping:'na'},{expiresAfter:Date.now()+10000});
   result.response.data.statuses.forEach((s,i)=>{if(typeof s==='object'&&('resting' in s||'filled' in s)){const oid='resting' in s?s.resting.oid:s.filled.oid;placed.add(`${safe.orders[i].a}:${oid}`);}});
   return result;
  },
  cancel:async (params:Parameters<ExchangeClient['cancel']>[0])=>{
   const safe=structuredClone(params);
   if(!safe.cancels.length||safe.cancels.some(c=>!placed.has(`${c.a}:${c.o}`)))throw Error('Watch can only cancel its own orders.');
   return client.cancel({cancels:safe.cancels},{expiresAfter:Date.now()+10000});
  },
 });
}
