import {concat,keccak256,type Hex} from 'viem';

const digest=(value:string)=>/^0x[0-9a-f]{64}$/.test(value);
const pair=(a:Hex,b:Hex)=>keccak256(concat([a,b].sort() as Hex[]));

/** Build a path for the sorted leaves and promoted odd nodes used by merkleRoot. */
export function merkleProof(leaves:Hex[],leaf:Hex):Hex[]{
  if(!digest(leaf)||leaves.some(v=>!digest(v)))throw Error('Expected lowercase bytes32 digests');
  let level=[...leaves].sort(),index=level.indexOf(leaf);
  if(index<0)throw Error('Leaf is absent from the archive');
  const proof:Hex[]=[];
  while(level.length>1){
    const sibling=index^1;if(sibling<level.length)proof.push(level[sibling]);
    const next:Hex[]=[];
    for(let i=0;i<level.length;i+=2)next.push(i+1<level.length?pair(level[i],level[i+1]):level[i]);
    index=Math.floor(index/2);level=next;
  }
  return proof;
}

/** Check a path with the same sorted-pair hashing as SlipRoot.verifySlip. */
export function verifyMerkleProof(leaf:Hex,proof:Hex[],root:Hex):boolean{
  if(!digest(leaf)||!digest(root)||proof.some(v=>!digest(v)))return false;
  return proof.reduce((node,sibling)=>pair(node,sibling),leaf)===root;
}
