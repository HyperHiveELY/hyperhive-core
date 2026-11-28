import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,randomBytes} from 'node:crypto';
import {Database} from '../packages/core/db.js';
import {config} from '../packages/core/config.js';
import {createServer} from '../apps/api/server.js';
import {info} from '../packages/core/venue.js';
import {checkWatch} from '../apps/worker/watch.js';
import {WATCH_DEFAULTS,WATCH_LIFETIME,WatchSettings,watchOrder,watchDistance,watchCoin,watchAsset,type WatchPosition} from '../packages/core/watch.js';
import {watchRow,watchStatus,claimWatchAttempt} from '../packages/core/watch-store.js';
import {createWatchKey,openWatchClient} from '../packages/core/watch-keys.js';
import {loadWatchDex,verifyWatchApproval,watchDexes} from '../packages/core/watch-venue.js';
import {dashboard} from '../apps/api/dashboard.js';
import {wallet} from './fixtures.js';
import {canonicalView,destinationGroup} from '../apps/web/src/dashboard/navigation.js';

const owner=wallet.address.toLowerCase() as `0x${string}`,other='0x0000000000000000000000000000000000000001',settings={...WATCH_DEFAULTS,enabled:true};
const position=(overrides:Partial<WatchPosition>={}):WatchPosition=>({coin:'HYPE',dex:'',asset:0,szi:'10',liquidationPx:'90',mark:100,szDecimals:2,timestamp:Date.now(),...overrides});
afterEach(()=>vi.restoreAllMocks());
describe('Watch planning',()=>{
 it('reuses liquidation distance for both sides and sends a rounded closing IOC',()=>{
  expect(watchDistance(position())).toBe(10);
  expect(watchDistance(position({szi:'-10',liquidationPx:'110'}))).toBe(10);
  expect(watchOrder(position(),settings,null)).toEqual({a:0,b:false,p:'98',s:'2.5',r:true,t:{limit:{tif:'Ioc'}}});
  expect(watchOrder(position({szi:'-10'}),{...settings,step:100},null)).toMatchObject({b:true,s:'10',r:true,p:'102'});
  expect(watchOrder(position(),{...settings,line:10},null)).toBeNull();
 });
 it('refuses stale, future, missing-price, disabled, excluded and tiny positions',()=>{
  for(const p of [position({timestamp:Date.now()-30001}),position({timestamp:Date.now()+2000}),position({liquidationPx:null}),position({mark:NaN}),position({szi:'.001'}),position({asset:NaN})])expect(watchOrder(p,settings,null)).toBeNull();
  expect(watchOrder(position(),WATCH_DEFAULTS,null)).toBeNull();
  expect(watchOrder(position(),{...settings,markets:['demo:HYPE']},null)).toBeNull();
 });
 it('waits sixty seconds after any attempt',()=>{
  const now=Date.now(),p=position();expect(watchOrder(p,settings,now-59999,now)).toBeNull();expect(watchOrder(p,settings,now-60000,now)).not.toBeNull();
 });
 it('keeps dex names distinct and uses the exchange asset offset',()=>{
  expect(watchCoin('demo','COIN')).toBe('demo:COIN');expect(watchCoin('demo','demo:COIN')).toBe('demo:COIN');expect(watchAsset(1,3)).toBe(110003);expect(watchAsset(0,3)).toBe(3);
  expect(()=>watchCoin('demo','other:COIN')).toThrow();expect(()=>watchAsset(1,-1)).toThrow();
 });
 it('validates settings strictly with safe defaults',()=>{
  expect(WatchSettings.parse({enabled:false})).toEqual(WATCH_DEFAULTS);
  for(const value of [{enabled:true,line:20},{enabled:true,step:75},{enabled:true,markets:[]},{enabled:true,markets:['HYPE','HYPE']},{enabled:true,markets:['bad:name:coin']},{enabled:true,owner:other},{enabled:'true'}])expect(WatchSettings.safeParse(value).success).toBe(false);
  expect(WatchSettings.parse({enabled:true,markets:['HYPE','demo:COIN']})).toMatchObject({line:15,step:25});
 });
 it('opens the workspace destination beside exits',()=>{expect(canonicalView('watch')).toBe('watch');expect(destinationGroup('watch')).toBe('exits');});
});

