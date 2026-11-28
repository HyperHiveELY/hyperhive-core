import {useEffect,useState} from 'react';
import {isAddress,type Address} from 'viem';
import {activeExternalWallet,ownerWalletStatus} from '../wallet.js';
import {discoverWallets,type WalletChoice} from '../wallet-providers.js';

type Payer={address:Address;wallet:WalletChoice};
export function useFundingWallet(owner:Address,preview:boolean){
 const [choices,setChoices]=useState<WalletChoice[]>([]);
 const [selected,setSelected]=useState<Payer|null>(null);
 const active=activeExternalWallet(),saved=ownerWalletStatus();
 const unlocked=saved.unlocked&&saved.address?.toLowerCase()===owner.toLowerCase();
 useEffect(()=>{if(!preview)return discoverWallets(all=>setChoices(all.filter(w=>w.provider)));},[preview]);
 // A returning session can reuse an account already connected to this origin.
 // Never trigger an extension prompt during discovery or guess between providers.
 useEffect(()=>{
  if(preview||selected||active||unlocked||choices.length!==1)return;
  let live=true;const wallet=choices[0];
  wallet.provider!.request({method:'eth_accounts'}).then(accounts=>{
   if(live&&accounts?.[0]?.toLowerCase()===owner.toLowerCase())setSelected({wallet,address:owner});
  }).catch(()=>{});
  return ()=>{live=false;};
 },[choices,owner,preview,selected,active?.address,unlocked]);
 useEffect(()=>{
  const provider=selected?.wallet.provider;
  if(!provider)return;
  const disconnected=()=>setSelected(null);
  const changed=(accounts?:string[])=>{if(accounts?.[0]?.toLowerCase()!==selected?.address.toLowerCase())disconnected();};
  provider.on?.('accountsChanged',changed);provider.on?.('disconnect',disconnected);
  return ()=>{provider.removeListener?.('accountsChanged',changed);provider.removeListener?.('disconnect',disconnected);};
 },[selected]);
 async function choose(wallet:WalletChoice){
  const accounts=await wallet.provider!.request({method:'eth_requestAccounts'});
  if(!isAddress(accounts?.[0]??''))throw Error('Wallet did not provide an EVM account');
  const address=accounts[0].toLowerCase() as Address;
  setSelected({wallet,address});
  return address;
 }
 return {payer:selected?.address??active?.address??owner,provider:selected?.wallet.provider,name:selected?.wallet.name??active?.name,
  connected:!!(selected||active||unlocked),choices,choose};
}
