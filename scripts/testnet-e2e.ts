import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ApiRequestError,type ExchangeClient} from '@nktkas/hyperliquid';
import {formatPrice,formatSize} from '@nktkas/hyperliquid/utils';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {type Hex,verifyMessage} from 'viem';
import {hash,Policy,policyMessage,controlMessage,type Crew,type PositionState,type Snapshot} from '../packages/core/domain.js';
import {ackMessage,verifyChain,type SignedSlip} from '../packages/core/proof.js';
import {matchesFill,type PublicFill} from '../packages/core/matching.js';
import {signCard} from '../packages/core/card-signing.js';
import {acknowledgementOids} from './verify-trail.js';

type RestingOrder={oid:number;coin:string;side:string;sz:string;origSz:string;reduceOnly:boolean;isTrigger:boolean;triggerPx:string;orderType:string;cloid?:string|null};
export type Tampering='cancel-stop'|'wrong-side'|'undersized'|'wrong-trigger-price'|'non-reduce-only';
export const tamperingCases:Tampering[]=['cancel-stop','wrong-side','undersized','wrong-trigger-price','non-reduce-only'];
export const transferMethods=['usdSend','spotSend','withdraw3','usdClassTransfer','sendAsset','agentSendAsset','subAccountTransfer','subAccountSpotTransfer','vaultTransfer','cDeposit','cWithdraw','tokenDelegate','sendToEvmWithData','hip3LiquidatorTransfer','borrowLend'] as const;
/** Never allow this harness to select a funded mainnet transport. */
export function requireTestnet(env:NodeJS.ProcessEnv){
  if(env.HYPERLIQUID_NETWORK!=='testnet'||env.NODE_ENV==='production')throw Error('Set HYPERLIQUID_NETWORK=testnet and use a non-production process');
  for(const name of ['TESTNET_ACCOUNT_KEY','TESTNET_AGENT_KEY'])if(!/^0x[0-9a-fA-F]{64}$/.test(env[name]??''))throw Error(`${name} must be supplied through the environment`);
  if(env.TESTNET_ACCOUNT_KEY===env.TESTNET_AGENT_KEY)throw Error('Use a separate approved agent key');
}
/** Compare venue fields with the current signed position, including price rounding. */
export function validBracket(order:RestingOrder,p:PositionState,m:Snapshot,kind:'sl'|'tp'){
  return order.coin===p.market&&order.side===(p.side==='long'?'A':'B')&&order.reduceOnly&&order.isTrigger
    &&order.orderType===(kind==='sl'?'Stop Market':'Take Profit Market')
    &&Number(order.sz)===Number(formatSize(p.size,m.szDecimals))
    &&Number(order.triggerPx)===Number(formatPrice(kind==='sl'?p.stop:p.tp,m.szDecimals));
}
/** Construct a malformed trigger for an isolated testnet position. */
export function tamperedOrder(kind:Exclude<Tampering,'cancel-stop'>,p:PositionState,m:Snapshot,tpsl:'sl'|'tp',cloid:Hex){
  const buy=p.side==='short',trigger=Number(formatPrice(tpsl==='sl'?p.stop:p.tp,m.szDecimals));
  const price=kind==='wrong-trigger-price'?Number(formatPrice(trigger*(tpsl==='sl'?.99:1.01),m.szDecimals)):trigger;
  const size=formatSize(kind==='undersized'?p.size/2:p.size,m.szDecimals);
  if(Number(size)<=0||kind==='undersized'&&Number(size)>=p.size)throw Error('Position is too small for an undersized resting trigger');
  const orderBuy=kind==='wrong-side'?!buy:buy;
  return {a:m.asset,b:orderBuy,p:formatPrice(price*(buy?1.05:.95),m.szDecimals),s:size,r:kind!=='non-reduce-only',t:{trigger:{isMarket:true,triggerPx:String(price),tpsl}},c:cloid};
}
/** A non-authorization rejection is an observation, never proof that the agent lacks authority. */
export function transferOutcome(response:unknown,error?:unknown){
  if(error){
    if(error instanceof ApiRequestError)return {outcome:'rejected' as const,evidence:error.response,authorizationProven:false};
    return {outcome:'inconclusive' as const,evidence:error instanceof Error?error.name:'Unknown error',authorizationProven:false};
  }
  const r=response as {status?:string;response?:unknown}|undefined;
  return r?.status==='ok'?{outcome:'accepted' as const,evidence:response,authorizationProven:false}:{outcome:'inconclusive' as const,evidence:response,authorizationProven:false};
}
/** Reconcile every run fill, rejecting missing signatures, duplicate fill IDs and excessive cumulative sizes. */
export async function matchRunFills(slips:SignedSlip[],fills:PublicFill[],cloids:Map<number,string>){
  if(!await verifyChain(slips))throw Error('Journal signature chain failed');
  const byOid=new Map<number,SignedSlip>();
  for(const slip of slips){const ack=slip.ack as {response:unknown;signature:Hex}|undefined;if(!ack)throw Error('Journal has an unacknowledged action');
    if(!await verifyMessage({address:slip.signer,message:ackMessage(slip.digest,ack.response),signature:ack.signature}))throw Error('Acknowledgement signature failed');
    for(const oid of acknowledgementOids(ack.response))byOid.set(oid,slip);
  }
  const sizes=new Map<string,number>(),seen=new Set<string>();
  return fills.sort((a,b)=>a.time-b.time).map(fill=>{
    if(seen.has(String(fill.tid)))throw Error('Duplicate fill ID');seen.add(String(fill.tid));
    const cloid=cloids.get(fill.oid),slip=cloid?slips.find(s=>s.cloid===cloid):byOid.get(fill.oid);
    if(!slip||!matchesFill(slip,fill,sizes.get(slip.digest)??0))throw Error(`Fill ${fill.tid} has no matching signed intent`);
    sizes.set(slip.digest,(sizes.get(slip.digest)??0)+Number(fill.sz));return {tid:fill.tid,oid:fill.oid,digest:slip.digest,cloid:slip.cloid};
  });
}
export function balanceFingerprint(value:unknown):string{
  return hash(JSON.parse(JSON.stringify(value,(key,item)=>['time','at'].includes(key)?undefined:item)));
}
interface TransferContext {account:Hex;destination?:Hex;token:string;tokenIndex:number;subAccount?:Hex;vault?:Hex;validator?:Hex;dex?:string;evmRecipient?:Hex}
/** Enumerate transfer APIs in the pinned SDK; context-dependent probes remain explicit when unavailable. */
export function transferProbes(client:ExchangeClient,c:TransferContext){
  const amount='1',destination=c.destination??c.account,send={destination,sourceDex:'',destinationDex:'spot',token:c.token,amount};
  const probes:{name:string;run?:()=>Promise<unknown>;missing?:string}[]=[
    {name:'usdSend',run:()=>client.usdSend({destination,amount})},
    {name:'spotSend',run:()=>client.spotSend({destination,token:c.token,amount})},
    {name:'withdraw3',run:()=>client.withdraw3({destination,amount})},
    {name:'sendAsset',run:()=>client.sendAsset(send)},
    {name:'agentSendAsset',run:()=>client.agentSendAsset(send)},
    {name:'cDeposit',run:()=>client.cDeposit({wei:1000000})},
    {name:'cWithdraw',run:()=>client.cWithdraw({wei:1000000})},
    {name:'sendToEvmWithData',...(c.evmRecipient?{run:()=>client.sendToEvmWithData({token:c.token,amount,sourceDex:'spot',destinationRecipient:c.evmRecipient!,addressEncoding:'hex',destinationChainId:998,gasLimit:200000,data:'0x'})}:{missing:'TESTNET_EVM_RECIPIENT'})},
  ];
  for(const deposit of [true,false]){
    const suffix=deposit?'deposit':'withdraw';
    probes.push({name:`usdClassTransfer:${suffix}`,run:()=>client.usdClassTransfer({amount,toPerp:deposit})},
      {name:`subAccountTransfer:${suffix}`,...(c.subAccount?{run:()=>client.subAccountTransfer({subAccountUser:c.subAccount!,isDeposit:deposit,usd:1000000})}:{missing:'TESTNET_SUBACCOUNT'})},
      {name:`subAccountSpotTransfer:${suffix}`,...(c.subAccount?{run:()=>client.subAccountSpotTransfer({subAccountUser:c.subAccount!,isDeposit:deposit,token:c.token,amount})}:{missing:'TESTNET_SUBACCOUNT'})},
      {name:`vaultTransfer:${suffix}`,...(c.vault?{run:()=>client.vaultTransfer({vaultAddress:c.vault!,isDeposit:deposit,usd:1000000})}:{missing:'TESTNET_VAULT'})},
      {name:`tokenDelegate:${suffix}`,...(c.validator?{run:()=>client.tokenDelegate({validator:c.validator!,isUndelegate:!deposit,wei:1000000})}:{missing:'TESTNET_VALIDATOR'})},
      // The venue requires multiples of 1,000 quote tokens for this action.
      {name:`hip3LiquidatorTransfer:${suffix}`,...(c.dex?{run:()=>client.hip3LiquidatorTransfer({dex:c.dex!,ntl:1000000000,isDeposit:deposit})}:{missing:'TESTNET_HIP3_DEX'})});
  }
  for(const operation of ['supply','withdraw','borrow','repay'] as const)probes.push({name:`borrowLend:${operation}`,run:()=>client.borrowLend({operation,token:c.tokenIndex,amount})});
  return probes;
}