describe('Watch venue reads',()=>{
 it('queries dex-aware positions and prices without stripping the coin prefix',async()=>{
  const state=vi.spyOn(info,'clearinghouseState').mockResolvedValue({time:Date.now(),assetPositions:[{position:{coin:'demo:COIN',szi:'3',liquidationPx:'95'}}]} as any);
  const meta=vi.spyOn(info,'metaAndAssetCtxs').mockResolvedValue([{universe:[{name:'demo:COIN',szDecimals:3}]},[{markPx:'100'}]] as any);
  expect(await loadWatchDex(owner,'demo',1)).toEqual([expect.objectContaining({coin:'demo:COIN',asset:110000,dex:'demo',szDecimals:3})]);
  expect(state).toHaveBeenCalledWith({user:owner,dex:'demo'});expect(meta).toHaveBeenCalledWith({dex:'demo'});
  state.mockResolvedValue({time:Date.now()-30001,assetPositions:[]} as any);await expect(loadWatchDex(owner,'demo',1)).rejects.toThrow('out-of-date');
 });
 it('discovers every dex including main',async()=>{
  vi.spyOn(info,'perpDexs').mockResolvedValue([null,{name:'demo'},{name:'sample'}] as any);
  expect(await watchDexes()).toEqual([{dex:'',index:0},{dex:'demo',index:1},{dex:'sample',index:2}]);
 });
 it('requires the dedicated approval with a finite expiry no later than 180 days',async()=>{
  const expiry=Date.now()+100000,agents=vi.spyOn(info,'extraAgents');
  for(const a of [null,{address:other,name:'HyperHive watch',validUntil:null},{address:other,name:'HyperHive watch',validUntil:Date.now()-1},{address:other,name:'HyperHive watch',validUntil:expiry+1},{address:other,name:'different',validUntil:expiry}]){
   agents.mockResolvedValue(a?[{...a,address:other}]:[]);await expect(verifyWatchApproval(owner,other,expiry)).rejects.toThrow();
  }
  agents.mockResolvedValue([{address:other,name:'HyperHive watch',validUntil:expiry}]);await expect(verifyWatchApproval(owner,other,expiry)).resolves.toBe(expiry);
  await expect(verifyWatchApproval(owner,other,Date.now()+WATCH_LIFETIME+10000)).rejects.toThrow();
 });
});

describe('Watch persistence and execution',()=>{
 let db:Database;const previousLive=config.LIVE_TRADING_ENABLED;
 beforeAll(async()=>{db=await new Database('memory').init();});
 afterAll(async()=>{config.LIVE_TRADING_ENABLED=previousLive;await db.close();});
 beforeEach(async()=>{
  config.LIVE_TRADING_ENABLED='true';await db.query('DELETE FROM watch_attempts');await db.query('DELETE FROM liquidation_watch');await db.query('DELETE FROM events');
  await db.query('INSERT INTO liquidation_watch(owner,enabled,agent,expires_at,sealed_key) VALUES($1,true,$2,$3,$4)',[owner,other,Date.now()+86400000,'sample-ciphertext']);
 });
 function deps(){
  const order=vi.fn().mockResolvedValue({status:'ok',response:{type:'order',data:{statuses:[{filled:{totalSz:'2.5',avgPx:'100',oid:7}}]}}});
  return {order,dexes:vi.fn(async()=>[{dex:'',index:0},{dex:'demo',index:1}]),load:vi.fn(async(_owner:string,dex:string)=>[position({coin:dex?'demo:COIN':'HYPE',dex,asset:dex?110000:0})]),verify:vi.fn(async()=>Date.now()+86400000),mode:vi.fn(async()=> 'portfolioMargin' as const),client:vi.fn(async()=>({order,cancel:vi.fn()}))};
 }
 it('cuts main and HIP-3 positions, rechecks, writes events and respects persisted cooldowns',async()=>{
  const d=deps();await checkWatch(db,owner,d);await checkWatch(db,owner,d);
  expect(d.order).toHaveBeenCalledTimes(2);expect(d.order.mock.calls[1][0].orders[0]).toMatchObject({a:110000,r:true});
  expect(d.load.mock.calls.filter(c=>c[1]==='demo').length).toBeGreaterThan(2);
  const status=await watchStatus(db,owner);expect(status).toMatchObject({positionsWatched:2,actionsTaken:2,accountMode:'portfolioMargin'});
  expect(status.history.filter(e=>e.kind==='watch_cut')).toHaveLength(2);expect(JSON.stringify(status)).not.toContain('sample-ciphertext');
  expect((await dashboard(db,owner)).activity.filter(e=>e.title==='Liquidation Watch')).toHaveLength(4);
  expect((await dashboard(db,other)).activity).toHaveLength(0);
 });
 it('persists cooldown after uncertain responses and claims atomically',async()=>{
  const d=deps();d.order.mockRejectedValue(Error('network'));await checkWatch(db,owner,d);await checkWatch(db,owner,d);expect(d.order).toHaveBeenCalledTimes(2);
  const status=await watchStatus(db,owner);expect(status.actionsTaken).toBe(0);expect(status.history.some(e=>e.kind==='watch_uncertain')).toBe(true);
  expect(await claimWatchAttempt(db,owner,'HYPE','sample',Date.now())).toBe(false);
  expect(await claimWatchAttempt(db,owner,'HYPE','sample',Date.now()+60001)).toBe(true);
 });
 it('reserves cooldown through the latest send time if the process stops mid-check',async()=>{
  const now=Date.now();expect(await claimWatchAttempt(db,owner,'HYPE','sample',now,now+30000)).toBe(true);
  expect(await claimWatchAttempt(db,owner,'HYPE','sample-next',now+60000)).toBe(false);
  expect(await claimWatchAttempt(db,owner,'HYPE','sample-next',now+90000)).toBe(true);
 });
 it('refuses stale snapshots and fresh positions that moved away from the line',async()=>{
  const d=deps();d.load.mockImplementation(async()=>[position({timestamp:Date.now()-31000})]);await checkWatch(db,owner,d);expect(d.order).not.toHaveBeenCalled();
  d.dexes.mockResolvedValue([{dex:'',index:0}]);d.load.mockResolvedValueOnce([position()]).mockResolvedValue([position({liquidationPx:'50'})]);await checkWatch(db,owner,d);expect(d.order).not.toHaveBeenCalled();
 });
 it('stops when off, expired, unapproved, or live trading is disabled',async()=>{
  const d=deps();await db.query('UPDATE liquidation_watch SET enabled=false');await checkWatch(db,owner,d);expect(d.verify).not.toHaveBeenCalled();
  await db.query('UPDATE liquidation_watch SET enabled=true,expires_at=$1',[Date.now()-1]);await checkWatch(db,owner,d);expect((await watchRow(db,owner))!.enabled).toBe(false);
  await db.query('UPDATE liquidation_watch SET enabled=true,expires_at=$1',[Date.now()+86400000]);d.verify.mockRejectedValue(Error());await checkWatch(db,owner,d);
  config.LIVE_TRADING_ENABLED='false';await checkWatch(db,owner,d);expect(d.order).not.toHaveBeenCalled();
 });
 it('does not act when switched off during a check or on missing portfolio prices',async()=>{
  const d=deps();d.load.mockImplementation(async()=>{await db.query('UPDATE liquidation_watch SET enabled=false');return [position()];});await checkWatch(db,owner,d);expect(d.order).not.toHaveBeenCalled();
  await db.query('UPDATE liquidation_watch SET enabled=true');d.load.mockResolvedValue([position({liquidationPx:null})]);await checkWatch(db,owner,d);expect(d.order).not.toHaveBeenCalled();expect((await watchStatus(db,owner)).error).toContain('no liquidation price');
 });
});

