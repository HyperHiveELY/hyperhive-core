import {parseAbi} from 'viem';
export const hiveLockAbi=parseAbi([
 'function token() view returns(address)',
 'function positions(address) view returns(uint208 locked,uint48 start,uint208 unlocking,uint48 unlockAt)',
 'function weight(address) view returns(uint256)',
 'function lockedAt(address,uint256) view returns(uint256)',
 'function weightAt(address,uint256) view returns(uint256)',
 'function lock(uint256)',
 'function requestUnlock(uint256)',
 'function withdraw()',
 'function checkpoint(address)',
]);
