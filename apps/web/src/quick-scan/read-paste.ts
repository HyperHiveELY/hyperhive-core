/** Reads pasted text for the quick scanner: one coin, a post that mentions coins, or a wallet address.
 *  Pure and synchronous so it can run on every keystroke. Matching is against the live scan list. */
export type PasteRead={coins:string[];unlisted:string[];wallet:string|null};

// Full names people write instead of tickers. Loose names are also ordinary words, so they count only on their own.
const names:Record<string,string>={
 bitcoin:'BTC','bitcoin cash':'BCH',ethereum:'ETH','ethereum classic':'ETC',ether:'ETH',solana:'SOL',hyperliquid:'HYPE',
 dogecoin:'DOGE',ripple:'XRP',cardano:'ADA',avalanche:'AVAX',chainlink:'LINK',polkadot:'DOT',litecoin:'LTC',tron:'TRX',
 toncoin:'TON',aptos:'APT',arbitrum:'ARB',optimism:'OP',polygon:'POL',near:'NEAR',cosmos:'ATOM',celestia:'TIA',
 injective:'INJ',uniswap:'UNI',ethena:'ENA',pepe:'PEPE','shiba inu':'SHIB',shiba:'SHIB',bonk:'BONK',dogwifhat:'WIF',
 worldcoin:'WLD',jupiter:'JUP',stellar:'XLM',filecoin:'FIL',hedera:'HBAR',algorand:'ALGO',kaspa:'KAS',berachain:'BERA',
 fartcoin:'FARTCOIN',starknet:'STRK',mantle:'MNT',monero:'XMR','internet computer':'ICP',render:'RENDER',sonic:'S',
};
const loose=new Set(['ripple','avalanche','optimism','polygon','near','cosmos','jupiter','stellar','mantle','render','sonic','shiba']);
// Capitalised words in posts that are rarely meant as a coin, plus quote currencies and trading words.
const common=new Set(['THE','AND','FOR','NOT','ALL','NEW','NOW','ONE','BIG','TOP','LOW','HIGH','MOVE','PUMP','DUMP','MEME','GAS','CEO','USA','ATH','ATL','FOMO','IMO','LOL','WTF','NFA','DYOR','API','ETF','SEC','FED','CPI','GDP','TVL','LONG','SHORT','BUY','SELL','HOLD','PERP','PERPS','SPOT','USD','USDC','USDT','USDH','USDE','DAI','EUR','OTC','CEX','DEX','RSI','EMA','SMA','MACD','PNL','ROI','BULL','BEAR','JUST','THIS','THAT','WITH','YOU','ARE','OUT','GET','NEXT','WEEK','YEAR','TODAY','HUGE','SEND','LFG']);
// Words that ride along with a single coin ("SOL perp", "BTC long") without making it a post.
const noise=new Set(['perp','perps','usd','usdc','usdt','usdh','long','short','spot','price','chart','coin','token']);
const quote=/(?:PERP|USDT|USDC|USDH|USD)$/i;
const walletPattern=/(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;
const hexPattern=/0x[0-9a-fA-F]+/g;
const urlPattern=/https?:\/\/\S+|\S*hyperliquid\.xyz\S*/gi;
const tokenPattern=/\$?[\p{L}\p{N}][\p{L}\p{N}_\-\/]*/gu;
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const namePattern=new RegExp(`(?<![\\p{L}\\p{N}$])(${Object.keys(names).filter(name=>!loose.has(name)).sort((a,b)=>b.length-a.length).map(escape).join('|')})(?![\\p{L}\\p{N}])`,'giu');
const tickerLike=(value:string)=>/^[A-Za-z][A-Za-z0-9]{1,11}$/.test(value);
const blank=(text:string,pattern:RegExp)=>text.replace(pattern,match=>' '.repeat(match.length));

export function readPaste(text:string,markets:readonly string[]):PasteRead{
 const index=new Map(markets.map(market=>[market.toUpperCase(),market]));
 // Hyperliquid lists some small-price coins per thousand, so "PEPE" trades as "kPEPE".
 const lookup=(value:string)=>index.get(value.toUpperCase())??index.get('K'+value.toUpperCase());
 const resolve=(value:string)=>{const bare=value.replace(/^\$/,'');return lookup(bare)??(quote.test(bare)&&bare.length>quote.exec(bare)![0].length+1?lookup(bare.replace(quote,'')):undefined);};
 const found=new Map<string,{count:number;first:number}>(),missing=new Map<string,number>();
 const mention=(coin:string,at:number)=>{const seen=found.get(coin);if(seen)seen.count++;else found.set(coin,{count:1,first:at});};
 const miss=(value:string,at:number)=>{const symbol=value.replace(/^\$/,'').replace(quote,'').toUpperCase();if(symbol.length>1&&!missing.has(symbol))missing.set(symbol,at);};
 const wallet=walletPattern.exec(text)?.[0]??null;
 let rest=blank(text,hexPattern);
 for(const match of rest.matchAll(urlPattern)){
  const path=/hyperliquid\.xyz\/trade\/([^/?#\s]+)/i.exec(match[0])?.[1];if(!path)continue;
  let coin='';try{coin=decodeURIComponent(path);}catch{continue;}
  const market=resolve(coin);if(market)mention(market,match.index);else if(tickerLike(coin))miss(coin,match.index);
 }
 rest=blank(rest,urlPattern);
 const alone=rest.toLowerCase().replace(/\$/g,'').split(/[^\p{L}\p{N}]+/u).filter(word=>word&&!noise.has(word)).join(' ');
 if(names[alone]){const market=resolve(names[alone]);if(market)mention(market,0);else miss(names[alone],0);}
 else{
  for(const match of rest.matchAll(namePattern)){const ticker=names[match[1].toLowerCase()],market=resolve(ticker);if(market)mention(market,match.index);else miss(ticker,match.index);}
  rest=blank(rest,namePattern);
  const tokens=[...rest.matchAll(tokenPattern)].map(match=>({word:match[0].replace(/[-_/]+$/,''),at:match.index})).filter(token=>token.word);
  // A lone word is read loosely ("op", "Sol"); inside a post only cashtags, names and capitalised tickers count.
  const single=!found.size&&!missing.size&&tokens.filter(token=>!noise.has(token.word.replace(/^\$/,'').toLowerCase())).length===1;
  for(const {word,at} of tokens){
   const tagged=word.startsWith('$');
   word.replace(/^\$/,'').split(/[-_/]/).filter(Boolean).forEach((part,position)=>{
    const strong=single||tagged&&position===0,upper=part===part.toUpperCase()&&/[A-Z]/.test(part);
    if(noise.has(part.toLowerCase())&&!(tagged&&position===0))return;
    if(strong){const market=resolve(part);if(market)mention(market,at);else if(tickerLike(part)&&(tagged||upper))miss(part,at);return;}
    if(/[a-z]/.test(part)&&markets.includes(part)&&/[A-Z]/.test(part)||upper&&/^[A-Z][A-Z0-9]{2,11}$/.test(part)&&!common.has(part)){const market=resolve(part);if(market)mention(market,at);}
   });
  }
 }
 const coins=[...found].sort(([,a],[,b])=>b.count-a.count||a.first-b.first).map(([coin])=>coin);
 const unlisted=[...missing].filter(([symbol])=>!coins.some(coin=>coin.toUpperCase()===symbol||coin.toUpperCase()==='K'+symbol)).sort(([,a],[,b])=>a-b).map(([symbol])=>symbol).slice(0,3);
 return {coins,unlisted,wallet};
}
