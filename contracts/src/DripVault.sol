// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title DripVault - allowance-style streaming of family support money
/// @notice A sender locks funds into a "drip". The recipient can only withdraw
///         what has unlocked so far, at a rate the sender sets. Unclaimed
///         balance accumulates and is never lost. The sender can top up, pause,
///         resume, or cancel; cancelling returns only the *unvested* remainder
///         and leaves everything already unlocked claimable by the recipient.
/// @dev No owner, no admin, no upgradeability, no protocol fee. The contract
///      custodies funds only for the duration of a drip.
contract DripVault {
    /*//////////////////////////////////////////////////////////////
                                 TYPES
    //////////////////////////////////////////////////////////////*/

    struct Drip {
        address sender;
        address recipient;
        /// @dev address(0) means the chain's native coin (ETH), otherwise ERC-20.
        address token;
        /// @dev Total ever deposited, in the token's smallest unit.
        uint256 deposited;
        /// @dev Total ever claimed by the recipient.
        uint256 claimed;
        /// @dev Unlock rate in smallest-units per second.
        uint256 ratePerSecond;
        /// @dev Amount already accrued as of `lastAccrual` (or as of the pause).
        uint256 vestedSnapshot;
        /// @dev Timestamp accrual last restarted from.
        uint64 lastAccrual;
        uint64 createdAt;
        bool paused;
        bool cancelled;
    }

    /*//////////////////////////////////////////////////////////////
                                 STORAGE
    //////////////////////////////////////////////////////////////*/

    Drip[] private _drips;

    /// @notice Drip ids created by an address, so the UI can enumerate without an indexer.
    mapping(address => uint256[]) private _sent;
    /// @notice Drip ids addressed to an address.
    mapping(address => uint256[]) private _received;

    uint256 private _lock = 1;

    /*//////////////////////////////////////////////////////////////
                                 EVENTS
    //////////////////////////////////////////////////////////////*/

    event DripCreated(
        uint256 indexed dripId,
        address indexed sender,
        address indexed recipient,
        address token,
        uint256 amount,
        uint256 ratePerSecond
    );
    event DripFunded(uint256 indexed dripId, address indexed from, uint256 amount);
    event DripClaimed(uint256 indexed dripId, address indexed recipient, uint256 amount);
    event DripPaused(uint256 indexed dripId, bool paused);
    event DripCancelled(uint256 indexed dripId, uint256 refunded, uint256 leftForRecipient);

    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    error NotSender();
    error NotRecipient();
    error BadRecipient();
    error BadRate();
    error NoAmount();
    error DripIsCancelled();
    error NothingToClaim();
    error AlreadyInThatState();
    error NativeValueMismatch();
    error TransferFailed();
    error Reentrancy();
    error NoSuchDrip();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier exists(uint256 dripId) {
        if (dripId >= _drips.length) revert NoSuchDrip();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                              CREATE / FUND
    //////////////////////////////////////////////////////////////*/

    /// @notice Create a drip and fund it in a single transaction.
    /// @param recipient Who may claim the unlocked balance.
    /// @param token ERC-20 address, or address(0) for the native coin.
    /// @param ratePerSecond How much unlocks each second, in smallest units.
    /// @param amount Initial deposit. For native drips this must equal msg.value.
    /// @return dripId Identifier of the new drip.
    function createDrip(address recipient, address token, uint256 ratePerSecond, uint256 amount)
        external
        payable
        nonReentrant
        returns (uint256 dripId)
    {
        if (recipient == address(0) || recipient == msg.sender) revert BadRecipient();
        if (ratePerSecond == 0) revert BadRate();
        if (amount == 0) revert NoAmount();

        uint256 received = _pullFunds(token, amount);

        dripId = _drips.length;
        _drips.push(
            Drip({
                sender: msg.sender,
                recipient: recipient,
                token: token,
                deposited: received,
                claimed: 0,
                ratePerSecond: ratePerSecond,
                vestedSnapshot: 0,
                lastAccrual: uint64(block.timestamp),
                createdAt: uint64(block.timestamp),
                paused: false,
                cancelled: false
            })
        );

        _sent[msg.sender].push(dripId);
        _received[recipient].push(dripId);

        emit DripCreated(dripId, msg.sender, recipient, token, received, ratePerSecond);
    }

    /// @notice Add more funds to an existing drip. Anyone may top up.
    function topUp(uint256 dripId, uint256 amount) external payable nonReentrant exists(dripId) {
        Drip storage d = _drips[dripId];
        if (d.cancelled) revert DripIsCancelled();
        if (amount == 0) revert NoAmount();

        // Bank the accrual so far, otherwise the new headroom would let the
        // stream retroactively unlock time it spent capped at the old balance.
        _accrue(d);

        uint256 received = _pullFunds(d.token, amount);
        d.deposited += received;

        emit DripFunded(dripId, msg.sender, received);
    }

    /*//////////////////////////////////////////////////////////////
                                  CLAIM
    //////////////////////////////////////////////////////////////*/

    /// @notice Withdraw everything unlocked so far. Recipient only.
    function claim(uint256 dripId) external nonReentrant exists(dripId) returns (uint256 amount) {
        Drip storage d = _drips[dripId];
        if (msg.sender != d.recipient) revert NotRecipient();

        _accrue(d);
        amount = d.vestedSnapshot - d.claimed;
        if (amount == 0) revert NothingToClaim();

        d.claimed += amount;
        _push(d.token, d.recipient, amount);

        emit DripClaimed(dripId, d.recipient, amount);
    }

    /*//////////////////////////////////////////////////////////////
                             SENDER CONTROLS
    //////////////////////////////////////////////////////////////*/

    /// @notice Stop or restart the unlock clock. Already-unlocked funds stay claimable.
    function setPaused(uint256 dripId, bool paused_) external exists(dripId) {
        Drip storage d = _drips[dripId];
        if (msg.sender != d.sender) revert NotSender();
        if (d.cancelled) revert DripIsCancelled();
        if (d.paused == paused_) revert AlreadyInThatState();

        _accrue(d);
        d.paused = paused_;
        // _accrue already reset lastAccrual to now, so resuming starts clean.

        emit DripPaused(dripId, paused_);
    }

    /// @notice End the drip. The unvested remainder returns to the sender; the
    ///         recipient keeps whatever had already unlocked.
    function cancel(uint256 dripId) external nonReentrant exists(dripId) returns (uint256 refunded) {
        Drip storage d = _drips[dripId];
        if (msg.sender != d.sender) revert NotSender();
        if (d.cancelled) revert DripIsCancelled();

        _accrue(d);

        uint256 vested = d.vestedSnapshot;
        refunded = d.deposited - vested;

        // Cap future accrual at what is already vested.
        d.deposited = vested;
        d.cancelled = true;
        d.paused = true;

        if (refunded > 0) _push(d.token, d.sender, refunded);

        emit DripCancelled(dripId, refunded, vested - d.claimed);
    }

    /*//////////////////////////////////////////////////////////////
                                  VIEWS
    //////////////////////////////////////////////////////////////*/

    /// @notice How much the recipient could withdraw right now.
    function claimable(uint256 dripId) public view exists(dripId) returns (uint256) {
        Drip storage d = _drips[dripId];
        return _vestedAt(d, block.timestamp) - d.claimed;
    }

    /// @notice Funds still locked, i.e. not yet unlocked to the recipient.
    function locked(uint256 dripId) external view exists(dripId) returns (uint256) {
        Drip storage d = _drips[dripId];
        return d.deposited - _vestedAt(d, block.timestamp);
    }

    /// @notice Unix timestamp at which the whole balance will have unlocked.
    ///         Returns 0 while paused or cancelled (the clock is not running).
    function unlockedFullyAt(uint256 dripId) external view exists(dripId) returns (uint256) {
        Drip storage d = _drips[dripId];
        if (d.paused || d.cancelled) return 0;
        uint256 remaining = d.deposited - _vestedAt(d, block.timestamp);
        if (remaining == 0) return block.timestamp;
        return block.timestamp + _ceilDiv(remaining, d.ratePerSecond);
    }

    function getDrip(uint256 dripId) external view exists(dripId) returns (Drip memory) {
        return _drips[dripId];
    }

    function dripCount() external view returns (uint256) {
        return _drips.length;
    }

    function dripsSentBy(address sender) external view returns (uint256[] memory) {
        return _sent[sender];
    }

    function dripsReceivedBy(address recipient) external view returns (uint256[] memory) {
        return _received[recipient];
    }

    /*//////////////////////////////////////////////////////////////
                                INTERNALS
    //////////////////////////////////////////////////////////////*/

    /// @dev Vested amount at `ts`, capped at the deposited balance.
    function _vestedAt(Drip storage d, uint256 ts) private view returns (uint256) {
        uint256 vested = d.vestedSnapshot;
        if (!d.paused && !d.cancelled && ts > d.lastAccrual) {
            unchecked {
                vested += d.ratePerSecond * (ts - d.lastAccrual);
            }
        }
        return vested > d.deposited ? d.deposited : vested;
    }

    /// @dev Bank accrual into the snapshot and restart the clock from now.
    function _accrue(Drip storage d) private {
        d.vestedSnapshot = _vestedAt(d, block.timestamp);
        d.lastAccrual = uint64(block.timestamp);
    }

    /// @dev Take `amount` from msg.sender. Returns the amount actually received,
    ///      which can differ from `amount` for fee-on-transfer tokens.
    function _pullFunds(address token, uint256 amount) private returns (uint256) {
        if (token == address(0)) {
            if (msg.value != amount) revert NativeValueMismatch();
            return amount;
        }
        if (msg.value != 0) revert NativeValueMismatch();
        uint256 before = _balanceOf(token);
        _safeCall(token, abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount));
        return _balanceOf(token) - before;
    }

    function _push(address token, address to, uint256 amount) private {
        if (token == address(0)) {
            (bool ok,) = payable(to).call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _safeCall(token, abi.encodeWithSelector(0xa9059cbb, to, amount));
        }
    }

    function _balanceOf(address token) private view returns (uint256) {
        (bool ok, bytes memory data) =
            token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (!ok || data.length < 32) revert TransferFailed();
        return abi.decode(data, (uint256));
    }

    /// @dev ERC-20 call that tolerates tokens returning nothing (e.g. USDT).
    function _safeCall(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _ceilDiv(uint256 a, uint256 b) private pure returns (uint256) {
        return (a + b - 1) / b;
    }
}
