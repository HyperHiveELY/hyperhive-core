export type ReadinessCheck={id:string;label:string;ok:boolean};
export function nextCrewStep(checks:ReadinessCheck[]){
 if(!checks.length)return 'service';
 const ok=(id:string)=>checks.find(c=>c.id===id)?.ok===true;
 if(!ok('access'))return 'access';
 if(['ai','worker','signer','metering'].some(id=>!ok(id)))return 'service';
 if(!ok('funded'))return 'fund';
 if(!ok('cap'))return 'limits';
 if(!ok('margin'))return 'margin';
 if(!ok('policy')||!ok('journal')||!ok('record'))return 'account';
 if(!ok('tokens'))return 'tokens';
 if(!ok('identity'))return 'service';
 if(!ok('agent'))return 'approve';
 if(!checks.length||checks.some(c=>!c.ok))return 'service';
 return 'start';
}

type LaunchReadiness={ready:boolean;checks:ReadinessCheck[]};

/** Approval and Start are distinct signatures. Only continue the current user's reviewed launch. */
export async function launchReviewedCrew(allowApproval:boolean,read:()=>Promise<LaunchReadiness>,approve:()=>Promise<void>,start:()=>Promise<void>,wait:()=>Promise<void>){
 const onlyAgentMissing=(state:LaunchReadiness)=>state.checks.some(c=>c.id==='agent'&&!c.ok)&&nextCrewStep(state.checks.map(c=>c.id==='agent'?{...c,ok:true}:c))==='start';
 let state=await read();
 if(!state.ready&&allowApproval&&onlyAgentMissing(state)){
  await approve();
  for(let i=0;i<6;i++){
   state=await read();
   if(state.ready||!onlyAgentMissing(state))break;
   if(i<5)await wait();
  }
 }
 if(!state.ready||nextCrewStep(state.checks)!=='start')throw Error('Your crew is still waiting for readiness checks. Review its status before starting.');
 await start();
}
