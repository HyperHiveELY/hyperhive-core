import {describe,it,expect,vi} from 'vitest';
import {nextCrewStep,launchReviewedCrew,type ReadinessCheck} from '../apps/web/src/dashboard/crew-journey.js';
const ids=['access','policy','ai','worker','signer','identity','funded','margin','cap','agent','journal','record','tokens','metering'];
const checks=(failed:string[]=[])=>ids.map(id=>({id,label:id,ok:!failed.includes(id)}));
describe('crew setup guidance',()=>{
 it('never offers Start for missing or incomplete readiness',()=>{
  expect(nextCrewStep([])).toBe('service');
  expect(nextCrewStep(checks().filter(c=>c.id!=='agent'))).toBe('approve');
  for(const id of ids)expect(nextCrewStep(checks([id]))).not.toBe('start');
 });
 it('keeps funding, AI credits and approval separate and ordered',()=>{
  expect(nextCrewStep(checks(['funded','margin','tokens','agent']))).toBe('fund');
  expect(nextCrewStep(checks(['tokens','agent']))).toBe('tokens');
  expect(nextCrewStep(checks(['agent']))).toBe('approve');
  expect(nextCrewStep(checks())).toBe('start');
 });
 it('routes account exceptions to account review before spending on Tokens',()=>{
  expect(nextCrewStep(checks(['cap','tokens']))).toBe('limits');
  expect(nextCrewStep(checks(['margin']))).toBe('margin');
  for(const id of ['policy','journal','record'])expect(nextCrewStep(checks([id,'tokens']))).toBe('account');
 });
 it('blocks new unknown failed checks and stale service checks',()=>{
  const future:ReadinessCheck={id:'new-requirement',label:'Future requirement',ok:false};
  expect(nextCrewStep([...checks(),future])).toBe('service');
  expect(nextCrewStep(checks(['worker']))).toBe('service');
  expect(nextCrewStep(checks(['worker','funded','tokens']))).toBe('service');
  expect(nextCrewStep(checks(['identity','agent']))).toBe('service');
 });
});

describe('launch from the reviewed crew',()=>{
 const state=(...missing:string[])=>({ready:missing.length===0,checks:checks(missing)});
 it('waits for venue approval before asking for the start signature',async()=>{
  const states=[state('agent'),state('agent'),state()],events:string[]=[];
  await launchReviewedCrew(true,async()=>states.shift()!,async()=>{events.push('approve');},async()=>{events.push('start');},async()=>{events.push('wait');});
  expect(events).toEqual(['approve','wait','start']);
 });
 it('starts an approved crew directly and never signs past an exception',async()=>{
  const approvals=vi.fn(),start=vi.fn(),wait=vi.fn();
  await launchReviewedCrew(false,async()=>state(),approvals,start,wait);
  expect(start).toHaveBeenCalledTimes(1);expect(approvals).not.toHaveBeenCalled();start.mockClear();
  for(const result of [state('agent','funded'),{ready:true,checks:[]},state('access')]){
   await expect(launchReviewedCrew(true,async()=>result,approvals,start,wait)).rejects.toThrow();
  }
  await expect(launchReviewedCrew(false,async()=>state('agent'),approvals,start,wait)).rejects.toThrow();
  expect(start).not.toHaveBeenCalled();expect(approvals).not.toHaveBeenCalled();
 });
 it('stops if approval is rejected, the account changes, or confirmation times out',async()=>{
  const start=vi.fn(),wait=vi.fn();
  await expect(launchReviewedCrew(true,async()=>state('agent'),async()=>{throw Error('rejected');},start,wait)).rejects.toThrow('rejected');
  const read=vi.fn().mockResolvedValueOnce(state('agent')).mockRejectedValueOnce(Error('account changed'));
  await expect(launchReviewedCrew(true,read,vi.fn(),start,wait)).rejects.toThrow('account changed');
  await expect(launchReviewedCrew(true,async()=>state('agent'),vi.fn(),start,wait)).rejects.toThrow();
  expect(wait).toHaveBeenCalledTimes(5);expect(start).not.toHaveBeenCalled();
 });
});
