import type {InfoClient} from '@nktkas/hyperliquid';
import type {SignedSlip} from './proof.js';

/** Verify the venue fill sequence from flat to the observed signed quantity.
 * An already managed position may shrink without crossing or touching zero.
 * A reopened position or independent increase requires owner review. */
export function uninterruptedEntry(fills:readonly {coin:string;oid:number;side:string;sz:string;startPosition:string;time:number;tid:number}[],
  market:string, oid:number, buy:boolean, current:number, maximum:number, allowReductions=false) {
  const history=fills.filter(f=>f.coin===market).sort((a,b)=>a.time-b.time||a.tid-b.tid);
  let position=0;
  const tolerance=Math.max(1e-12,Math.abs(current)*1e-10);
  if(!Number.isFinite(current)||!Number.isFinite(maximum)||maximum<=0||current===0)return false;
  let reducing=false;
  for(const fill of history){
    const size=Number(fill.sz),start=Number(fill.startPosition);
    if(!Number.isFinite(size)||size<=0||!Number.isFinite(start)||Math.abs(start-position)>tolerance)return false;
    if(fill.oid===oid){
      if(reducing||fill.side!==(buy?'B':'A'))return false;
      position+=buy?size:-size;
      if(Math.abs(position)>maximum+tolerance)return false;
    }else{
      if(!allowReductions||fill.side!==(buy?'A':'B')||size>=Math.abs(position)-tolerance)return false;
      position+=buy?-size:size;
      reducing=true;
    }
  }
  return history.length>0&&Math.abs(position-current)<=tolerance;
}

/** A rejected, wholly unfilled IOC cannot arm its attached exits. Require the venue to name this exact child. */
export function rejectedBracketExit(parent:SignedSlip,child:SignedSlip,receipt:Awaited<ReturnType<InfoClient['orderStatus']>>){
  if(receipt.status!=='order'||receipt.order.status!=='iocCancelRejected')return;
  const order=receipt.order.order,p=parent.body,c=child.body;
  const kind=c.kind==='TP'?'tp':c.kind==='SL'?'sl':null;
  if(!kind||p.kind!=='ENTRY'||p.order.grouping!=='normalTpsl'||c.order.grouping!=='normalTpsl'||
    p.crewId!==c.crewId||p.account!==c.account||p.cardHash!==c.cardHash||p.policyHash!==c.policyHash||
    c.seq!==p.seq+(kind==='tp'?1:2)||c.order.r!==true||p.order.r!==false||c.order.b===p.order.b)return;
  const limit=p.order.t as {limit?:{tif?:string}}|undefined;
  const trigger=(c.order.t as {trigger?:{tpsl?:string;triggerPx?:string;isMarket?:boolean}}|undefined)?.trigger;
  if(!trigger?.isMarket||trigger.tpsl!==kind||limit?.limit?.tif!=='Ioc'||order.tif!=='Ioc'||order.cloid!==parent.cloid||
    order.coin!==p.order.market||order.side!==(p.order.b?'B':'A')||order.reduceOnly||order.isTrigger||
    Number(order.limitPx)!==Number(p.order.p)||!(Number(order.origSz)>0)||Number(order.origSz)!==Number(p.order.s)||
    Number(order.sz)!==Number(order.origSz))return;
  const attached=order.children.filter(o=>o.cloid===child.cloid);
  if(attached.length!==1)return;
  const exit=attached[0];
  if(exit.coin!==order.coin||exit.coin!==c.order.market||exit.side!==(c.order.b?'B':'A')||
    !exit.isTrigger||!exit.reduceOnly||exit.isPositionTpsl||exit.orderType!==(kind==='tp'?'Take Profit Market':'Stop Market')||
    Number(exit.origSz)!==Number(c.order.s)||Number(exit.origSz)!==Number(order.origSz)||
    Number(exit.limitPx)!==Number(c.order.p)||Number(exit.triggerPx)!==Number(trigger.triggerPx))return;
  return {recovered:true,status:'neverActivated',parentOid:order.oid,parentCloid:parent.cloid,parentStatus:receipt.order.status,
    childCloid:child.cloid,originalSize:order.origSz,remainingSize:order.sz,statusTimestamp:receipt.order.statusTimestamp};
}
