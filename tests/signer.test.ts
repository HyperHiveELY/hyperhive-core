import {it,expect,vi,afterEach,beforeEach,describe} from 'vitest';
import {Signer} from '../apps/signer/engine.js';
import {Database} from '../packages/core/db.js';
import {crew,wallet,market} from './fixtures.js';
import {policyMessage,type Crew,type PositionState} from '../packages/core/domain.js';
import {LOCAL_ROOT,LOCAL_MEASUREMENT} from '../packages/core/local-identity.js';
import {ackMessage,verifyChain,type SignedSlip} from '../packages/core/proof.js';
import {verifyMessage} from 'viem';
import * as venue from '../packages/core/venue.js';
vi.mock('@phala/dstack-sdk',()=>({DstackClient:class {}}));
afterEach(()=>vi.restoreAllMocks());
it('still manages existing exits when quote refresh fails, even for an expired policy',async()=>{
 const db=await new Database('memory').init();
 try{
  const c=await crew();c.policy={...c.policy,issuedAt:Date.now()-86400000,expiresAt:Date.now()-1};c.signature=await wallet.signMessage({message:policyMessage(c.policy)});
  await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,JSON.stringify(c.policy),c.signature,Date.now()]);
  const signer=new Signer(db);vi.spyOn(signer,'identity').mockRejectedValue(Error('Quote service unavailable'));vi.spyOn(signer,'controls').mockResolvedValue(true);const exits=vi.spyOn(signer,'exits').mockResolvedValue();const entries=vi.spyOn(signer,'enter').mockResolvedValue();vi.spyOn(signer,'anchor').mockResolvedValue();
  vi.spyOn(venue.info,'frontendOpenOrders').mockResolvedValue([]);
  await signer.tick();expect(exits).toHaveBeenCalledOnce();expect(entries).not.toHaveBeenCalled();
 }finally{await db.close();}
});

