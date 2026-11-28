import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import {Database} from '../packages/core/db.js';
import {config} from '../packages/core/config.js';
import {ChatCompletionsProvider} from '../packages/ai/chat.js';
import {numeric,secondOpinion,tradeNumbers,type TradeIdea} from '../packages/ai/second-opinion.js';
import {createSecondOpinion} from '../apps/api/second-opinion.js';
import {createServer} from '../apps/api/server.js';
import {market as fixture} from './fixtures.js';
import {markets,snapshot} from '../packages/core/venue.js';
import {ppqKey} from '../packages/core/secrets.js';
import {validateModels} from '../packages/ai/models.js';

vi.mock('../packages/core/secrets.js',async original=>({...await original<typeof import('../packages/core/secrets.js')>(),ppqKey:vi.fn(async():Promise<string|undefined>=> 'test-only-key'),modelSettings:vi.fn(async()=>({scout:'test/scout',skeptic:'test/skeptic'}))}));
vi.mock('../packages/core/venue.js',async original=>({...await original<typeof import('../packages/core/venue.js')>(),markets:vi.fn(),snapshot:vi.fn()}));
vi.mock('../packages/ai/models.js',async original=>({...await original<typeof import('../packages/ai/models.js')>(),validateModels:vi.fn()}));
let db:Database;
const original={enabled:config.SCAN_ENABLED,budget:config.SCAN_DAILY_BUDGET_USD,ceiling:config.PPQ_CALL_CEILING_USD};
const pricing={type:'per_token',currency:'USD',input_per_1M_tokens:.1,output_per_1M_tokens:.2};
const model=(id:string)=>({id,name:id,owned_by:id,type:'chat',supported_parameters:[],pricing});
const result=(output:unknown)=>({output,model:'test/model',inputTokens:100,outputTokens:50,latencyMs:10,costUsd:null});
const review=(verdict:'PASS'|'KILL',reasons=['Price is holding above its recent low.'])=>vi.spyOn(ChatCompletionsProvider.prototype,'infer').mockResolvedValue(result({verdict,reasons}));
const fresh=(change={})=>({...fixture,timestamp:Date.now(),...change});
const idea=(change:Partial<TradeIdea>={}):TradeIdea=>({market:'BTC',side:'long',leverage:10,stopPx:59000,...change});
beforeAll(async()=>{db=await new Database('memory').init();});
afterAll(async()=>{Object.assign(config,{SCAN_ENABLED:original.enabled,SCAN_DAILY_BUDGET_USD:original.budget,PPQ_CALL_CEILING_USD:original.ceiling});await db.close();});
beforeEach(async()=>{
 vi.restoreAllMocks();config.SCAN_ENABLED='true';config.SCAN_DAILY_BUDGET_USD=20;config.PPQ_CALL_CEILING_USD=.02;
 await db.query('DELETE FROM scan_usage');await db.query('DELETE FROM scan_daily_spend');
 vi.mocked(ppqKey).mockResolvedValue('test-only-key');
 vi.mocked(validateModels).mockResolvedValue({a:model('test/scout'),b:model('test/skeptic')});
 vi.mocked(markets).mockResolvedValue([['BTC',40],['ETH',25],['SOL',20]].map(([name,maxLeverage])=>({name,maxLeverage})) as Awaited<ReturnType<typeof markets>>);
 vi.mocked(snapshot).mockImplementation(async coin=>fresh({market:coin}));
});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});

