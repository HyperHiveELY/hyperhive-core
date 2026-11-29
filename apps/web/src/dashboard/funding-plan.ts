import {MIN_CREW_EQUITY_USDC} from '../../../../packages/core/domain.js';
export type FundingSnapshot={owner:string;account:string;available:number;equity:number;ownerActivation:boolean;crewActivation:boolean;checkedAt:number};
// Read-only estimate. The venue and the existing signed-transfer handler remain authoritative.
export function fundingPlan(snapshot:FundingSnapshot,target:number,cap:number,needsTokens:boolean){
 if(![snapshot.available,snapshot.equity,target,cap].every(Number.isFinite)||snapshot.available<0||target<MIN_CREW_EQUITY_USDC||target>cap)throw Error('Choose a trading balance from 10 USDC up to your signed account limit.');
 const units=(n:number)=>Math.ceil(n*1e6-1e-8);
 const topUp=Math.max(0,units(target)-Math.floor(snapshot.equity*1e6));
 const crewActivation=topUp>0&&snapshot.crewActivation?1_000_000:0;
 const transfer=topUp+crewActivation, tokens=needsTokens?5_000_000:0;
 const shortfall=Math.max(0,transfer-Math.floor(snapshot.available*1e6));
 const ownerActivation=shortfall>0&&snapshot.ownerActivation?1_000_000:0;
 return {topUp:topUp/1e6,transfer:transfer/1e6,tokens:tokens/1e6,crewActivation:crewActivation/1e6,ownerActivation:ownerActivation/1e6,required:transfer/1e6,shortfall:shortfall/1e6,incoming:(shortfall+ownerActivation)/1e6};
}

/** Reprice the exact transfer just before the owner signs the guided minimum deposit. */
export function minimumTransfer(snapshot:FundingSnapshot,crew:{owner:string;account:string;policy:{maxAccountValue:number}},reviewed?:string){
 if(snapshot.owner.toLowerCase()!==crew.owner.toLowerCase()||snapshot.account.toLowerCase()!==crew.account.toLowerCase())throw Error('The funding account changed. Reopen the crew to continue.');
 const plan=fundingPlan(snapshot,MIN_CREW_EQUITY_USDC,crew.policy.maxAccountValue,false);
 if(reviewed!==undefined && (plan.shortfall>0||!plan.transfer||String(plan.transfer)!==reviewed))throw Error('Your balance changed. Close this review and check the new amount.');
 return plan;
}

// A small buffer over the 12.50 one-times-leverage floor allows for order-size rounding.
// A start-card amount, when given, replaces that default target. It is clamped to the crew minimum and the signed limit.
export function starterBridgeAmount(snapshot:FundingSnapshot,crew:Parameters<typeof minimumTransfer>[1],target=13){
 minimumTransfer(snapshot,crew);
 const goal=Math.min(Math.max(Number.isFinite(target)?target:13,MIN_CREW_EQUITY_USDC),crew.policy.maxAccountValue);
 // Relay quotes venue activation in the source debit. Request only the net balance shortfall.
 return String(fundingPlan(snapshot,goal,crew.policy.maxAccountValue,false).topUp);
}
