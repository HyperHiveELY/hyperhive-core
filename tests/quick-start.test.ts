import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createHash} from 'node:crypto';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {hexToBytes,type Hex} from 'viem';
import {Database} from '../packages/core/db.js';
import {config} from '../packages/core/config.js';
import {createServer} from '../apps/api/server.js';
import {Policy,policyMessage} from '../packages/core/domain.js';
import {sealCrewKey,unsealCrewKey,type CrewSeal} from '../apps/web/src/crew-unlock.js';
import {sealProofMessage} from '../packages/core/seal-proof.js';
import {QUICK_MAX,QUICK_MIN,fundingTarget,quickRules,startCardLimits} from '../apps/web/src/dashboard/quick-start.js';
import {starterBridgeAmount,type FundingSnapshot} from '../apps/web/src/dashboard/funding-plan.js';
import {CrewSetupJourney} from '../apps/web/src/dashboard/SetupJourney.js';
import {QuickStart} from '../apps/web/src/dashboard/QuickStart.js';
vi.mock('../packages/core/venue.js',()=>({info:{frontendOpenOrders:async()=>[],extraAgents:async()=>[],portfolio:async()=>[]},markets:async()=>[{name:'BTC'},{name:'ETH'},{name:'HYPE'}],allFills:async()=>[],accountState:async()=>({marginSummary:{accountValue:'0'},assetPositions:[],withdrawable:'0'})}));

const origin='http://localhost:5188',site={host:'localhost:5188',origin};
const ownerWallet=privateKeyToAccount(generatePrivateKey());
afterEach(()=>vi.unstubAllGlobals());

it('turns one amount into starter rules that pass the signed policy schema',()=>{
 const rules=quickRules(25,['SOL','HYPE','ETH','BTC']);
 expect(rules).toEqual({name:'My crew',markets:['BTC','ETH','HYPE'],weeklyBudget:5,maxAccountValue:50,plan:'crew'});
 expect(Policy.pick({name:true,markets:true,weeklyBudget:true,maxAccountValue:true,plan:true}).parse(rules)).toEqual(rules);
 expect(quickRules(33.33,['HYPE'])).toMatchObject({markets:['HYPE'],weeklyBudget:6.67,maxAccountValue:66.66});
 const largest=quickRules(QUICK_MAX,['BTC']);
 expect(Policy.pick({name:true,markets:true,weeklyBudget:true,maxAccountValue:true,plan:true}).parse(largest)).toMatchObject({weeklyBudget:10000,maxAccountValue:100000});
 for(const bad of [QUICK_MIN-0.01,QUICK_MAX+1,Number.NaN,0])expect(()=>quickRules(bad,['BTC'])).toThrow(/Choose an amount/);
 expect(()=>quickRules(25,['DOGE'])).toThrow(/Markets are still loading/);
});

it('funds the start-card amount within the crew minimum and the signed limit',()=>{
 const account='0x'+'22'.repeat(20),owner='0x'+'11'.repeat(20);
 const snapshot:FundingSnapshot={owner,account,available:0,equity:0,ownerActivation:false,crewActivation:true,checkedAt:0};
 const crew={owner,account,policy:{maxAccountValue:50}};
 expect(starterBridgeAmount(snapshot,crew)).toBe('13');
 expect(starterBridgeAmount(snapshot,crew,25)).toBe('25');
 expect(starterBridgeAmount(snapshot,crew,80)).toBe('50');
 expect(starterBridgeAmount(snapshot,crew,5)).toBe('10');
 expect(starterBridgeAmount({...snapshot,equity:20},crew,25)).toBe('5');
 expect(()=>starterBridgeAmount({...snapshot,account:owner},crew,25)).toThrow(/funding account changed/);
});