it('computes liquidation, stop distance and a 2 ATR stop in code for both sides',()=>{
 const long=tradeNumbers(idea(),fresh());
 // At 10x with a 40x market: (1/10 - 1/80) / (1 - 1/80) of the mark, rounded to five significant figures.
 expect(long).toMatchObject({liquidationPx:54684,stopWarning:null,suggestedStopPx:59400,suggestedStopBeyondLiquidation:false,tradeStopPx:59000});
 expect(long.liquidationPct).toBeCloseTo(8.86,2);expect(long.stopPct).toBeCloseTo(1.6667);expect(long.suggestedStopPct).toBeCloseTo(1);
 const short=tradeNumbers(idea({side:'short',stopPx:null}),fresh());
 expect(short).toMatchObject({liquidationPx:65185,stopPct:null,stopWarning:'missing',suggestedStopPx:60600,tradeStopPx:60600});
 expect(short.liquidationPct).toBeCloseTo(8.64,2);
 expect(tradeNumbers(idea({leverage:1,stopPx:null}),fresh()).liquidationPx).toBe(0);
});
it.each([
 ['long',59800,'inside-noise',59800],['long',60100,'wrong-side',59400],['long',54000,'beyond-liquidation',59400],
 ['short',60200,'inside-noise',60200],['short',59900,'wrong-side',60600],['short',66000,'beyond-liquidation',60600],
] as const)('flags a %s stop at %s as %s and links the right stop',(side,stopPx,warning,link)=>{
 expect(tradeNumbers(idea({side,stopPx}),fresh())).toMatchObject({stopWarning:warning,tradeStopPx:link});
});
it('warns when the suggested stop itself sits past liquidation at high leverage',()=>{
 expect(tradeNumbers(idea({leverage:40}),fresh({atr:500}))).toMatchObject({liquidationPx:59241,suggestedStopPx:59000,suggestedStopBeyondLiquidation:true});
});
it('returns a metered Skeptic verdict with one AI call under the scan budget',async()=>{
 const provider=review('PASS');const read=await secondOpinion(db,idea(),fresh());
 expect(read).toMatchObject({market:'BTC',side:'long',leverage:10,verdict:'Would take it',reasons:['Price is holding above its recent low.'],liquidationPx:54684});
 expect(provider).toHaveBeenCalledTimes(1);expect(provider.mock.calls[0][0]).toMatchObject({model:'test/skeptic',timeoutMs:12000});
 expect(JSON.parse(provider.mock.calls[0][0].user).payload.trade).toMatchObject({leverage:10,stopPx:59000,liquidationPx:54684});
 const usage=(await db.query<{status:string}>('SELECT status FROM scan_usage')).rows;expect(usage).toEqual([{status:'catalog'}]);
 for(const table of ['token_accounts','token_usage','budgets','crews'])expect((await db.query('SELECT * FROM '+table)).rows).toHaveLength(0);
 review('KILL',['Momentum is fading.']);expect(await secondOpinion(db,idea(),fresh())).toMatchObject({verdict:'Would pass',reasons:['Momentum is fading.']});
});
it('filters unsuitable AI words and overrides a pass when the stop can never fire',async()=>{
 review('PASS',['You could earn a lot here.','Trend is up.']);
 expect((await secondOpinion(db,idea(),fresh())).reasons).toEqual(['The review needs clearer evidence.','Trend is up.']);
 review('PASS',['Trend is up.','Volume is rising.','Funding is calm.']);
 const read=await secondOpinion(db,idea({stopPx:54000}),fresh());
 expect(read.verdict).toBe('Would pass');expect(read.reasons).toHaveLength(3);expect(read.reasons[0]).toMatch(/past your liquidation price/);
 review('PASS',['Trend is up.']);expect((await secondOpinion(db,idea({stopPx:60500}),fresh())).verdict).toBe('Would pass');
 review('PASS',[]);expect(await secondOpinion(db,idea(),fresh())).toMatchObject({verdict:'Would pass',reasons:['The review did not give a clear reason to go ahead.']});
});
it('rejects stale data, mismatched markets and excess leverage before AI spending',async()=>{
 const provider=review('PASS');
 for(const change of [{mark:0},{atr:0},{timestamp:Date.now()-31000}])await expect(secondOpinion(db,idea(),fresh(change))).rejects.toThrow('Fresh market data');
 await expect(secondOpinion(db,idea({market:'ETH'}),fresh())).rejects.toThrow('does not match');
 for(const leverage of [0,41,2.5])await expect(secondOpinion(db,idea({leverage}),fresh())).rejects.toThrow('Leverage');
 config.SCAN_ENABLED='false';await expect(secondOpinion(db,idea(),fresh())).rejects.toThrow('unavailable');
 expect(provider).not.toHaveBeenCalled();expect((await db.query('SELECT * FROM scan_usage')).rows).toHaveLength(0);
});
it('shares identical checks, caches them for five minutes and keeps different trades apart',async()=>{
 const provider=review('PASS'),check=createSecondOpinion(db);
 expect((await Promise.all([check(idea()),check(idea()),check(idea())])).map(r=>r.cached)).toEqual([false,true,true]);
 expect(provider).toHaveBeenCalledTimes(1);expect(snapshot).toHaveBeenCalledTimes(1);
 expect((await check(idea())).cached).toBe(true);
 expect((await check(idea({stopPx:58000}))).cached).toBe(false);expect((await check(idea({side:'short',stopPx:null}))).cached).toBe(false);
 expect(provider).toHaveBeenCalledTimes(3);
 const now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now+300001);
 vi.mocked(snapshot).mockImplementation(async coin=>({...fixture,market:coin,timestamp:now+300001}));
 expect((await check(idea())).cached).toBe(false);expect(provider).toHaveBeenCalledTimes(4);
});
it('does not cache failures and reports a friendly busy error',async()=>{
 const provider=vi.spyOn(ChatCompletionsProvider.prototype,'infer').mockRejectedValueOnce(Error('provider unavailable'));
 const check=createSecondOpinion(db);await expect(check(idea())).rejects.toMatchObject({statusCode:503,message:'The Skeptic is busy, try again soon'});
 provider.mockResolvedValueOnce(result({verdict:'PASS',reasons:['Trend is up.']}));
 expect((await check(idea())).verdict).toBe('Would take it');
 config.SCAN_DAILY_BUDGET_USD=0;await expect(createSecondOpinion(db)(idea())).rejects.toMatchObject({statusCode:503});
});
it('exposes public routes, validates trades, preserves origin checks and limits each client',async()=>{
 const provider=review('PASS'),app=await createServer(db),headers={origin:config.PUBLIC_ORIGIN};
 try{
  expect((await app.inject('/api/second-opinion/markets')).json()).toEqual({markets:[{name:'BTC',maxLeverage:40},{name:'ETH',maxLeverage:25},{name:'SOL',maxLeverage:20}]});
  const send=(payload:unknown,remoteAddress='192.0.2.1')=>app.inject({method:'POST',url:'/api/second-opinion',headers,payload:payload as object,remoteAddress});
  const trade={market:'btc',side:'long',leverage:10,stop:59000};
  expect((await app.inject({method:'POST',url:'/api/second-opinion',payload:trade,headers:{origin:'https://foreign.invalid'}})).statusCode).toBe(400);
  for(const payload of [{},{...trade,market:'FAKE'},{...trade,side:'up'},{...trade,leverage:'10'},{...trade,stop:-1},{...trade,free:true}])expect((await send(payload)).statusCode).toBe(400);
  const over=await send({...trade,market:'SOL',leverage:25});expect(over.statusCode).toBe(400);expect(over.json().error).toBe('SOL allows up to 20x leverage.');
  expect((await send(trade)).json()).toMatchObject({market:'BTC',verdict:'Would take it',tradeStopPx:59000,cached:false});
  expect((await send({...trade,stop:null})).json()).toMatchObject({stopWarning:'missing',tradeStopPx:59400});
  expect((await send(trade)).json().cached).toBe(true);
  const limited=await send(trade);expect(limited.statusCode).toBe(429);expect(Number(limited.headers['retry-after'])).toBeGreaterThan(3500);
  expect((await send(trade,'192.0.2.2')).statusCode).toBe(200);expect(provider).toHaveBeenCalledTimes(2);
 }finally{await app.close();}
});

it('drops Skeptic reasons that state their own numbers, keeping coin names with digits',async()=>{
 review('KILL',['A 374-point drop would liquidate you near 54,257.','Momentum is fading near recent highs.']);
 expect((await secondOpinion(db,idea(),fresh())).reasons).toEqual(['Momentum is fading near recent highs.']);
 review('PASS',['Liquidation is only 8.9% away.']);
 expect(await secondOpinion(db,idea(),fresh())).toMatchObject({verdict:'Would take it',reasons:['The Skeptic found no clear flaw in this setup. Check the numbers below.']});
 review('KILL',['At 10x this is risky.']);
 expect((await secondOpinion(db,idea(),fresh())).reasons).toEqual(['The Skeptic sees too much risk in this setup. Check the numbers below.']);
 expect(numeric('kPEPE1000 is stretched.','kPEPE1000')).toBe(false);
});
