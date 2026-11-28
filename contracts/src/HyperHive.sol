// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Checkpoints} from "@openzeppelin/contracts/utils/structs/Checkpoints.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

contract Governance is TimelockController {
    constructor(address[] memory proposers,address[] memory executors) TimelockController(0,proposers,executors,address(0)) {}
}

contract HIVE is ERC20 {
    constructor(address recipient,uint256 supply) ERC20("HyperHive","HIVE") {require(recipient!=address(0)&&supply>0);_mint(recipient,supply);}
    /// @notice Permanently reduce the caller’s HIVE balance and total supply.
    function burn(uint256 amount) external {_burn(msg.sender,amount);}
}

/// @notice Lock HIVE for application access. No rewards or administrative token transfers.
contract HiveLock is ReentrancyGuard {
    using SafeERC20 for IERC20;
    using Checkpoints for Checkpoints.Trace208;
    using SafeCast for uint256;
    IERC20 public immutable token;
    uint256 public constant RAMP = 14 days;
    uint256 public constant UNBOND = 7 days;
    struct Position {uint208 locked;uint48 start;uint208 unlocking;uint48 unlockAt;}
    mapping(address => Position) public positions;
    mapping(address => Checkpoints.Trace208) private lockedHistory;
    mapping(address => Checkpoints.Trace208) private weightHistory;
    event Locked(address indexed account,uint256 amount);
    event UnlockRequested(address indexed account,uint256 amount,uint256 unlockAt);
    event Withdrawn(address indexed account,uint256 amount);
    event Checkpoint(address indexed account,uint256 locked,uint256 weight);

    constructor(IERC20 token_) {require(address(token_).code.length>0);token=token_;}

    /// @dev A top-up averages the existing capped age with the new amount's zero age.
    /// Age rounds down, never granting extra weight. Partial exits retain the remaining
    /// amount's age. After a top-up the combined position reaches full weight within 14 days.
    function lock(uint256 amount) external nonReentrant {
        require(amount>0);
        Position storage p=positions[msg.sender];
        uint256 total=uint256(p.locked)+amount;
        uint208 next=total.toUint208();
        uint256 age=p.locked==0?0:block.timestamp-p.start;
        if(age>RAMP)age=RAMP;
        uint256 start=block.timestamp-uint256(p.locked)*age/total;
        uint256 beforeBalance=token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender,address(this),amount);
        require(token.balanceOf(address(this))-beforeBalance==amount);
        p.locked=next;p.start=start.toUint48();
        _checkpoint(msg.sender);
        emit Locked(msg.sender,amount);
    }

    /// @notice Start a seven-day exit. Complete the pending exit before requesting another.
    function requestUnlock(uint256 amount) external nonReentrant {
        Position storage p=positions[msg.sender];
        require(amount>0&&amount<=p.locked&&p.unlocking==0);
        p.locked-=uint208(amount);p.unlocking=uint208(amount);
        p.unlockAt=(block.timestamp+UNBOND).toUint48();
        if(p.locked==0)p.start=0;
        _checkpoint(msg.sender);
        emit UnlockRequested(msg.sender,amount,p.unlockAt);
    }

    /// @notice Return only the caller's matured exit amount to the caller.
    function withdraw() external nonReentrant {
        Position storage p=positions[msg.sender];
        uint256 amount=p.unlocking;
        require(amount>0&&block.timestamp>=p.unlockAt);
        p.unlocking=0;p.unlockAt=0;
        token.safeTransfer(msg.sender,amount);
        emit Withdrawn(msg.sender,amount);
    }

    /// @notice Continuously accrued weight. Pin eth_call to a past block for exact historic accrual.
    function weight(address account) public view returns(uint256) {
        Position memory p=positions[account];
        if(p.locked==0)return 0;
        uint256 age=block.timestamp-p.start;
        return age>=RAMP?p.locked:uint256(p.locked)*age/RAMP;
    }

    /// @notice Anyone can materialize accrued weight without changing a position or its age.
    function checkpoint(address account) external {_checkpoint(account);}
    function _checkpoint(address account) private {
        uint48 at=block.number.toUint48();
        uint208 locked=positions[account].locked;
        uint208 value=weight(account).toUint208();
        lockedHistory[account].push(at,locked);weightHistory[account].push(at,value);
        emit Checkpoint(account,locked,value);
    }

    /// @notice Active locked amount at the end of a past block; exiting amounts are excluded.
    function lockedAt(address account,uint256 blockNumber) external view returns(uint256) {
        require(blockNumber<block.number);
        return lockedHistory[account].upperLookupRecent(blockNumber.toUint48());
    }
    /// @notice Last materialized weight at or before a past block, immutable after that block.
    /// @dev Between checkpoints this is a conservative snapshot, not extrapolated accrual.
    /// Use weight(account) with a historic RPC block tag for exact time-based weight at any block.
    function weightAt(address account,uint256 blockNumber) external view returns(uint256) {
        require(blockNumber<block.number);
        return weightHistory[account].upperLookupRecent(blockNumber.toUint48());
    }
}
contract MeasurementRegistry is Ownable2Step {
    mapping(bytes32=>bool) public active;
    mapping(address=>bytes32) public posterMeasurement;
    mapping(address=>bytes32) public posterQuote;
    address public immutable guardian;
    event Activated(bytes32 indexed measurement);
    event Retired(bytes32 indexed measurement);
    event PosterSet(address indexed poster,bytes32 indexed measurement,bytes32 quoteHash);
    constructor(address admin,address guardian_) Ownable(admin){require(guardian_!=address(0));guardian=guardian_;}
    /// @notice Approve a measurement at once. Every change is a public on-chain event.
    function activate(bytes32 m) external onlyOwner {require(m!=bytes32(0));active[m]=true;emit Activated(m);}
    /// @notice Disable a measurement.
    function retire(bytes32 m) external {require(msg.sender==guardian||msg.sender==owner());active[m]=false;emit Retired(m);}
    // Quote verification is off-chain.
    /// @notice Bind a signer to a measurement and reviewed quote, approving the measurement in the same call.
    function setPoster(address p,bytes32 m,bytes32 q) external onlyOwner {require(p!=address(0)&&m!=bytes32(0)&&q!=bytes32(0));if(!active[m]){active[m]=true;emit Activated(m);}posterMeasurement[p]=m;posterQuote[p]=q;emit PosterSet(p,m,q);}
    /// @notice Return whether a poster’s bound measurement is active.
    function approved(address p) external view returns(bool){return active[posterMeasurement[p]];}
}
contract SlipRoot is Ownable2Step {
    MeasurementRegistry public immutable registry;
    address public auditor;
    struct CrewRegistration {bytes32 id; address account; uint64 registeredAt;}
    CrewRegistration[] public crewRoster;
    mapping(bytes32 => address) public crewAccount;
    mapping(address => bool) private registeredAccount;
    event CrewRegistered(bytes32 indexed id, address indexed account, uint64 registeredAt);

    /// @notice Permanently enroll an account before its first managed entry.
    function registerCrew(bytes32 id, address account) external {
        require(registry.approved(msg.sender) && id != bytes32(0) && account != address(0));
        require(crewAccount[id] == address(0) && !registeredAccount[account]);
        crewAccount[id] = account;
        registeredAccount[account] = true;
        crewRoster.push(CrewRegistration(id, account, uint64(block.timestamp)));
        emit CrewRegistered(id, account, uint64(block.timestamp));
    }
    /// @notice Return the length of the permanent chronological account roster.
    function crewCount() external view returns (uint256) {return crewRoster.length;}
    struct Root {bytes32 digest;bytes32 previous;uint32 count;uint64 postedAt;address poster;}
    mapping(uint64=>Root) public slips;
    mapping(uint64=>bytes32) public matches;
    bytes32 public lastRoot;
    uint64 public lastHour;
    struct CardRoot {bytes32 digest;uint32 count;uint64 postedAt;address poster;}
    mapping(uint64=>CardRoot) public cardRoots;
    uint64 public lastCardHour;
    event CardRootPosted(uint64 indexed hour,bytes32 root,uint32 count,address poster);
    event SlipRootPosted(uint64 indexed hour,bytes32 root,uint32 count,bytes32 previous,address poster);
    event MatchRootFinalized(uint64 indexed hour,bytes32 root,uint32 broken,uint32 venue);
    constructor(address admin,MeasurementRegistry registry_) Ownable(admin){registry=registry_;}
    event AuditorSet(address indexed auditor);
    /// @notice Wire the one-time match-root finalization authority.
    function setAuditor(address a) external onlyOwner {require(auditor==address(0)&&a!=address(0));auditor=a;emit AuditorSet(a);}
    /// @notice Append the next completed hour to the root chain.
    /// @dev After the first post, hours must be consecutive. An hour without slips is posted with an
    /// empty root and count zero, so a poster cannot silently drop an hour from the chain.
    function postSlipRoot(uint64 hour,bytes32 root,uint32 count,bytes32 previous) external {
        require(registry.approved(msg.sender)&&hour>lastHour&&(lastHour==0||hour==lastHour+1)&&hour<block.timestamp/1 hours&&previous==lastRoot);
        require(slips[hour].postedAt==0);slips[hour]=Root(root,previous,count,uint64(block.timestamp),msg.sender);lastRoot=root;lastHour=hour;
        emit SlipRootPosted(hour,root,count,previous,msg.sender);
    }
    /// @notice Record the nonzero consensus root for an hour exactly once.
    function setMatchRoot(uint64 hour,bytes32 root,uint32 broken,uint32 venue) external {require(msg.sender==auditor&&matches[hour]==bytes32(0)&&root!=bytes32(0));matches[hour]=root;emit MatchRootFinalized(hour,root,broken,venue);}
    /// @notice Check membership in an anchored hourly slip tree.
    function verifySlip(uint64 hour,bytes32 leaf,bytes32[] calldata proof) external view returns(bool){return slips[hour].postedAt!=0&&MerkleProof.verifyCalldata(proof,slips[hour].digest,leaf);}
    /// @notice Append a completed card hour using the same approved poster authority as slips.
    function postCardRoot(uint64 hour,bytes32 root,uint32 count) external {
        require(registry.approved(msg.sender)&&hour>lastCardHour&&hour<block.timestamp/1 hours);
        require(cardRoots[hour].postedAt==0&&(count==0?root==bytes32(0):root!=bytes32(0)));
        cardRoots[hour]=CardRoot(root,count,uint64(block.timestamp),msg.sender);lastCardHour=hour;
        emit CardRootPosted(hour,root,count,msg.sender);
    }
    /// @notice Check a domain-separated card leaf against its own hourly tree.
    function verifyCard(uint64 hour,bytes32 leaf,bytes32[] calldata proof) external view returns(bool){return cardRoots[hour].postedAt!=0&&cardRoots[hour].count>0&&MerkleProof.verifyCalldata(proof,cardRoots[hour].digest,leaf);}
    /// @notice Check membership in a finalized hourly match tree.
    function verifyMatch(uint64 hour,bytes32 leaf,bytes32[] calldata proof) external view returns(bool){return matches[hour]!=bytes32(0)&&MerkleProof.verifyCalldata(proof,matches[hour],leaf);}
}
contract AuditorStake is ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable token;
    IERC20 public immutable rewardToken;
    SlipRoot public immutable roots;
    uint256 public immutable minimum;
    struct Auditor {uint256 stake;uint256 requested;uint256 unlockAt;uint256 lockedUntil;uint8 strikes;bool listed;}
    mapping(address=>Auditor) public auditors;
    mapping(address=>uint256) public pendingRounds;
    mapping(address=>uint256) public eligibleSince;
    uint256 public constant OPEN_FROM = 10 minutes;
    uint256 public constant OPEN_UNTIL = 20 minutes;
    /// @notice Each agreed round pays out at most this fraction (1/n) of the unallocated reward balance,
    /// so rewards stream over roughly a week of hourly rounds instead of draining in one.
    uint256 public constant REWARD_ROUNDS = 168;
    address[] public operators;
    struct Round {uint64 hour;uint64 commitEnd;uint64 revealEnd;uint256 total;bool finalized;}
    mapping(uint64=>Round) public rounds;
    mapping(uint64=>mapping(address=>uint256)) public weight;
    mapping(uint64=>mapping(address=>bytes32)) public commitments;
    mapping(uint64=>mapping(address=>bytes32)) public votes;
    mapping(uint64=>mapping(bytes32=>uint256)) public tally;
    mapping(uint64=>mapping(bytes32=>uint256)) public voters;
    struct Result {bytes32 root;uint32 broken;uint32 venue;}
    mapping(bytes32=>Result) public results;
    uint256 public rewardLiability;
    bool public halted;
    mapping(address=>uint256) public earned;
    event Staked(address indexed operator,uint256 amount);
    event Slashed(address indexed operator,uint256 amount);
    event Finalized(uint64 indexed hour,bytes32 root,bool consensus);
    event RewardClaimed(address indexed operator,uint256 amount);
    constructor(IERC20 token_,SlipRoot roots_,uint256 minimum_,IERC20 rewardToken_){require(minimum_>0&&address(token_)!=address(rewardToken_));token=token_;roots=roots_;minimum=minimum_;rewardToken=rewardToken_;}
    event RoundsHalted(bool halted);
    /// @notice Suspend new voting rounds and slashing during finalization.
    function haltRounds() external {MeasurementRegistry r=roots.registry();require(msg.sender==r.guardian()||msg.sender==r.owner());halted=true;emit RoundsHalted(true);}
    /// @notice Resume round creation and slashing by governance.
    function resumeRounds() external {require(msg.sender==roots.registry().owner());halted=false;emit RoundsHalted(false);}
    /// @notice Deposit HIVE as an auditor bond and list newly eligible operators.
    function stake(uint256 amount) external nonReentrant {require(amount>0);Auditor storage a=auditors[msg.sender];require(a.strikes<3);token.safeTransferFrom(msg.sender,address(this),amount);if(a.stake<minimum && a.stake+amount>=minimum)eligibleSince[msg.sender]=block.timestamp;a.stake+=amount;if(!a.listed){require(a.stake>=minimum);_listOperator(msg.sender);a.listed=true;}emit Staked(msg.sender,amount);}
    // Reuse inactive slots only after every snapshotted round has settled.
    // Balances and earned rewards remain withdrawable after delisting.
    function _listOperator(address operator) internal {
        for(uint256 i;i<operators.length;i++){
            address prior=operators[i];Auditor storage old=auditors[prior];
            if(pendingRounds[prior]==0&&(old.stake<minimum||old.strikes>=3)){
                old.listed=false;operators[i]=operator;return;
            }
        }
        require(operators.length<32);operators.push(operator);
    }
    /// @notice Start the seven-day withdrawal delay and suspend new round eligibility.
    function requestUnstake(uint256 amount) external {Auditor storage a=auditors[msg.sender];require(amount>0&&amount<=a.stake);a.requested=amount;a.unlockAt=block.timestamp+7 days;}
    /// @notice Withdraw matured available stake after pending rounds finalize.
    function withdrawUnstaked() external nonReentrant {Auditor storage a=auditors[msg.sender];require(a.requested>0&&block.timestamp>=a.unlockAt&&pendingRounds[msg.sender]==0);uint256 amount=a.requested>a.stake?a.stake:a.requested;a.requested=0;a.stake-=amount;eligibleSince[msg.sender]=block.timestamp;token.safeTransfer(msg.sender,amount);}
    /// @notice Snapshot eligible auditors in the ten-minute opening window.
    function openRound(uint64 hour) external {uint256 end=(uint256(hour)+1)*1 hours;require(!halted&&rounds[hour].commitEnd==0&&block.timestamp>=end+OPEN_FROM&&block.timestamp<end+OPEN_UNTIL);(,,,uint64 postedAt,)=roots.slips(hour);require(postedAt!=0);Round storage r=rounds[hour];r.hour=hour;r.commitEnd=uint64(block.timestamp+5 minutes);r.revealEnd=r.commitEnd+30 minutes;
        uint256 n;for(uint256 i;i<operators.length;i++){address p=operators[i];Auditor storage a=auditors[p];if(a.stake>=minimum&&eligibleSince[p]<=uint256(hour)*1 hours&&a.requested==0&&a.strikes<3){weight[hour][p]=a.stake;r.total+=a.stake;n++;pendingRounds[p]++;a.lockedUntil=r.revealEnd+1 days;}}require(n>=2);
    }
    /// @notice Submit one commitment during the commit phase.
    function commit(uint64 hour,bytes32 c) external {Round storage r=rounds[hour];require(block.timestamp<r.commitEnd&&weight[hour][msg.sender]>0&&commitments[hour][msg.sender]==bytes32(0)&&c!=bytes32(0));commitments[hour][msg.sender]=c;}
    /// @notice Reveal the operator-bound commitment during the reveal phase.
    function reveal(uint64 hour,bytes32 root,uint32 broken,uint32 venue,bytes32 salt) external {Round storage r=rounds[hour];require(block.timestamp>=r.commitEnd&&block.timestamp<r.revealEnd&&votes[hour][msg.sender]==bytes32(0)&&root!=bytes32(0));require(commitments[hour][msg.sender]==keccak256(abi.encode(root,broken,venue,salt,msg.sender,hour,block.chainid)));bytes32 vote=keccak256(abi.encode(root,broken,venue));results[vote]=Result(root,broken,venue);votes[hour][msg.sender]=vote;tally[hour][vote]+=weight[hour][msg.sender];voters[hour][vote]++;}
    /// @notice Find the winning tuple or finalize after the no-consensus grace period.
    function finalizeHour(uint64 hour) external {Round storage r=rounds[hour];for(uint256 i;i<operators.length;i++){bytes32 v=votes[hour][operators[i]];if(tally[hour][v]>r.total/2&&voters[hour][v]>=2){Result memory result=results[v];finalize(hour,result.root,result.broken,result.venue);return;}}finalize(hour,bytes32(0),0,0);}
    /// @notice Settle slashes and reward liabilities for one completed round. Absent and minority voters
    /// are slashed only when the round reached consensus.
    function finalize(uint64 hour,bytes32 root,uint32 broken,uint32 venue) public nonReentrant {Round storage r=rounds[hour];require(r.revealEnd!=0&&block.timestamp>=r.revealEnd&&!r.finalized);bytes32 winner=keccak256(abi.encode(root,broken,venue));bool consensus=tally[hour][winner]>r.total/2&&voters[hour][winner]>=2;
        // No-consensus finalization only after a grace period; cannot pre-empt a valid vote tuple.
        if(!consensus){require(block.timestamp>=r.revealEnd+1 hours);for(uint256 i;i<operators.length;i++){bytes32 v=votes[hour][operators[i]];require(v==bytes32(0)||tally[hour][v]<=r.total/2||voters[hour][v]<2);}}
        r.finalized=true;uint256 available=consensus?(rewardToken.balanceOf(address(this))-rewardLiability)/REWARD_ROUNDS:0;
        for(uint256 i;i<operators.length;i++){address p=operators[i];if(weight[hour][p]==0)continue;pendingRounds[p]--;
            // Without consensus nobody is slashed: an unreachable chain or archive must not cost honest auditors stake.
            if(!halted&&consensus&&votes[hour][p]!=winner){Auditor storage a=auditors[p];uint256 slash=weight[hour][p]/10;if(slash>a.stake)slash=a.stake;a.stake-=slash;if(a.strikes<3)a.strikes++;token.safeTransfer(address(0xdead),slash);emit Slashed(p,slash);}
            if(consensus&&votes[hour][p]==winner){uint256 reward=available*weight[hour][p]/tally[hour][winner];earned[p]+=reward;rewardLiability+=reward;}}
        if(consensus)roots.setMatchRoot(hour,root,broken,venue);emit Finalized(hour,root,consensus);
    }
    /// @notice Withdraw the caller’s accrued reward tokens.
    function claimRewards() external nonReentrant {uint256 amount=earned[msg.sender];require(amount>0);earned[msg.sender]=0;rewardLiability-=amount;rewardToken.safeTransfer(msg.sender,amount);emit RewardClaimed(msg.sender,amount);}
}
contract FeeSplitter is ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable token;
    address public immutable workers;
    address public immutable treasury;
    address public immutable auditors;
    address public immutable burnVault;
    mapping(uint8=>uint256) public prices;
    mapping(bytes32=>uint256) public expiresAt;
    mapping(bytes32=>uint8) public planOf;
    event PlanPaid(bytes32 indexed crewId,address indexed payer,uint8 plan,uint8 months,uint256 amount);
    event Distributed(uint256 workers,uint256 treasury,uint256 auditors,uint256 burn);
    constructor(IERC20 usdc,address workers_,address treasury_,address auditors_,address burnVault_){require(workers_!=address(0)&&treasury_!=address(0)&&auditors_!=address(0)&&burnVault_!=address(0));token=usdc;workers=workers_;treasury=treasury_;auditors=auditors_;burnVault=burnVault_;prices[1]=29e6;prices[2]=79e6;}
    /// @notice Pay the immutable legacy plan price and split receipts.
    function payPlan(bytes32 crewId,uint8 plan,uint8 months_) external nonReentrant {require(crewId!=bytes32(0)&&prices[plan]>0&&months_>0&&months_<=12);require(expiresAt[crewId]<block.timestamp||planOf[crewId]==plan);uint256 amount=prices[plan]*months_;token.safeTransferFrom(msg.sender,address(this),amount);expiresAt[crewId]=(expiresAt[crewId]>block.timestamp?expiresAt[crewId]:block.timestamp)+uint256(months_)*30 days;planOf[crewId]=plan;emit PlanPaid(crewId,msg.sender,plan,months_,amount);_distribute();}
    /// @notice Distribute the complete payment-token balance to the four recipients.
    function distribute() external nonReentrant {_distribute();}
    function _distribute() internal {uint256 amount=token.balanceOf(address(this));if(amount==0)return;uint256 w=amount*8000/10000;uint256 a=amount*500/10000;uint256 b=amount*500/10000;uint256 t=amount-w-a-b;token.safeTransfer(workers,w);token.safeTransfer(treasury,t);token.safeTransfer(auditors,a);token.safeTransfer(burnVault,b);emit Distributed(w,t,a,b);}
}
contract BuyBurn is Ownable2Step,ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable usdc;
    IERC20 public immutable hive;
    mapping(address=>bool) public routers;
    event Burned(uint256 spent,uint256 tokens,bytes32 routeHash);
    constructor(address admin,IERC20 usdc_,IERC20 hive_) Ownable(admin){usdc=usdc_;hive=hive_;}
    event RouterSet(address indexed router,bool enabled);
    /// @notice Set governance approval for a deployed routing contract.
    function setRouter(address router,bool enabled) external onlyOwner {require(router.code.length>0);routers[router]=enabled;emit RouterSet(router,enabled);}
    /// @notice Trade the authorized amount and send received HIVE to the burn address.
    /// @dev The owner is the governance timelock, which has no minimum delay; anyone may execute a ready
    /// operation. The minimum output is fixed when governance schedules the call, so the call also carries a
    /// deadline: governance sets it shortly after scheduling, and a late execution reverts instead of trading at a
    /// stale price. Schedule a fresh operation with a current minimum if the window passes.
    // The balance delta is intentional: HIVE is the immutable fixed-supply ERC20.
    // Both the caller and router are governance-controlled. The sole swap entry
    // is nonReentrant; an allowance is scoped to one call and reset before payout.
    // slither-disable-next-line reentrancy-balance
    function execute(address router,uint256 amount,uint256 minimumOut,uint256 deadline,bytes calldata data) external onlyOwner nonReentrant {require(routers[router]&&amount>0&&minimumOut>0&&block.timestamp<=deadline);uint256 before_=hive.balanceOf(address(this));usdc.forceApprove(router,amount);(bool ok,)=router.call(data);require(ok);usdc.forceApprove(router,0);uint256 received=hive.balanceOf(address(this))-before_;require(received>=minimumOut);hive.safeTransfer(address(0xdead),received);emit Burned(amount,received,keccak256(data));}
}
