import {z} from 'zod';

export const LensName=z.enum(['trend','crowding','levels','reversion','volbreak']);
export const PriceTrigger=z.strictObject({interval:z.enum(['15m','1h']),direction:z.enum(['above','below']),price:z.number().positive()});
export const EntryStrategy=z.strictObject({
 lenses:z.array(LensName).min(1).max(5),
 side:z.enum(['long','short','either']),
 trigger:PriceTrigger.nullable(),
});
export type EntryStrategy=z.infer<typeof EntryStrategy>;
export const OnboardingModels=z.strictObject({scout:z.string().max(200),skeptic:z.string().max(200),quote:z.string().regex(/^0x[0-9a-f]{64}$/)});
export const CrewSetup=z.strictObject({models:OnboardingModels,strategy:EntryStrategy});
export type CrewSetup=z.infer<typeof CrewSetup>;

/** Only the immediately preceding pair of completed venue candles can establish a crossing. */
export function evaluateCrossing(trigger:z.infer<typeof PriceTrigger>,candles:{t:number;c:string}[],now:number){
 const width=trigger.interval==='15m'?900000:3600000,end=Math.floor(now/width)*width;
 const close=(start:number)=>Number(candles.find(c=>c.t===start)?.c);
 const previous=close(end-2*width),latest=close(end-width);
 if(!(previous>0&&latest>0&&Number.isFinite(previous)&&Number.isFinite(latest)))throw Error('Waiting for two complete venue candles.');
 return {latest,passed:trigger.direction==='above'?previous<=trigger.price&&latest>trigger.price:previous>=trigger.price&&latest<trigger.price};
}
