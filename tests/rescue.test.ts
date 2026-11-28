import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {Database} from '../packages/core/db.js';
import {createServer} from '../apps/api/server.js';
import {accountState,info,snapshot} from '../packages/core/venue.js';
import {maintenanceRate,nearLiquidation,planRescue,rescueTarget,roomAfterCut,roomAfterMargin,sizeCut,RESCUE_NOTES,RESCUE_SLIPPAGE,RESCUE_TAKER_FEE,type RescuePositionInput} from '../packages/core/rescue.js';
import {market,wallet} from './fixtures.js';
import {canonicalView,destinationGroup,rescueSelection} from '../apps/web/src/dashboard/navigation.js';
vi.mock('../packages/core/venue.js',async original=>({...await original<typeof import('../packages/core/venue.js')>(),accountState:vi.fn(),snapshot:vi.fn(),info:{frontendOpenOrders:vi.fn()}}));
const cross=(o:Partial<RescuePositionInput>={}):RescuePositionInput=>({coin:'BTC',szi:'10',entryPx:'110',liquidationPx:'96',leverage:{type:'cross',value:10},maxLeverage:10,...o});
const isolated=(o:Partial<RescuePositionInput>={})=>cross({leverage:{type:'isolated',value:10},...o});
const snap=(o:Partial<typeof market>={})=>({...market,mark:100,atr:1,szDecimals:2,asset:0,timestamp:Date.now(),...o});
const account={withdrawable:1000,hasStop:false};
/** The venue formula with the lower-bound maintenance rate, no conservative divisors. */
function exactCutRoom(side:'long'|'short',size:number,mark:number,liq:number,maxLev:number,newSize:number){
 const s=side==='long'?1:-1,l=maintenanceRate(maxLev),available=s*(mark-liq)*size*(1-l*s),closed=size-newSize;
 return (available+l*closed*mark-closed*mark*(RESCUE_SLIPPAGE+RESCUE_TAKER_FEE))/(newSize*(1-l*s));
}
describe('rescue math',()=>{
 it('cuts a cross long to the larger of 15% or three hourly moves, in whole size steps',()=>{
  const p=planRescue(cross(),snap(),account);
  expect(p).toMatchObject({status:'rescue',recommended:'cut',marginMode:'cross',addMargin:null,error:null,note:RESCUE_NOTES.cross});
  expect(p.distancePct).toBeCloseTo(4);expect(p.targetPct).toBeCloseTo(15);
  expect(p.cut).toMatchObject({closeSize:6.25,newSize:3.75,closesAll:false,reachesTarget:true});
  expect(p.cut!.distancePct!).toBeGreaterThanOrEqual(15);expect(p.cut!.liquidation!).toBeLessThan(85.01);expect(p.cut!.notional).toBeCloseTo(625);
  // One fewer size step would fall short: the cut is the smallest that reaches the aim.
  expect(roomAfterCut({side:'long',size:10,mark:100,liquidation:96,maxLeverage:10},3.76)).toBeLessThan(15);
 });
 it('mirrors the cut for a cross short, with liquidation above the price',()=>{
  const p=planRescue(cross({szi:'-10',liquidationPx:'104'}),snap(),account);
  expect(p).toMatchObject({side:'short',status:'rescue',recommended:'cut'});expect(p.cut).toMatchObject({closeSize:6.25,newSize:3.75,reachesTarget:true});
  expect(p.cut!.liquidation!).toBeGreaterThan(114.99);expect(p.cut!.distancePct!).toBeGreaterThanOrEqual(15);
 });
 it('uses three hourly ATRs when that is wider than 15%',()=>{
  expect(rescueTarget(100,10)).toBe(30);expect(rescueTarget(100,1)).toBe(15);
  const p=planRescue(cross(),snap({atr:10}),account);expect(p.targetPct).toBeCloseTo(30);expect(p.cut!.closeSize).toBeGreaterThan(6.25);expect(p.cut!.distancePct!).toBeGreaterThanOrEqual(30);
 });
 it('does nothing for positions already past the target or without a liquidation price',()=>{
  for(const p of [planRescue(cross({liquidationPx:'80'}),snap(),account),planRescue(isolated({szi:'-10',liquidationPx:'120'}),snap(),account)])expect(p).toMatchObject({status:'safe',cut:null,addMargin:null,recommended:null,error:null});
  expect(planRescue(cross({liquidationPx:null}),snap(),account)).toMatchObject({status:'safe',note:RESCUE_NOTES.noLiquidation,cut:null});
  expect(planRescue(cross({liquidationPx:'0'}),snap(),account).status).toBe('safe');
 });
 it('adds isolated margin for long and short, capped at free USDC and rounded to cents',()=>{
  for(const p of [planRescue(isolated(),snap(),account),planRescue(isolated({szi:'-10',liquidationPx:'104'}),snap(),account)]){
   expect(p).toMatchObject({status:'rescue',recommended:'margin',cut:null,marginMode:'isolated',note:RESCUE_NOTES.isolated});
   expect(p.addMargin).toMatchObject({amount:115.5,needed:115.5,reachesTarget:true});expect(p.addMargin!.distancePct).toBeGreaterThanOrEqual(15-1e-9);
  }
  const partial=planRescue(isolated(),snap(),{...account,withdrawable:50.456});
  expect(partial.addMargin).toMatchObject({amount:50.45,reachesTarget:false});expect(partial.note).toBe(RESCUE_NOTES.partial);expect(partial.addMargin!.distancePct).toBeLessThan(15);expect(partial.addMargin!.distancePct).toBeGreaterThan(4);
  for(const withdrawable of [0,.004,-5,NaN]){const p=planRescue(isolated(),snap(),{...account,withdrawable});expect(p).toMatchObject({status:'rescue',addMargin:null,recommended:null,note:RESCUE_NOTES.noFunds});}
 });
 it('keeps both estimates on the cautious side of the venue formula',()=>{
  for(const side of ['long','short'] as const)for(const maxLev of [3,10,40])for(const newSize of [1,3.75,9]){
   const liq=side==='long'?96:104,edge={side,size:10,mark:100,liquidation:liq,maxLeverage:maxLev};
   expect(roomAfterCut(edge,newSize)).toBeLessThanOrEqual(exactCutRoom(side,10,100,liq,maxLev,newSize)+1e-9);
   const l=maintenanceRate(maxLev),s=side==='long'?1:-1;
   expect(roomAfterMargin(edge,50)).toBeLessThanOrEqual(4+50/(10*(1-l*s))+1e-9);
  }
  expect(maintenanceRate(40)).toBe(.0125);expect(maintenanceRate(3)).toBeCloseTo(1/6);
 });
 it('rejects tiny positions below the minimum order and lifts small cuts up to it',()=>{
  const tiny=planRescue(cross({szi:'0.05'}),snap(),account);expect(tiny.status).toBe('unavailable');expect(tiny.error).toContain('$10 minimum');expect(tiny.cut).toBeNull();expect(tiny.distancePct).toBeCloseTo(4);
  const small=planRescue(cross({szi:'1',liquidationPx:'86'}),snap(),account);expect(small.cut!.closeSize).toBe(.1);expect(small.cut!.notional).toBeCloseTo(10);expect(small.cut!.reachesTarget).toBe(true);
 });
 it('rounds to size decimals and never closes more than the position or flips it',()=>{
  expect(planRescue(cross(),snap({szDecimals:0}),account).cut).toMatchObject({closeSize:7,newSize:3});
  const all=planRescue(cross({liquidationPx:'99.5'}),snap(),account).cut!;expect(all).toBeTruthy();
  const edge=planRescue(cross({liquidationPx:'99.5',maxLeverage:50}),snap(),account).cut!;expect(edge).toMatchObject({closeSize:10,newSize:0,closesAll:true,liquidation:null,distancePct:null,reachesTarget:true});
  let seed=7;const random=()=>(seed=seed*16807%2147483647)/2147483647;
  for(let i=0;i<500;i++){
   const d=Math.floor(random()*6),size=Math.max(1,Math.round(random()*5000))/10**Math.min(d,3),mark=1+random()*5000,room=mark*(.001+random()*.149),short=random()<.5,maxLev=[3,5,10,20,40,50][Math.floor(random()*6)];
   const p=planRescue(cross({szi:String(short?-size:size),liquidationPx:String(short?mark+room:mark-room),maxLeverage:maxLev}),snap({mark,atr:mark*random()*.08,szDecimals:d}),account);
   if(p.error){expect(p.error).toContain('$10 minimum');expect(size*mark).toBeLessThan(10);continue;}
   if(p.status==='safe')continue;
   const cut=p.cut!,scale=10**d;
   expect(cut.closeSize).toBeGreaterThan(0);expect(cut.closeSize).toBeLessThanOrEqual(size);expect(cut.newSize).toBeGreaterThanOrEqual(0);
   expect(Math.abs(cut.closeSize*scale-Math.round(cut.closeSize*scale))).toBeLessThan(1e-6);expect(cut.newSize+cut.closeSize).toBeCloseTo(size,9);
   expect(cut.reachesTarget).toBe(true);if(!cut.closesAll)expect(cut.distancePct!).toBeGreaterThanOrEqual(p.targetPct!*(1-1e-9));
   if(cut.liquidation!==null)expect(short?cut.liquidation>mark:cut.liquidation<mark).toBe(true);
  }
 });
 it('fails closed on missing, stale or inconsistent inputs',()=>{
  for(const m of [undefined,snap({atr:0}),snap({mark:NaN}),snap({timestamp:Date.now()-11000}),snap({szDecimals:9}),snap({asset:-1})])expect(planRescue(cross(),m,account)).toMatchObject({status:'unavailable',cut:null,recommended:null});
  for(const p of [cross({maxLeverage:0}),cross({liquidationPx:'101'}),cross({szi:'-10',liquidationPx:'99'}),cross({liquidationPx:'NaN'}),cross({leverage:{type:'portfolio' as any,value:1}})])expect(planRescue(p,snap(),account)).toMatchObject({status:'unavailable',cut:null,addMargin:null});
  expect(planRescue(cross({liquidationPx:'101'}),snap(),account).error).toContain('liquidation price');
 });
 it('flags the same positions the wallet check marks as at risk or close',()=>{expect(nearLiquidation(4)).toBe(true);expect(nearLiquidation(25)).toBe(true);expect(nearLiquidation(25.1)).toBe(false);expect(nearLiquidation(null)).toBe(false);});
});
describe('owner rescue route',()=>{
 let db:Database,app:Awaited<ReturnType<typeof createServer>>;
 const owner=wallet.address.toLowerCase(),session='rescue-test-session',headers={cookie:`hh_session=${session}`,origin:'http://localhost:5188'};
 beforeAll(async()=>{
  db=await new Database('memory').init();app=await createServer(db);
  await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update(session).digest('hex'),owner,Date.now()+60000]);
 });
 afterAll(async()=>{await app.close();await db.close();});
 beforeEach(()=>{
  vi.mocked(accountState).mockReset().mockResolvedValue({assetPositions:[{position:cross()},{position:isolated({coin:'ETH',liquidationPx:'50'})},{position:cross({coin:'SOL',szi:'0'})}],withdrawable:'25'} as any);
  vi.mocked(snapshot).mockReset().mockImplementation(async coin=>({...snap(),market:coin}));
  vi.mocked(info.frontendOpenOrders).mockReset().mockResolvedValue([{coin:'BTC',oid:1,side:'A',reduceOnly:true,isTrigger:true,orderType:'Stop Market',triggerPx:'97',sz:'10',isPositionTpsl:false}] as any);
 });
 it('requires owner authentication before any venue request',async()=>{
  expect((await app.inject({url:'/api/rescue/plan'})).statusCode).toBe(401);expect(accountState).not.toHaveBeenCalled();
 });
 it('plans only the signed-in wallet, closest to liquidation first',async()=>{
  const r=await app.inject({url:'/api/rescue/plan',headers});expect(r.statusCode).toBe(200);
  const body=r.json();expect(body.owner).toBe(owner);expect(body.withdrawable).toBe(25);expect(body.positions.map((p:any)=>p.coin)).toEqual(['BTC','ETH']);
  expect(body.positions[0]).toMatchObject({status:'rescue',hasStop:true,recommended:'cut'});expect(body.positions[1]).toMatchObject({status:'safe',hasStop:false});
  expect(accountState).toHaveBeenCalledWith(owner);expect(info.frontendOpenOrders).toHaveBeenCalledWith({user:owner});
  expect((await app.inject({url:'/api/rescue/plan?coins=eth',headers})).json().positions.map((p:any)=>p.coin)).toEqual(['ETH']);
 });
 it('rejects account overrides and malformed filters',async()=>{
  for(const path of ['?owner=0x123','?user=0x123','?coins=BTC,,ETH','?coins=<script>'])expect((await app.inject({url:'/api/rescue/plan'+path,headers})).statusCode).toBe(400);
  expect(accountState).not.toHaveBeenCalled();
 });
 it('shows a per-position error when price history fails, and a 502 when the account cannot load',async()=>{
  vi.mocked(snapshot).mockRejectedValue(Error('offline'));const r=await app.inject({url:'/api/rescue/plan',headers});expect(r.json().positions[0]).toMatchObject({status:'unavailable',cut:null});
  vi.mocked(accountState).mockRejectedValue(Error('offline'));expect((await app.inject({url:'/api/rescue/plan',headers})).statusCode).toBe(502);
 });
 it('bounds private plan refreshes per owner',async()=>{
  const codes=[];for(let i=0;i<21;i++)codes.push((await app.inject({url:'/api/rescue/plan',headers})).statusCode);expect(codes).toContain(429);
 });
});
it('opens Rescue from ?rescue= links inside the auto exits area',()=>{
 expect(rescueSelection('?rescue=btc')).toBe('BTC');expect(rescueSelection('?rescue=all')).toBe('all');expect(rescueSelection('?rescue=%3Cscript%3E')).toBe('all');expect(rescueSelection('?exits=BTC')).toBeNull();
 expect(canonicalView('rescue')).toBe('rescue');expect(destinationGroup('rescue')).toBe('exits');
});
