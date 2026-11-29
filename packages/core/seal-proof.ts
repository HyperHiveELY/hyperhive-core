import {keccak256,stringToBytes} from 'viem';
/** The fields of a wallet-unlock copy, in a fixed order. */
type SealFields={format:string;crewId:string;account:string;owner:string;host:string;issuedAt:number;iv:string;ciphertext:string};
/**
 * The message a crew key signs to show that whoever adds a wallet-unlock copy later actually holds that key.
 * Without it, a stolen session could take a crew's single write-once slot with a copy that never opens.
 */
export function sealProofMessage(s:SealFields){
 const canonical=JSON.stringify({format:s.format,crewId:s.crewId,account:s.account,owner:s.owner,host:s.host,issuedAt:s.issuedAt,iv:s.iv,ciphertext:s.ciphertext});
 return `HyperHive wallet unlock v1\n${keccak256(stringToBytes(canonical))}`;
}
