import {beforeEach,expect,it,vi} from 'vitest';
import {connect,exchange} from '../apps/web/src/wallet.js';
import {approveWatch} from '../apps/web/src/watch-wallet.js';
import {WATCH_LIFETIME} from '../packages/core/watch.js';
vi.mock('../apps/web/src/wallet.js',()=>({connect:vi.fn(),exchange:vi.fn()}));
const owner='0x0000000000000000000000000000000000000001',agent='0x0000000000000000000000000000000000000002',approve=vi.fn();
beforeEach(()=>{vi.resetAllMocks();vi.mocked(connect).mockResolvedValue({address:owner,client:{}} as any);vi.mocked(exchange).mockReturnValue({approveAgent:approve} as any);approve.mockResolvedValue({status:'ok'});});
it('approves only the public server agent with the bounded name and expiry',async()=>{
 const expires=Date.now()+WATCH_LIFETIME-60000;await approveWatch(owner,agent,expires,()=>true);
 expect(approve).toHaveBeenCalledWith({agentAddress:agent,agentName:`HyperHive watch valid_until ${expires}`});
});
it('refuses invalid expiry, a different main wallet, and a changed session',async()=>{
 await expect(approveWatch(owner,agent,Date.now()+WATCH_LIFETIME+10000,()=>true)).rejects.toThrow();
 await expect(approveWatch(owner,agent,Date.now()-1,()=>true)).rejects.toThrow();
 vi.mocked(connect).mockResolvedValue({address:agent,client:{}} as any);await expect(approveWatch(owner,agent,Date.now()+60000,()=>true)).rejects.toThrow();
 vi.mocked(connect).mockResolvedValue({address:owner,client:{}} as any);await expect(approveWatch(owner,agent,Date.now()+60000,()=>false)).rejects.toThrow();expect(approve).not.toHaveBeenCalled();
});
