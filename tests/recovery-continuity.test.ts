import {it, expect} from 'vitest';
import {rejectedBracketExit,uninterruptedEntry} from '../packages/core/position-recovery.js';
it('proves partial fills from flat and rejects later independent positions of identical size',()=>{
 const first={coin:'BTC',oid:10,tid:1,side:'B',sz:'0.3',startPosition:'0',time:1234};
 const second={...first,tid:2,sz:'0.2',startPosition:'0.3'};
 expect(uninterruptedEntry([second,first],'BTC',10,true,0.5,0.5)).toBe(true);
 expect(uninterruptedEntry([first,second,{...first,tid:3,oid:11,side:'A',sz:'0.5',startPosition:'0.5'},{...first,tid:4,oid:12,sz:'0.5'}],'BTC',10,true,0.5,0.5)).toBe(false);
 expect(uninterruptedEntry([second],'BTC',10,true,0.2,0.5)).toBe(false);
 expect(uninterruptedEntry([],'BTC',10,true,0.5,0.5)).toBe(false);
});
it('recovers shorts and rejects missing, malformed, oversize and foreign fills',()=>{
 const f={coin:'ETH',oid:5,side:'A',sz:'1',startPosition:'0',time:1,tid:1};
 const recover=(changes:Partial<typeof f>)=>uninterruptedEntry([{...f,...changes}],'ETH',5,false,-1,1);
 expect(recover({})).toBe(true);
 for(const changes of [{side:'B'},{oid:9},{sz:'-1'},{sz:'0'},{startPosition:'NaN'},{sz:'NaN'},{coin:'BTC'},{startPosition:'0.5'}])expect(recover(changes)).toBe(false);
 expect(uninterruptedEntry([{...f,coin:'BTC'},f],'ETH',5,false,-1,1)).toBe(true);
 expect(uninterruptedEntry([f],'ETH',5,false,-2,2)).toBe(false);
 expect(uninterruptedEntry([f],'ETH',5,false,-1,.9)).toBe(false);
 expect(uninterruptedEntry([],'ETH',5,false,0,1)).toBe(false);
});
it('recognizes a reduced original position and refuses a reopen or increase',()=>{
 const first={coin:'BTC',oid:11,side:'B',sz:'2',startPosition:'0',time:10,tid:1};
 const cut={...first,oid:12,side:'A',sz:'0.5',startPosition:'2',time:11,tid:2};
 const prove=(fills:typeof first[],current:number,max=2)=>uninterruptedEntry(fills,'BTC',11,true,current,max,true);
 expect(prove([first,cut],1.5)).toBe(true);
 expect(prove([first,cut],1.5,1.5)).toBe(false);
 expect(prove([first,{...cut,sz:'2'},{...first,oid:13,time:12}],2)).toBe(false);
 expect(prove([first,{...cut,side:'B'}],2.5)).toBe(false);
 expect(prove([first,cut,{...first,sz:'0.5',startPosition:'1.5',time:12}],2)).toBe(false);
});
it('rejects unbounded quantities and distinguishes a surviving short from an unrelated rebuy',()=>{
 const short={coin:'ETH',oid:2,side:'A',sz:'3',startPosition:'0',time:1,tid:1};
 const reduction={...short,oid:3,side:'B',sz:'1',startPosition:'-3',time:2,tid:2};
 const f=[short,reduction];
 expect(uninterruptedEntry(f,'ETH',2,false,-2,3,true)).toBe(true);
 expect(uninterruptedEntry(f,'ETH',2,false,-2,3)).toBe(false);
 for(const maximum of [NaN,Infinity,-Infinity,-1,0])expect(uninterruptedEntry([short],'ETH',2,false,-3,maximum)).toBe(false);
 for(const current of [NaN,Infinity,-Infinity,0])expect(uninterruptedEntry([short],'ETH',2,false,current,3)).toBe(false);
 expect(uninterruptedEntry([short,{...reduction,sz:'3'}],'ETH',2,false,0,3,true)).toBe(false);
 expect(uninterruptedEntry([short,{...reduction,sz:'4'}],'ETH',2,false,1,3,true)).toBe(false);
});

