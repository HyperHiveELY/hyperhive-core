import {privateKeyToAccount} from 'viem/accounts';
import type {Hex} from 'viem';
import {config} from '../../packages/core/config.js';
import {hash,type Crew} from '../../packages/core/domain.js';
import type {Database} from '../../packages/core/db.js';
import {signCard} from '../../packages/core/card-signing.js';
import {OwnerTrade,verifyOwnerTrade} from '../../packages/core/owner-trade.js';

export function minimumOrderAuthority(){
 const key=config.CARD_SIGNING_KEY as Hex|undefined;
 if(config.MINIMUM_HYPE_CREW_ID&&key)return {scope:hash(config.MINIMUM_HYPE_CREW_ID),address:privateKeyToAccount(key).address.toLowerCase()};
}

/** Attest only a fresh owner-authorized request linked to the API's single-use nonce. */
export async function attestMinimumOrder(db:Database,crew:Crew){
 const authority=minimumOrderAuthority();
 if(!authority||config.MINIMUM_HYPE_CREW_ID!==crew.id)return;
 await db.transaction(async tx=>{
  const row=(await tx.query<{id:Hex;body:{card:unknown;authorization:unknown;policyHash:Hex;source:string;mode:string};verdict:{verdict:string};created_at:number;nonce:string}>(
   `SELECT c.id,c.body,c.verdict,c.created_at,n.nonce FROM cards c JOIN owner_trade_nonces n ON n.card_id=c.id AND n.crew_id=c.crew_id
    WHERE c.crew_id=$1 AND c.status='AWAITING_ATTESTATION' ORDER BY c.created_at LIMIT 1 FOR UPDATE OF c`,[crew.id])).rows[0];
  if(!row)return;
  const request=OwnerTrade.safeParse({...row.body.authorization as object,card:row.body.card});
  const now=Date.now();
  if(!request.success||request.data.nonce!==row.nonce||!request.data.card.minimumBuy||
     request.data.card.market!=='HYPE'||request.data.card.side!=='long'||!crew.policy.markets.includes('HYPE')||
     request.data.issuedAt>now+30000||now-request.data.issuedAt>300000||
     row.body.source!=='owner'||row.body.mode!=='live'||row.body.policyHash!==hash(crew.policy)||
     row.id!==hash({crew:crew.id,body:row.body,now:row.created_at})||row.verdict.verdict!=='PASS'||
     !await verifyOwnerTrade(crew,'live',request.data)){
   await tx.query("UPDATE cards SET status='REJECTED',reason='Minimum order authorization is invalid or expired' WHERE id=$1",[row.id]);return;
  }
  const attestation=await signCard(config.CARD_SIGNING_KEY as Hex,{id:row.id,crewId:crew.id,body:row.body,verdict:row.verdict,createdAt:row.created_at});
  await tx.query("UPDATE cards SET status='READY',attestation=$2,updated_at=$3 WHERE id=$1",[row.id,JSON.stringify(attestation),now]);
 });
}
