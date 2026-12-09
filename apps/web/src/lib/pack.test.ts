import { describe, expect, it } from "vitest";
import { Outcome, Phase, type MatchState } from "@quarry/client";
import { ranked, standingOf, type Pack, type PackPlayer, type PackRow } from "./pack";

const pl = (n: number, extra: Partial<PackPlayer> = {}): PackPlayer =>
  ({ address: `0x${String(n).repeat(40)}`, matchId: String(n), ...extra }) as PackPlayer;
const m = (phase: number, round: number, outcome: number = Outcome.None) => ({ phase, round, outcome }) as MatchState;
const pack = {
  id: "ABCDEF",
  host: pl(1).address,
  startedAt: 1,
  players: [],
  max: 4,
  moveSeconds: 90,
} as unknown as Pack;
const row = (p: PackPlayer, mm: MatchState): PackRow => ({
  player: p,
  m: mm,
  round: mm.round,
  standing: standingOf(pack, p, mm, 3),
});

describe("packs", () => {
  it("knows who has moved, who is out and who escaped", () => {
    expect(standingOf(pack, pl(1), m(Phase.HoundTurn, 3), 3)).toBe("moved");
    expect(standingOf(pack, pl(1), m(Phase.QuarryTurn, 3), 3)).toBe("moving");
    expect(standingOf(pack, pl(1, { droppedAt: 5 }), m(Phase.QuarryTurn, 3), 3)).toBe("out");
    expect(standingOf(pack, pl(1), m(Phase.Ended, 8, Outcome.Escaped), 3)).toBe("escaped");
    expect(standingOf(pack, pl(1), m(Phase.Ended, 4, Outcome.Caught), 3)).toBe("caught");
    expect(standingOf({ ...pack, startedAt: null }, pl(1), m(Phase.QuarryTurn, 1), 1)).toBe("waiting");
  });

  it("ranks escapes first and names no winner until everyone is done", () => {
    const caught5 = row(pl(1), m(Phase.Ended, 5, Outcome.Caught));
    const caught3 = row(pl(2), m(Phase.Ended, 3, Outcome.Caught));
    const left = row(pl(3, { droppedAt: 1 }), m(Phase.QuarryTurn, 3));
    const playing = row(pl(4), m(Phase.QuarryTurn, 3));
    expect(ranked([caught3, playing, caught5]).over).toBe(false);
    const r = ranked([caught3, left, caught5]);
    expect(r.order.map((x) => x.player.matchId)).toEqual(["1", "2", "3"]);
    expect(r.winners.map((x) => x.player.matchId)).toEqual(["1"]);
    const esc = row(pl(4), m(Phase.Ended, 8, Outcome.Escaped));
    expect(ranked([caught5, esc]).winners.map((x) => x.player.matchId)).toEqual(["4"]);
  });
});
