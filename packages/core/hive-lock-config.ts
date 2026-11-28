import {z} from 'zod';
export const defaultLockTiers=[
 {threshold:'0',fee:30,extraCrews:0,dailyAiMultiplier:1,earlyAccess:false},
 {threshold:'100000',fee:20,extraCrews:1,dailyAiMultiplier:1.5,earlyAccess:false},
 {threshold:'500000',fee:17,extraCrews:3,dailyAiMultiplier:2,earlyAccess:true},
 {threshold:'2000000',fee:15,extraCrews:10,dailyAiMultiplier:3,earlyAccess:true},
];
const tier=z.strictObject({threshold:z.string().regex(/^\d{1,18}$/),fee:z.number().int().min(0).max(30),extraCrews:z.number().int().min(0).max(100),dailyAiMultiplier:z.number().min(1).max(10),earlyAccess:z.boolean()});
export const LockTiers=z.array(tier).length(4).refine(t=>JSON.stringify(t[0])===JSON.stringify(defaultLockTiers[0])&&t.every((v,i)=>i===0||BigInt(v.threshold)>BigInt(t[i-1].threshold)&&v.fee<=t[i-1].fee&&v.extraCrews>=t[i-1].extraCrews&&v.dailyAiMultiplier>=t[i-1].dailyAiMultiplier)&&t.every((v,i)=>v.earlyAccess===(i>=2)),'Use four increasing lock levels, the unchanged base level and fees within the approval cap');
export const lockConfig={
 HIVE_LOCK_ADDRESS:z.string().refine(s=>s===''||/^0x[\da-fA-F]{40}$/.test(s)&&!/^0x0{40}$/.test(s)).default(''),
 HIVE_LOCK_CONFIRMATIONS:z.coerce.number().int().min(1).max(256).default(12),
 HIVE_LOCK_TIERS:z.preprocess(v=>typeof v==='string'?JSON.parse(v):v,LockTiers.default(defaultLockTiers)),
};
