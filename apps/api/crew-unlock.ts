import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {event,type Database,type Sql} from '../../packages/core/db.js';
import {config} from '../../packages/core/config.js';
import type {Crew} from '../../packages/core/domain.js';
import {verifyMessage,type Hex} from 'viem';
import {sealProofMessage} from '../../packages/core/seal-proof.js';
const address=z.string().regex(/^0x[0-9a-f]{40}$/);
// A 12-byte IV and a 32-byte key plus its 16-byte tag, base64 without padding. issuedAt fixes the unlock message for the life of the seal.
export const Sealed=z.strictObject({format:z.literal('hyperhive-crew-seal-v1'),crewId:z.string().uuid(),account:address,owner:address,host:z.string().max(255),issuedAt:z.number().int().positive(),iv:z.string().regex(/^[A-Za-z0-9+/]{16}$/),ciphertext:z.string().regex(/^[A-Za-z0-9+/]{64}$/)});
const sites=()=>[config.PUBLIC_ORIGIN,...config.EXTRA_ORIGINS].map(origin=>new URL(origin).host);
/**
 * Check that a sealed copy belongs to this crew and site, then store it. Runs inside the caller's transaction.
 * A seal is written once. A crew made without a backup file has no other copy of its key, so a session alone must not be able to replace or delete it.
 */
export async function storeSeal(tx:Sql,c:{id:string;owner:string;account:string},sealed:z.infer<typeof Sealed>){
 if(sealed.crewId!==c.id||sealed.account!==c.account||sealed.owner!==c.owner)throw Error('This wallet unlock belongs to another crew');
 if(!sites().includes(sealed.host))throw Error('Wallet unlock can only be set up on this site');
 const stored=await tx.query('INSERT INTO crew_key_seals(crew_id,owner,sealed,created_at,updated_at) VALUES($1,$2,$3,$4,$4) ON CONFLICT(crew_id) DO NOTHING RETURNING crew_id',[c.id,c.owner,JSON.stringify(sealed),Date.now()]);
 if(!stored.rows.length)throw Object.assign(Error('Wallet unlock is already set up for this crew and cannot be replaced'),{statusCode:409});
 await event(tx,c.id,'wallet_unlock','Wallet unlock turned on for this crew.');
}
/** Keep the owner's wallet-sealed copy of a crew key. The server stores ciphertext only and never receives a signature or key. */
export function registerCrewUnlock(app:FastifyInstance,db:Database,crew:(req:FastifyRequest,id:string)=>Promise<Crew>){
 app.get<{Params:{id:string}}>('/api/crews/:id/key-seal',async req=>{
  const c=await crew(req,req.params.id),row=(await db.query<{sealed:unknown}>('SELECT sealed FROM crew_key_seals WHERE crew_id=$1 AND owner=$2',[c.id,c.owner])).rows[0];
  if(!row)throw Object.assign(Error('Wallet unlock is off for this crew'),{statusCode:404});return {sealed:row.sealed};
 });
 // Turns wallet unlock on for a crew made before it existed. The crew key, unlocked from the backup file, signs the copy, so a session alone cannot take the slot.
 app.put<{Params:{id:string}}>('/api/crews/:id/key-seal',async req=>{
  const c=await crew(req,req.params.id),{sealed,proof}=z.strictObject({sealed:Sealed,proof:z.string().regex(/^0x[0-9a-fA-F]{130}$/)}).parse(req.body);
  let held=false;try{held=await verifyMessage({address:c.account as Hex,message:sealProofMessage(sealed),signature:proof as Hex});}catch{}
  if(!held)throw Error('Wallet unlock must be added from the unlocked crew account');
  await db.transaction(tx=>storeSeal(tx,c,sealed));return {sealed};
 });
}