it('suggests only the start-card amount stored with the crew, never one guessed from its limits',()=>{
 expect(fundingTarget({start_amount:40})).toBe(40);expect(fundingTarget({start_amount:33.33})).toBe(33.33);
 for(const none of [null,undefined,0,-5,Number.NaN])expect(fundingTarget({start_amount:none as number|null|undefined})).toBeUndefined();
 // A builder or sentence-drafted crew with the same 1:10 risk-to-limit ratio gets the funding step's default.
 expect(fundingTarget({...{policy:{weeklyBudget:50,maxAccountValue:500,plan:'crew'}}} as {start_amount?:number})).toBeUndefined();
 expect(startCardLimits(33.33)).toEqual({weeklyBudget:6.67,maxAccountValue:66.66});
});

describe('crew creation with a wallet-sealed key',()=>{
 let db:Database,app:Awaited<ReturnType<typeof createServer>>,prior:typeof config;
 const token='quick-start-session',headers={cookie:'hh_session='+token,origin};
 beforeAll(async()=>{
  prior={...config};Object.assign(config,{NODE_ENV:'test',PUBLIC_ORIGIN:origin,EXTRA_ORIGINS:[]});
  db=await new Database('memory').init();app=await createServer(db);
  await db.query('INSERT INTO sessions VALUES($1,$2,$3)',[createHash('sha256').update(token).digest('hex'),ownerWallet.address.toLowerCase(),Date.now()+60000]);
 },30000);
 afterAll(async()=>{await app.close();await db.close();Object.assign(config,prior);});
 async function draft(){
  const secret=generatePrivateKey(),trading=privateKeyToAccount(secret),now=Date.now();
  const policy:Policy=Policy.parse({v:1,network:'mainnet',owner:ownerWallet.address.toLowerCase(),account:trading.address.toLowerCase(),crewId:crypto.randomUUID(),...quickRules(25,['BTC','ETH','HYPE']),generation:0,issuedAt:now,expiresAt:now+180*86400000,origin});
  const signature=await trading.signMessage({message:policyMessage(policy)});
  const sealed=await sealCrewKey({id:policy.crewId,owner:policy.owner,account:policy.account,issuedAt:policy.issuedAt},hexToBytes(secret),message=>ownerWallet.signMessage({message}),site);
  return {policy,signature,sealed,trading};
 }
 const count=async(id:string)=>Number((await db.query<{n:string}>('SELECT count(*)::text n FROM crews WHERE id=$1',[id])).rows[0].n);
 it('stores the crew and its sealed key together, and the owner wallet unlocks it',async()=>{
  const {policy,signature,sealed,trading}=await draft();
  const create=await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed}});
  expect(create.statusCode).toBe(200);expect(create.json()).toEqual({id:policy.crewId});
  const stored=(await app.inject({url:`/api/crews/${policy.crewId}/key-seal`,headers})).json().sealed as CrewSeal;
  expect(stored).toEqual(sealed);
  const row=(await app.inject({url:'/api/crews',headers})).json().crews.find((c:{id:string})=>c.id===policy.crewId);
  const unlocked=await unsealCrewKey(row,stored,message=>ownerWallet.signMessage({message}),site);
  expect(unlocked.address).toBe(trading.address);
 });
 it('creates nothing when the sealed key belongs to another crew, account or site',async()=>{
  const a=await draft(),b=await draft();
  const cases:[string,CrewSeal][]=[['another crew',b.sealed],['another site',{...a.sealed,host:'hyperhive.example'}],['another owner',{...a.sealed,owner:('0x'+'33'.repeat(20)) as Hex}]];
  for(const [label,sealed] of cases){
   const response=await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy:a.policy,signature:a.signature,sealed}});
   expect(response.statusCode,label).toBe(400);expect(await count(a.policy.crewId),label).toBe(0);
  }
  const malformed=await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy:a.policy,signature:a.signature,sealed:{...a.sealed,ciphertext:'short'}}});
  expect(malformed.statusCode).toBe(400);expect(await count(a.policy.crewId)).toBe(0);
 });
 it('still unlocks with the wallet after the trading rules are renewed',async()=>{
  const {policy,signature,sealed,trading}=await draft();
  expect((await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed}})).statusCode).toBe(200);
  await new Promise(resolve=>setTimeout(resolve,5));
  const now=Date.now(),next=Policy.parse({...policy,weeklyBudget:6,generation:1,issuedAt:now,expiresAt:now+180*86400000});
  const renewal=await app.inject({method:'POST',url:`/api/crews/${policy.crewId}/renew`,headers,payload:{policy:next,signature:await trading.signMessage({message:policyMessage(next)})}});
  expect(renewal.statusCode,renewal.body).toBe(200);
  const row=(await app.inject({url:'/api/crews',headers})).json().crews.find((c:{id:string})=>c.id===policy.crewId);
  expect(row.policy.issuedAt).toBe(now);
  const stored=(await app.inject({url:`/api/crews/${policy.crewId}/key-seal`,headers})).json().sealed as CrewSeal;
  expect((await unsealCrewKey(row,stored,message=>ownerWallet.signMessage({message}),site)).address).toBe(trading.address);
 });
 it('refuses a sealed key whose unlock message does not match the new policy, and never replaces a stored one',async()=>{
  const {policy,signature,sealed,trading}=await draft();
  const mismatch=await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed:{...sealed,issuedAt:sealed.issuedAt+1}}});
  expect(mismatch.statusCode).toBe(400);expect(await count(policy.crewId)).toBe(0);
  expect((await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed}})).statusCode).toBe(200);
  const other=await draft(),replacement={...sealed,iv:other.sealed.iv,ciphertext:other.sealed.ciphertext};
  // Even the crew key's holder cannot replace the stored copy.
  const put=await app.inject({method:'PUT',url:`/api/crews/${policy.crewId}/key-seal`,headers,payload:{sealed:replacement,proof:await trading.signMessage({message:sealProofMessage(replacement)})}});
  expect(put.statusCode).toBe(409);
  expect((await app.inject({url:`/api/crews/${policy.crewId}/key-seal`,headers})).json().sealed).toEqual(sealed);
  expect((await app.inject({method:'DELETE',url:`/api/crews/${policy.crewId}/key-seal`,headers})).statusCode).toBe(404);
 });
 it('stores the start-card amount with the crew, within its account limit',async()=>{
  const {policy,signature,sealed}=await draft();
  const tooMuch=await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed,startAmount:policy.maxAccountValue+1}});
  expect(tooMuch.statusCode).toBe(400);expect(await count(policy.crewId)).toBe(0);
  expect((await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed,startAmount:25}})).statusCode).toBe(200);
  const row=(await app.inject({url:'/api/crews',headers})).json().crews.find((c:{id:string})=>c.id===policy.crewId);
  expect(row.start_amount).toBe(25);expect(fundingTarget(row)).toBe(25);
 });
 it('persists the approved model pair and strategy in the creation transaction',async()=>{
  const {policy,signature,sealed}=await draft();
  const base={type:'chat',supported_parameters:['structured_outputs'],pricing:{type:'per_token',currency:'USD',input_per_1M_tokens:.1,output_per_1M_tokens:.2}};
  const scout='openai/gpt-4.1-mini',skeptic='anthropic/claude-haiku-4.5';
  vi.stubGlobal('fetch',async()=>Response.json({data:[scout,skeptic].map(id=>({...base,id,name:id,owned_by:id.split('/')[0]}))}));
  const {quote}= (await app.inject({url:'/api/onboarding/models',headers})).json();
  const strategy={lenses:['trend'],side:'long',trigger:null};
  const send=(modelQuote:string)=>app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature,sealed,startAmount:25,setup:{strategy,models:{scout,skeptic,quote:modelQuote}}}});
  expect((await send('0x'+'0'.repeat(64))).statusCode).toBe(409);
  expect((await db.query('SELECT id FROM crews WHERE id=$1',[policy.crewId])).rows).toHaveLength(0);
  expect((await send(quote)).statusCode).toBe(200);
  expect((await db.query('SELECT c.entry_strategy,m.scout,m.skeptic FROM crews c JOIN crew_models m ON c.id=m.crew_id WHERE c.id=$1',[policy.crewId])).rows[0]).toEqual({entry_strategy:strategy,scout,skeptic});
 });
 it('still creates a crew without a sealed key for clients that send a backup file only',async()=>{
  const {policy,signature}=await draft();
  expect((await app.inject({method:'POST',url:'/api/crews',headers,payload:{policy,signature}})).statusCode).toBe(200);
  expect((await app.inject({url:`/api/crews/${policy.crewId}/key-seal`,headers})).statusCode).toBe(404);
 });
});

