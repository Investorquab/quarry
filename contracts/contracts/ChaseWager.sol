// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {RoyalSeals} from "./RoyalSeals.sol";
import {Quarry} from "./Quarry.sol";

/// @title Chase wagers: secret Royal Seals stakes on a chase between two friends
/// @notice In a friend chase (one player hides, the other runs the hounds), each side may stake seals
///         before the chase gets going. Stakes are encrypted: neither friend learns what the other put in.
///         Only the matching part is at risk: the smaller of the two stakes, worked out under encryption.
///         When the chase ends and its route is checked, the winner gets their own stake back plus that
///         much of the loser's; the loser gets back whatever they staked above it. If only one side
///         staked, it is refunded. Nobody, this contract included, ever sees an amount in the clear.
/// @dev Escrow through ERC-7984 operators: a player first calls `seals.setOperator(wager, until)`, then
///      `stake`. A stake above the player's balance moves nothing (ERC-7984 transfers zero instead of
///      reverting), so it counts as a zero stake: an empty bluff wins nothing.
contract ChaseWager is ZamaEthereumConfig {
    Quarry public immutable quarry;
    RoyalSeals public immutable seals;

    struct Wager {
        euint64 quarryStake;
        euint64 houndsStake;
        bool quarryIn;
        bool houndsIn;
        bool settled;
    }

    mapping(uint256 matchId => Wager wager) internal _wagers;

    event Staked(uint256 indexed matchId, address indexed player, bool quarrySide);
    /// @notice `winner` is address(0) when the stake was refunded (only one side staked).
    event WagerSettled(uint256 indexed matchId, address winner);

    error NotFriendChase(uint256 matchId);
    error NotAPlayer(uint256 matchId);
    error StakesClosed(uint256 matchId);
    error AlreadyStaked(uint256 matchId);
    error NotSettleable(uint256 matchId);
    error AlreadySettled(uint256 matchId);
    error NothingStaked(uint256 matchId);

    constructor(RoyalSeals seals_) {
        seals = seals_;
        quarry = seals_.quarry();
    }

    /// @notice Stake a secret number of seals on chase `matchId`, as its Quarry or its hounds. Open in round
    ///         1 only, before the hounds' first turn is settled, so nobody stakes knowing how it is going.
    function stake(uint256 matchId, externalEuint64 amount, bytes calldata proof) external returns (euint64 staked) {
        Quarry.Match memory m = quarry.getMatch(matchId);
        _requireFriendChase(matchId, m);
        if (m.round != 1 || (m.phase != Quarry.Phase.QuarryTurn && m.phase != Quarry.Phase.HoundTurn))
            revert StakesClosed(matchId);
        bool quarrySide = msg.sender == m.quarry;
        if (!quarrySide && msg.sender != m.hounds) revert NotAPlayer(matchId);
        Wager storage w = _wagers[matchId];
        if (quarrySide ? w.quarryIn : w.houndsIn) revert AlreadyStaked(matchId);

        euint64 asked = FHE.fromExternal(amount, proof);
        FHE.allowTransient(asked, address(seals));
        // the token lets both sides of a transfer read the amount moved: this contract and the player
        staked = seals.confidentialTransferFrom(msg.sender, address(this), asked);
        if (quarrySide) {
            w.quarryStake = staked;
            w.quarryIn = true;
        } else {
            w.houndsStake = staked;
            w.houndsIn = true;
        }
        emit Staked(matchId, msg.sender, quarrySide);
    }

    /// @notice Pay out a finished chase's wager. Anyone may call it, once the route has been checked.
    function settle(uint256 matchId) external returns (address winner) {
        Quarry.Match memory m = quarry.getMatch(matchId);
        if (m.phase != Quarry.Phase.Ended || !m.routeChecked) revert NotSettleable(matchId);
        Wager storage w = _wagers[matchId];
        if (w.settled) revert AlreadySettled(matchId);
        if (!w.quarryIn && !w.houndsIn) revert NothingStaked(matchId);
        w.settled = true;

        if (!(w.quarryIn && w.houndsIn)) {
            // the other side never staked: nothing was at risk
            if (w.quarryIn) _pay(m.quarry, w.quarryStake);
            else _pay(m.hounds, w.houndsStake);
            emit WagerSettled(matchId, address(0));
            return address(0);
        }

        winner = quarryWins(m) ? m.quarry : m.hounds;
        address loser = winner == m.quarry ? m.hounds : m.quarry;
        (euint64 winStake, euint64 loseStake) = winner == m.quarry
            ? (w.quarryStake, w.houndsStake)
            : (w.houndsStake, w.quarryStake);
        euint64 atRisk = FHE.min(winStake, loseStake);
        _pay(winner, FHE.add(winStake, atRisk));
        _pay(loser, FHE.sub(loseStake, atRisk));
        emit WagerSettled(matchId, winner);
    }

    /// @notice The Quarry wins by escaping with a legal route, or when the hounds stall; otherwise the hounds.
    function quarryWins(Quarry.Match memory m) public pure returns (bool) {
        if (m.outcome == Quarry.Outcome.HoundsTimedOut) return true;
        return m.outcome == Quarry.Outcome.Escaped && m.routeLegal;
    }

    /// @notice A side's stake (a handle only that side can decrypt), and whether each side is in.
    function getWager(
        uint256 matchId
    ) external view returns (euint64 quarryStake, euint64 houndsStake, bool quarryIn, bool houndsIn, bool settled) {
        Wager storage w = _wagers[matchId];
        return (w.quarryStake, w.houndsStake, w.quarryIn, w.houndsIn, w.settled);
    }

    function _requireFriendChase(uint256 matchId, Quarry.Match memory m) internal view {
        // the house hounds are a bot, and a player can't wager against themselves
        if (m.quarry == address(0) || m.hounds == quarry.house() || m.hounds == m.quarry)
            revert NotFriendChase(matchId);
    }

    function _pay(address to, euint64 amount) internal {
        FHE.allowTransient(amount, address(seals));
        seals.confidentialTransfer(to, amount);
    }
}
