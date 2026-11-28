import {describe,expect,it} from 'vitest';
import {encodeFunctionData,erc20Abi} from 'viem';
import {ELYSIUM_USDC} from '../packages/core/chain.js';
import {crewBridgeLink,validateCrewQuote} from '../apps/web/src/crew-bridge.js';
import {starterBridgeAmount} from '../apps/web/src/dashboard/funding-plan.js';

const payer='0x1111111111111111111111111111111111111111',crew='0x2222222222222222222222222222222222222222',deposit='0x3333333333333333333333333333333333333333';
const perps='0x'+'00'.repeat(16),requestId='0x'+'ab'.repeat(32);
function fixture(){
 const data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[deposit,13859000n]});
 return {requestId,details:{sender:payer,recipient:crew,currencyIn:{currency:{chainId:99901,address:ELYSIUM_USDC,decimals:6},amount:'13859000'},currencyOut:{currency:{chainId:1337,address:perps,decimals:8},amount:'1381000000',minimumAmount:'1381000000'}},
  steps:[{id:'deposit',kind:'transaction',requestId,depositAddress:deposit,items:[{data:{chainId:99901,from:payer,to:ELYSIUM_USDC,value:'0',data}}]}],
  protocol:{v2:{orderData:{inputs:[{refunds:[{chainId:'elysium',currency:ELYSIUM_USDC,recipient:payer}]}],output:{chainId:'hyperliquid',payments:[{currency:perps,recipient:crew,minimumAmount:'1381000000'}],calls:[]}}}}};
}
describe('Elysium crew funding',()=>{
 it('pins one exact USDC transfer, the perps output and the refund wallet',()=>{
  expect(validateCrewQuote(fixture(),payer,crew,'13.81')).toMatchObject({payer,crew,debit:13859000n,amount:'13.81',requestId});
 });
 it.each<(q:ReturnType<typeof fixture>)=>void>([
  q=>{q.details.recipient=payer;},q=>{q.details.currencyIn.currency.chainId=1;},q=>{q.details.currencyOut.currency.decimals=6;},
  q=>{q.details.currencyOut.currency.address=ELYSIUM_USDC;},q=>{q.details.currencyOut.minimumAmount='1380999999';},
  q=>{q.steps[0].depositAddress=payer;},q=>{q.steps[0].items[0].data.value='1';},q=>{q.steps.push(q.steps[0]);},
  q=>{q.protocol.v2.orderData.inputs[0].refunds[0].recipient=crew;},q=>{q.protocol.v2.orderData.output.payments[0].recipient=payer;},
  q=>{q.details.currencyIn.amount='14000000';},
 ])('rejects altered quote terms',change=>{const q=fixture();change(q);expect(()=>validateCrewQuote(q,payer,crew,'13.81')).toThrow();});
 it('prefills the output in USDC and targets the trading account within the signed cap',()=>{
  const c={owner:payer,account:crew,policy:{maxAccountValue:12.81}};
  const s={owner:payer,account:crew,available:0,equity:0,crewActivation:true,ownerActivation:true,checkedAt:0};
  expect(starterBridgeAmount(s,c)).toBe('12.81');
  expect(starterBridgeAmount({...s,crewActivation:false},c)).toBe('12.81');
  expect(starterBridgeAmount({...s,equity:3,crewActivation:false},c)).toBe('9.81');
  const url=new URL(crewBridgeLink(crew,'13.81'));
  expect(url.pathname).toBe('/bridge/hyperliquid');
  expect(Object.fromEntries(url.searchParams)).toEqual({tradeType:'EXACT_OUTPUT',toAddress:crew,amount:'13.81',toCurrency:perps,fromChainId:'99901',fromCurrency:ELYSIUM_USDC});
 });
});
