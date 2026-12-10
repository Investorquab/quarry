/** Plaintext mirror of the contract's rules. The contract runs the same logic on ciphertexts. */
import { type Dir, type GameMap, Dir as D, isWall, manhattan, neighbours, reach, towards } from "./map.js";

/**
 * One secret step, exactly as `Quarry.sol` computes it: move one cell in `dir` (clamped at the edge);
 * if that cell is a wall or holds a hound, stay where you are. HOLD always stays.
 */
export function quarryStep(map: GameMap, from: number, dir: Dir, hounds: readonly number[]): number {
  const to = towards(from, dir);
  if (isWall(map, to) || hounds.includes(to)) return from;
  return to;
}

/** True when `to` is a legal result of one Quarry step from `from` with these hounds on the board. */
export function isLegalQuarryStep(map: GameMap, from: number, to: number, hounds: readonly number[]): boolean {
  if (to === from) return true;
  return manhattan(from, to) === 1 && !isWall(map, to) && !hounds.includes(to);
}

/** A hound may stay or move up to `map.houndSteps` steps through open cells. */
export function isLegalHoundMove(map: GameMap, from: number, to: number): boolean {
  return reach(map, from, map.houndSteps).includes(to);
}

/** True when a hound standing on `hound` catches a Quarry on `quarry`. */
export function catches(map: GameMap, hound: number, quarry: number): boolean {
  return manhattan(hound, quarry) <= map.catchRadius;
}

export function sniffAnswer(map: GameMap, quarry: number, hound: number): boolean {
  return manhattan(quarry, hound) <= map.sniffRadius;
}

/** Directions a player can choose from `from` that actually move them (the UI greys out the rest). */
export function movesFrom(map: GameMap, from: number, hounds: readonly number[]): Dir[] {
  return [D.N, D.S, D.W, D.E].filter((d) => quarryStep(map, from, d, hounds) !== from);
}

export { neighbours };

/** One step on the published route: the round it happened in and the cell it ended on. */
export interface RouteStep {
  round: number;
  cell: number;
}

export interface RouteCheck {
  ok: boolean;
  /** Index of the first bad step, or -1. Step -1 means the den was not one of the map's. */
  badStep: number;
  reason?: string;
}

/**
 * Checks a revealed route the same way `publishRoute` does on chain:
 * the den is one of the map's dens, every step either stays or moves to an open neighbouring cell
 * that no hound stood on at the start of that round, and no more turns dashed than the map allows.
 * Every turn is two steps: the second stays put unless the Quarry dashed.
 * `houndsAtRound[r]` = the hounds' cells when the Quarry moved in round r (1-based).
 */
export function checkRoute(
  map: GameMap,
  den: number,
  steps: readonly RouteStep[],
  houndsAtRound: ReadonlyMap<number, readonly number[]>,
): RouteCheck {
  if (!map.dens.includes(den)) return { ok: false, badStep: -1, reason: "den is not one of the map's dens" };
  let at = den;
  let dashed = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const hounds = houndsAtRound.get(s.round);
    if (!hounds) return { ok: false, badStep: i, reason: `no hound positions for round ${s.round}` };
    if (!isLegalQuarryStep(map, at, s.cell, hounds)) {
      return { ok: false, badStep: i, reason: `illegal step in round ${s.round}` };
    }
    // each turn is two steps; the second one moving is a dash
    if (i % 2 === 1 && s.cell !== at && ++dashed > map.dashes)
      return { ok: false, badStep: i, reason: `more than ${map.dashes} dashes` };
    at = s.cell;
  }
  return { ok: true, badStep: -1 };
}
