import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Hex} from 'viem';
import {z} from 'zod';
import {accountState,info,snapshot} from '../../packages/core/venue.js';
import {existingExits} from '../../packages/core/auto-exits.js';
import {planRescue,type RescuePlan,type RescuePosition} from '../../packages/core/rescue.js';
const coin=z.string().regex(/^[A-Za-z0-9]{1,15}$/);
const query=z.strictObject({coins:z.string().max(400).default('all').refine(s=>s==='all'||s.split(',').length<=30&&s.split(',').every(c=>coin.safeParse(c).success),'Choose all or a comma-separated list of coins')});
/** Read only the authenticated owner's account; never accept an account override. */
export async function loadRescuePlan(owner:Hex,coins:string):Promise<RescuePlan>{
 const [state,orders]=await Promise.all([accountState(owner),info.frontendOpenOrders({user:owner})]);
 const selected=coins==='all'?null:new Set(coins.toUpperCase().split(','));
 const withdrawable=Number(state.withdrawable),positions=state.assetPositions.map(p=>p.position).filter(p=>Number(p.szi)!==0&&(!selected||selected.has(p.coin.toUpperCase())));
 const rows:RescuePosition[]=[];
 for(let i=0;i<positions.length;i+=3)rows.push(...await Promise.all(positions.slice(i,i+3).map(async p=>{
  const account={withdrawable,hasStop:existingExits(p,orders).sl.length>0};
  try{return planRescue(p,await snapshot(p.coin),account);}catch{return planRescue(p,undefined,account);}
 })));
 rows.sort((a,b)=>(a.distancePct??Infinity)-(b.distancePct??Infinity));
 return {owner,checkedAt:Date.now(),withdrawable:Number.isFinite(withdrawable)?withdrawable:0,positions:rows};
}
export function registerRescue(app:FastifyInstance,owner:(req:FastifyRequest)=>Promise<Hex>){
 // Keep the global 120/minute limiter as well as the tighter per-owner read budget.
 app.get('/api/rescue/plan',async req=>{
  const who=await owner(req),{coins}=query.parse(req.query);
  planLimit(who);
  try{return await loadRescuePlan(who,coins);}catch{throw Object.assign(Error('Hyperliquid positions could not be loaded. Try again.'),{statusCode:502});}
 });
}
const reads=new Map<string,{at:number;count:number}>();
function planLimit(owner:string){
 const now=Date.now();let bucket=reads.get(owner);
 if(!bucket||now-bucket.at>=60000){bucket={at:now,count:0};reads.set(owner,bucket);}
 if(++bucket.count>20)throw Object.assign(Error('Please wait a minute before refreshing positions.'),{statusCode:429});
 if(reads.size>5000)for(const [key,value] of reads)if(now-value.at>=60000)reads.delete(key);
}
