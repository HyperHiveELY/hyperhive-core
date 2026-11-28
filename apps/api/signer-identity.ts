import type {FastifyInstance} from 'fastify';
import type {Sql} from '../../packages/core/db.js';
import type {SignerIdentity} from '../../packages/core/attestation.js';

/** Uses the API-wide 120 requests/minute/IP limit. Public evidence only. Verification is performed by the reader, not by this route. */
export function registerSignerIdentity(app:FastifyInstance,db:Sql){
  app.get('/api/signer/identity',async(_req,reply)=>{
    reply.header('Cache-Control','no-store');
    const row=(await db.query<{body:SignerIdentity}>('SELECT body FROM signer_identities ORDER BY issued_at DESC LIMIT 1')).rows[0];
    if(!row)return reply.code(503).send({error:'Signer identity is not available'});
    return row.body;
  });
}
