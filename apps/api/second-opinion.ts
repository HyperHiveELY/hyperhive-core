import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import {z} from 'zod';
import {Database} from '../../packages/core/db.js';
import {config} from '../../packages/core/config.js';
import {markets,snapshot} from '../../packages/core/venue.js';
import {secondOpinion,type SecondOpinion,type TradeIdea} from '../../packages/ai/second-opinion.js';

const busy=()=>Object.assign(Error('The Skeptic is busy, try again soon'),{statusCode:503});
const input=z.strictObject({
 market:z.string().trim().min(1).max(15),side:z.enum(['long','short']),leverage:z.number().int().min(1).max(100),
 stop:z.number().positive().max(1e9).nullable().optional(),
});
/** Cache identical checks for five minutes and share in-flight work within the API process. */
export function createSecondOpinion(db:Database){
 const cache=new Map<string,{expiresAt:number;result:SecondOpinion}>(),pending=new Map<string,Promise<SecondOpinion>>();
 return async(idea:TradeIdea)=>{
  if(config.SCAN_ENABLED!=='true')throw busy();
  const key=[idea.market,idea.side,idea.leverage,idea.stopPx??''].join('|');
  const hit=cache.get(key);if(hit&&hit.expiresAt>Date.now())return {...hit.result,cached:true};
  let work=pending.get(key);const shared=Boolean(work);
  if(!work){
   work=(async()=>{
    try{
     const result=await secondOpinion(db,idea,await snapshot(idea.market));
     // Stops are free-form, so bound the cache by entries rather than by market.
     for(const [entry,value] of cache)if(value.expiresAt<=Date.now())cache.delete(entry);
     if(cache.size>=300)cache.delete(cache.keys().next().value!);
     cache.set(key,{expiresAt:Date.now()+300000,result});return result;
    }catch{throw busy();}
   })();
   pending.set(key,work);
  }
  try{return {...await work,cached:shared};}finally{if(pending.get(key)===work)pending.delete(key);}
 };
}
/** Register the public trade check behind both global and route-specific request limits. */
export function registerSecondOpinion(app:FastifyInstance,db:Database){
 const check=createSecondOpinion(db);
 const limit=(max:number,timeWindow:string)=>{
  const allowed=app.createRateLimit({max,timeWindow});
  return async(req:FastifyRequest,reply:FastifyReply)=>{
   const result=await allowed(req);
   if(!result.isAllowed&&result.isExceeded)return reply.header('Retry-After',result.ttlInSeconds).code(429).send({error:'Too many requests. Try again soon.'});
  };
 };
 app.get('/api/second-opinion/markets',{preHandler:limit(60,'1 minute')},async()=>{
  try{return {markets:(await markets()).map(m=>({name:m.name,maxLeverage:m.maxLeverage}))};}catch{throw busy();}
 });
 app.post('/api/second-opinion',{preHandler:limit(10,'1 hour')},async(req,reply)=>{
  const parsed=input.safeParse(req.body);if(!parsed.success)return reply.code(400).send({error:'Choose a coin, a side and a leverage.'});
  let supported;try{supported=await markets();}catch{throw busy();}
  const market=supported.find(m=>m.name.toUpperCase()===parsed.data.market.toUpperCase());
  if(!market)return reply.code(400).send({error:'Choose a coin from the supported list.'});
  if(parsed.data.leverage>market.maxLeverage)return reply.code(400).send({error:`${market.name} allows up to ${market.maxLeverage}x leverage.`});
  return check({market:market.name,side:parsed.data.side,leverage:parsed.data.leverage,stopPx:parsed.data.stop??null});
 });
}
