import {connect,exchange} from './wallet.js';
import type {Hex} from 'viem';
import {WATCH_LIFETIME,WATCH_NAME} from '../../../packages/core/watch.js';

export async function approveWatch(owner:string,agent:string,expiresAt:number,current:()=>boolean){
 if(!/^0x[\da-fA-F]{40}$/.test(agent)||!Number.isSafeInteger(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+WATCH_LIFETIME)throw Error('Watch approval details are invalid. Refresh and try again.');
 const {address,client}=await connect();
 if(!current()||address.toLowerCase()!==owner.toLowerCase())throw Error('Connect the wallet shown on this page.');
 await exchange(client).approveAgent({agentAddress:agent as Hex,agentName:`${WATCH_NAME} valid_until ${expiresAt}`});
 if(!current())throw Error('Wallet session changed. Connect again.');
}
