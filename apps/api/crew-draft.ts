import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Database} from '../../packages/core/db.js';
import {markets} from '../../packages/core/venue.js';
import {draftCrew} from '../../packages/ai/crew-draft.js';

import {OnboardingModels} from '../../packages/core/entry-strategy.js';
import {validateOnboardingModels} from './crew-models.js';
const Chat=z.strictObject({messages:z.array(z.string().trim().min(1).max(500)).min(1).max(8),models:OnboardingModels});
const Input=z.strictObject({text:z.string().trim().min(3).max(500)});
const unavailable=()=>Object.assign(Error('AI drafting is unavailable right now. Try again soon, or set it up yourself.'),{statusCode:503});
/** Owner-only draft of crew settings from one sentence. It never creates, signs or funds a crew. */
export function registerCrewDraft(app:FastifyInstance,db:Database,owner:(req:FastifyRequest)=>Promise<string>){
 const owners=new WeakMap<FastifyRequest,string>();
 const check=app.createRateLimit({max:10,timeWindow:'1 hour',keyGenerator:req=>'crew-draft:'+owners.get(req)});
 app.post('/api/crews/draft',async(req,reply)=>{
  owners.set(req,await owner(req));
  const limit=await check(req);
  if(!limit.isAllowed&&limit.isExceeded)return reply.header('Retry-After',limit.ttlInSeconds).code(429).send({error:'You’ve made 10 drafts this hour. Try again later, or set it up yourself.'});
  const chat=Chat.safeParse(req.body);
  if(chat.success){
   await validateOnboardingModels(chat.data.models);
   const live=(await markets()).map(m=>m.name);
   try{return {draft:await draftCrew(db,'',live,chat.data)};}catch(e){if((e as {statusCode?:number}).statusCode===422)throw e;throw unavailable();}
  }
  const parsed=Input.safeParse(req.body);if(!parsed.success)return reply.code(400).send({error:'Describe how you want to trade in a sentence or two.'});
  let live:string[];try{live=(await markets()).map(m=>m.name);}catch{throw unavailable();}
  try{return {draft:await draftCrew(db,parsed.data.text,live)};}
  catch(e){if((e as {statusCode?:number}).statusCode===422)throw e;throw unavailable();}
 });
}
