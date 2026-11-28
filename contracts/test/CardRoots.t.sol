// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;
import {MeasurementRegistry,SlipRoot} from "../src/HyperHive.sol";
import {Clock} from "./Accounting.t.sol";

contract CardRootsTest {
    Clock private constant clock=Clock(address(uint160(uint256(keccak256("hevm cheat code")))));
    function refused(SlipRoot roots,uint64 hour,bytes32 root,uint32 count) private {
        (bool ok,)=address(roots).call(abi.encodeCall(SlipRoot.postCardRoot,(hour,root,count)));require(!ok);
    }
    function testCardRootLifecycleAndSeparateSlipTree() public {
        clock.warp(100 hours);
        MeasurementRegistry registry=new MeasurementRegistry(address(this),address(this));
        SlipRoot roots=new SlipRoot(address(this),registry);
        bytes32 measurement=keccak256("measurement");
        bytes32 slip=keccak256("signed-slip");
        bytes32 card=keccak256(abi.encode("HyperHive/decision/v1",slip));
        bytes32 sibling=keccak256("second-card");
        bytes32 root=card<sibling?keccak256(abi.encodePacked(card,sibling)):keccak256(abi.encodePacked(sibling,card));
        bytes32[] memory path=new bytes32[](1);path[0]=sibling;
        require(!roots.verifyCard(98,card,path));
        refused(roots,98,root,2);
        registry.setPoster(address(this),measurement,keccak256("quote"));
        roots.postSlipRoot(98,slip,1,bytes32(0));
        roots.postCardRoot(98,root,2);
        {
            (bytes32 digest,uint32 count,uint64 postedAt,address poster)=roots.cardRoots(98);
            require(digest==root&&count==2&&postedAt==block.timestamp&&poster==address(this));
        }
        require(roots.lastCardHour()==98&&roots.lastHour()==98&&roots.lastRoot()==slip);
        require(roots.verifyCard(98,card,path)&&!roots.verifySlip(98,card,path));
        bytes32[] memory empty=new bytes32[](0);
        require(roots.verifySlip(98,slip,empty)&&!roots.verifyCard(98,slip,empty));
        refused(roots,98,root,2);
        refused(roots,97,root,2);
        refused(roots,100,root,2);
        refused(roots,99,root,0);
        roots.postCardRoot(99,bytes32(0),0);require(!roots.verifyCard(99,bytes32(0),empty));
        roots.postSlipRoot(99,bytes32(0),0,slip);
        registry.retire(measurement);clock.warp(102 hours);
        refused(roots,101,root,2);
    }
}
