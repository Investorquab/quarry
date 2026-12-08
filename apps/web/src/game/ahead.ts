import { HEATH } from "@quarry/core";
import { Phase, type MatchState } from "@quarry/client";

/**
 * What the player already knows about a round waiting for its public result. They know their own square,
 * so they know before the chain does whether a hound landed on them.
 * - "safe": not caught and more rounds to go, so they can make their next move now; it settles the round too;
 * - "over": caught, or the last round survived: the result ends the chase, so settle it at once.
 */
export function settleOutlook(m: MatchState, at: number | undefined): "safe" | "over" | undefined {
  if (m.phase !== Phase.Settling || at === undefined) return undefined;
  return m.houndCells.includes(at) || m.round >= HEATH.rounds ? "over" : "safe";
}

/**
 * The match as the player should see it: while a round they survived waits for its result, it is already
 * their turn in the next round.
 */
export function aheadOf(m: MatchState, at: number | undefined): MatchState {
  return settleOutlook(m, at) === "safe" ? { ...m, round: m.round + 1, phase: Phase.QuarryTurn } : m;
}
