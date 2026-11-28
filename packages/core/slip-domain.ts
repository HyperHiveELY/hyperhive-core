import {verifyMessage,type Hex} from 'viem';
import {CONTRACT_CHAIN_ID} from './chain.js';
import {hash} from './domain.js';
import {ackMessage,merkleRoot,verifyChain,type SignedSlip} from './proof.js';

// Elysium SlipRootPosted, tx 0x0fb5c53ca638517828fe685a73acc624dd3dfb2a613be65f93291257058c444e.
// These two acknowledged CONTROL records form the complete nonempty predecessor archive.
const successor='0x14f40859807282e3a1cff1be0d4eb1f93ba2739b';
const predecessor='0x705d93541aaf4719d792540ebb92aaf75c4d7275';
const crewHash='0x426a361fef37fb15fd6abf3a2c0286f3c242d45dcac52570b8e693bb7b5900d7';
const hour=498856;
const root='0x19c398394781ba6c339e9271c1e4783934cd23db28e6f1cca70e72de11339244';
const prefix=[
 '0xbd46600c0471a976082e736584a9b401f2703d3eef0de8dc7311a42df3513720',
 '0x03c15ca062e28df6e1e2aa88c7f43293c7d25225a2bcaec8e6a2c571d7400dfc',
];

/** Only the committed historical leaves may retain the retired EIP-712 domain. */
export function matchesSlipDomain(s:SignedSlip,current:Hex){
 if(s.body.chainId!==CONTRACT_CHAIN_ID)return false;
 const domain=s.body.rootContract?.toLowerCase();
 if(domain===current.toLowerCase())return true;
 return current.toLowerCase()===successor&&domain===predecessor&&prefix[s.body.seq-1]===s.digest;
}

/** Recheck the immutable historical commitment even if all its database rows are missing. */
export function matchesCheckpoint(current:Hex,archiveHour:number,leaves:Hex[]){
 return current.toLowerCase()!==successor||archiveHour!==hour||
  (leaves.length===prefix.length&&merkleRoot(leaves)===root);
}

export const requiresJournalCheckpoint=(id:string,current:string)=>current.toLowerCase()===successor&&hash(id)===crewHash;

export async function verifyCrewJournal(rows:SignedSlip[],crew:{id:string;account:string},current:Hex){
 if(requiresJournalCheckpoint(crew.id,current)){
  for(const [i,digest] of prefix.entries()){
   const row=rows[i],ack=row?.ack as {response:unknown;signature:Hex}|null;
   if(row?.digest!==digest||!ack?.signature||!await verifyMessage({address:row.signer,message:ackMessage(digest,ack.response),signature:ack.signature}))return false;
  }
 }
 return rows.every((s,i)=>s.body.seq===i+1&&s.body.crewId===crew.id&&
  s.body.account?.toLowerCase()===crew.account.toLowerCase()&&matchesSlipDomain(s,current))&&await verifyChain(rows);
}