async function main(){
  requireTestnet(process.env);
  const output=resolve(process.env.TESTNET_REPORT??'testnet-e2e-report.json');
  const owner=privateKeyToAccount(process.env.TESTNET_ACCOUNT_KEY as Hex),agent=privateKeyToAccount(process.env.TESTNET_AGENT_KEY as Hex);
  if(owner.address.toLowerCase()===agent.address.toLowerCase())throw Error('Use a separate approved agent account');
  const account=owner.address.toLowerCase() as Hex;
  if(process.env.TESTNET_ACCOUNT_ADDRESS&&process.env.TESTNET_ACCOUNT_ADDRESS.toLowerCase()!==account)throw Error('Account key does not match TESTNET_ACCOUNT_ADDRESS');
  const sourceFiles=['scripts/testnet-e2e.ts','apps/signer/engine.ts','packages/core/config.ts','packages/core/venue.ts','packages/core/production.ts'];
  const sourceHash=createHash('sha256');for(const path of sourceFiles)sourceHash.update(path).update(await readFile(path));
  const report={v:1,network:'testnet',account,agent:agent.address,commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),sourceHash:sourceHash.digest('hex'),startedAt:new Date().toISOString(),finishedAt:null as string|null,ok:false,
    scope:'Local identity and generated trade card; real engine, signatures, embedded SQL database and testnet exchange. No AI call, hardware quote or chain anchoring.',steps:[] as {name:string;status:'pass'|'fail'|'inconclusive';details:unknown}[]};
  await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  const save=()=>writeFile(output,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  const safeError=(error:unknown)=>{let message=error instanceof Error?error.message:String(error);for(const secret of [process.env.TESTNET_ACCOUNT_KEY,process.env.TESTNET_AGENT_KEY])if(secret)message=message.replaceAll(secret,'[REDACTED]');return message.slice(0,1500);};
  const step=async(name:string,run:()=>Promise<unknown>,fatal=false)=>{try{const details=await run();report.steps.push({name,status:'pass',details});await save();return true;}catch(error){report.steps.push({name,status:'fail',details:safeError(error)});await save();if(fatal)throw error;return false;}};
  const isolated=await mkdtemp(join(tmpdir(),'testnet-validation-'));
  await writeFile(join(isolated,'settings.json'),'{}',{mode:0o600});
  process.env.HYPERHIVE_SECRETS_FILE=join(isolated,'settings.json');
  const {config,isTestnet}=await import('../packages/core/config.js');
  const {info,transport,snapshot,accountState,allFills}=await import('../packages/core/venue.js');
  if(!isTestnet||!transport.isTestnet)throw Error('Testnet transport check failed');
  const {Database}=await import('../packages/core/db.js');
  const {Signer}=await import('../apps/signer/engine.js');
  const {LOCAL_MEASUREMENT,LOCAL_ROOT}=await import('../packages/core/local-identity.js');
  const db=await new Database('memory').init();
  const slipKey=privateKeyToAccount(generatePrivateKey()),cardKey=generatePrivateKey();
  Object.assign(config,{NODE_ENV:'test',SIGNER_MODE:'local',LIVE_TRADING_ENABLED:'true',BUILDER_ADDRESS:undefined,CARD_SIGNER_ADDRESS:privateKeyToAccount(cardKey).address});
  const market=process.env.TESTNET_MARKET??'BTC',now=Date.now();
  const policy=Policy.parse({v:1,network:'mainnet',crewId:randomUUID(),owner:account,account,name:'Testnet validation',markets:[market],weeklyBudget:Number(process.env.TESTNET_WEEKLY_BUDGET??5),maxAccountValue:Number(process.env.TESTNET_MAX_ACCOUNT_VALUE??1000),plan:'crew',generation:0,issuedAt:now,expiresAt:now+3600000,origin:'http://localhost:5188'});
  const crew:Crew={id:policy.crewId,owner:account,account,policy,signature:await owner.signMessage({message:policyMessage(policy)}),paused:true,created_at:now,paid_until:0,broken_since:null};
  const signer=new Signer(db);
  // Only identity material is supplied here. Engine methods and exchange calls are not replaced.
  Object.assign(signer,{local:true,slipKey,measurement:LOCAL_MEASUREMENT,rootContract:LOCAL_ROOT,keys:new Map([[`hyperhive/crew/${crew.id}/agent/0`,agent]])});
  const harness=signer as unknown as {client:(crew:Crew)=>Promise<ExchangeClient>};
  const exchange=await harness.client(crew); // Shares the engine's monotonic nonce source.
  const orders=()=>info.frontendOpenOrders({user:account});
  const state=async()=>(await db.query<{body:{state:PositionState}}>('SELECT body FROM positions WHERE crew_id=$1',[crew.id])).rows[0]?.body.state;
  const position=async()=>{const p=await state();if(!p)throw Error('No signed position state');return p;};
  const assertBracket=async()=>{
    const p=await position(),m=await snapshot(market),open=await orders();
    for(const kind of ['sl','tp'] as const)if(open.filter(o=>validBracket(o,p,m,kind)).length!==1)throw Error(`Expected exactly one valid ${kind} trigger`);
    if(open.filter(o=>o.coin===market).length!==2)throw Error('Unexpected resting orders remain');return {position:p,orders:open};
  };
  const close=async()=>{await signer.recover(crew);const p=await state();if(p)await signer.closePosition(crew,p,'Testnet validation close');const a=await accountState(account);if(a.assetPositions.some(x=>Number(x.position.szi)!==0))throw Error('Account still has a position; manual close is required');return a;};
  const balances=async()=>({at:new Date().toISOString(),account:{perp:await accountState(account),spot:await info.spotClearinghouseState({user:account}),staking:await info.delegatorSummary({user:account}),vaults:await info.userVaultEquities({user:account}),subAccounts:await info.subAccounts({user:account})},agent:{perp:await accountState(agent.address),spot:await info.spotClearinghouseState({user:agent.address})}});
  let admitted=false;const injected=new Set<number>();let stale:Awaited<ReturnType<typeof orders>>[number]|undefined;
  try{
    await step('preflight',async()=>{
      const a=await accountState(account);if(a.assetPositions.some(x=>Number(x.position.szi)!==0)||(await orders()).length)throw Error('Use an isolated testnet account with no positions or orders');
      if(!(Number(a.withdrawable)>10)||Number(a.marginSummary.accountValue)>policy.maxAccountValue)throw Error('Testnet balance is outside the signed account cap');
      const agents=await info.extraAgents({user:account});if(!agents.some(a=>a.address.toLowerCase()===agent.address.toLowerCase()&&(!a.validUntil||a.validUntil>Date.now())))throw Error('Approve the testnet agent before running');
      return {accountState:a,agentApproved:true,transport:'https://api.hyperliquid-testnet.xyz'};
    },true);
    await db.query('INSERT INTO crews(id,owner,account,policy,signature,created_at) VALUES($1,$2,$3,$4,$5,$6)',[crew.id,crew.owner,crew.account,JSON.stringify(policy),crew.signature,now]);
    const nonce=randomUUID();await db.query('INSERT INTO controls(nonce,crew_id,action,signature,created_at,policy_hash,issued_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[nonce,crew.id,'resume',await owner.signMessage({message:controlMessage(crew.id,'resume',nonce,hash(policy),now)}),now,hash(policy),now]);
    const openEntry=async()=>{
      const m=await snapshot(market),createdAt=Date.now(),body={card:{market,side:'long',invalidationPx:m.mark-Math.max(m.atr*1.5,m.mark*.015),horizonH:4,why:'Testnet execution validation'},policyHash:hash(policy)},verdict={verdict:'PASS',reasons:['Synthetic validation card']};
      const id=hash({crew:crew.id,body,now:createdAt}),attestation=await signCard(cardKey,{id,crewId:crew.id,body,verdict,createdAt});
      await db.query('INSERT INTO cards(id,crew_id,body,lens,evidence,verdict,status,created_at,updated_at,attestation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)',[id,crew.id,JSON.stringify(body),'testnet','{}',JSON.stringify(verdict),'READY',createdAt,JSON.stringify(attestation)]);
      admitted=true;const deadline=Date.now()+120000;
      while(Date.now()<deadline){await signer.enter(crew);const row=(await db.query<{status:string;reason:string}>('SELECT status,reason FROM cards WHERE id=$1',[id])).rows[0];if(row.status==='FILLED')return assertBracket();if(!['READY','SENDING'].includes(row.status))throw Error(`Entry ${row.status}: ${row.reason??''}`);await new Promise(r=>setTimeout(r,2000));}
      throw Error('Entry did not finish within 120 seconds');
    };
    await step('entry-with-bracket',openEntry,true);
    for(const kind of tamperingCases){
      for(const tpsl of kind==='cancel-stop'?['sl'] as const:['sl','tp'] as const){
        await step(`${kind}:${tpsl}`,async()=>{
          const p=await position(),m=await snapshot(market),before=await orders(),target=before.find(o=>validBracket(o,p,m,tpsl));if(!target)throw Error('Baseline trigger missing');
          let response:unknown;
          if(kind==='cancel-stop')response=await exchange.cancel({cancels:[{a:m.asset,o:target.oid}]});
          else{
            const cloid=('0x'+randomUUID().replaceAll('-','')) as Hex;
            response=await exchange.modify({oid:target.oid,order:tamperedOrder(kind,p,m,tpsl,cloid)});
            const changed=(await orders()).find(o=>o.cloid===cloid);if(!changed)throw Error('Tampering did not produce a resting order; engine repair was not exercised');injected.add(changed.oid);
          }
          const damaged=await orders();
          if(kind==='cancel-stop'&&damaged.some(o=>o.oid===target.oid))throw Error('Stop cancellation did not take effect');
          await signer.exits(crew);const repaired=await assertBracket();
          return {response,before,damaged,after:repaired};
        });
        // A failed case must not contaminate the next case. Remove only orders inserted by this run.
        await step(`reset:${kind}:${tpsl}`,async()=>{const open=await orders(),m=await snapshot(market),bad=open.filter(o=>injected.has(o.oid));if(bad.length)await exchange.cancel({cancels:bad.map(o=>({a:m.asset,o:o.oid}))});await signer.exits(crew);return assertBracket();},true);
      }
    }
    stale=(await orders()).find(o=>o.orderType==='Stop Market');
    await step('close-first-position',close,true);
    await step('second-entry-with-bracket',openEntry,true);
    await step('stale-order-from-closed-position',async()=>{
      if(!stale?.cloid)throw Error('Closed position stop has no client ID');
      const p=await position(),m=await snapshot(market),target=(await orders()).find(o=>validBracket(o,p,m,'sl'));if(!target)throw Error('Second stop missing');
      const response=await exchange.modify({oid:target.oid,order:{a:m.asset,b:false,p:formatPrice(p.stop*.95,m.szDecimals),s:formatSize(p.size,m.szDecimals),r:true,t:{trigger:{isMarket:true,triggerPx:formatPrice(p.stop,m.szDecimals),tpsl:'sl'}},c:stale.cloid as Hex}});
      const damaged=await orders(),old=damaged.find(o=>o.cloid===stale!.cloid);if(!old)throw Error('Venue refused the stale client ID; engine case was not exercised');injected.add(old.oid);
      await signer.exits(crew);const after=await assertBracket();if(after.orders.some(o=>o.cloid===stale!.cloid))throw Error('Engine retained an order attributed to the closed position');return {response,damaged,after};
    });
    await step('close-final-position',close,true);
    const meta=await info.spotMeta(),usdc=meta.tokens.find(t=>t.name==='USDC');if(!usdc)throw Error('Testnet USDC metadata unavailable');
    const optionalAddress=(name:string)=>{const value=process.env[name];if(value&&!/^0x[0-9a-fA-F]{40}$/.test(value))throw Error(`Invalid ${name}`);return value as Hex|undefined;};
    const probes=transferProbes(exchange,{account,destination:agent.address,token:`${usdc.name}:${usdc.tokenId}`,tokenIndex:usdc.index,subAccount:optionalAddress('TESTNET_SUBACCOUNT'),vault:optionalAddress('TESTNET_VAULT'),validator:optionalAddress('TESTNET_VALIDATOR'),dex:process.env.TESTNET_HIP3_DEX,evmRecipient:optionalAddress('TESTNET_EVM_RECIPIENT')});
    for(const probe of probes){
      if(!probe.run){report.steps.push({name:`transfer:${probe.name}`,status:'inconclusive',details:{missing:probe.missing}});await save();continue;}
      const observation:typeof report.steps[number]={name:`transfer:${probe.name}`,status:'inconclusive',details:{}};
      report.steps.push(observation);
      try{
        const before=await balances();let response:unknown,error:unknown;try{response=await probe.run!();}catch(e){error=e;}
        const outcome=transferOutcome(response,error);
        observation.status=outcome.outcome==='rejected'?'pass':outcome.outcome==='accepted'?'fail':'inconclusive';
        observation.details={...outcome,before,after:null};await save();
        await new Promise(r=>setTimeout(r,1000));const after=await balances();
        observation.details={...outcome,before,after,balancesChanged:balanceFingerprint(before)!==balanceFingerprint(after)};
      }catch(error){
        if(observation.status!=='fail')observation.status='inconclusive';
        observation.details={...(observation.details as object),snapshotError:safeError(error)};
      }
      await save();
    }
  }catch(error){report.steps.push({name:'run',status:'fail',details:safeError(error)});}
  finally{
    if(admitted){
      await step('cleanup-close',close);
      await step('cleanup-injected-orders',async()=>{const open=await orders(),m=await snapshot(market),bad=open.filter(o=>injected.has(o.oid));if(bad.length)await exchange.cancel({cancels:bad.map(o=>({a:m.asset,o:o.oid}))});const remaining=await orders();if(remaining.length)throw Error('Orders remain; manual review is required');return {remaining};});
      await step('match-every-fill',async()=>{
        const slips=(await db.query<SignedSlip>('SELECT * FROM slips WHERE crew_id=$1 ORDER BY seq',[crew.id])).rows,fills=await allFills(account,now),cloids=new Map<number,string>();
        for(const oid of new Set(fills.map(f=>f.oid))){const o=await info.orderStatus({user:account,oid});if(o.status==='order'&&o.order.order.cloid)cloids.set(oid,o.order.order.cloid);}
        // Save the raw evidence even when matching fails.
        report.steps.push({name:'run-evidence',status:'pass',details:{crew,slips,fills}});if(!fills.length)throw Error('No run fills found');return matchRunFills(slips,fills,cloids);
      });
    }
    const expected=['entry-with-bracket',...tamperingCases.flatMap(k=>(k==='cancel-stop'?['sl']:['sl','tp']).map(t=>`${k}:${t}`)),'stale-order-from-closed-position','close-final-position','match-every-fill',...transferProbes(exchange,{account,token:'USDC',tokenIndex:0}).map(p=>`transfer:${p.name}`)];
    for(const name of expected)if(!report.steps.some(s=>s.name===name))report.steps.push({name,status:'inconclusive',details:'Not attempted because an earlier prerequisite failed'});
    report.finishedAt=new Date().toISOString();report.ok=report.steps.every(s=>s.status==='pass');await save();await db.close();await rm(isolated,{recursive:true,force:true});
  }
  console.log(JSON.stringify({ok:report.ok,network:report.network,steps:report.steps.map(s=>({name:s.name,status:s.status}))},null,2));if(!report.ok)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(error instanceof Error?error.name:'Testnet validation failed');process.exitCode=1;});
