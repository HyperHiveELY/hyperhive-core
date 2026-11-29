import {expect,it} from 'vitest';
import {evaluateCrossing} from '../packages/core/entry-strategy.js';
const width=900000,now=width*6+123;
const pair=(before:string,last:string)=>[{t:4*width,c:before},{t:5*width,c:last},{t:6*width,c:'1000'}];
const trigger={interval:'15m' as const,direction:'above' as const,price:40};
it('uses the latest completed crossing, excluding an open candle and repeat closes',()=>{
 expect(evaluateCrossing(trigger,pair('40','40.1'),now)).toEqual({latest:40.1,passed:true});
 expect(evaluateCrossing(trigger,pair('41','42'),now).passed).toBe(false);
 expect(evaluateCrossing(trigger,pair('39','40'),now).passed).toBe(false);
 expect(evaluateCrossing({...trigger,direction:'below'},pair('40','39.9'),now).passed).toBe(true);
});
it('refuses to evaluate stale, incomplete or invalid candles',()=>{
 expect(()=>evaluateCrossing(trigger,pair('39','41').slice(1),now)).toThrow('complete');
 expect(()=>evaluateCrossing(trigger,pair('39','NaN'),now)).toThrow('complete');
});