describe('signer scheduled cancellation',()=>{
 let db:Database,c:Crew,signer:Signer,now:number,open:any[],positions:any[],entry:SignedSlip;
 const success={status:'ok',response:{type:'default'}};
 let exchange:{scheduleCancel:ReturnType<typeof vi.fn>;cancel:ReturnType<typeof vi.fn>;order:ReturnType<typeof vi.fn>};
 const makeSigner=()=>{
  const s=new Signer(db);Object.assign(s,{slipKey:wallet,measurement:LOCAL_MEASUREMENT,rootContract:LOCAL_ROOT,local:true});
  vi.spyOn(s as any,'key').mockResolvedValue(wallet);vi.spyOn(s as any,'client').mockResolvedValue(exchange);return s;
 };
 const maintain=(s=signer,account=c)=>(s as any).deadman(account) as Promise<boolean>;
 beforeEach(async()=>{
  now=Math.floor(Date.now()/86400000)*86400000+43200000;vi.spyOn(Date,'now').mockImplementation(()=>now);
  db=await new Database('memory').init();c=await crew();
  c.policy={...c.policy,issuedAt:now-1000,expiresAt:now+86400000};c.signature=await wallet.signMessage({message:policyMessage(c.policy)});
  await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,c.account,JSON.stringify(c.policy),c.signature,now]);
  open=[];vi.spyOn(venue.info,'frontendOpenOrders').mockImplementation(async()=>open);
  positions=[];vi.spyOn(venue.info,'clearinghouseState').mockImplementation(async()=>({assetPositions:positions}) as any);
  exchange={
   scheduleCancel:vi.fn(async()=>success),
   cancel:vi.fn(async({cancels})=>({status:'ok',response:{type:'cancel',data:{statuses:cancels.map(()=> 'success')}}})),
   order:vi.fn(async({orders})=>({status:'ok',response:{type:'order',data:{statuses:orders.map(()=>({resting:{oid:100}}))}}})),
  };
  signer=makeSigner();
  entry=await (signer as any).journal(c,'ENTRY',{a:0,b:true,p:'60000',s:'1',r:false,t:{limit:{tif:'Gtc'}},market:'BTC'});
  await (signer as any).acknowledge(entry,{resting:{oid:1}});
  open.push({oid:1,cloid:entry.cloid,coin:'BTC',reduceOnly:false,isTrigger:false});
 });
 afterEach(async()=>{await db.close();});
 it('never arms the timer while the account holds a position, so stops and take-profits survive an outage',async()=>{
  positions=[{position:{coin:'ETH',szi:'0.5'}}];
  expect(await maintain()).toBe(true);expect(exchange.scheduleCancel).not.toHaveBeenCalled();
 });
 it('never arms the timer while any reduce-only trigger rests on the account',async()=>{
  open.push({oid:2,coin:'BTC',reduceOnly:true,isTrigger:true});
  expect(await maintain()).toBe(true);expect(exchange.scheduleCancel).not.toHaveBeenCalled();
 });
 it('clears a pending timer once a position opens',async()=>{
  await maintain();expect(exchange.scheduleCancel).toHaveBeenLastCalledWith({time:now+60000});
  positions=[{position:{coin:'BTC',szi:'1'}}];now+=20000;
  await maintain();expect(exchange.scheduleCancel).toHaveBeenLastCalledWith({});
 });
 it('arms 60 seconds ahead and refreshes no sooner than every 20 seconds, beyond ten requests',async()=>{
  const start=now;await maintain();
  expect(exchange.scheduleCancel).toHaveBeenLastCalledWith({time:start+60000});
  now=start+19999;await maintain();expect(exchange.scheduleCancel).toHaveBeenCalledOnce();
  for(let i=1;i<=12;i++){now=start+i*20000;await maintain();expect(exchange.scheduleCancel).toHaveBeenLastCalledWith({time:now+60000});}
  expect(exchange.scheduleCancel).toHaveBeenCalledTimes(13);expect(exchange.cancel).not.toHaveBeenCalled();
 });
 it('clears immediately when entries disappear, leaves reduce-only orders alone, and does not repeat clears',async()=>{
  await maintain();now+=1000;open=[{oid:2,coin:'BTC',reduceOnly:true,isTrigger:true,cloid:entry.cloid}];
  await maintain();expect(exchange.scheduleCancel.mock.calls.map(args=>args[0])).toEqual([{time:now+59000},{}]);
  now+=60000;await maintain();expect(exchange.scheduleCancel).toHaveBeenCalledTimes(2);expect(exchange.cancel).not.toHaveBeenCalled();
 });
 it('does not arm for unrelated entry orders or reduce-only triggers',async()=>{
  open=[{oid:2,coin:'BTC',reduceOnly:false,cloid:null},{oid:3,coin:'BTC',reduceOnly:true,cloid:entry.cloid}];
  await maintain();expect(exchange.scheduleCancel).not.toHaveBeenCalled();
 });
 it('journals signed arm, refresh and clear intents before transmitting, with verifiable acknowledgements',async()=>{
  exchange.scheduleCancel.mockImplementation(async()=>{
   expect((await db.query("SELECT digest FROM slips WHERE body->>'kind'='SCHEDULE_CANCEL' AND ack IS NULL")).rows).toHaveLength(1);return success;
  });
  await maintain();now+=20000;await maintain();open=[];await maintain();
  const slips=(await db.query<SignedSlip&{ack:any}>('SELECT * FROM slips ORDER BY seq')).rows;
  expect(await verifyChain(slips)).toBe(true);
  expect(slips.slice(1).map(s=>s.body.kind)).toEqual(['SCHEDULE_CANCEL','SCHEDULE_CANCEL','SCHEDULE_CANCEL']);
  expect(slips.at(-1)!.body.order).not.toHaveProperty('time');
  for(const slip of slips.slice(1)){
   expect(slip.ack.response).toMatchObject(success);expect(slip.ack.response.completedAt).toBeGreaterThanOrEqual(slip.body.createdAt);
   expect(await verifyMessage({address:slip.signer,message:ackMessage(slip.digest,slip.ack.response),signature:slip.ack.signature})).toBe(true);
  }
 });
 it('limits fired deadlines per account across restarts and cancels only entries at exhaustion',async()=>{
  for(let i=0;i<10;i++){await maintain(makeSigner());now+=60001;}
  open.push({oid:2,coin:'BTC',reduceOnly:true,isTrigger:true});
  expect(await maintain(makeSigner())).toBe(false);expect(exchange.scheduleCancel).toHaveBeenCalledTimes(10);
  expect(exchange.cancel).toHaveBeenLastCalledWith({cancels:[{a:0,o:1}]});
  const cancel=(await db.query<any>("SELECT * FROM slips WHERE body->>'kind'='CANCEL'")).rows[0];expect(cancel.ack.response.response.data.statuses).toEqual(['success']);
  now=(Math.floor(now/86400000)+1)*86400000;expect(await maintain(makeSigner())).toBe(true);
  expect(exchange.scheduleCancel).toHaveBeenCalledTimes(10); // a resting trigger keeps the timer off
  open=open.filter(o=>!o.reduceOnly);expect(await maintain(makeSigner())).toBe(true);
  expect(exchange.scheduleCancel).toHaveBeenCalledTimes(11);
 });
 it('does not share a different account\'s budget and normalizes account case',async()=>{
  for(let i=0;i<10;i++){await maintain();now+=60001;}
  expect(await maintain(signer,{...c,account:('0x'+c.account.slice(2).toUpperCase()) as Crew['account']})).toBe(false);
  const account='0x'+'22'.repeat(20) as Crew['account'],id='22222222-2222-4222-8222-222222222222';
  const other={...c,id,account,policy:{...c.policy,crewId:id,account}};
  await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,other.owner,account,JSON.stringify(other.policy),other.signature,now]);
  const intent=await (signer as any).journal(other,'ENTRY',{a:0,r:false});open=[{oid:3,cloid:intent.cloid,reduceOnly:false}];
  expect(await maintain(signer,other)).toBe(true);expect(exchange.scheduleCancel).toHaveBeenCalledTimes(11);
 });
 it('counts a deadline crossing midnight against the new UTC day',async()=>{
  now=(Math.floor(now/86400000)+1)*86400000-10000;await maintain();now+=60001;
  const restarted=makeSigner();
  for(let i=0;i<9;i++){await maintain(restarted);now+=60001;}
  expect(await maintain(makeSigner())).toBe(false);expect(exchange.scheduleCancel).toHaveBeenCalledTimes(10);
 });
 it('retains an uncertain deadline after a lost clear response and clears it on restart',async()=>{
  await maintain();open=[];exchange.scheduleCancel.mockRejectedValueOnce(Error('Lost response'));
  await expect(maintain()).rejects.toThrow('Lost response');
  await maintain(makeSigner());expect(exchange.scheduleCancel).toHaveBeenLastCalledWith({});
  expect((await db.query("SELECT digest FROM slips WHERE body->>'kind'='SCHEDULE_CANCEL' AND ack IS NULL")).rows).toHaveLength(1);
 });
 it('keeps lost arm responses inside both the refresh cadence and daily budget after restart',async()=>{
  exchange.scheduleCancel.mockRejectedValueOnce(Error('Lost response'));
  await expect(maintain()).rejects.toThrow('Lost response');await maintain(makeSigner());expect(exchange.scheduleCancel).toHaveBeenCalledOnce();
  now+=60001;
  for(let i=0;i<9;i++){await maintain(makeSigner());now+=60001;}
  expect(await maintain(makeSigner())).toBe(false);expect(exchange.scheduleCancel).toHaveBeenCalledTimes(10);
 });
 it('counts an old deadline that might fire during a slow refresh, including after restart',async()=>{
  for(let i=0;i<8;i++){await maintain();now+=60001;}
  await maintain();now+=20000;
  exchange.scheduleCancel.mockImplementationOnce(async()=>{now+=40001;return success;});await maintain();
  now+=20000;expect(await maintain(makeSigner())).toBe(false);expect(exchange.cancel).toHaveBeenLastCalledWith({cancels:[{a:0,o:1}]});
 });
 it('rejects tampered scheduled acknowledgements during restart',async()=>{
  await maintain();await db.query("UPDATE slips SET ack=jsonb_set(ack,'{response,completedAt}','0') WHERE body->>'kind'='SCHEDULE_CANCEL'");
  await expect(maintain(makeSigner())).rejects.toThrow('journal integrity');expect(exchange.scheduleCancel).toHaveBeenCalledOnce();
 });
 it('reconciles an interrupted entry and lost cancel acknowledgement from scheduledCancel status',async()=>{
  await db.query("INSERT INTO cards(id,crew_id,body,lens,evidence,verdict,status,created_at,updated_at) VALUES($1,$2,'{}','test','{}','{}','SENDING',$3,$3)",[entry.body.cardHash,c.id,now]);
  const cancel=await (signer as any).journal(c,'CANCEL',{cancels:[{a:0,o:1}]});
  vi.spyOn(venue,'accountState').mockResolvedValue({assetPositions:[]} as any);
  vi.spyOn(venue.info,'orderStatus').mockResolvedValue({status:'order',order:{status:'scheduledCancel',order:{oid:1,origSz:'1',sz:'1'}}} as any);
  await signer.recover(c);
  expect((await db.query<any>('SELECT status FROM cards WHERE id=$1',[entry.body.cardHash])).rows[0].status).toBe('UNFILLED');
  expect((await db.query<any>('SELECT ack FROM slips WHERE digest=$1',[cancel.digest])).rows[0].ack.response.results).toEqual([{oid:1,status:'scheduledCancel'}]);
 });
 it('restores both brackets through the next exit pass after the account-wide deadline fires',async()=>{
  const p:PositionState={market:'BTC',side:'long',entry:60000,size:1,stop:59000,tp:65000,extreme:60000,openedAt:now,horizonH:4,entryDigest:entry.digest,lastModify:now,fundingStart:0,fundingPaid:0,risk:1000};
  await (signer as any).persist(c,p);await maintain();now+=60001;open=[];
  vi.spyOn(signer,'identity').mockResolvedValue();vi.spyOn(signer,'recover').mockResolvedValue();vi.spyOn(signer,'controls').mockResolvedValue(true);vi.spyOn(signer,'enter').mockResolvedValue();vi.spyOn(signer,'anchor').mockResolvedValue();
  vi.spyOn(signer as any,'stillManaged').mockResolvedValue(true);
  vi.spyOn(venue,'accountState').mockResolvedValue({assetPositions:[{position:{coin:'BTC',szi:'1',cumFunding:{sinceOpen:'0'}}}],marginSummary:{accountValue:'1000'}} as any);
  vi.spyOn(venue,'snapshot').mockResolvedValue({...market,timestamp:now});vi.spyOn(venue.info,'meta').mockResolvedValue({universe:[{name:'BTC'}]} as any);
  const timer=vi.spyOn(signer as any,'deadman');const exits=vi.spyOn(signer,'exits');await signer.tick();
  expect(timer.mock.invocationCallOrder[0]).toBeLessThan(exits.mock.invocationCallOrder[0]);
  expect(exchange.order).toHaveBeenCalledOnce();const sent=exchange.order.mock.calls[0][0];expect(sent.grouping).toBe('positionTpsl');
  expect(sent.orders.map((o:any)=>[o.r,o.t.trigger.tpsl])).toEqual([[true,'sl'],[true,'tp']]);
 });
 it('still runs exit management and blocks new entries when the timer fails',async()=>{
  exchange.scheduleCancel.mockRejectedValue(Error('Venue unavailable'));
  vi.spyOn(signer,'identity').mockResolvedValue();vi.spyOn(signer,'recover').mockResolvedValue();vi.spyOn(signer,'controls').mockResolvedValue(true);vi.spyOn(signer,'anchor').mockResolvedValue();
  const exits=vi.spyOn(signer,'exits').mockResolvedValue(),enter=vi.spyOn(signer,'enter').mockResolvedValue();await signer.tick();
  expect(exits).toHaveBeenCalledOnce();expect(enter).not.toHaveBeenCalled();
 });
});
it('never executes a crew whose stored account differs from its signed policy',async()=>{
 const db=await new Database('memory').init();try{const c=await crew();await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[c.id,c.owner,'0x0000000000000000000000000000000000000001',JSON.stringify(c.policy),c.signature,Date.now()]);const s=new Signer(db);const exits=vi.spyOn(s,'exits').mockResolvedValue();vi.spyOn(s,'anchor').mockResolvedValue();await s.tick();expect(exits).not.toHaveBeenCalled();expect((await db.query("SELECT * FROM events WHERE kind='signer_error'")).rows.length).toBe(1);}finally{await db.close();}
});
