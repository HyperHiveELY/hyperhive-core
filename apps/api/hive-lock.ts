import type {FastifyInstance,FastifyRequest} from 'fastify';
import {config} from '../../packages/core/config.js';
import {hiveLockBenefit,lockPerks,bestBuilderFee} from '../../packages/core/hive-lock.js';
import {tokenBenefit} from '../../packages/core/entitlements.js';
/** Read only the authenticated wallet's lock and perks; transaction signing stays in its wallet. */
export function registerHiveLock(app:FastifyInstance,owner:(req:FastifyRequest)=>Promise<string>){
 const limit=app.createRateLimit({max:20,timeWindow:'1 minute'});
 app.get('/api/hive-lock',async(req,reply)=>{
  const who=await owner(req),quota=await limit(req);
  if(!quota.isAllowed&&quota.isExceeded){reply.header('Retry-After',quota.ttlInSeconds);return reply.code(429).send({error:'Too many lock checks. Try again in a minute.'});}
  try{
   const [lock,holding]=await Promise.all([hiveLockBenefit(who),tokenBenefit(who).then(b=>b.eligible).catch(()=>false)]);
   return {...lock,builderFee:bestBuilderFee(holding,lock.tier),tiers:config.HIVE_LOCK_TIERS.map((_,i)=>lockPerks(i))};
  }catch{return reply.code(503).send({error:'Lock details are unavailable. Try again shortly.'});}
 });
}
