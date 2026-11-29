/** One-tap amounts for the start card. */
export const QUICK_AMOUNTS=[25,50,100] as const;
// Orders start at 10 USDC and use up to 80% of free margin at 1x leverage, so 12.50 is the floor. 15 leaves room for rounding.
export const QUICK_MIN=15;
// The account limit is twice the amount and must stay within the signed policy's 1,000,000 USDC maximum.
export const QUICK_MAX=50000;
const PREFERRED=['BTC','ETH','HYPE'];
const cents=(n:number)=>Math.round(n*100)/100;
export type QuickRules={name:string;markets:string[];weeklyBudget:number;maxAccountValue:number;plan:'crew'};
/** Starter rules from one amount: the weekly risk budget is a fifth of it, and new entries stop above twice it. */
export function quickRules(amount:number,available:string[]):QuickRules{
 if(!Number.isFinite(amount)||amount<QUICK_MIN||amount>QUICK_MAX)throw Error(`Choose an amount from ${QUICK_MIN} to ${QUICK_MAX.toLocaleString('en')} USDC.`);
 const markets=PREFERRED.filter(m=>available.includes(m));
 if(!markets.length)throw Error('Markets are still loading. Try again in a moment.');
 return {name:'My crew',markets,...startCardLimits(amount),plan:'crew'};
}
/** The limits the start card derives from an amount, used to tell whether the builder still holds the start card's choice. */
export function startCardLimits(amount:number){return {weeklyBudget:cents(amount/5),maxAccountValue:cents(amount*2)};}
/** The starting balance to suggest when funding: the start-card amount stored with the crew. Other crews keep the funding step's default. */
export function fundingTarget(crew:{start_amount?:number|null}):number|undefined{
 const n=Number(crew.start_amount);return crew.start_amount!=null&&Number.isFinite(n)&&n>0?n:undefined;
}
