import {afterEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {hexToBytes,type Hex} from 'viem';
import type {EventLog} from '@phala/dstack-sdk';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import {Database} from '../packages/core/db.js';
import {hash} from '../packages/core/domain.js';
import {signerReportData,replayEventLog,verifySignerAttestation,publishSignerIdentity,checkActiveMeasurement,type SignerIdentity} from '../packages/core/attestation.js';
import {registerSignerIdentity} from '../apps/api/signer-identity.js';
import {renderSignerCompose} from '../scripts/render-signer.js';
import {verifySignerCompose,verifySigner} from '../scripts/verify-signer.js';
const mocks=vi.hoisted(()=>({verify:vi.fn(),read:vi.fn(),chain:vi.fn()}));
vi.mock('@phala/dcap-qvl',()=>({getCollateralAndVerify:mocks.verify}));
vi.mock('viem',async original=>({...await original<typeof import('viem')>(),createPublicClient:()=>({getChainId:mocks.chain,getBlockNumber:async()=>123n,readContract:mocks.read})}));
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
const address=('0x'+'11'.repeat(20)) as Hex;
const settings={imageDigest:'registry.example/app@sha256:'+'a'.repeat(64),rootContract:address,cardSignerAddress:'0x'+'22'.repeat(20),keyProviderInfo:'{"provider":"kms","id":"demo-kms"}',publicOrigin:'https://demo.example',rpcUrl:'https://rpc.example',liveTradingEnabled:'false'};
async function fixture(){
  const compose=await renderSignerCompose(settings);
  const manifest={runner:'docker-compose',kms_enabled:true,key_provider:'kms',allowed_envs:['DATABASE_URL'],docker_compose_file:JSON.stringify(compose)};
  const raw=JSON.stringify(manifest),composeHash=createHash('sha256').update(raw).digest('hex');
  const eventLog:EventLog[]=[{imr:0,event_type:1,digest:'ab'.repeat(48),event:'boot',event_payload:''},{imr:3,event_type:0x08000001,digest:'',event:'compose-hash',event_payload:composeHash}];
  const [rtmr0,rtmr1,rtmr2,rtmr3]=replayEventLog(eventLog),mrtd='11'.repeat(48);
  const tcb={mrtd,rtmr0,rtmr1,rtmr2,rtmr3,app_compose:raw,event_log:eventLog};
  const fields={version:1 as const,measurement:hash({mrtd,rtmr0,rtmr1,rtmr2,rtmr3,composeHash}),composeHash,slipSigner:address,imageDigest:settings.imageDigest,keyProviderInfo:settings.keyProviderInfo,issuedAt:Date.now()};
  const identity:SignerIdentity={...fields,reportData:signerReportData(fields),quote:'abcd',eventLog};
  const td={mrTd:Buffer.from(mrtd,'hex'),rtMr0:Buffer.from(rtmr0,'hex'),rtMr1:Buffer.from(rtmr1,'hex'),rtMr2:Buffer.from(rtmr2,'hex'),rtMr3:Buffer.from(rtmr3,'hex'),reportData:hexToBytes((identity.reportData+'0'.repeat(64)) as Hex)};
  mocks.verify.mockResolvedValue({status:'UpToDate',report:{asTd10:()=>td}});
  mocks.chain.mockResolvedValue(99901);
  mocks.read.mockImplementation(async({functionName})=>({registry:address,active:true,approved:true,posterMeasurement:identity.measurement})[functionName as 'registry']);
  return {raw,manifest,compose,identity,td,tcb};
}
it('verifies the bound identity, event replay, measured compose and registry',async()=>{
  const f=await fixture();expect((await verifySigner(f.identity,f.raw,{root:address,rpcUrl:'https://rpc.example'})).ok).toBe(true);
  expect(mocks.read.mock.calls.every(([args])=>args.blockNumber===123n)).toBe(true);
});
it('recomputes runtime digests instead of trusting event payload labels',async()=>{
  const {identity}=await fixture(),events=structuredClone(identity.eventLog);events[1].event_payload='ff'.repeat(32);
  await expect(verifySignerAttestation({...identity,eventLog:events})).rejects.toThrow('RTMR');
  events[1].digest='ab'.repeat(48);expect(()=>replayEventLog(events)).toThrow('digest');
});
it.each(['slipSigner','issuedAt','keyProviderInfo','imageDigest'] as const)('rejects tampered %s',async field=>{
  const {identity}=await fixture();const changed={...identity,[field]:field==='issuedAt'?identity.issuedAt-1000:field==='slipSigner'?'0x'+'33'.repeat(20):'changed'};
  await expect(verifySignerAttestation(changed)).rejects.toThrow('bind');
});
it('rejects old quotes, bad collateral, missing logs and changed hardware measurements',async()=>{
  const {identity,td}=await fixture();
  await expect(verifySignerAttestation(identity,identity.issuedAt+7200001)).rejects.toThrow('stale');
  mocks.verify.mockResolvedValueOnce({status:'OutOfDate'});await expect(verifySignerAttestation(identity)).rejects.toThrow('UpToDate');
  await expect(verifySignerAttestation({...identity,eventLog:[]})).rejects.toThrow('missing');
  td.mrTd=Buffer.alloc(48);await expect(verifySignerAttestation(identity)).rejects.toThrow('Hardware measurements');
});
it('requires a measured compose event, not just matching register digests',async()=>{
  const {identity,td}=await fixture();identity.eventLog[1].event='different-event';td.rtMr3=Buffer.from(replayEventLog(identity.eventLog)[3],'hex');
  await expect(verifySignerAttestation(identity)).rejects.toThrow('Compose hash');
});
it.each(['image','live','kms','card','env_file','command','allowed_envs','script','unlisted_secret','literal_secret'])('rejects unsafe compose input: %s',async variant=>{
  const {manifest,compose,identity}=await fixture();const service=compose.services.signer;
  if(variant==='image')service.image='registry.example/app:latest';
  if(variant==='live')service.environment.LIVE_TRADING_ENABLED='${LIVE_TRADING_ENABLED:-false}';
  if(variant==='kms')service.environment.KMS_KEY_PROVIDER='${KMS_KEY_PROVIDER}';
  if(variant==='card')service.environment.CARD_SIGNER_ADDRESS='${CARD_SIGNER_ADDRESS}';
  if(variant==='env_file')service.env_file='runtime.env';
  if(variant==='command')service.command=['sh','-c','npm run signer'];
  if(variant==='allowed_envs')manifest.allowed_envs.push('NODE_OPTIONS');
  if(variant==='script')(manifest as any).pre_launch_script='run external code';
  if(variant==='unlisted_secret')manifest.allowed_envs=[];
  if(variant==='literal_secret')service.environment.DATABASE_URL='sample-connection';
  manifest.docker_compose_file=JSON.stringify(compose);const raw=JSON.stringify(manifest);
  await expect(verifySignerCompose(raw,{...identity,composeHash:createHash('sha256').update(raw).digest('hex')},address)).rejects.toThrow();
});
it('hashes the exact app-compose bytes and checks root and provider pins',async()=>{
  const {raw,identity}=await fixture();
  await expect(verifySignerCompose(raw+'\n',identity,address)).rejects.toThrow('bytes');
  await expect(verifySignerCompose(raw,identity,('0x'+'55'.repeat(20)) as Hex)).rejects.toThrow('root contract');
  await expect(verifySignerCompose(raw,{...identity,keyProviderInfo:'another-provider'},address)).rejects.toThrow('provider');
});
it('rejects inactive measurements, unbound posters and the wrong chain',async()=>{
  const {identity}=await fixture();mocks.chain.mockResolvedValueOnce(1);await expect(checkActiveMeasurement('https://rpc.example',address,identity.measurement)).rejects.toThrow('Elysium');
  mocks.read.mockImplementation(async({functionName})=>functionName==='registry'?address:false);
  await expect(checkActiveMeasurement('https://rpc.example',address,identity.measurement)).rejects.toThrow('not active');
  mocks.read.mockImplementation(async({functionName})=>({registry:address,active:true,approved:true,posterMeasurement:'0x'+'00'.repeat(32)})[functionName as 'registry']);
  await expect(checkActiveMeasurement('https://rpc.example',address,identity.measurement,address)).rejects.toThrow('Poster');
});
it('publishes without crews, serves only public evidence and applies a rate limit',async()=>{
  const f=await fixture(),db=await new Database('memory').init(),app=Fastify();
  try{
    await app.register(rateLimit,{max:120,timeWindow:'1 minute'});registerSignerIdentity(app,db);
    expect((await app.inject('/api/signer/identity')).statusCode).toBe(503);
    const dstack={info:vi.fn().mockResolvedValue({tcb_info:f.tcb,compose_hash:f.identity.composeHash,key_provider_info:settings.keyProviderInfo}),getQuote:vi.fn().mockResolvedValue({quote:'abcd',event_log:JSON.stringify(f.identity.eventLog)})};
    await publishSignerIdentity(db,dstack,address,f.identity.measurement);
    const response=await app.inject('/api/signer/identity');expect(response.statusCode).toBe(200);expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({slipSigner:address,quote:'abcd',imageDigest:settings.imageDigest});
    expect((await db.query('SELECT * FROM signer_identities')).rows).toHaveLength(1);
    dstack.getQuote.mockRejectedValueOnce(Error('sample failure'));vi.spyOn(console,'error').mockImplementation(()=>{});
    await expect(publishSignerIdentity(db,dstack,address,f.identity.measurement)).resolves.toBeUndefined();
    expect((await db.query<any>("SELECT * FROM events WHERE kind='identity_error'")).rows).toHaveLength(1);
    expect((await app.inject('/api/signer/identity')).json()).toEqual(response.json());
    let last;for(let n=0;n<130;n++)last=await app.inject('/api/signer/identity');expect(last!.statusCode).toBe(429);
  }finally{await app.close();await db.close();}
});
it('contains timeouts and logging failures without rejecting the trading loop',async()=>{
  vi.useFakeTimers();vi.spyOn(console,'error').mockImplementation(()=>{});
  const db={query:vi.fn().mockRejectedValue(Error('database unavailable'))},dstack={info:vi.fn().mockReturnValue(new Promise(()=>{})),getQuote:vi.fn()};
  const job=publishSignerIdentity(db,dstack,address,('0x'+'00'.repeat(32)) as Hex);await vi.advanceTimersByTimeAsync(30000);await expect(job).resolves.toBeUndefined();
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO events'),expect.arrayContaining(['identity_error']));
});
it('renders literal public settings and refuses unresolved values or mutable images',async()=>{
  const compose=await renderSignerCompose(settings),env=compose.services.signer.environment;
  expect(env.LIVE_TRADING_ENABLED).toBe('false');expect(env.MEASUREMENT_HASH).toBeUndefined();
  expect(env.KMS_KEY_PROVIDER).toBe(settings.keyProviderInfo);expect(env.CARD_SIGNER_ADDRESS).toBe(settings.cardSignerAddress);
  await expect(renderSignerCompose({...settings,imageDigest:'registry.example/app:latest'})).rejects.toThrow();
  await expect(renderSignerCompose({...settings,keyProviderInfo:'${KMS}'})).rejects.toThrow('literal');
});

it('checks encrypted secret handling separately for every service',async()=>{
 const {manifest,compose,identity}=await fixture();
 (compose.services as any).worker={image:settings.imageDigest,environment:{DATABASE_URL:'sample-connection'}};
 manifest.docker_compose_file=JSON.stringify(compose);const raw=JSON.stringify(manifest);
 await expect(verifySignerCompose(raw,{...identity,composeHash:createHash('sha256').update(raw).digest('hex')},address)).rejects.toThrow('encrypted');
});
it('preserves an optional measured builder address',async()=>{
 const compose=await renderSignerCompose({...settings,builderAddress:address});
 expect(compose.services.signer.environment.BUILDER_ADDRESS).toBe(address);
});
