import {randomBytes} from 'node:crypto';
import type {Hex} from 'viem';
import type {Database} from '../../packages/core/db.js';
import {config} from '../../packages/core/config.js';
import {info} from '../../packages/core/venue.js';
import {openWatchClient} from '../../packages/core/watch-keys.js';
import {watchRow,watchEvent,claimWatchAttempt} from '../../packages/core/watch-store.js';
import {WATCH_INTERVAL,watchDistance,watchFresh,watchOrder} from '../../packages/core/watch.js';
import {watchDexes,loadWatchDex,verifyWatchApproval} from '../../packages/core/watch-venue.js';

const dependencies={dexes:watchDexes,load:loadWatchDex,verify:verifyWatchApproval,client:openWatchClient,mode:(owner:Hex)=>info.userAbstraction({user:owner})};
export async function checkWatch(db:Database,owner:Hex,deps=dependencies){
 const initial=await watchRow(db,owner);if(!initial?.enabled)return;
 let count=0,mode='unknown',issue:string|null=null;
 try{
  if(config.LIVE_TRADING_ENABLED!=='true')throw Error();
  if(!initial.agent||!initial.expires_at||!initial.sealed_key||initial.expires_at<=Date.now()){
   await db.query('UPDATE liquidation_watch SET enabled=false WHERE owner=$1',[owner]);
   await watchEvent(db,owner,'expired','Watch approval expired. Approve access again.');
   issue='Watch approval expired. Approve access again.';return;
  }
  const validUntil=await deps.verify(owner,initial.agent,initial.expires_at);
  mode=await deps.mode(owner).catch(()=>'unknown');
  const client=await deps.client({owner,agent:initial.agent,expires_at:initial.expires_at,sealed_key:initial.sealed_key});
  for(const {dex,index} of await deps.dexes()){
   try{
    const positions=await deps.load(owner,dex,index);
    for(const p of positions){
     if(initial.markets!=='all'&&!initial.markets.includes(p.coin))continue;
     count++;
     if(!watchFresh(p.timestamp)){issue='Watch skipped out-of-date position data.';continue;}
     if(watchDistance(p)===null){issue='Some positions have no liquidation price. Watch cannot act on them.';continue;}
     const candidate=watchOrder(p,initial,null);
     if(!candidate){if(watchDistance(p)!<initial.line)issue='A selected cut is too small for Hyperliquid. Review the position.';continue;}
     const cloid=`0x${randomBytes(16).toString('hex')}` as Hex,claimedAt=Date.now(),sendBy=claimedAt+30000;
     // Reserve through the latest possible send time, including a crash during the fresh read.
     if(!await claimWatchAttempt(db,owner,p.coin,cloid,claimedAt,sendBy))continue;
     await watchEvent(db,owner,'attempt','Watch is checking a position before a cut.',{coin:p.coin,cloid});
     // The row lock serializes off/settings/renewal with sends. Cooldown is already committed.
     await db.transaction(async tx=>{
      const current=await watchRow(tx,owner,true);
      if(!current?.enabled||current.agent!==initial.agent||current.expires_at!==initial.expires_at||Date.now()+10000>=validUntil)return;
      const fresh=(await deps.load(owner,dex,index)).find(x=>x.coin===p.coin);
      const order=fresh&&watchOrder(fresh,current,null);
      if(!order||Date.now()>sendBy||Date.now()+10000>=validUntil){await watchEvent(tx,owner,'skip','Watch skipped a cut after checking fresh position data.',{coin:p.coin});return;}
      try{
       const result=await client.order({orders:[{...order,c:cloid}],grouping:'na'}),status=result.response.data.statuses[0];
       if(typeof status==='object'&&'filled' in status&&Number(status.filled.totalSz)>0){
        await tx.query('UPDATE liquidation_watch SET actions_taken=actions_taken+1 WHERE owner=$1',[owner]);
        await watchEvent(tx,owner,'cut','Watch reduced a position.',{coin:p.coin,size:status.filled.totalSz,price:status.filled.avgPx,oid:status.filled.oid,cloid});
       }else if(typeof status==='object'&&'resting' in status){
        await client.cancel({cancels:[{a:order.a,o:status.resting.oid}]});
        await watchEvent(tx,owner,'cancel','Watch canceled its unfilled order.',{coin:p.coin,cloid});
       }else{issue='A Watch cut did not fill. Watch will check again.';await watchEvent(tx,owner,'unfilled',issue,{coin:p.coin,cloid});}
      }catch{issue='A Watch order needs a status check on Hyperliquid.';await watchEvent(tx,owner,'uncertain',issue,{coin:p.coin,cloid});}
      await tx.query('UPDATE watch_attempts SET attempted_at=$3 WHERE owner=$1 AND coin=$2',[owner,p.coin,Date.now()]);
     });
     // Observe the resulting position without sending another order inside the cooldown.
     await deps.load(owner,dex,index);
    }
   }catch{issue='Watch could not check every market. It will try again.';}
  }
  await watchEvent(db,owner,'check','Watch checked open positions.',{positions:count,mode});
 }catch{issue='Watch could not check access or positions. It will try again.';}
 finally{
  await db.query('UPDATE liquidation_watch SET last_check_at=$2,positions_watched=$3,account_mode=$4,last_error=$5 WHERE owner=$1',[owner,Date.now(),count,mode,issue]);
  if(issue&&issue!==initial.last_error)await watchEvent(db,owner,'issue',issue);
 }
}
/** Independent timer: a slow crew scan never delays Watch. The worker owns the process lock. */
export function startWatch(db:Database){
 let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,active=Promise.resolve();
 const tick=()=>{const started=Date.now();active=(async()=>{
  const owners=(await db.query<{owner:Hex}>('SELECT owner FROM liquidation_watch WHERE enabled=true')).rows;
  for(let i=0;i<owners.length&&!stopped;i+=4)await Promise.allSettled(owners.slice(i,i+4).map(r=>checkWatch(db,r.owner)));
 })().catch(()=>{}).finally(()=>{if(!stopped)timer=setTimeout(tick,Math.max(100,WATCH_INTERVAL-(Date.now()-started)));});};
 tick();return async()=>{stopped=true;clearTimeout(timer);await active;};
}
