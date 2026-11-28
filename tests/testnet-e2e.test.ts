import {it,expect,vi,afterEach} from 'vitest';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {type ExchangeClient} from '@nktkas/hyperliquid';
import {requireTestnet,validBracket,tamperedOrder,transferOutcome,transferProbes,transferMethods,matchRunFills,balanceFingerprint} from '../scripts/testnet-e2e.js';
import {config} from '../packages/core/config.js';
import {assertProductionConfig} from '../packages/core/production.js';
import {market} from './fixtures.js';
import {type PositionState,ZERO,hash} from '../packages/core/domain.js';
import {signSlip,ackMessage} from '../packages/core/proof.js';
afterEach(()=>{vi.unstubAllEnvs();vi.resetModules();});
it('requires explicit testnet selection and distinct environment keys',()=>{
  const env={HYPERLIQUID_NETWORK:'testnet',TESTNET_ACCOUNT_KEY:generatePrivateKey(),TESTNET_AGENT_KEY:generatePrivateKey()};expect(()=>requireTestnet(env)).not.toThrow();
  for(const delta of [{HYPERLIQUID_NETWORK:'mainnet'},{HYPERLIQUID_NETWORK:undefined},{NODE_ENV:'production'},{TESTNET_AGENT_KEY:undefined},{TESTNET_AGENT_KEY:env.TESTNET_ACCOUNT_KEY}])expect(()=>requireTestnet({...env,...delta})).toThrow();
  expect(()=>assertProductionConfig({...config,NODE_ENV:'production',HYPERLIQUID_NETWORK:'testnet'})).toThrow('mainnet');
});
it('selects the same network for info requests and SDK exchange signing',async()=>{
  vi.stubEnv('HYPERLIQUID_NETWORK','testnet');vi.stubEnv('NODE_ENV','test');vi.resetModules();const c=await import('../packages/core/config.js'),v=await import('../packages/core/venue.js');expect(c.isTestnet).toBe(true);expect(v.transport.isTestnet).toBe(true);
  vi.stubEnv('HYPERLIQUID_NETWORK','mainnet');vi.resetModules();expect((await import('../packages/core/venue.js')).transport.isTestnet).toBe(false);
  vi.stubEnv('HYPERLIQUID_NETWORK','testnet');vi.stubEnv('NODE_ENV','production');vi.resetModules();await expect(import('../packages/core/config.js')).rejects.toThrow('mainnet');
});
const p:PositionState={market:'BTC',side:'long',entry:60000,size:.01,stop:59000,tp:63000,extreme:60000,openedAt:1,horizonH:4,entryDigest:ZERO,lastModify:0,fundingStart:0,fundingPaid:0,risk:1};
const order={oid:1,coin:'BTC',side:'A',sz:'.01',origSz:'.01',reduceOnly:true,isTrigger:true,triggerPx:'59000',orderType:'Stop Market'};
it('checks full bracket semantics instead of accepting any trigger on the market',()=>{
  expect(validBracket(order,p,market,'sl')).toBe(true);
  for(const delta of [{side:'B'},{sz:'.005'},{triggerPx:'58000'},{reduceOnly:false},{isTrigger:false},{orderType:'Take Profit Market'}])expect(validBracket({...order,...delta},p,market,'sl')).toBe(false);
  expect(tamperedOrder('undersized',p,market,'sl','0x01').s).toBe('0.005');expect(tamperedOrder('wrong-side',p,market,'sl','0x01').b).toBe(true);expect(tamperedOrder('non-reduce-only',p,market,'sl','0x01').r).toBe(false);expect(tamperedOrder('wrong-trigger-price',p,market,'sl','0x01').t.trigger.triggerPx).not.toBe('59000');
});
it('keeps a complete transfer inventory and does not call transport errors refusals',()=>{
  const probes=transferProbes({} as ExchangeClient,{account:'0x'+'11'.repeat(20) as `0x${string}`,token:'USDC',tokenIndex:0});expect([...new Set(probes.map(p=>p.name.split(':')[0]))].sort()).toEqual([...transferMethods].sort());expect(probes.filter(p=>p.missing).length).toBeGreaterThan(0);
  expect(transferOutcome({status:'ok'}).outcome).toBe('accepted');expect(transferOutcome(null,Error('network unavailable'))).toMatchObject({outcome:'inconclusive',authorizationProven:false});
  expect(balanceFingerprint({at:'a',account:{time:1,balance:'10'}})).toBe(balanceFingerprint({at:'b',account:{time:2,balance:'10'}}));expect(balanceFingerprint({balance:'10'})).not.toBe(balanceFingerprint({balance:'9'}));
});
it('matches real signatures with synthetic fills and rejects excess or unjournaled execution',async()=>{
  const key=privateKeyToAccount(generatePrivateKey()),now=Date.now(),slip=await signSlip({v:1,crewId:'demo-crew',seq:1,previous:ZERO,kind:'ENTRY',policyHash:hash('policy'),cardHash:ZERO,measurement:ZERO,agent:key.address,createdAt:now,expiresAt:now+30000,order:{market:'BTC',b:true,p:'101',s:'1'}},key);
  const response={filled:{oid:1}};slip.ack={response,signature:await key.signMessage({message:ackMessage(slip.digest,response)})};
  const fill={oid:1,tid:1,coin:'BTC',side:'B',sz:'1',px:'100',time:now,dir:'Open Long'};
  expect(await matchRunFills([slip],[fill],new Map([[1,slip.cloid]]))).toHaveLength(1);
  await expect(matchRunFills([slip],[{...fill,sz:'2'}],new Map())).rejects.toThrow('no matching');
  await expect(matchRunFills([slip],[{...fill,oid:2}],new Map())).rejects.toThrow('no matching');
  await expect(matchRunFills([slip],[fill,fill],new Map())).rejects.toThrow('Duplicate');
});
