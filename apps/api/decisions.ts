import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {Database} from '../../packages/core/db.js';
import {decisionPage} from '../../packages/core/decision-log.js';
import {config} from '../../packages/core/config.js';

/** Public, bounded pages share the API's 120 requests per minute IP limit. */
export function registerDecisions(app:FastifyInstance,db:Database){
  app.get<{Params:{id:string}}>('/api/crews/:id/decisions',async req=>{
    const id=z.string().uuid().parse(req.params.id);
    const {from,limit}=z.strictObject({from:z.coerce.number().int().min(1).max(2147483647).default(1),limit:z.coerce.number().int().min(1).max(100).default(25)}).parse(req.query);
    if(!(await db.query('SELECT id FROM crews WHERE id=$1',[id])).rows.length)throw Object.assign(Error('Crew not found'),{statusCode:404});
    return {...await decisionPage(db,id,from,limit),cardRootsEnabled:config.CARD_ROOTS_ENABLED==='true',rootContract:config.ROOT_CONTRACT??null};
  });
}
