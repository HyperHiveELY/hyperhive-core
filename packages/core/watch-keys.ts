import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import type {Hex} from 'viem';
import {secrets} from './secrets.js';
import {watchClient} from './watch-scope.js';
import {transport} from './venue.js';

export interface WatchKey {owner:string;agent:string;expires_at:number;sealed_key:string}
async function encryptionKey(){
 const value=process.env.WATCH_ENCRYPTION_KEY||(await secrets()).WATCH_ENCRYPTION_KEY;
 if(!value||! /^[a-fA-F0-9]{64}$/.test(value))throw Error('Liquidation Watch is not configured on this server.');
 return Buffer.from(value,'hex');
}
export async function watchKeyReady(){try{const key=await encryptionKey();key.fill(0);return true;}catch{return false;}}
const context=(row:Omit<WatchKey,'sealed_key'>)=>Buffer.from(JSON.stringify(['hyperhive-watch-R-v1',row.owner,row.agent,row.expires_at]));
/** Persist only authenticated ciphertext; the encryption key uses the existing secret resolver. */
export async function createWatchKey(owner:string,expires_at:number):Promise<WatchKey>{
 const key=await encryptionKey();
 try{
  const secret=generatePrivateKey(),agent=privateKeyToAccount(secret).address.toLowerCase(),row={owner,agent,expires_at};
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(context(row));
  const ciphertext=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return {...row,sealed_key:Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64')};
 }finally{key.fill(0);}
}
/** Private material is used only to construct scope R and is never returned to callers. */
export async function openWatchClient(row:WatchKey){
 const key=await encryptionKey();let plain:Buffer|undefined;
 try{
  const bytes=Buffer.from(row.sealed_key,'base64');
  if(bytes.length!==94)throw Error();
  const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decipher.setAAD(context(row));decipher.setAuthTag(bytes.subarray(12,28));
  plain=Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
  const wallet=privateKeyToAccount(plain.toString('utf8') as Hex);
  if(wallet.address.toLowerCase()!==row.agent)throw Error();
  return watchClient({transport,wallet});
 }catch{throw Error('Watch access could not be opened. Contact the site operator.');}
 finally{key.fill(0);plain?.fill(0);}
}
