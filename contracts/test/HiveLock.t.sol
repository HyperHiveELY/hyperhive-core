// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;
import {HIVE,HiveLock} from "../src/HyperHive.sol";
interface LockClock {function getBlockNumber() external view returns(uint256);function getBlockTimestamp() external view returns(uint256);function warp(uint256) external;function roll(uint256) external;function prank(address) external;}

contract HiveLockTest {
    LockClock private constant clock=LockClock(address(uint160(uint256(keccak256("hevm cheat code")))));
    HIVE private token;
    HiveLock private pool;
    uint256 private constant SUPPLY=1e27;
    function setUp() public {
        clock.warp(100 days);clock.roll(100);
        token=new HIVE(address(this),SUPPLY);pool=new HiveLock(token);
        token.approve(address(pool),type(uint256).max);
    }
    function step(uint256 seconds_) private {clock.warp(clock.getBlockTimestamp()+seconds_);clock.roll(clock.getBlockNumber()+1);}
    function testRampAndWeightedTopUp() public {
        pool.lock(1000 ether);require(pool.weight(address(this))==0);
        step(7 days);require(pool.weight(address(this))==500 ether);
        pool.lock(1000 ether);require(pool.weight(address(this))==500 ether);
        step(14 days);require(pool.weight(address(this))==2000 ether);
        pool.lock(2000 ether);require(pool.weight(address(this))==2000 ether);
        step(7 days);require(pool.weight(address(this))==4000 ether);
    }
    function testUnlockRemovesWeightAndWaitsSevenDays() public {
        pool.lock(1000 ether);step(14 days);pool.requestUnlock(400 ether);
        require(pool.weight(address(this))==600 ether);
        (uint208 locked,,uint208 pending,uint48 until)=pool.positions(address(this));
        require(locked==600 ether&&pending==400 ether&&until==clock.getBlockTimestamp()+7 days);
        (bool early,)=address(pool).call(abi.encodeCall(pool.withdraw,()));require(!early);
        (bool repeated,)=address(pool).call(abi.encodeCall(pool.requestUnlock,(1)));require(!repeated);
        step(7 days-1);(early,)=address(pool).call(abi.encodeCall(pool.withdraw,()));require(!early);
        step(1);pool.withdraw();require(token.balanceOf(address(this))==SUPPLY-600 ether);
        (bool twice,)=address(pool).call(abi.encodeCall(pool.withdraw,()));require(!twice);
    }
    function testHistoryIsImmutableAndSameBlockUsesFinalState() public {
        pool.lock(1000 ether);uint256 first=clock.getBlockNumber();step(7 days);
        pool.checkpoint(address(this));uint256 half=clock.getBlockNumber();
        pool.requestUnlock(200 ether); // Final state of this block is 800 locked / 400 weight.
        step(7 days);require(pool.lockedAt(address(this),first)==1000 ether);
        require(pool.weightAt(address(this),first)==0);
        require(pool.weightAt(address(this),half)==400 ether);
        require(pool.lockedAt(address(this),half)==800 ether);
        pool.withdraw();pool.lock(200 ether);step(30 days);pool.checkpoint(address(this));
        require(pool.weightAt(address(this),half)==400 ether&&pool.lockedAt(address(this),half)==800 ether);
        require(pool.weightAt(address(this),first-1)==0&&pool.lockedAt(address(this),first-1)==0);
        (bool future,)=address(pool).call(abi.encodeCall(pool.weightAt,(address(this),clock.getBlockNumber())));require(!future);
    }
    function testNoOneCanWithdrawAnotherWalletsTokens() public {
        pool.lock(100);pool.requestUnlock(100);step(7 days);
        clock.prank(address(0x1234));(bool stolen,)=address(pool).call(abi.encodeCall(pool.withdraw,()));require(!stolen);
        pool.withdraw();require(token.balanceOf(address(this))==SUPPLY);
        (bool zero,)=address(pool).call(abi.encodeCall(pool.lock,(0)));require(!zero);
        (bool excess,)=address(pool).call(abi.encodeCall(pool.requestUnlock,(1)));require(!excess);
    }
    function testFuzzLockExitSequences(uint256 seed) public {
        uint256 deposited;uint256 withdrawn;
        uint256[48] memory blocks_;uint256[48] memory weights;uint256[48] memory amounts;
        for(uint256 i;i<48;i++){
            seed=uint256(keccak256(abi.encode(seed,i)));
            step(seed%3 days+1);
            (uint208 locked,,uint208 pending,uint48 until)=pool.positions(address(this));
            if(seed%3==0){uint256 amount=seed%1e23+1;pool.lock(amount);deposited+=amount;}
            else if(seed%3==1&&locked>0&&pending==0){pool.requestUnlock(seed%locked+1);}
            else if(pending>0&&clock.getBlockTimestamp()>=until){pool.withdraw();withdrawn+=pending;}
            pool.checkpoint(address(this));
            (locked,,pending,)=pool.positions(address(this));
            require(pool.weight(address(this))<=locked&&withdrawn<=deposited);
            require(token.balanceOf(address(pool))==deposited-withdrawn&&uint256(locked)+pending==deposited-withdrawn);
            blocks_[i]=clock.getBlockNumber();weights[i]=pool.weight(address(this));amounts[i]=locked;
            if(i>0){uint256 prior=seed%i;require(pool.weightAt(address(this),blocks_[prior])==weights[prior]);require(pool.lockedAt(address(this),blocks_[prior])==amounts[prior]);}
        }
        (uint208 remaining,,uint208 pending,)=pool.positions(address(this));
        step(7 days);if(pending>0){pool.withdraw();withdrawn+=pending;}
        if(remaining>0){pool.requestUnlock(remaining);step(7 days);pool.withdraw();withdrawn+=remaining;}
        require(withdrawn==deposited&&token.balanceOf(address(this))==SUPPLY);
    }
}
