import {it,expect} from 'vitest';
import {approveSigner} from '../scripts/approve-signer.js';
import {deployHiveLock} from '../scripts/deploy-hive-lock.js';

it('refuses to approve a signer without the registry owner key, before any network call',async()=>{
 let called=false;const fetcher=(async()=>{called=true;return new Response('{}');}) as typeof fetch;
 await expect(approveSigner({OWNER_KEY:''},fetcher)).rejects.toThrow('OWNER_KEY');
 await expect(approveSigner({OWNER_KEY:'0x1234'},fetcher)).rejects.toThrow('OWNER_KEY');
 expect(called).toBe(false);
});
it('stops when the running signer has not published its identity',async()=>{
 const fetcher=(async()=>new Response('{"error":"Signer identity is not available"}',{status:503})) as typeof fetch;
 await expect(approveSigner({DRY_RUN:'1'},fetcher)).rejects.toThrow('has not published its identity');
});
it('refuses to deploy HiveLock without a deployer key or token address',async()=>{
 await expect(deployHiveLock({DEPLOYER_KEY:''})).rejects.toThrow('DEPLOYER_KEY');
 await expect(deployHiveLock({DEPLOYER_KEY:'0x'+'11'.repeat(32),TOKEN_CA:'nope'})).rejects.toThrow();
});
