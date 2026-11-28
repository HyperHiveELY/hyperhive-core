import {Database,reserveScanCall,settleScanCall} from '../core/db.js';
import {config} from '../core/config.js';
import {Decision,type Snapshot} from '../core/domain.js';
import {SKEPTIC,meteredInference} from './inference.js';
import {plain,publicCopy} from './scan.js';

export interface TradeIdea {market:string;side:'long'|'short';leverage:number;stopPx:number|null}
export type StopWarning='missing'|'wrong-side'|'beyond-liquidation'|'inside-noise'|null;
export interface TradeNumbers {
 mark:number;atr:number;liquidationPx:number;liquidationPct:number;stopPct:number|null;stopWarning:StopWarning;
 suggestedStopPx:number;suggestedStopPct:number;suggestedStopBeyondLiquidation:boolean;tradeStopPx:number;
}
export interface SecondOpinion extends TradeIdea,TradeNumbers {verdict:'Would take it'|'Would pass';reasons:string[];checkedAt:number}

// Hyperliquid quotes at most five significant figures and 6 - szDecimals decimals on perps.
const price=(value:number,szDecimals:number)=>Number(Number(value.toPrecision(5)).toFixed(Math.max(0,6-szDecimals)));
const pct=(a:number,b:number)=>Math.abs(a-b)/b*100;
/** Compute liquidation and stop facts in code so the AI never decides them. */
export function tradeNumbers(idea:TradeIdea,market:Snapshot):TradeNumbers{
 const {mark,atr}=market,dir=idea.side==='long'?1:-1;
 // Estimate isolated liquidation with Hyperliquid's maintenance margin of half the initial margin at max leverage, before fees and funding.
 const maintenance=1/(2*market.maxLeverage),liquidationPx=Math.max(0,price(mark-dir*mark*(1/idea.leverage-maintenance)/(1-dir*maintenance),market.szDecimals));
 const beyond=(px:number)=>dir*(px-liquidationPx)<=0,stop=idea.stopPx;
 const stopWarning:StopWarning=stop===null?'missing':dir*(mark-stop)<=0?'wrong-side':beyond(stop)?'beyond-liquidation':Math.abs(mark-stop)<atr?'inside-noise':null;
 const suggestedStopPx=price(mark-dir*2*atr,market.szDecimals);
 return {
  mark,atr,liquidationPx,liquidationPct:pct(liquidationPx,mark),stopPct:stop===null?null:pct(stop,mark),stopWarning,
  suggestedStopPx,suggestedStopPct:pct(suggestedStopPx,mark),suggestedStopBeyondLiquidation:beyond(suggestedStopPx),
  tradeStopPx:stop!==null&&(stopWarning===null||stopWarning==='inside-noise')?stop:suggestedStopPx,
 };
}
/** True when a reason states a figure, ignoring digits that are part of the coin's own name. */
export const numeric=(reason:string,market:string)=>/\d/.test(reason.split(market).join(''));
const blocking:Partial<Record<Exclude<StopWarning,null>,string>>={
 'wrong-side':'Your stop is on the wrong side of the current price.',
 'beyond-liquidation':'Your stop is past your liquidation price, so it would never fire.',
};
/** Ask the Skeptic to judge a user's own trade against fresh market facts, metered under the public scan budget. */
export async function secondOpinion(db:Database,idea:TradeIdea,market:Snapshot):Promise<SecondOpinion>{
 if(config.SCAN_ENABLED!=='true')throw Error('Scans unavailable');
 if(idea.market!==market.market)throw Error('Market data does not match the trade');
 if(!Number.isFinite(market.mark)||market.mark<=0||!Number.isFinite(market.atr)||market.atr<=0||!(market.maxLeverage>=1)||Date.now()-market.timestamp>30000||market.timestamp>Date.now()+5000)throw Error('Fresh market data unavailable');
 if(!Number.isInteger(idea.leverage)||idea.leverage<1||idea.leverage>market.maxLeverage)throw Error('Leverage is outside this market');
 const numbers=tradeNumbers(idea,market);
 const {skeptic,call}=await meteredInference({
  reserve:(model,ceiling)=>reserveScanCall(db,model,ceiling,config.SCAN_DAILY_BUDGET_USD),
  settle:(id,cost,status)=>settleScanCall(db,id,cost,status),
 },12000);
 const trade={market:idea.market,side:idea.side,leverage:idea.leverage,stopPx:idea.stopPx,liquidationPx:numbers.liquidationPx,liquidationPct:numbers.liquidationPct,stopWarning:numbers.stopWarning};
 const review=await call(skeptic,SKEPTIC+' '+publicCopy+' A newcomer plans this trade and wants a second opinion before placing it. PASS means you would take it as planned; KILL means you would pass on it. Judge the direction against the market facts, and the leverage and stop against normal price swings (the atr field is one hour of normal movement). If stopPx is null there is no stop; say so if it matters. Write each reason to the user in plain words. Never write any number in a reason: no prices, percentages, point moves, ATR multiples or leverage figures. The page shows the exact numbers, computed by code, right next to your words, so describe size in words instead, such as close to liquidation, a normal hourly swing, or near recent highs.',{trade,market},Decision);
 let {verdict,reasons}=Decision.parse(review.value);
 // Code computes every number on the page; drop AI reasons that state their own figures so they cannot contradict it.
 const given=reasons.length;
 reasons=reasons.filter(reason=>!numeric(reason,idea.market)).map(reason=>plain(reason,'The review needs clearer evidence.'));
 if(given&&!reasons.length)reasons=[verdict==='KILL'?'The Skeptic sees too much risk in this setup. Check the numbers below.':'The Skeptic found no clear flaw in this setup. Check the numbers below.'];
 const flaw=numbers.stopWarning&&blocking[numbers.stopWarning];
 if(flaw){verdict='KILL';reasons=[flaw,...reasons].slice(0,3);}
 if(!reasons.length){verdict='KILL';reasons=['The review did not give a clear reason to go ahead.'];}
 return {...idea,...numbers,verdict:verdict==='PASS'?'Would take it':'Would pass',reasons,checkedAt:market.timestamp};
}
