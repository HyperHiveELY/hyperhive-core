import {describe,it,expect} from 'vitest';
import {readPaste} from '../apps/web/src/quick-scan/read-paste.js';

const markets=['BTC','ETH','SOL','HYPE','DOGE','OP','ME','kPEPE','XRP','AVAX','BCH','SUI'];
const coins=(text:string)=>readPaste(text,markets).coins;
const wallet='0x52908400098527886E0F7030069857D2E4169EE7';

describe('quick scan paste reading',()=>{
 it('reads a lone ticker in any common spelling',()=>{
  for(const text of ['SOL','sol','$sol','$SOL',' Sol \n','SOL-PERP','sol perp','SOL/USDC','SOLUSDT','sol-usd','SOL long'])expect(coins(text),text).toEqual(['SOL']);
  expect(coins('op')).toEqual(['OP']);
  expect(coins('$ME')).toEqual(['ME']);
 });
 it('maps full coin names to tickers, including loose words used alone',()=>{
  expect(coins('solana')).toEqual(['SOL']);
  expect(coins('Bitcoin')).toEqual(['BTC']);
  expect(coins('bitcoin cash')).toEqual(['BCH']);
  expect(coins('Avalanche')).toEqual(['AVAX']);
  expect(coins('Hyperliquid')).toEqual(['HYPE']);
  expect(coins('the avalanche of sell orders hit BTC')).toEqual(['BTC']);
 });
 it('finds per-thousand listings from the plain ticker or name',()=>{
  expect(coins('PEPE')).toEqual(['kPEPE']);
  expect(coins('$pepe is running')).toEqual(['kPEPE']);
  expect(coins('kPEPE')).toEqual(['kPEPE']);
  expect(coins('pepe')).toEqual(['kPEPE']);
 });
 it('reads the coin from a Hyperliquid trade link',()=>{
  expect(coins('https://app.hyperliquid.xyz/trade/SOL')).toEqual(['SOL']);
  expect(coins('app.hyperliquid.xyz/trade/hype?ref=abc')).toEqual(['HYPE']);
  expect(coins('look at this https://app.hyperliquid.xyz/trade/ETH')).toEqual(['ETH']);
  expect(readPaste('https://app.hyperliquid.xyz/trade/NOPE',markets)).toEqual({coins:[],unlisted:['NOPE'],wallet:null});
  expect(coins('https://example.com/news/btc-is-up')).toEqual([]);
 });
 it('lists every coin in a post, most mentioned first',()=>{
  const post=`Rotation time. $ETH looks tired, but SOL keeps printing higher lows.
   Solana ecosystem is on fire, $SOL to new highs. Watching DOGE too. NFA, DYOR. THE TOP IS NOT IN.`;
  expect(coins(post)).toEqual(['SOL','ETH','DOGE']);
  expect(coins('$BTC and $ETH, then $ETH again')).toEqual(['ETH','BTC']);
  expect(coins('BTC/ETH ratio is breaking out')).toEqual(['BTC','ETH']);
 });
 it('ignores ordinary words that happen to be tickers inside a post',()=>{
  expect(coins('Tell me why this coin will MOVE, I think op is wrong')).toEqual([]);
  expect(coins('ethereum me')).toEqual(['ETH']);
  expect(coins('The price is near the low, $100 is support')).toEqual([]);
 });
 it('spots a wallet address on its own or inside a post',()=>{
  expect(readPaste(wallet,markets)).toEqual({coins:[],unlisted:[],wallet});
  expect(readPaste(wallet.toLowerCase(),markets).wallet).toBe(wallet.toLowerCase());
  expect(readPaste(`whale ${wallet} just bought $HYPE`,markets)).toEqual({coins:['HYPE'],unlisted:[],wallet});
  expect(readPaste('0x'+'ab'.repeat(32),markets).wallet).toBeNull();
  expect(readPaste('0x1234',markets)).toEqual({coins:[],unlisted:[],wallet:null});
 });
 it('names coins that are not on the scan list',()=>{
  expect(readPaste('$XYZ',markets)).toEqual({coins:[],unlisted:['XYZ'],wallet:null});
  expect(readPaste('monero',markets)).toEqual({coins:[],unlisted:['XMR'],wallet:null});
  expect(readPaste('FOOBAR',markets).unlisted).toEqual(['FOOBAR']);
  expect(readPaste('$XYZ and $SOL',markets)).toEqual({coins:['SOL'],unlisted:['XYZ'],wallet:null});
  expect(readPaste('$SOL',[])).toEqual({coins:[],unlisted:['SOL'],wallet:null});
 });
 it('returns nothing for junk',()=>{
  for(const text of ['','   ','hello','hello world','12345','!!! ???','$100','🚀🚀🚀','USDC','https://example.com'])expect(readPaste(text,markets),text).toEqual({coins:[],unlisted:[],wallet:null});
 });
});