const ids=['access','policy','ai','worker','signer','identity','funded','margin','cap','agent','journal','record','tokens','metering'];
function journey(failing:string[],props:{sealed?:boolean;unlocked?:boolean;guided?:boolean;queued?:boolean;running?:boolean}={}){
 const detail={startPending:props.queued,crew:{id:'c1',owner:'0x'+'11'.repeat(20),account:'0x'+'22'.repeat(20),paused:!props.running,policy:{name:'My crew',markets:['BTC','ETH','HYPE'],weeklyBudget:5,maxAccountValue:50,expiresAt:Date.UTC(2027,4,27)}},identity:{agent:'0x'+'44'.repeat(20)},
  readiness:{ready:failing.length===0,checks:ids.map(id=>({id,label:id+' check',ok:!failing.includes(id)}))}};
 return renderToStaticMarkup(React.createElement(CrewSetupJourney,{detail,busy:false,onModal:()=>{},onNavigate:()=>{},onRefresh:()=>{},onLaunch:()=>{},unlocked:false,...props}));
}
it('shows a new crew as connecting while the signer registers it, not as a failed check',()=>{
 const html=journey(['identity','agent']);
 expect(html).toContain('Connecting your AI trader');expect(html).not.toContain('A check needs attention');
 expect(journey(['identity','worker'])).toContain('A check needs attention');
});
it('lets a wallet-sealed crew approve and start without a backup file',()=>{
 expect(journey(['agent'],{sealed:true})).toContain('Approve &amp; start trading');
 const locked=journey(['agent'],{sealed:false});
 expect(locked).not.toContain('Approve &amp; start trading');expect(locked).toContain('Unlock trading account');expect(locked).toContain('encrypted crew backup you saved');
});
it('renders the start card with one-tap amounts and the starter rules',()=>{
 const html=renderToStaticMarkup(React.createElement(QuickStart,{api:async()=>({}),markets:[{name:'BTC'},{name:'ETH'},{name:'HYPE'}],busy:false,onStart:()=>{},onCustomize:()=>{}}));
 expect(html).toContain('Amount to fund');
 for(const amount of ['$25.00','$50.00','$100.00'])expect(html).toContain(amount);
 expect(html).toContain('BTC · ETH · HYPE');expect(html).toContain('No password or backup file.');expect(html).toContain('Sign the same unlock message twice');
 expect(html).toMatch(/<button class="primary wide" disabled="">Review funding/);
});

it('keeps a funded crew on its final start step until the signer confirms it is running',()=>{
 const ready=journey(['agent'],{guided:true,sealed:true});
 expect(ready).toContain('Start trading');
 expect(ready).not.toContain('Your crew is running.');
 const queued=journey([],{guided:true,queued:true});
 expect(queued).toContain('Starting your crew…');
 expect(queued).not.toContain('Your crew is running.');
 expect(queued).not.toContain('>Start trading<');
 const running=journey([],{guided:true,running:true});
 expect(running).toContain('Your crew is running.');
 expect(running).toContain('Pause trading');
});
