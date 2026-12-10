// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {Quarry} from "./Quarry.sol";

/// @title Royal Seals: a confidential prize for finishing a chase
/// @notice An ERC-7984 token whose balances and transfers are encrypted. A chase that ended with a
///         route the contract checked earns its Quarry a hidden number of seals: drawn on chain with
///         encrypted randomness, so nobody but the player learns how many they won or hold.
///         An escape draws from a far higher range than a catch. A chase that ended by timeout earns
///         nothing, and each chase pays once. Only chases against the house hounds pay: when a player
///         or a friend runs the hounds, they could simply let the Quarry escape.
/// @dev Anyone may call `claim`: it reads the result from the Quarry contract and always pays the
///      chase's Quarry, so no server or owner decides who wins.
contract RoyalSeals is ERC7984, ZamaEthereumConfig {
    Quarry public immutable quarry;

    /// @notice An escape pays ESCAPE_MIN plus a draw below ESCAPE_SPREAD;
    ///         a catch, CAUGHT_MIN plus a draw below CAUGHT_SPREAD.
    uint64 public constant ESCAPE_MIN = 20;
    uint64 public constant ESCAPE_SPREAD = 32;
    uint64 public constant CAUGHT_MIN = 1;
    uint64 public constant CAUGHT_SPREAD = 8;

    /// @notice Chases that have been paid.
    mapping(uint256 matchId => bool paid) public claimed;

    event SealsClaimed(uint256 indexed matchId, address indexed player, bool escaped, euint64 amount);

    error NotFinished(uint256 matchId);
    error RouteNotChecked(uint256 matchId);
    error NoPrize(uint256 matchId);
    error AlreadyClaimed(uint256 matchId);

    constructor(Quarry quarry_) ERC7984("Royal Seals", "SEAL", "") {
        quarry = quarry_;
    }

    /// @notice Whole seals only.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    /// @notice Pay a finished chase's Quarry its hidden prize. The amount is readable by the player only.
    function claim(uint256 matchId) external returns (euint64 amount) {
        Quarry.Match memory m = quarry.getMatch(matchId);
        if (m.phase != Quarry.Phase.Ended) revert NotFinished(matchId);
        if (!m.routeChecked || !m.routeLegal) revert RouteNotChecked(matchId);
        bool escaped = m.outcome == Quarry.Outcome.Escaped;
        if (!escaped && m.outcome != Quarry.Outcome.Caught) revert NoPrize(matchId);
        // the house hounds play to win; hounds run by the player or a friend could just let them escape
        if (m.hounds != quarry.house() || m.quarry == m.hounds) revert NoPrize(matchId);
        if (claimed[matchId]) revert AlreadyClaimed(matchId);
        claimed[matchId] = true;

        euint64 draw = FHE.randEuint64(escaped ? ESCAPE_SPREAD : CAUGHT_SPREAD);
        amount = _mint(m.quarry, FHE.add(draw, escaped ? ESCAPE_MIN : CAUGHT_MIN));
        FHE.allowThis(amount);
        FHE.allow(amount, m.quarry);
        emit SealsClaimed(matchId, m.quarry, escaped, amount);
    }
}
