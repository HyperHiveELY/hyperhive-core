import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {bytesToHex,getAddress,hashMessage,hexToBigInt,hexToBytes,numberToHex,parseSignature,serializeSignature,type Hex} from 'viem';
import {secp256k1} from '@noble/curves/secp256k1';
import {parseSiweMessage,validateSiweMessage} from 'viem/siwe';
import {Database} from '../packages/core/db.js';
import {config} from '../packages/core/config.js';
import {CONTRACT_CHAIN_ID} from '../packages/core/chain.js';
import {createServer} from '../apps/api/server.js';
import {OTHER_HOST,SEAL_FORMAT,WALLET_CANNOT_SEAL,sealCrewKey,unlockMessage,unsealCrewKey,unsealCrewKeyBytes,type CrewSeal,type SealCrew} from '../apps/web/src/crew-unlock.js';
import {sealProofMessage} from '../packages/core/seal-proof.js';
import {CrewDialogContent} from '../apps/web/src/dashboard/CrewDialogs.js';
const origin='http://localhost:5188',site={host:'localhost:5188',origin},N=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const owner=privateKeyToAccount(generatePrivateKey()),stranger=privateKeyToAccount(generatePrivateKey());
const secret=generatePrivateKey(),trading=privateKeyToAccount(secret),key=()=>hexToBytes(secret);
const crew:SealCrew={id:'22222222-2222-4222-8222-222222222222',owner:owner.address.toLowerCase(),account:trading.address.toLowerCase(),issuedAt:Date.UTC(2026,10,28,9,30,0,125)};
const theirs:SealCrew={id:'33333333-3333-4333-8333-333333333333',owner:stranger.address.toLowerCase(),account:privateKeyToAccount(generatePrivateKey()).address.toLowerCase(),issuedAt:crew.issuedAt};
const by=(signer:typeof owner)=>(message:string)=>signer.signMessage({message});
const flip=(s:string,i:number)=>s.slice(0,i)+(s[i]==='A'?'B':'A')+s.slice(i+1);
// Builds a seal from the documented derivation alone, as another client would.
async function sealBySpec(target:SealCrew,raw:Uint8Array):Promise<CrewSeal>{
 const enc=new TextEncoder(),signature=await owner.signMessage({message:unlockMessage(target,site)});
 const base=await crypto.subtle.importKey('raw',hexToBytes(signature) as BufferSource,'HKDF',false,['deriveKey']);
 const aes=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(target.id),info:enc.encode('hyperhive-crew-unlock-v1')},base,{name:'AES-GCM',length:256},false,['encrypt']);
 const fields={format:SEAL_FORMAT,crewId:target.id,account:target.account as Hex,owner:target.owner as Hex,host:site.host,issuedAt:target.issuedAt} as const,iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(JSON.stringify(fields))},aes,raw as BufferSource);
 return {...fields,iv:Buffer.from(iv).toString('base64'),ciphertext:Buffer.from(ciphertext).toString('base64')};
}
let db:Database,app:Awaited<ReturnType<typeof createServer>>,ownerCookie:string,strangerCookie:string;
async function signIn(account:typeof owner){
 const challenge=await app.inject({method:'POST',url:'/api/auth/challenge',headers:{origin},payload:{address:account.address}});
 const message=challenge.json().message,signature=await account.signMessage({message});
 const login=await app.inject({method:'POST',url:'/api/auth/verify',headers:{origin},payload:{message,signature}});
 expect(login.statusCode).toBe(200);return String(login.headers['set-cookie']).split(';')[0];
}
beforeAll(async()=>{
 db=await new Database('memory').init();app=await createServer(db);
 for(const c of [crew,theirs])await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,'{}','0x',c.issuedAt]);
 ownerCookie=await signIn(owner);strangerCookie=await signIn(stranger);
},30000);
afterAll(async()=>{await app.close();await db.close();});
it('builds the same EIP-4361 unlock message on every call for a crew and site',()=>{
 const message=unlockMessage(crew,site),parsed=parseSiweMessage(message);
 expect(unlockMessage({...crew},{...site})).toBe(message);
 expect(parsed).toMatchObject({domain:site.host,uri:origin,address:getAddress(owner.address),version:'1',chainId:CONTRACT_CHAIN_ID,issuedAt:new Date(crew.issuedAt),resources:['hyperhive:crew-unlock:v1:'+crew.id]});
 expect(parsed.statement).toBe(`Unlock the trading key of your HyperHive crew account ${crew.account.slice(0,6)}...${crew.account.slice(-4)}. This signature opens the encrypted copy of that key which HyperHive keeps for you, and the key controls the crew's funds. Only sign this on localhost:5188.`);
 // The message must not tell the owner that signing is harmless.
 expect(parsed.statement).not.toMatch(/does not move funds/);
 expect(parsed.nonce).toMatch(/^[a-zA-Z0-9]{16,}$/);expect(parsed.expirationTime).toBeUndefined();
 expect(validateSiweMessage({message:parsed,domain:site.host})).toBe(true);
 // Wallets only apply their domain check to messages they can parse, so the text stays plain ASCII.
 expect(message).toMatch(/^[\x20-\x7e\n]+$/);
 expect(unlockMessage(crew,{host:'hyperhive.tech',origin:'https://hyperhive.tech'})).not.toBe(message);
 expect(parseSiweMessage(unlockMessage({...crew,id:theirs.id},site)).nonce).not.toBe(parsed.nonce);
});
it('seals the crew key to the owner signature and unseals it with a fresh one',async()=>{
 const sealed=await sealCrewKey(crew,key(),by(owner),site),text=JSON.stringify(sealed);
 expect(Object.keys(sealed).sort()).toEqual(['account','ciphertext','crewId','format','host','issuedAt','iv','owner']);
 expect(sealed).toMatchObject({format:SEAL_FORMAT,crewId:crew.id,account:crew.account,owner:crew.owner,host:site.host,issuedAt:crew.issuedAt});
 const signature=await owner.signMessage({message:unlockMessage(crew,site)});
 expect(text).not.toContain(secret.slice(2));expect(text).not.toContain(signature.slice(2,66));
 expect((await unsealCrewKey(crew,sealed,by(owner),site)).address).toBe(trading.address);
 const again=await sealCrewKey(crew,key(),by(owner),site);
 expect(again.iv).not.toBe(sealed.iv);expect((await unsealCrewKey(crew,again,by(owner),site)).address).toBe(trading.address);
 expect((await unsealCrewKey(crew,await sealBySpec(crew,key()),by(owner),site)).address).toBe(trading.address);
 // Another encoding of the same signature (v as 0/1, or the high-s twin) still opens the seal.
 const zeroOne=async(message:string)=>{const s=await owner.signMessage({message});return (s.slice(0,130)+(s.endsWith('1b')?'00':'01')) as Hex;};
 const twin=async(message:string)=>{const {r,s,yParity}=parseSignature(await owner.signMessage({message}));return serializeSignature({r,s:numberToHex(N-hexToBigInt(s),{size:32}),yParity:1-yParity});};
 for(const sign of [zeroOne,twin])expect((await unsealCrewKey(crew,sealed,sign,site)).address).toBe(trading.address);
});
it('rejects another wallet, another owner and tampered ciphertext',async()=>{
 const sealed=await sealCrewKey(crew,key(),by(owner),site);
 await expect(sealCrewKey(crew,key(),by(stranger),site)).rejects.toThrow('owner wallet');
 await expect(unsealCrewKey(crew,sealed,by(stranger),site)).rejects.toThrow('owner wallet');
 await expect(unsealCrewKey(crew,sealed,async()=>'0x1234',site)).rejects.toThrow('owner wallet');
 await expect(unsealCrewKey({...crew,owner:theirs.owner},sealed,by(stranger),site)).rejects.toThrow('another crew');
 await expect(unsealCrewKey(crew,{...sealed,ciphertext:flip(sealed.ciphertext,10)},by(owner),site)).rejects.toThrow('different signature');
 await expect(unsealCrewKey(crew,{...sealed,iv:flip(sealed.iv,3)},by(owner),site)).rejects.toThrow('different signature');
 await expect(unsealCrewKey(crew,{...sealed,ciphertext:sealed.ciphertext.slice(4)},by(owner),site)).rejects.toThrow('Invalid wallet unlock data');
 await expect(unsealCrewKey(crew,{...sealed,iv:'not base64!'},by(owner),site)).rejects.toThrow('Invalid wallet unlock data');
 await expect(unsealCrewKey(crew,{...sealed,host:'hyperhive.tech'},by(owner),site)).rejects.toThrow(OTHER_HOST);
 await expect(unsealCrewKey(crew,sealed,by(owner),{host:'hyperhive.tech',origin:'https://hyperhive.tech'})).rejects.toThrow(OTHER_HOST);
 // The message is fixed by the seal's own issuedAt, which the encryption also authenticates.
 await expect(unsealCrewKey(crew,{...sealed,issuedAt:sealed.issuedAt+1},by(owner),site)).rejects.toThrow('different signature');
});
it('rejects a key or sealed copy that does not match the crew account',async()=>{
 const other=generatePrivateKey(),otherAccount=privateKeyToAccount(other).address.toLowerCase();
 await expect(sealCrewKey(crew,hexToBytes(other),by(owner),site)).rejects.toThrow('does not belong');
 await expect(sealCrewKey(crew,new Uint8Array(31),by(owner),site)).rejects.toThrow('does not belong');
 const sealed=await sealCrewKey(crew,key(),by(owner),site);
 await expect(unsealCrewKey({...crew,account:otherAccount},sealed,by(owner),site)).rejects.toThrow('another crew account');
 // A client that sealed some other key under this crew's fields is caught after decryption.
 await expect(unsealCrewKey(crew,await sealBySpec(crew,hexToBytes(other)),by(owner),site)).rejects.toThrow('another crew account');
});
it('does not accept an unlock signature as a sign-in',async()=>{
 const message=unlockMessage(crew,site),signature=await owner.signMessage({message});
 const r=await app.inject({method:'POST',url:'/api/auth/verify',headers:{origin},payload:{message,signature}});
 expect(r.statusCode).toBe(400);expect(r.headers['set-cookie']).toBeUndefined();
});
it('stores only the owner’s ciphertext and rejects mismatched or oversized fields',async()=>{
 const url=`/api/crews/${crew.id}/key-seal`,sealed=await sealCrewKey(crew,key(),by(owner),site);
 // The crew key proves it is adding the copy; tests that change fields sign the changed copy so field checks are what fails.
 const proof=async(s:object)=>trading.signMessage({message:sealProofMessage(s as CrewSeal)});
 const put=async(body:{sealed:object}&Record<string,unknown>,cookie=ownerCookie)=>app.inject({method:'PUT',url,headers:{origin,cookie},payload:{proof:await proof(body.sealed),...body}});
 const get=(cookie?:string)=>app.inject({url,headers:cookie?{cookie}:{}});
 expect((await get()).statusCode).toBe(401);expect((await get(ownerCookie)).statusCode).toBe(404);
 expect((await put({sealed},strangerCookie)).statusCode).toBe(404);expect((await put({sealed})).statusCode).toBe(200);
 const stored=await get(ownerCookie);expect(stored.statusCode).toBe(200);expect(stored.json()).toEqual({sealed});
 expect((await get(strangerCookie)).statusCode).toBe(404);
 expect((await app.inject({url:`/api/crews/${theirs.id}/key-seal`,headers:{cookie:ownerCookie}})).statusCode).toBe(404);
 expect((await unsealCrewKey(crew,stored.json().sealed,by(owner),site)).address).toBe(trading.address);
 for(const change of [{crewId:theirs.id},{account:theirs.account},{owner:theirs.owner},{account:getAddress(crew.account)},{host:'evil.example'},{host:'h'.repeat(300)},{iv:'A'.repeat(17)},{ciphertext:'A'.repeat(4000)},{format:'hyperhive-crew-seal-v2'},{signature:'0x'+'1'.repeat(130)}]){
  const r=await put({sealed:{...sealed,...change}});expect(r.statusCode,Object.keys(change)[0]).toBe(400);
 }
 expect((await put({sealed,key:secret})).statusCode).toBe(400);
 // Without the crew key's proof, a session alone cannot add a copy.
 const noProof=await app.inject({method:'PUT',url,headers:{origin,cookie:ownerCookie},payload:{sealed}});expect(noProof.statusCode).toBe(400);
 const strangerProof=await app.inject({method:'PUT',url,headers:{origin,cookie:ownerCookie},payload:{sealed,proof:await stranger.signMessage({message:sealProofMessage(sealed)})}});
 expect(strangerProof.statusCode).toBe(400);expect(strangerProof.json().error).toMatch(/unlocked crew account/);
 expect((await put({sealed},'')).statusCode).toBe(401);
 expect((await get(ownerCookie)).json()).toEqual({sealed});
 // The copy is write-once: a valid replacement, even from the owner's session, is refused.
 const prior=config.EXTRA_ORIGINS;config.EXTRA_ORIGINS=['https://app.hyperhive.test'];
 try{const replaced=await put({sealed:{...sealed,host:'app.hyperhive.test'}});expect(replaced.statusCode).toBe(409);expect(replaced.json().error).toMatch(/already set up/);}finally{config.EXTRA_ORIGINS=prior;}
 expect((await put({sealed})).statusCode).toBe(409);
 const rows=(await db.query('SELECT * FROM crew_key_seals')).rows;
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({crew_id:crew.id,owner:crew.owner,sealed});expect(JSON.stringify(rows)).not.toContain(secret.slice(2));
});
it('keeps the only copy of a crew key: there is no delete route and the journal records one setup',async()=>{
 const url=`/api/crews/${crew.id}/key-seal`;
 expect((await app.inject({method:'DELETE',url,headers:{origin,cookie:ownerCookie}})).statusCode).toBe(404);
 expect((await app.inject({url,headers:{cookie:ownerCookie}})).statusCode).toBe(200);
 const journal=(await db.query<{message:string}>("SELECT message FROM events WHERE crew_id=$1 AND kind='wallet_unlock' ORDER BY id",[crew.id])).rows.map(r=>r.message);
 expect(journal).toEqual(['Wallet unlock turned on for this crew.']);
});
it('refuses to seal for a wallet that signs the unlock message differently each time',async()=>{
 // A valid owner signature with fresh nonce entropy each time, as some threshold or MPC signers produce.
 const ownerKey=generatePrivateKey(),hedgedOwner=privateKeyToAccount(ownerKey),target:SealCrew={...crew,owner:hedgedOwner.address.toLowerCase()};
 const hedged=async(message:string)=>{const sig=secp256k1.sign(hexToBytes(hashMessage(message)),hexToBytes(ownerKey),{lowS:true,extraEntropy:true});return serializeSignature({r:numberToHex(sig.r,{size:32}),s:numberToHex(sig.s,{size:32}),yParity:sig.recovery});};
 await expect(sealCrewKey(target,key(),hedged,site)).rejects.toMatchObject({code:WALLET_CANNOT_SEAL,message:expect.stringContaining('differently each time')});
 let calls=0;await sealCrewKey(target,key(),async message=>{calls++;return hedgedOwner.signMessage({message});},site);expect(calls).toBe(2);
});
it('seals its own copy of the key, so the caller can zero its array while the wallet prompt is open',async()=>{
 const raw=key();let zeroed=false;
 const slow=async(message:string)=>{if(!zeroed){raw.fill(0);zeroed=true;}return owner.signMessage({message});};
 const sealed=await sealCrewKey(crew,raw,slow,site);
 expect((await unsealCrewKey(crew,sealed,by(owner),site)).address).toBe(trading.address);
});
it('makes wallet unlock the primary choice only on the site that sealed it',async()=>{
 const sealed=await sealCrewKey(crew,key(),by(owner),site),noop=()=>{};
 const render=(seal:CrewSeal|null,offer=false)=>renderToStaticMarkup(React.createElement(CrewDialogContent,{kind:'restore',fields:{name:'',budget:'',cap:'',chosen:[],plan:'crew',password:'',amount:'',key:'',accepted:false,backup:null},change:noop,detail:{crew:{id:crew.id,account:crew.account,policy:{name:'Test crew',markets:['BTC']}}},cfg:{},markets:[],owner:crew.owner,busy:false,error:'',unlocked:false,onSubmit:noop,onDirectClose:noop,onCancel:noop,walletUnlock:{seal,offer,onUnlock:noop,onEnable:noop}}));
 vi.stubGlobal('location',{host:site.host,origin});
 try{
  const here=render(sealed);expect(here).toMatch(/class="primary wide"[^>]*>Unlock with wallet</);expect(here).toContain('Use backup file');expect(here).not.toContain('Turn off wallet unlock');expect(here).not.toContain('type="file"');
  const elsewhere=render({...sealed,host:'hyperhive.tech'});expect(elsewhere).toContain('Wallet unlock for this crew works on <a href="');expect(elsewhere).toContain('<b>hyperhive.tech</b>');expect(elsewhere).toContain('type="file"');expect(elsewhere).not.toContain('Turn off wallet unlock');
  expect(render(undefined as unknown as null)).toContain('Could not check whether wallet unlock is set up');
  const none=render(null);expect(none).toContain('type="file"');expect(none).not.toMatch(/wallet unlock/i);
  expect(render(null,true)).toMatch(/class="primary wide"[^>]*>Turn on wallet unlock</);
 }finally{vi.unstubAllGlobals();}
});
it('offers a password backup file for a wallet-sealed crew and needs a 12-character password',()=>{
 const noop=()=>{},render=(password:string)=>renderToStaticMarkup(React.createElement(CrewDialogContent,{kind:'backup',fields:{name:'',budget:'',cap:'',chosen:[],plan:'crew',password,amount:'',key:'',accepted:false,backup:null},change:noop,detail:{crew:{id:crew.id,account:crew.account,policy:{name:'Test crew',markets:['BTC']}}},cfg:{},markets:[],owner:crew.owner,busy:false,error:'',unlocked:false,onSubmit:noop,onDirectClose:noop,onCancel:noop}));
 expect(render('short')).toMatch(/<button class="primary wide" disabled="">Sign &amp; download backup/);
 expect(render('long enough password')).toMatch(/<button class="primary wide">Sign &amp; download backup/);
});
it('returns the raw key for a backup file and rejects a seal for another account',async()=>{
 const sealed=await sealCrewKey(crew,key(),by(owner),site),raw=await unsealCrewKeyBytes(crew,sealed,by(owner),site);
 expect(privateKeyToAccount(bytesToHex(raw)).address).toBe(trading.address);raw.fill(0);
 await expect(unsealCrewKeyBytes({...crew,account:theirs.account},{...sealed,account:theirs.account as Hex},by(owner),site)).rejects.toThrow();
});
