import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {Hex} from 'viem';
import {planRescue,type RescuePositionInput} from '../packages/core/rescue.js';
import {lockExitAgent} from '../apps/web/src/auto-exits-wallet.js';
import {applyRescue} from '../apps/web/src/rescue-wallet.js';
import {market} from './fixtures.js';
const mock=vi.hoisted(()=>({owner:('0x'+'1'.repeat(40)) as Hex,agents:[] as any[],positions:[] as any[],mark:'100',withdrawable:'1000',approve:vi.fn(),order:vi.fn(),margin:vi.fn(),connect:vi.fn()}));
vi.mock('../apps/web/src/wallet.js',()=>({connect:mock.connect,exchange:()=>({approveAgent:mock.approve,order:mock.order,updateIsolatedMargin:mock.margin})}));
vi.mock('@nktkas/hyperliquid',async original=>({...await original<typeof import('@nktkas/hyperliquid')>(),InfoClient:class {
 extraAgents(){return Promise.resolve(mock.agents);}
 clearinghouseState(){return Promise.resolve({withdrawable:mock.withdrawable,assetPositions:mock.positions.map(position=>({position}))});}
 metaAndAssetCtxs(){return Promise.resolve([{universe:[{name:'BTC',szDecimals:2}]},[{markPx:mock.mark}]]);}
}}));
const password='sample encryption password',owner=mock.owner;
const cross:RescuePositionInput={coin:'BTC',szi:'10',entryPx:'110',liquidationPx:'96',leverage:{type:'cross',value:10},maxLeverage:10};
const isolated:RescuePositionInput={...cross,leverage:{type:'isolated',value:10}};
const review=(p:RescuePositionInput)=>planRescue(p,{...market,mark:100,atr:1,szDecimals:2,asset:0,timestamp:Date.now()},{withdrawable:1000,hasStop:true});
beforeEach(()=>{
 vi.clearAllMocks();lockExitAgent();mock.agents=[];mock.positions=[{...cross}];mock.mark='100';mock.withdrawable='1000';
 const storage=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 vi.stubGlobal('navigator',{locks:{request:async(_key:string,_opts:unknown,run:(lock:unknown)=>unknown)=>run({})}});
 mock.connect.mockResolvedValue({address:owner,client:{}});
 mock.approve.mockImplementation(async({agentAddress,agentName})=>{mock.agents.push({address:agentAddress,name:'HyperHive exits',validUntil:Number(agentName.split(' ').at(-1))});return {status:'ok'};});
 mock.order.mockImplementation(async({orders})=>{const o=orders[0];mock.positions=[{...mock.positions[0],szi:String(Number(mock.positions[0].szi)-(o.b?-1:1)*Number(o.s)),liquidationPx:'84'}];return {status:'ok',response:{type:'order',data:{statuses:[{filled:{totalSz:o.s,avgPx:'99.9',oid:5}}]}}};});
 mock.margin.mockImplementation(async()=>{mock.positions=[{...mock.positions[0],liquidationPx:'85'}];return {status:'ok',response:{type:'default'}};});
});
afterEach(()=>{lockExitAgent();vi.unstubAllGlobals();});
it('closes the reviewed size with one reduce-only IOC and confirms from a fresh account read',async()=>{
 const result=await applyRescue(owner,password,review(cross),'cut');
 const [batch,opts]=mock.order.mock.calls[0];
 expect(batch).toEqual({grouping:'na',orders:[{a:0,b:false,p:'98',s:'6.25',r:true,t:{limit:{tif:'Ioc'}}}]});expect(opts.expiresAfter).toBeGreaterThan(Date.now());
 expect(result).toMatchObject({coin:'BTC',kind:'cut',closed:6.25,size:3.75,liquidation:84});expect(result.distancePct).toBeCloseTo(16);
 expect(mock.approve).toHaveBeenCalledTimes(1);expect(mock.margin).not.toHaveBeenCalled();
});
it('reuses the saved exits agent without a new approval and buys back shorts',async()=>{
 await applyRescue(owner,password,review(cross),'cut');
 const short={...cross,szi:'-10',liquidationPx:'104'};mock.positions=[short];
 await applyRescue(owner,'',review(short),'cut');expect(mock.approve).toHaveBeenCalledTimes(1);
 expect(mock.order.mock.calls[1][0].orders[0]).toMatchObject({b:true,p:'102',s:'6.25',r:true});
});
it('refuses when the position changed or prices now need a larger cut than reviewed',async()=>{
 const reviewed=review(cross);
 mock.positions=[{...cross,szi:'9'}];await expect(applyRescue(owner,password,reviewed,'cut')).rejects.toThrow('position changed');
 mock.positions=[{...cross,leverage:{type:'isolated',value:10}}];await expect(applyRescue(owner,'',reviewed,'cut')).rejects.toThrow('position changed');
 mock.positions=[{...cross}];mock.mark='98';await expect(applyRescue(owner,'',reviewed,'cut')).rejects.toThrow('larger than you reviewed');
 mock.positions=[];await expect(applyRescue(owner,'',reviewed,'cut')).rejects.toThrow('closed');
 expect(mock.order).not.toHaveBeenCalled();
});
it('reports an uncertain order instead of retrying it',async()=>{
 mock.order.mockRejectedValueOnce(Error('connection lost'));
 await expect(applyRescue(owner,password,review(cross),'cut')).rejects.toThrow('uncertain');expect(mock.order).toHaveBeenCalledTimes(1);
});
it('moves only the reviewed USDC into an isolated position, and never for cross',async()=>{
 mock.positions=[{...isolated}];const reviewed=review(isolated);
 const result=await applyRescue(owner,password,reviewed,'margin');
 expect(mock.margin).toHaveBeenCalledWith({asset:0,isBuy:true,ntli:115500000},expect.objectContaining({expiresAfter:expect.any(Number)}));
 expect(result).toMatchObject({kind:'margin',added:115.5,liquidation:85,closed:0});expect(mock.order).not.toHaveBeenCalled();
 mock.positions=[{...cross}];await expect(applyRescue(owner,'',review(cross),'margin')).rejects.toThrow('isolated');expect(mock.margin).toHaveBeenCalledTimes(1);
});
it('blocks a second rescue while another tab holds the shared exits lock',async()=>{
 vi.stubGlobal('navigator',{locks:{request:async(_key:string,_opts:unknown,run:(lock:unknown)=>unknown)=>run(null)}});
 await expect(applyRescue(owner,password,review(cross),'cut')).rejects.toThrow('another tab');expect(mock.order).not.toHaveBeenCalled();
});
