import {createSiweMessage} from 'viem/siwe';
import {bytesToHex,getAddress,hexToBigInt,hexToBytes,keccak256,numberToHex,parseSignature,serializeSignature,stringToBytes,verifyMessage,type Hex} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {CONTRACT_CHAIN_ID} from '../../../packages/core/chain.js';
export const SEAL_FORMAT='hyperhive-crew-seal-v1';
const INFO='hyperhive-crew-unlock-v1';
/** A crew key encrypted to the owner's unlock signature. It never contains the signature or the key. issuedAt fixes the unlock message for the life of the seal. */
export interface CrewSeal {format:typeof SEAL_FORMAT;crewId:string;account:Hex;owner:Hex;host:string;issuedAt:number;iv:string;ciphertext:string}
/** The fields that identify a crew. */
export type CrewRef={id:string;owner:string;account:string};
/** What the unlock message binds. When sealing, issuedAt is chosen once (a new crew uses its first policy's issue time). When unsealing it always comes from the stored seal, so later policy renewals do not change the message. */
export type SealCrew=CrewRef&{issuedAt:number};
export type Site={host:string;origin:string};
export type SignMessage=(message:string)=>Promise<Hex>;
/** Error code for a wallet that cannot be used for wallet unlock: its signature is not a standard owner signature, or it changes every time. */
export const WALLET_CANNOT_SEAL='WALLET_CANNOT_SEAL';
/** Shown when the copy was made on another host. Fixed text, so it can be translated; the unlock dialog links to that host. */
export const OTHER_HOST='Wallet unlock for this crew works on the site where it was set up. Open Unlock account for the link, or use a backup file here.';
const cannotSeal=(message:string)=>Object.assign(Error(message),{code:WALLET_CANNOT_SEAL});
const enc=new TextEncoder();
const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
const unb64=(s:string)=>{try{return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}catch{throw Error('Invalid wallet unlock data');}};
const N=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** Build the EIP-4361 message whose signature unlocks one crew on one site. It is identical on every call. */
export function unlockMessage(crew:SealCrew,site:Site=location){
 const account=crew.account.toLowerCase();
 return createSiweMessage({domain:site.host,uri:site.origin,address:getAddress(crew.owner),version:'1',chainId:CONTRACT_CHAIN_ID,
  statement:`Unlock the trading key of your HyperHive crew account ${account.slice(0,6)}...${account.slice(-4)}. This signature opens the encrypted copy of that key which HyperHive keeps for you, and the key controls the crew's funds. Only sign this on ${site.host}.`,
  nonce:keccak256(stringToBytes(INFO+':'+crew.id)).slice(2,34),issuedAt:new Date(crew.issuedAt),resources:['hyperhive:crew-unlock:v1:'+crew.id]});
}
async function ownerSignature(crew:SealCrew,sign:SignMessage,site:Site){
 const message=unlockMessage(crew,site),signature=await sign(message);
 let valid=false;try{valid=await verifyMessage({address:crew.owner as Hex,message,signature});}catch{}
 if(!valid)throw cannotSeal('Wallet unlock needs a standard signature from this crew’s owner wallet. Use your backup file instead.');
 return signature;
}
// Wallets may report v as 0/1 or 27/28, or return the high-s twin. Both recover the same address, so key material uses one encoding.
function normalized(signature:Hex){
 const {r,s,yParity}=parseSignature(signature),high=hexToBigInt(s)>N/2n;
 return serializeSignature({r,s:high?numberToHex(N-hexToBigInt(s),{size:32}):s,yParity:high?1-yParity:yParity});
}
async function sealingKey(crewId:string,signature:Hex){
 const ikm=hexToBytes(normalized(signature));
 try{return await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(crewId),info:enc.encode(INFO)},await crypto.subtle.importKey('raw',ikm as BufferSource,'HKDF',false,['deriveKey']),{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
 finally{ikm.fill(0);}
}
// Authenticating the visible fields stops a stored copy from being relabelled for another crew, owner, site or message.
const header=(s:Omit<CrewSeal,'iv'|'ciphertext'>)=>enc.encode(JSON.stringify({format:s.format,crewId:s.crewId,account:s.account,owner:s.owner,host:s.host,issuedAt:s.issuedAt}));
/**
 * Encrypt a crew's raw 32-byte key to the owner's signature of its unlock message.
 * The owner signs twice. Wallet unlock only works if the wallet signs the message the same way every time, so this is checked before anything is created or funded.
 * The caller zeroes its key; this function works on its own copy, so the caller may do that while a wallet prompt is open.
 */
export async function sealCrewKey(crew:SealCrew,key:Uint8Array,sign:SignMessage,site:Site=location):Promise<CrewSeal>{
 const raw=key.slice();
 try{
  if(raw.length!==32||privateKeyToAccount(bytesToHex(raw)).address.toLowerCase()!==crew.account.toLowerCase())throw Error('This key does not belong to this crew account');
  if(!Number.isSafeInteger(crew.issuedAt)||crew.issuedAt<=0)throw Error('Invalid wallet unlock data');
  const first=await ownerSignature(crew,sign,site),second=await ownerSignature(crew,sign,site);
  if(normalized(first)!==normalized(second))throw cannotSeal('Your wallet signs this message differently each time, so it cannot unlock a crew. Choose Customize and set a backup file password: the crew will use that file instead.');
  const fields={format:SEAL_FORMAT,crewId:crew.id,account:crew.account.toLowerCase() as Hex,owner:crew.owner.toLowerCase() as Hex,host:site.host,issuedAt:crew.issuedAt} as const;
  const aes=await sealingKey(crew.id,first),iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:header(fields)},aes,raw as BufferSource));
  return {...fields,iv:b64(iv),ciphertext:b64(ciphertext)};
 }finally{raw.fill(0);}
}
/** Decrypt a sealed crew key with a fresh owner signature and return the crew account it unlocks. */
export async function unsealCrewKey(crew:CrewRef,seal:CrewSeal,sign:SignMessage,site:Site=location){
 const key=await unsealCrewKeyBytes(crew,seal,sign,site);
 try{return privateKeyToAccount(bytesToHex(key));}finally{key.fill(0);}
}
/** Decrypt a sealed crew key and return its raw 32 bytes, for example to write a backup file. The caller zeroes the key. */
export async function unsealCrewKeyBytes(crew:CrewRef,seal:CrewSeal,sign:SignMessage,site:Site=location){
 if(seal?.format!==SEAL_FORMAT||seal.crewId!==crew.id||seal.owner!==crew.owner.toLowerCase())throw Error('This wallet unlock belongs to another crew. Use your backup file instead.');
 if(seal.account!==crew.account.toLowerCase())throw Error('This wallet unlock belongs to another crew account');
 if(seal.host!==site.host)throw Error(OTHER_HOST);
 if(!Number.isSafeInteger(seal.issuedAt)||seal.issuedAt<=0)throw Error('Invalid wallet unlock data');
 const iv=unb64(seal.iv),ciphertext=unb64(seal.ciphertext);if(iv.length!==12||ciphertext.length!==48)throw Error('Invalid wallet unlock data');
 const aes=await sealingKey(crew.id,await ownerSignature({...crew,issuedAt:seal.issuedAt},sign,site));
 let key:Uint8Array;
 try{key=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:header(seal)},aes,ciphertext));}
 catch{throw Error('Your wallet gave a different signature than when this was saved. Use your backup file instead.');}
 if(privateKeyToAccount(bytesToHex(key)).address.toLowerCase()!==crew.account.toLowerCase()){key.fill(0);throw Error('This wallet unlock belongs to another crew account');}
 return key;
}
const sealPath=(crewId:string)=>`/api/crews/${encodeURIComponent(crewId)}/key-seal`;
async function request(path:string,init?:RequestInit){
 const r=await fetch(path,{credentials:'same-origin',...init}),data=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(Error(data.error??'Request failed'),{status:r.status});return data;
}
/** Read this crew's sealed key, or null when wallet unlock is off. Other failures throw, so callers can tell "off" from "could not check". */
export async function loadCrewSeal(crewId:string):Promise<CrewSeal|null>{
 try{return (await request(sealPath(crewId))).sealed;}catch(e){if((e as {status?:number}).status===404)return null;throw e;}
}
/** Turn wallet unlock on for a crew made before it existed. proof is the unlocked crew key's signature of sealProofMessage(seal). The server accepts this once per crew. */
export async function saveCrewSeal(seal:CrewSeal,proof:Hex){await request(sealPath(seal.crewId),{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({sealed:seal,proof})});}