describe('Watch owner API and encrypted keys',()=>{
 let db:Database,app:Awaited<ReturnType<typeof createServer>>;const previousLive=config.LIVE_TRADING_ENABLED,token='watch-test-session',headers={cookie:`hh_session=${token}`,origin:config.PUBLIC_ORIGIN};
 beforeAll(async()=>{
  vi.stubEnv('WATCH_ENCRYPTION_KEY',randomBytes(32).toString('hex'));config.LIVE_TRADING_ENABLED='true';db=await new Database('memory').init();app=await createServer(db);
  await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update(token).digest('hex'),owner,Date.now()+3600000]);
 });
 afterAll(async()=>{await app.close();await db.close();config.LIVE_TRADING_ENABLED=previousLive;vi.unstubAllEnvs();});
 it('requires authentication and the existing origin check',async()=>{
  expect((await app.inject({url:'/api/watch'})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url:'/api/watch',headers:{cookie:headers.cookie},payload:{enabled:true}})).statusCode).toBe(400);
 });
 it('creates encrypted server material but returns only public approval details',async()=>{
  const response=await app.inject({method:'POST',url:'/api/watch',headers,payload:{action:'prepare'}});expect(response.statusCode).toBe(200);
  const body=response.json(),row=(await watchRow(db,owner))!;expect(body.agent).toBe(row.agent);expect(body.expiresAt).toBeLessThanOrEqual(Date.now()+WATCH_LIFETIME);
  expect(row.sealed_key).toBeTruthy();expect(body).not.toHaveProperty('sealed_key');expect(body).not.toHaveProperty('privateKey');expect(row.enabled).toBe(false);
  const scope=await openWatchClient(row as any);expect(Object.keys(scope).sort()).toEqual(['cancel','order']);
  await expect(openWatchClient({...row,owner:other} as any)).rejects.toThrow();
  const fresh=await createWatchKey(owner,Date.now()+10000);await expect(openWatchClient({...fresh,expires_at:fresh.expires_at+1})).rejects.toThrow();
 });
 it('requires confirmed approval to enable and allows off without venue access',async()=>{
  const agents=vi.spyOn(info,'extraAgents').mockResolvedValue([]);
  expect((await app.inject({method:'POST',url:'/api/watch',headers,payload:settings})).statusCode).toBe(400);
  const row=(await watchRow(db,owner))!;agents.mockResolvedValue([{address:row.agent as `0x${string}`,name:'HyperHive watch',validUntil:row.expires_at}]);
  expect((await app.inject({method:'POST',url:'/api/watch',headers,payload:settings})).json().settings.enabled).toBe(true);
  agents.mockRejectedValue(Error('offline'));expect((await app.inject({method:'POST',url:'/api/watch',headers,payload:{enabled:false}})).json().settings.enabled).toBe(false);
 });
 it('rejects account overrides and limits owner writes',async()=>{
  expect((await app.inject({method:'POST',url:'/api/watch',headers,payload:{enabled:true,owner:other}})).statusCode).toBe(400);
  const codes=[];for(let i=0;i<12;i++)codes.push((await app.inject({method:'POST',url:'/api/watch',headers,payload:{enabled:false}})).statusCode);expect(codes).toContain(429);
 });
});
