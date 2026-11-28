import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Database} from '../../packages/core/db.js';
import {configureTelegramPosts,saveTelegramPosts,telegramPostsStatus,testTelegramPost,telegramPostsTick} from '../../packages/core/telegram-posts.js';
import {uiText} from '../web/src/i18n/language.js';

/** Reuse the API's session/crew and local-operator checks. No trading controls are accepted. */
export function registerTelegramPosts(app:FastifyInstance,db:Database,crew:(req:FastifyRequest,id:string)=>Promise<{id:string}>,local:(req:FastifyRequest)=>void){
 app.get<{Params:{id:string}}>('/api/crews/:id/telegram-posts',async req=>{const c=await crew(req,req.params.id);return telegramPostsStatus(db,c.id);});
 app.post<{Params:{id:string}}>('/api/crews/:id/telegram-posts',async req=>{const c=await crew(req,req.params.id);return saveTelegramPosts(db,c.id,req.body);});
 app.post<{Params:{id:string}}>('/api/crews/:id/telegram-posts/test',async req=>{const c=await crew(req,req.params.id);return testTelegramPost(db,c.id);});
 app.post('/api/setup/telegram-posts',async req=>{
  local(req);const parsed=z.strictObject({token:z.string().max(512)}).safeParse(req.body);
  if(!parsed.success)throw Error(uiText('Invalid Telegram bot token'));
  return configureTelegramPosts(parsed.data.token);
 });
}
/** Run beside the API, outside all signer and order-worker entry points. */
export function startTelegramPosts(app:FastifyInstance,db:Database){
 let stopped=false,inFlight:Promise<void>|undefined;
 const tick=()=>{if(stopped||inFlight)return;inFlight=telegramPostsTick(db).catch(()=>{app.log.warn(uiText('Telegram posts are temporarily unavailable.'));}).finally(()=>{inFlight=undefined;});};
 const timer=setInterval(tick,2000);timer.unref();tick();
 app.addHook('onClose',async()=>{stopped=true;clearInterval(timer);await inFlight;});
}
