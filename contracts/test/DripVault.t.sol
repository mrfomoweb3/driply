// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DripVault} from "../src/DripVault.sol";

/// @dev Minimal ERC-20. `returnsBool = false` mimics USDT, which returns no data.
contract MockToken {
    string public name = "Mock";
    uint8 public decimals = 6;
    bool public returnsBool;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(bool returnsBool_) {
        returnsBool = returnsBool_;
    }

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        _ret();
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[t] += a;
        _ret();
        return true;
    }

    /// @dev When mimicking USDT, return zero bytes instead of a bool.
    function _ret() private view {
        if (!returnsBool) {
            assembly {
                return(0, 0)
            }
        }
    }
}

contract DripVaultTest is Test {
    DripVault vault;
    MockToken usdt;

    address sender = address(0xA11CE);
    address recipient = address(0xB0B);
    address stranger = address(0xBAD);

    // 100 USDT (6dp) unlocking over 100 seconds.
    uint256 constant AMOUNT = 100e6;
    uint256 constant RATE = 1e6;

    function setUp() public {
        vault = new DripVault();
        usdt = new MockToken(false); // USDT-style: no return data
        usdt.mint(sender, 1_000e6);
        vm.deal(sender, 100 ether);
        vm.prank(sender);
        usdt.approve(address(vault), type(uint256).max);
    }

    function _newTokenDrip() internal returns (uint256 id) {
        vm.prank(sender);
        id = vault.createDrip(recipient, address(usdt), RATE, AMOUNT);
    }

    /*//////////////////////////////////////////////////////////////
                                 CREATE
    //////////////////////////////////////////////////////////////*/

    function test_createPullsFundsAndIndexesBothSides() public {
        uint256 id = _newTokenDrip();

        assertEq(usdt.balanceOf(address(vault)), AMOUNT, "vault funded");
        assertEq(vault.claimable(id), 0, "nothing unlocked at t0");

        DripVault.Drip memory d = vault.getDrip(id);
        assertEq(d.sender, sender);
        assertEq(d.recipient, recipient);
        assertEq(d.deposited, AMOUNT);

        assertEq(vault.dripsSentBy(sender)[0], id, "indexed for sender");
        assertEq(vault.dripsReceivedBy(recipient)[0], id, "indexed for recipient");
    }

    function test_createNativeRequiresMatchingValue() public {
        vm.prank(sender);
        vm.expectRevert(DripVault.NativeValueMismatch.selector);
        vault.createDrip{value: 1 ether}(recipient, address(0), RATE, 2 ether);
    }

    function test_createRejectsSelfZeroAndZeroRate() public {
        vm.startPrank(sender);
        vm.expectRevert(DripVault.BadRecipient.selector);
        vault.createDrip(sender, address(usdt), RATE, AMOUNT);
        vm.expectRevert(DripVault.BadRecipient.selector);
        vault.createDrip(address(0), address(usdt), RATE, AMOUNT);
        vm.expectRevert(DripVault.BadRate.selector);
        vault.createDrip(recipient, address(usdt), 0, AMOUNT);
        vm.stopPrank();
    }

    /*//////////////////////////////////////////////////////////////
                            UNLOCK + CLAIM
    //////////////////////////////////////////////////////////////*/

    function test_unlocksLinearlyAndCapsAtDeposit() public {
        uint256 id = _newTokenDrip();

        skip(10);
        assertEq(vault.claimable(id), 10e6, "10s -> 10 USDT");

        skip(90);
        assertEq(vault.claimable(id), AMOUNT, "fully unlocked");

        skip(10_000);
        assertEq(vault.claimable(id), AMOUNT, "never exceeds deposit");
        assertEq(vault.locked(id), 0);
    }

    function test_recipientClaimsAndUnclaimedKeepsAccruing() public {
        uint256 id = _newTokenDrip();

        skip(10);
        vm.prank(recipient);
        vault.claim(id);
        assertEq(usdt.balanceOf(recipient), 10e6);
        assertEq(vault.claimable(id), 0, "drained to zero");

        // Skipping a claim loses nothing: it simply accumulates.
        skip(30);
        assertEq(vault.claimable(id), 30e6, "accrual continues after a claim");
        vm.prank(recipient);
        vault.claim(id);
        assertEq(usdt.balanceOf(recipient), 40e6);
    }

    function test_onlyRecipientCanClaim() public {
        uint256 id = _newTokenDrip();
        skip(10);
        vm.prank(stranger);
        vm.expectRevert(DripVault.NotRecipient.selector);
        vault.claim(id);
        vm.prank(sender);
        vm.expectRevert(DripVault.NotRecipient.selector);
        vault.claim(id);
    }

    function test_claimRevertsWhenNothingUnlocked() public {
        uint256 id = _newTokenDrip();
        vm.prank(recipient);
        vm.expectRevert(DripVault.NothingToClaim.selector);
        vault.claim(id);
    }

    /*//////////////////////////////////////////////////////////////
                                 TOP UP
    //////////////////////////////////////////////////////////////*/

    /// @dev The important one: while a drip sits fully drained, time must not
    ///      bank up as a claimable debt that a later top-up instantly releases.
    function test_topUpDoesNotRetroactivelyUnlockIdleTime() public {
        uint256 id = _newTokenDrip();

        skip(100); // fully unlocked
        assertEq(vault.claimable(id), AMOUNT);

        skip(500); // 500s idle at the cap

        vm.prank(sender);
        usdt.approve(address(vault), type(uint256).max);
        vm.prank(sender);
        vault.topUp(id, 50e6);

        assertEq(vault.claimable(id), AMOUNT, "idle time must not unlock the top-up");

        skip(20);
        assertEq(vault.claimable(id), AMOUNT + 20e6, "top-up unlocks at the normal rate");
    }

    function test_topUpExtendsTheStream() public {
        uint256 id = _newTokenDrip();
        skip(50);
        vm.prank(sender);
        vault.topUp(id, 100e6);
        // 200 deposited, 50 unlocked so far -> 150 still locked.
        assertEq(vault.locked(id), 150e6);
        assertEq(vault.unlockedFullyAt(id), block.timestamp + 150);
    }

    /*//////////////////////////////////////////////////////////////
                             PAUSE / RESUME
    //////////////////////////////////////////////////////////////*/

    function test_pauseFreezesAccrualAndResumeRestartsIt() public {
        uint256 id = _newTokenDrip();

        skip(10);
        vm.prank(sender);
        vault.setPaused(id, true);

        skip(1_000);
        assertEq(vault.claimable(id), 10e6, "frozen while paused");

        // Already-unlocked funds stay claimable during a pause.
        vm.prank(recipient);
        vault.claim(id);
        assertEq(usdt.balanceOf(recipient), 10e6);

        vm.prank(sender);
        vault.setPaused(id, false);
        skip(5);
        assertEq(vault.claimable(id), 5e6, "resumes from now, not from the pause");
    }

    function test_onlySenderControlsPause() public {
        uint256 id = _newTokenDrip();
        vm.prank(recipient);
        vm.expectRevert(DripVault.NotSender.selector);
        vault.setPaused(id, true);
    }

    /*//////////////////////////////////////////////////////////////
                                 CANCEL
    //////////////////////////////////////////////////////////////*/

    function test_cancelRefundsUnvestedAndLeavesUnlockedClaimable() public {
        uint256 id = _newTokenDrip();
        skip(30);

        uint256 before = usdt.balanceOf(sender);
        vm.prank(sender);
        uint256 refunded = vault.cancel(id);

        assertEq(refunded, 70e6, "unvested returns to sender");
        assertEq(usdt.balanceOf(sender), before + 70e6);
        assertEq(vault.claimable(id), 30e6, "recipient keeps what unlocked");

        skip(1_000);
        assertEq(vault.claimable(id), 30e6, "no further accrual after cancel");

        vm.prank(recipient);
        vault.claim(id);
        assertEq(usdt.balanceOf(recipient), 30e6);
        assertEq(usdt.balanceOf(address(vault)), 0, "vault fully settled");
    }

    function test_cancelAfterFullUnlockRefundsNothing() public {
        uint256 id = _newTokenDrip();
        skip(200);
        vm.prank(sender);
        assertEq(vault.cancel(id), 0);
        assertEq(vault.claimable(id), AMOUNT);
    }

    function test_cancelledDripRejectsTopUpAndPause() public {
        uint256 id = _newTokenDrip();
        vm.startPrank(sender);
        vault.cancel(id);
        vm.expectRevert(DripVault.DripIsCancelled.selector);
        vault.topUp(id, 1e6);
        vm.expectRevert(DripVault.DripIsCancelled.selector);
        vault.setPaused(id, false);
        vm.stopPrank();
    }

    function test_onlySenderCancels() public {
        uint256 id = _newTokenDrip();
        vm.prank(recipient);
        vm.expectRevert(DripVault.NotSender.selector);
        vault.cancel(id);
    }

    /*//////////////////////////////////////////////////////////////
                            NATIVE COIN PATH
    //////////////////////////////////////////////////////////////*/

    function test_nativeDripEndToEnd() public {
        vm.prank(sender);
        uint256 id = vault.createDrip{value: 10 ether}(recipient, address(0), 1 ether, 10 ether);

        skip(3);
        assertEq(vault.claimable(id), 3 ether);

        vm.prank(recipient);
        vault.claim(id);
        assertEq(recipient.balance, 3 ether);

        vm.prank(sender);
        vault.cancel(id);
        assertEq(address(vault).balance, 0, "vault drained on settle");
    }

    /*//////////////////////////////////////////////////////////////
                              MISC / SAFETY
    //////////////////////////////////////////////////////////////*/

    /// @dev USDT on mainnet returns no data from transfer/transferFrom.
    function test_worksWithNonStandardUsdtStyleToken() public {
        uint256 id = _newTokenDrip();
        skip(5);
        vm.prank(recipient);
        vault.claim(id);
        assertEq(usdt.balanceOf(recipient), 5e6, "no-return-data token handled");
    }

    function test_standardBoolReturningTokenAlsoWorks() public {
        MockToken std = new MockToken(true);
        std.mint(sender, 100e6);
        vm.startPrank(sender);
        std.approve(address(vault), type(uint256).max);
        uint256 id = vault.createDrip(recipient, address(std), RATE, AMOUNT);
        vm.stopPrank();
        skip(5);
        vm.prank(recipient);
        vault.claim(id);
        assertEq(std.balanceOf(recipient), 5e6);
    }

    function test_unknownDripIdReverts() public {
        vm.expectRevert(DripVault.NoSuchDrip.selector);
        vault.claimable(99);
    }

    function test_unlockedFullyAtCountsDownAndZeroesWhenPaused() public {
        uint256 id = _newTokenDrip();
        assertEq(vault.unlockedFullyAt(id), block.timestamp + 100);
        vm.prank(sender);
        vault.setPaused(id, true);
        assertEq(vault.unlockedFullyAt(id), 0, "no ETA while paused");
    }

    /// @dev Accrual must stay correct for any elapsed time and rate.
    function testFuzz_claimableNeverExceedsDeposit(uint96 rate, uint32 elapsed) public {
        vm.assume(rate > 0);
        vm.prank(sender);
        uint256 id = vault.createDrip(recipient, address(usdt), rate, AMOUNT);
        skip(elapsed);
        assertLe(vault.claimable(id), AMOUNT);
    }

    function testFuzz_claimedPlusLockedIsConserved(uint32 t1, uint32 t2) public {
        uint256 id = _newTokenDrip();
        skip(t1);
        uint256 c = vault.claimable(id);
        if (c > 0) {
            vm.prank(recipient);
            vault.claim(id);
        }
        skip(t2);
        DripVault.Drip memory d = vault.getDrip(id);
        assertEq(
            usdt.balanceOf(recipient) + usdt.balanceOf(address(vault)),
            d.deposited,
            "no value created or destroyed"
        );
    }
}
