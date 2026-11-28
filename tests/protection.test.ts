import {describe,it,expect} from 'vitest';
import {classifyProtection,PROTECTION_TIME_ALLOWANCE_MS,type ProtectionOrder} from '../packages/core/protection.js';
import {ZERO,type PositionState} from '../packages/core/domain.js';

const position:PositionState={market:'BTC',side:'long',entry:100,size:2,stop:90,tp:120,extreme:100,openedAt:10000,horizonH:4,entryDigest:ZERO,lastModify:0,fundingStart:0,fundingPaid:0,risk:20};
const market={market:'BTC',mark:100,szDecimals:5};
const stop=(overrides:Partial<ProtectionOrder>={}):ProtectionOrder=>({oid:1,coin:'BTC',side:'A',sz:'2',triggerPx:'90',timestamp:10000,reduceOnly:true,isTrigger:true,isPositionTpsl:false,orderType:'Stop Market',...overrides});
const tp=(overrides:Partial<ProtectionOrder>={})=>stop({oid:2,triggerPx:'120',orderType:'Take Profit Market',...overrides});

describe('resting bracket classification',()=>{
  it('returns the original valid orders and ignores other markets and unrelated orders',()=>{
    const sl=stop(),take=tp();
    const result=classifyProtection(position,market,[stop({coin:'ETH'}),stop({orderType:'Limit'}),sl,take]);
    expect(result).toEqual({sl,tp:take,badOrders:[],passed:{sl:false,tp:false}});
    expect(result.sl).toBe(sl);
  });
  it('requires buy orders to close a short, for both levels',()=>{
    const p={...position,side:'short' as const,stop:110,tp:80},sl=stop({side:'B',triggerPx:'110'}),take=tp({side:'B',triggerPx:'80'});
    expect(classifyProtection(p,market,[sl,take])).toMatchObject({sl,tp:take,badOrders:[],passed:{sl:false,tp:false}});
    expect(classifyProtection(p,market,[{...sl,side:'A'},{...take,side:'A'}]).badOrders.map(o=>o.reasons)).toEqual([['wrong side'],['wrong side']]);
  });
  it.each([
    ['wrong side',{side:'B'}],
    ['undersized',{sz:'1.99999'}],
    ['undersized',{sz:'0'}],
    ['undersized',{sz:'1',isPositionTpsl:true}],
    ['undersized',{sz:'NaN'}],
    ['undersized',{sz:'Infinity'}],
    ['undersized',{sz:'',isPositionTpsl:true}],
    ['wrong price',{triggerPx:'91'}],
    ['wrong price',{triggerPx:'0'}],
    ['wrong price',{triggerPx:'NaN'}],
    ['wrong price',{triggerPx:'Infinity'}],
    ['wrong price',{triggerPx:'0.0000001'}],
    ['stale',{timestamp:10000-PROTECTION_TIME_ALLOWANCE_MS-1}],
    ['stale',{timestamp:NaN}],
    ['not reduce-only',{reduceOnly:false}],
    ['not trigger',{isTrigger:false}],
  ] as const)('rejects a stop with %s (%j)',(reason,change)=>{
    const order=stop(change),result=classifyProtection(position,market,[order,tp()]);
    expect(result.sl).toBeUndefined();expect(result.tp).toBeDefined();
    expect(result.badOrders).toEqual([{order,kind:'sl',reasons:[reason]}]);
  });
  it('reports every fault on the same order',()=>{
    const result=classifyProtection(position,market,[stop({side:'B',sz:'1',triggerPx:'110',timestamp:0,reduceOnly:false,isTrigger:false})]);
    expect(result.badOrders[0].reasons).toEqual(['not reduce-only','not trigger','wrong side','undersized','wrong price','stale','crossed']);
    expect(result.passed).toEqual({sl:false,tp:false});
  });
  it('checks the take-profit level independently',()=>{
    const result=classifyProtection(position,market,[stop(),tp({triggerPx:'125'})]);
    expect(result.sl).toBeDefined();expect(result.tp).toBeUndefined();
    expect(result.badOrders[0]).toMatchObject({kind:'tp',reasons:['wrong price']});
  });
  it('uses remaining order size after a partial fill, not original size or a sum of partial orders',()=>{
    const result=classifyProtection(position,market,[{...stop({sz:'1'}),origSz:'2'},stop({oid:3,sz:'1'})]);
    expect(result.sl).toBeUndefined();expect(result.badOrders.map(o=>o.reasons)).toEqual([['undersized'],['undersized']]);
  });
  it('accepts larger reduce-only orders after a position reduction and explicit whole-position orders',()=>{
    const sl=stop({sz:'3'}),take=tp({sz:'0.0',isPositionTpsl:true});
    expect(classifyProtection(position,market,[sl,take])).toMatchObject({sl,tp:take,badOrders:[]});
    expect(classifyProtection(position,market,[stop({sz:'0',isPositionTpsl:true})]).sl).toBeDefined();
  });
  it('allows only the small entry acknowledgement interval before openedAt',()=>{
    const sl=stop({timestamp:position.openedAt-PROTECTION_TIME_ALLOWANCE_MS});
    expect(classifyProtection(position,market,[sl]).sl).toBe(sl);
    expect(classifyProtection(position,market,[stop({timestamp:position.openedAt+1000})]).sl).toBeDefined();
  });
  it.each([
    [90.149,5,'90.1','90.2'],
    [0.123456,0,'0.12345','0.12346'],
    [0.123456,4,'0.12','0.13'],
    [59400.4,5,'59400','59401'],
    [123456,0,'123456','123457'],
  ])('matches the signer rounding for %s with %s size decimals',(level,szDecimals,rounded,neighbor)=>{
    const p={...position,stop:level,tp:level*2},m={...market,mark:level*1.5,szDecimals};
    expect(classifyProtection(p,m,[stop({triggerPx:rounded})]).sl).toBeDefined();
    expect(classifyProtection(p,m,[stop({triggerPx:String(level)})]).sl).toBeDefined();
    expect(classifyProtection(p,m,[stop({triggerPx:neighbor})]).badOrders[0].reasons).toContain('wrong price');
  });
  it.each([
    ['long','sl',90],['long','sl',89],['long','tp',120],['long','tp',121],
    ['short','sl',110],['short','sl',111],['short','tp',80],['short','tp',79],
  ] as const)('detects a passed %s %s at mark %s, even without orders',(side,kind,mark)=>{
    const p=side==='long'?position:{...position,side,stop:110,tp:80};
    const orders=[stop({side:side==='long'?'A':'B',triggerPx:String(p.stop)}),tp({side:side==='long'?'A':'B',triggerPx:String(p.tp)})];
    const result=classifyProtection(p,{...market,mark},orders);
    expect(result.passed).toEqual({sl:kind==='sl',tp:kind==='tp'});
    expect(result[kind]).toBeUndefined();expect(result.badOrders[0].reasons).toEqual(['crossed']);
    expect(classifyProtection(p,{...market,mark},[]).passed).toEqual(result.passed);
  });
  it('detects a crossing at the rounded submission level',()=>{
    expect(classifyProtection({...position,tp:120.19},{...market,mark:120.1},[]).passed.tp).toBe(true);
  });
  it.each([NaN,Infinity,0,-1])('rejects invalid market or position inputs (%s)',value=>{
    expect(()=>classifyProtection(position,{...market,mark:value},[])).toThrow('Invalid bracket inputs');
    expect(()=>classifyProtection({...position,size:value},market,[])).toThrow('Invalid bracket inputs');
  });
});
