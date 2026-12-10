// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, euint64, ebool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Quarry: a hide-and-seek chase on a hidden map
/// @notice One player (the Quarry) moves in secret on an 8x8 map. Three hounds move in the open.
///         The Quarry picks its den in secret, and every turn is two secret steps: the second counts only
///         on a dash, and whether it was a dash is secret too. The contract checks every secret move is
///         legal without seeing it, answers sniffs privately, reveals one "caught or not" bit per round
///         with a KMS proof, breaks the Quarry's cover on set rounds, and at the end publishes the whole
///         route and every sniff answer, so anyone can check both sides played by the rules.
/// @dev Cell index = y * 8 + x. Directions: 0 north, 1 south, 2 west, 3 east, anything else holds.
contract Quarry is ZamaEthereumConfig {
    // ---------------------------------------------------------------- types

    enum Phase {
        None,
        QuarryTurn,
        HoundTurn,
        Settling,
        Ended
    }

    enum Outcome {
        None,
        Escaped,
        Caught,
        QuarryTimedOut,
        HoundsTimedOut
    }

    struct Match {
        address quarry;
        address hounds;
        Phase phase;
        Outcome outcome;
        uint8 round;
        uint8[3] houndCells;
        uint64 lastAction;
        bool routeChecked;
        bool routeLegal;
        euint8 pos;
        euint8 den;
        ebool caught;
        euint8 coverPos;
        euint8 dashesLeft;
    }

    // ---------------------------------------------------------------- map and settings

    uint8 internal constant NO_SNIFF = 255;
    uint8 internal constant CELLS = 64;
    uint8 internal constant DENS = 8;

    /// @notice Bit i set means cell i is a wall.
    uint64 public immutable walls;
    uint8 public immutable rounds;
    /// @notice Bit r set means the Quarry's cover breaks at the end of round r.
    uint16 public immutable coverRounds;
    uint8 public immutable dashes;
    uint8 public immutable sniffRadius;
    uint8 public immutable houndSteps;
    uint64 public immutable turnTimeout;

    uint8[8] internal _dens;
    uint8[3] internal _houndStarts;

    address public owner;
    /// @notice The default hound controller (the house bots) for solo matches.
    address public house;

    // ---------------------------------------------------------------- state

    uint256 public matchCount;
    mapping(uint256 matchId => Match match_) internal _matches;
    /// @dev Encrypted cell after each secret step (a dash adds two). Revealed when the match ends.
    mapping(uint256 matchId => euint8[] cells) internal _steps;
    /// @dev The round each step was taken in.
    mapping(uint256 matchId => uint8[] rounds_) internal _stepRounds;
    /// @dev Where the hounds stood when the Quarry moved in a round (used by the route check).
    mapping(uint256 matchId => mapping(uint8 round => uint8[3])) internal _houndsAtRound;
    /// @dev The sniff answer of a round, decryptable only by the hound controller.
    mapping(uint256 matchId => mapping(uint8 round => ebool)) internal _sniffs;

    // ---------------------------------------------------------------- events

    event MatchCreated(uint256 indexed matchId, address indexed quarry, address indexed hounds);
    event QuarryMoved(uint256 indexed matchId, uint8 round);
    event HoundsMoved(uint256 indexed matchId, uint8 round, uint8[3] cells, uint8 sniffer);
    event Sniffed(uint256 indexed matchId, uint8 round, uint8 hound, bytes32 answer);
    event RoundSettled(uint256 indexed matchId, uint8 round, bool caught);
    event BrokeCover(uint256 indexed matchId, uint8 round, uint8 cell);
    event MatchEnded(uint256 indexed matchId, Outcome outcome, uint8 round);
    event RouteChecked(uint256 indexed matchId, bool legal, uint8 den, uint8[] cells, uint8[] stepRounds);
    event HouseChanged(address house);

    // ---------------------------------------------------------------- errors

    error NotQuarry();
    error NotHounds();
    error WrongPhase(Phase expected, Phase actual);
    error IllegalHoundMove(uint8 hound, uint8 from, uint8 to);
    error BadSniffer();
    error NoHouse();
    error NotOwner();
    error NotTimedOut();
    error AlreadyChecked();
    error BadCleartexts();
    error BadConfig();

    // ---------------------------------------------------------------- setup

    struct Config {
        uint64 walls;
        uint8[8] dens;
        uint8[3] houndStarts;
        uint8 rounds;
        uint16 coverRounds;
        uint8 dashes;
        uint8 sniffRadius;
        uint8 houndSteps;
        uint64 turnTimeout;
    }

    constructor(Config memory cfg, address house_) {
        if (cfg.rounds == 0 || cfg.rounds > 15 || cfg.houndSteps == 0 || cfg.houndSteps > 2) revert BadConfig();
        for (uint256 i = 0; i < DENS; i++) {
            if (cfg.dens[i] >= CELLS || _isWallIn(cfg.walls, cfg.dens[i])) revert BadConfig();
        }
        for (uint256 i = 0; i < 3; i++) {
            if (cfg.houndStarts[i] >= CELLS || _isWallIn(cfg.walls, cfg.houndStarts[i])) revert BadConfig();
        }
        walls = cfg.walls;
        _dens = cfg.dens;
        _houndStarts = cfg.houndStarts;
        rounds = cfg.rounds;
        coverRounds = cfg.coverRounds;
        dashes = cfg.dashes;
        sniffRadius = cfg.sniffRadius;
        houndSteps = cfg.houndSteps;
        turnTimeout = cfg.turnTimeout;
        owner = msg.sender;
        house = house_;
    }

    function setHouse(address house_) external {
        if (msg.sender != owner) revert NotOwner();
        house = house_;
        emit HouseChanged(house_);
    }

    // ---------------------------------------------------------------- the Quarry

    /// @notice Start a match as the Quarry. `hounds` controls the three hounds; address(0) means the house.
    ///         `den` is your choice of the eight dens, encrypted: an index from 0 to 7 (anything else is
    ///         den 0). Only you can decrypt where you start.
    function createMatch(address hounds, externalEuint8 den, bytes calldata proof) external returns (uint256 matchId) {
        address controller = hounds == address(0) ? house : hounds;
        if (controller == address(0)) revert NoHouse();
        matchId = ++matchCount;
        Match storage m = _matches[matchId];
        m.quarry = msg.sender;
        m.hounds = controller;
        m.phase = Phase.QuarryTurn;
        m.round = 1;
        m.houndCells = _houndStarts;
        m.lastAction = uint64(block.timestamp);

        euint8 pick = FHE.fromExternal(den, proof);
        euint8 cellOf = FHE.asEuint8(_dens[0]);
        for (uint8 i = 1; i < DENS; i++) cellOf = FHE.select(FHE.eq(pick, i), FHE.asEuint8(_dens[i]), cellOf);
        m.den = cellOf;
        m.pos = cellOf;
        FHE.allowThis(cellOf);
        FHE.allow(cellOf, msg.sender);

        euint8 left = FHE.asEuint8(dashes);
        FHE.allowThis(left);
        FHE.allow(left, msg.sender);
        m.dashesLeft = left;

        emit MatchCreated(matchId, msg.sender, controller);
    }

    /// @notice Your turn: two secret steps. The first always counts (a hold stays put). The second
    ///         counts only as a dash: when it is a direction (not a hold) and you have a dash left. Whether
    ///         you dashed, and how many dashes you have left, stay secret until the end. Illegal steps
    ///         leave you where you are; nobody learns which.
    function move(uint256 matchId, externalEuint8 first, externalEuint8 second, bytes calldata proof) external {
        Match storage m = _quarryTurn(matchId);
        _turn(matchId, m, FHE.fromExternal(first, proof), FHE.fromExternal(second, proof));
    }

    // ---------------------------------------------------------------- the hounds

    /// @notice Move the three hounds (in the open) and optionally sniff with one of them.
    ///         Produces the round's "caught" bit, publicly decryptable, and on cover rounds the Quarry's cell.
    function houndTurn(uint256 matchId, uint8[3] calldata cells, uint8 sniffer) external {
        Match storage m = _matches[matchId];
        if (msg.sender != m.hounds) revert NotHounds();
        _expectPhase(m, Phase.HoundTurn);
        if (sniffer != NO_SNIFF && sniffer > 2) revert BadSniffer();

        for (uint8 i = 0; i < 3; i++) {
            if (!_houndCanReach(m.houndCells[i], cells[i])) revert IllegalHoundMove(i, m.houndCells[i], cells[i]);
        }
        m.houndCells = cells;

        ebool caught = FHE.or(FHE.or(FHE.eq(m.pos, cells[0]), FHE.eq(m.pos, cells[1])), FHE.eq(m.pos, cells[2]));
        FHE.allowThis(caught);
        FHE.makePubliclyDecryptable(caught);
        m.caught = caught;

        if (sniffer != NO_SNIFF) {
            ebool near = _within(m.pos, cells[sniffer], sniffRadius);
            FHE.allowThis(near);
            FHE.allow(near, m.hounds);
            _sniffs[matchId][m.round] = near;
            emit Sniffed(matchId, m.round, sniffer, FHE.toBytes32(near));
        }

        if (_isCoverRound(m.round)) {
            FHE.makePubliclyDecryptable(m.pos);
            m.coverPos = m.pos;
        }

        m.phase = Phase.Settling;
        m.lastAction = uint64(block.timestamp);
        emit HoundsMoved(matchId, m.round, cells, sniffer);
    }

    // ---------------------------------------------------------------- settling (anyone)

    /// @notice Publish the round's result with the KMS decryption proof. Anyone may call it.
    ///         On cover rounds the cleartexts are (caught, cell); otherwise (caught).
    function settleRound(uint256 matchId, bytes calldata cleartexts, bytes calldata proof) external {
        Match storage m = _matches[matchId];
        _expectPhase(m, Phase.Settling);
        _settle(matchId, m, cleartexts, proof);
    }

    /// @notice Settle the last round and make the next secret move in one transaction, saving a block per
    ///         round. If someone already settled the round, this only moves. If the result ends the match
    ///         (caught, or the last round survived), it settles and the move is dropped.
    function settleAndMove(
        uint256 matchId,
        bytes calldata cleartexts,
        bytes calldata proof,
        externalEuint8 first,
        externalEuint8 second,
        bytes calldata inputProof
    ) external {
        if (!_settleIfPending(matchId, cleartexts, proof)) return;
        Match storage m = _quarryTurn(matchId);
        _turn(matchId, m, FHE.fromExternal(first, inputProof), FHE.fromExternal(second, inputProof));
    }

    /// @dev Settles the round if it is waiting for its result. Returns whether the match goes on.
    function _settleIfPending(
        uint256 matchId,
        bytes calldata cleartexts,
        bytes calldata proof
    ) internal returns (bool) {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Settling) return true; // already settled: just move (or fail the move's own checks)
        _settle(matchId, m, cleartexts, proof);
        return m.phase != Phase.Ended;
    }

    function _settle(uint256 matchId, Match storage m, bytes calldata cleartexts, bytes calldata proof) internal {
        bool cover = _isCoverRound(m.round);
        bytes32[] memory handles = new bytes32[](cover ? 2 : 1);
        handles[0] = FHE.toBytes32(m.caught);
        if (cover) handles[1] = FHE.toBytes32(m.coverPos);
        if (cleartexts.length != handles.length * 32) revert BadCleartexts();
        FHE.checkSignatures(handles, cleartexts, proof);

        bool caught = _word(cleartexts, 0) != 0;
        emit RoundSettled(matchId, m.round, caught);
        if (caught) {
            _end(matchId, m, Outcome.Caught);
            return;
        }
        if (cover) emit BrokeCover(matchId, m.round, uint8(_word(cleartexts, 1)));
        if (m.round == rounds) {
            _end(matchId, m, Outcome.Escaped);
            return;
        }
        m.round += 1;
        m.phase = Phase.QuarryTurn;
        m.lastAction = uint64(block.timestamp);
    }

    /// @notice If the side to move stalls past the timeout, anyone can end the match against it.
    function claimTimeout(uint256 matchId) external {
        Match storage m = _matches[matchId];
        if (block.timestamp <= m.lastAction + turnTimeout) revert NotTimedOut();
        if (m.phase == Phase.QuarryTurn) {
            _end(matchId, m, Outcome.QuarryTimedOut);
        } else if (m.phase == Phase.HoundTurn) {
            _end(matchId, m, Outcome.HoundsTimedOut);
        } else {
            revert WrongPhase(Phase.QuarryTurn, m.phase);
        }
    }

    /// @notice After the match, publish the den and every step with the KMS proof.
    ///         The contract checks each step was legal: a hold, or one step to an open cell
    ///         that no hound stood on when the Quarry moved. Anyone may call it, once.
    function publishRoute(uint256 matchId, bytes calldata cleartexts, bytes calldata proof) external {
        Match storage m = _matches[matchId];
        _expectPhase(m, Phase.Ended);
        if (m.routeChecked) revert AlreadyChecked();
        euint8[] storage steps = _steps[matchId];
        uint256 n = steps.length;
        bytes32[] memory handles = new bytes32[](n + 1);
        handles[0] = FHE.toBytes32(m.den);
        for (uint256 i = 0; i < n; i++) handles[i + 1] = FHE.toBytes32(steps[i]);
        if (cleartexts.length != handles.length * 32) revert BadCleartexts();
        FHE.checkSignatures(handles, cleartexts, proof);

        uint8 den = uint8(_word(cleartexts, 0));
        uint8[] memory cells = new uint8[](n);
        bool legal = _isDen(den);
        uint8 at = den;
        uint256 dashed;
        uint8[] storage stepRounds = _stepRounds[matchId];
        for (uint256 i = 0; i < n; i++) {
            uint8 to = uint8(_word(cleartexts, i + 1));
            cells[i] = to;
            if (legal && !_legalStep(at, to, _houndsAtRound[matchId][stepRounds[i]])) legal = false;
            // every turn is two steps: the second one moving means a dash was spent
            if (i % 2 == 1 && to != at) dashed++;
            at = to;
        }
        if (dashed > dashes) legal = false;
        m.routeChecked = true;
        m.routeLegal = legal;
        emit RouteChecked(matchId, legal, den, cells, stepRounds);
    }

    // ---------------------------------------------------------------- views

    function getMatch(uint256 matchId) external view returns (Match memory) {
        return _matches[matchId];
    }

    function getStepRounds(uint256 matchId) external view returns (uint8[] memory) {
        return _stepRounds[matchId];
    }

    function getStepHandles(uint256 matchId) external view returns (bytes32[] memory out) {
        euint8[] storage steps = _steps[matchId];
        out = new bytes32[](steps.length);
        for (uint256 i = 0; i < steps.length; i++) out[i] = FHE.toBytes32(steps[i]);
    }

    function getHoundsAtRound(uint256 matchId, uint8 round) external view returns (uint8[3] memory) {
        return _houndsAtRound[matchId][round];
    }

    function getSniff(uint256 matchId, uint8 round) external view returns (ebool) {
        return _sniffs[matchId][round];
    }

    function getDens() external view returns (uint8[8] memory) {
        return _dens;
    }

    function getHoundStarts() external view returns (uint8[3] memory) {
        return _houndStarts;
    }

    // ---------------------------------------------------------------- internals

    function _quarryTurn(uint256 matchId) internal view returns (Match storage m) {
        m = _matches[matchId];
        if (msg.sender != m.quarry) revert NotQuarry();
        _expectPhase(m, Phase.QuarryTurn);
    }

    function _expectPhase(Match storage m, Phase p) internal view {
        if (m.phase != p) revert WrongPhase(p, m.phase);
    }

    /// @dev One turn: the first step always, the second only as a dash. The same operations run either
    ///      way, so the cost says nothing about whether it was a dash or where it went.
    function _turn(uint256 matchId, Match storage m, euint8 first, euint8 second) internal {
        uint8[3] memory h = m.houndCells;
        _houndsAtRound[matchId][m.round] = h;
        euint8 a = _step(m.pos, first, h);
        ebool dash = FHE.and(FHE.lt(second, 4), FHE.gt(m.dashesLeft, 0));
        euint8 b = FHE.select(dash, _step(a, second, h), a);
        euint8 left = FHE.select(dash, FHE.sub(m.dashesLeft, 1), m.dashesLeft);
        FHE.allowThis(a);
        FHE.allow(a, m.quarry);
        FHE.allowThis(b);
        FHE.allow(b, m.quarry);
        FHE.allowThis(left);
        FHE.allow(left, m.quarry);
        m.pos = b;
        m.dashesLeft = left;
        _steps[matchId].push(a);
        _steps[matchId].push(b);
        _stepRounds[matchId].push(m.round);
        _stepRounds[matchId].push(m.round);
        m.phase = Phase.HoundTurn;
        m.lastAction = uint64(block.timestamp);
        emit QuarryMoved(matchId, m.round);
    }

    /// @dev Branchless: the same operations run whatever the direction, so cost reveals nothing.
    function _step(euint8 p, euint8 dir, uint8[3] memory hounds) internal returns (euint8) {
        euint8 px = FHE.and(p, 7);
        euint8 py = FHE.shr(p, 3);
        ebool up = FHE.and(FHE.eq(dir, 0), FHE.gt(py, 0));
        ebool down = FHE.and(FHE.eq(dir, 1), FHE.lt(py, 7));
        ebool left = FHE.and(FHE.eq(dir, 2), FHE.gt(px, 0));
        ebool right = FHE.and(FHE.eq(dir, 3), FHE.lt(px, 7));
        euint8 ny = FHE.select(up, FHE.sub(py, 1), FHE.select(down, FHE.add(py, 1), py));
        euint8 nx = FHE.select(left, FHE.sub(px, 1), FHE.select(right, FHE.add(px, 1), px));
        euint8 cand = FHE.or(FHE.shl(ny, 3), nx);
        euint64 wallBit = FHE.and(FHE.shr(FHE.asEuint64(walls), cand), 1);
        ebool blocked = FHE.ne(wallBit, 0);
        ebool onHound = FHE.or(FHE.or(FHE.eq(cand, hounds[0]), FHE.eq(cand, hounds[1])), FHE.eq(cand, hounds[2]));
        return FHE.select(FHE.or(blocked, onHound), p, cand);
    }

    function _within(euint8 p, uint8 c, uint8 radius) internal returns (ebool) {
        uint8 cx = c & 7;
        uint8 cy = c >> 3;
        euint8 px = FHE.and(p, 7);
        euint8 py = FHE.shr(p, 3);
        euint8 dx = FHE.select(FHE.ge(px, cx), FHE.sub(px, cx), FHE.sub(FHE.asEuint8(cx), px));
        euint8 dy = FHE.select(FHE.ge(py, cy), FHE.sub(py, cy), FHE.sub(FHE.asEuint8(cy), py));
        return FHE.le(FHE.add(dx, dy), radius);
    }

    function _end(uint256 matchId, Match storage m, Outcome outcome) internal {
        m.phase = Phase.Ended;
        m.outcome = outcome;
        m.lastAction = uint64(block.timestamp);
        FHE.makePubliclyDecryptable(m.den);
        euint8[] storage steps = _steps[matchId];
        for (uint256 i = 0; i < steps.length; i++) FHE.makePubliclyDecryptable(steps[i]);
        // the hounds' sniff answers too, so anyone can check the hounds played on what they knew
        for (uint8 r = 1; r <= m.round; r++) {
            ebool sniff = _sniffs[matchId][r];
            if (FHE.isInitialized(sniff)) FHE.makePubliclyDecryptable(sniff);
        }
        emit MatchEnded(matchId, outcome, m.round);
    }

    function _isCoverRound(uint8 round) internal view returns (bool) {
        return (coverRounds >> round) & 1 == 1;
    }

    function _isDen(uint8 c) internal view returns (bool) {
        for (uint256 i = 0; i < DENS; i++) if (c == _dens[i]) return true;
        return false;
    }

    function _isWall(uint8 c) internal view returns (bool) {
        return _isWallIn(walls, c);
    }

    function _isWallIn(uint64 w, uint8 c) internal pure returns (bool) {
        return (w >> c) & 1 == 1;
    }

    function _dist(uint8 a, uint8 b) internal pure returns (uint8) {
        uint8 dx = (a & 7) > (b & 7) ? (a & 7) - (b & 7) : (b & 7) - (a & 7);
        uint8 dy = (a >> 3) > (b >> 3) ? (a >> 3) - (b >> 3) : (b >> 3) - (a >> 3);
        return dx + dy;
    }

    function _legalStep(uint8 from, uint8 to, uint8[3] memory hounds) internal view returns (bool) {
        if (to == from) return true;
        if (to >= CELLS || _dist(from, to) != 1 || _isWall(to)) return false;
        return to != hounds[0] && to != hounds[1] && to != hounds[2];
    }

    /// @dev A hound may stay, or move up to `houndSteps` (1 or 2) steps through open cells.
    function _houndCanReach(uint8 from, uint8 to) internal view returns (bool) {
        if (to == from) return true;
        if (to >= CELLS || _isWall(to)) return false;
        uint8 d = _dist(from, to);
        if (d == 1) return true;
        if (d != 2 || houndSteps < 2) return false;
        // two steps: some open cell one step from both
        uint8 fx = from & 7;
        uint8 fy = from >> 3;
        uint8 toX = to & 7;
        uint8 toY = to >> 3;
        if (fx == toX || fy == toY) return !_isWall((from + to) / 2);
        return !_isWall(fy * 8 + toX) || !_isWall(toY * 8 + fx);
    }

    function _word(bytes calldata data, uint256 i) internal pure returns (uint256 w) {
        w = uint256(bytes32(data[i * 32:i * 32 + 32]));
    }
}
