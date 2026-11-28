import {z} from 'zod';
import {formatUnits,parseUnits} from 'viem';
import {formatPrice} from '@nktkas/hyperliquid/utils';
import type {Snapshot} from './domain.js';
import type {Sizing} from './risk.js';

const decimal=z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,8})?$/).refine(value=>Number(value)>0);
export const MinimumBuy=z.strictObject({quantity:decimal,maxPrice:decimal});
export type MinimumBuy=z.infer<typeof MinimumBuy>;
const minimum=10n*10n**8n;

/** Quote whole lots using the exchange's best ask, with exact decimal arithmetic. */
export function minimumHypeBuy(ask:string,market:Snapshot):MinimumBuy{
 if(market.market!=='HYPE'||!Number.isInteger(market.szDecimals)||market.szDecimals<0||market.szDecimals>6)
  throw Error('Invalid HYPE market precision');
 const maxPrice=decimal.parse(ask);
 if(Number(formatPrice(maxPrice,market.szDecimals))!==Number(maxPrice))throw Error('Invalid HYPE price tick');
 const price=parseUnits(maxPrice,8),scale=10n**BigInt(market.szDecimals);
 const lots=(minimum*scale+price-1n)/price;
 return {maxPrice,quantity:formatUnits(lots,market.szDecimals)};
}

/** Apply the signed quantity and buy-price ceiling after all normal risk checks. */
export function boundHypeBuy(sizing:Sizing,market:Snapshot,buy:MinimumBuy):Sizing{
 const expected=minimumHypeBuy(buy.maxPrice,market);
 if(expected.quantity!==buy.quantity)throw Error('Order quantity differs from the minimum at the signed price');
 const size=Number(buy.quantity),price=Number(buy.maxPrice);
 if(size>sizing.size||price>market.mark*1.005)throw Error('Signed order exceeds current crew limits');
 return {...sizing,size,notional:size*price,risk:sizing.risk*(size/sizing.size)};
}