it.each([['TP','tp','Take Profit Market',2],['SL','sl','Stop Market',3]] as const)('requires positive evidence for the attached %s of a wholly rejected IOC', (kind,tpsl,orderType,seq)=>{
 const base={crewId:'crew',account:'account',policyHash:'policy',cardHash:'card'};
 const order={market:'HYPE',grouping:'normalTpsl',s:'0.16',p:'62.552'};
 const parent={cloid:'parent',body:{...base,kind:'ENTRY',seq:1,order:{...order,b:true,r:false,t:{limit:{tif:'Ioc'}}}}};
 const child={cloid:'child',body:{...base,kind,seq,order:{...order,p:'60',b:false,r:true,t:{trigger:{tpsl,isMarket:true,triggerPx:'61'}}}}};
 const exit={coin:'HYPE',side:'A',limitPx:'60',isTrigger:true,reduceOnly:true,isPositionTpsl:false,triggerPx:'61',orderType,origSz:'0.16',cloid:'child'};
 const entry={coin:'HYPE',side:'B',tif:'Ioc',limitPx:'62.552',origSz:'0.16',sz:'0.16',isTrigger:false,reduceOnly:false,oid:123,cloid:'parent',children:[exit]};
 const check=(changes={},status='iocCancelRejected')=>rejectedBracketExit(parent as any,child as any,{status:'order',order:{status,order:{...entry,...changes},statusTimestamp:1234}} as any);
 expect(check()).toEqual({recovered:true,status:'neverActivated',childCloid:'child',parentCloid:'parent',parentOid:123,parentStatus:'iocCancelRejected',originalSize:'0.16',remainingSize:'0.16',statusTimestamp:1234});
 const receipt={status:'order',order:{status:'iocCancelRejected',order:entry,statusTimestamp:1234}};
 const altered=(p:unknown,c:unknown)=>rejectedBracketExit(p as any,c as any,receipt as any);
 for(const change of [{kind:'EXIT'},{seq:6},{crewId:'other'},{policyHash:'other'},{cardHash:'other'},{account:'other'}])
  expect(altered({...parent,body:{...parent.body,...change}},child)).toBeUndefined();
 for(const change of [{kind:'BRACKET'},{seq:5}])
  expect(altered(parent,{...child,body:{...child.body,...change}})).toBeUndefined();
 for(const change of [{market:'ETH'},{grouping:'na'},{r:true},{b:false},{p:'70'},{s:'0.17'},{t:{limit:{tif:'Gtc'}}},{t:{}}])
  expect(altered({...parent,body:{...parent.body,order:{...parent.body.order,...change}}},child)).toBeUndefined();
 for(const change of [{market:'ETH'},{grouping:'na'},{r:false},{b:true},{p:'70'},{s:'0.17'},{t:{}},
  {t:{trigger:{tpsl,isMarket:false,triggerPx:'61'}}},{t:{trigger:{tpsl:'wrong',isMarket:true,triggerPx:'61'}}}])
  expect(altered(parent,{...child,body:{...child.body,order:{...child.body.order,...change}}})).toBeUndefined();
 for(const change of [{coin:'ETH'},{side:'A'},{tif:'Alo'},{limitPx:'62.6'},{isTrigger:true},{reduceOnly:true},{sz:'0.15',origSz:'0.15'}])
  expect(check(change)).toBeUndefined();
 for(const change of [{coin:'ETH'},{side:'B'},{isTrigger:false},{reduceOnly:false},{isPositionTpsl:true},{orderType:'Limit'},{origSz:'0.15'},{limitPx:'60.2'}])
  expect(check({children:[{...exit,...change}]})).toBeUndefined();
 for(const status of ['open','filled','canceled','marginCanceled'])expect(check({},status)).toBeUndefined();
 for(const change of [{sz:'0.01'},{origSz:'0'},{cloid:'other'},{children:[]},{children:[exit,exit]},{children:[{...exit,cloid:'other'}]},{children:[{...exit,triggerPx:'62'}]}])expect(check(change)).toBeUndefined();
 expect(rejectedBracketExit(parent as any,child as any,{status:'unknownOid'})).toBeUndefined();
});
