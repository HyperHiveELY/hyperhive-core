import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Hex} from 'viem';
import {z} from 'zod';
import type {Database} from '../../packages/core/db.js';
import {config} from '../../packages/core/config.js';
import {WATCH_LIFETIME,WatchSettings} from '../../packages/core/watch.js';
import {createWatchKey,watchKeyReady} from '../../packages/core/watch-keys.js';
import {watchRow,watchStatus,watchEvent} from '../../packages/core/watch-store.js';
import {verifyWatchApproval} from '../../packages/core/watch-venue.js';

const request=z.union([z.strictObject({action:z.literal('prepare')}),WatchSettings]);
export function registerWatch(app:FastifyInstance,db:Database,owner:(req:FastifyRequest)=>Promise<Hex>){
 const buckets=new Map<string,{at:number;count:number}>();
 function limit(who:string,write:boolean){
  const now=Date.now(),key=who+(write?':write':':read'),max=write?10:30;
  let b=buckets.get(key);if(!b||now-b.at>=60000){b={at:now,count:0};buckets.set(key,b);}
  if(buckets.size>5000)for(const [k,v] of buckets)if(now-v.at>=60000)buckets.delete(k);
  if(++b.count>max)throw Object.assign(Error('Please wait a minute before updating Watch.'),{statusCode:429});
 }
 async function status(who:string){return {...await watchStatus(db,who),available:config.LIVE_TRADING_ENABLED==='true'&&await watchKeyReady()};}
 app.get('/api/watch',async req=>{const who=await owner(req);limit(who,false);return status(who);});
 app.post('/api/watch',async req=>{
  const who=await owner(req);limit(who,true);
  const parsed=request.safeParse(req.body);if(!parsed.success)throw Error('Choose a Watch line, cut size, and valid markets.');
  const body=parsed.data;
  if(('action' in body||body.enabled)&&(config.LIVE_TRADING_ENABLED!=='true'||!await watchKeyReady()))throw Error('Liquidation Watch is not configured on this server.');
  await db.transaction(async tx=>{
   await tx.query('INSERT INTO liquidation_watch(owner) VALUES($1) ON CONFLICT(owner) DO NOTHING',[who]);
   const row=(await watchRow(tx,who,true))!;
   if('action' in body){
    if(!row.agent||!row.expires_at||row.expires_at<=Date.now()){
     const key=await createWatchKey(who,Date.now()+WATCH_LIFETIME-60000);
     await tx.query('UPDATE liquidation_watch SET enabled=false,agent=$2,expires_at=$3,sealed_key=$4 WHERE owner=$1',[who,key.agent,key.expires_at,key.sealed_key]);
     await watchEvent(tx,who,'access','Watch access is ready for wallet approval.');
    }
   }else{
    if(body.enabled){
     if(!row.agent||!row.expires_at||!row.sealed_key)throw Error('Approve HyperHive watch with your wallet before turning it on.');
     await verifyWatchApproval(who,row.agent,row.expires_at);
    }
    await tx.query('UPDATE liquidation_watch SET enabled=$2,line=$3,step=$4,markets=$5,last_error=NULL WHERE owner=$1',[who,body.enabled,body.line,body.step,JSON.stringify(body.markets)]);
    await watchEvent(tx,who,'settings',body.enabled?'Watch is on. Settings saved.':'Watch is off.',{line:body.line,step:body.step,markets:body.markets});
   }
  });
  return status(who);
 });
}
