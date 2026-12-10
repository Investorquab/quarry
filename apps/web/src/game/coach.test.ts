import { describe, expect, it } from "vitest";
import { HEATH } from "@quarry/core";
import { Outcome, Phase, linkHounds, type MatchHistory, type MatchState } from "@quarry/client";
import { coach } from "./coach";

const base: MatchState = {
  id: 1n,
  quarry: "0x1",
  hounds: "0x2",
  phase: Phase.QuarryTurn,
  outcome: Outcome.None,
  round: 1,
  dashesLeft: "0x",
  houndCells: [...HEATH.houndStarts] as [number, number, number],
  lastAction: 0,
  routeChecked: false,
  routeLegal: false,
  pos: "0x",
  den: "0x",
  caught: "0x",
  coverPos: "0x",
};
const at = (round: number, phase: Phase = Phase.QuarryTurn): MatchState => ({ ...base, round, phase });
const hist = (rounds: MatchHistory["rounds"]): MatchHistory =>
  linkHounds({ id: 1n, rounds }, [...HEATH.houndStarts] as [number, number, number]);

describe("coach", () => {
  it("explains the first move, the waits and the end", () => {
    expect(coach({ m: at(1), dashing: false }).title).toMatch(/Get away/);
    expect(coach({ m: at(1, Phase.HoundTurn), dashing: false }).tone).toBe("wait");
    expect(coach({ m: at(1, Phase.Settling), dashing: false }).title).toMatch(/land on you/);
    expect(coach({ m: { ...at(5, Phase.Ended), outcome: Outcome.Caught }, dashing: false }).tone).toBe("bad");
    expect(coach({ m: { ...at(8, Phase.Ended), outcome: Outcome.Escaped }, dashing: false }).title).toMatch(/escaped/);
  });

  it("warns before cover breaks and after it broke", () => {
    const cover = HEATH.coverRounds[0];
    expect(coach({ m: at(cover), dashing: false }).title).toMatch(/cover breaks/);
    const h = hist(
      Array.from({ length: cover }, (_, i) => ({ round: i + 1, txs: [], ...(i + 1 === cover ? { cover: 8 } : {}) })),
    );
    expect(coach({ m: at(cover + 1), history: h, dashing: false }).title).toMatch(/cover broke/);
    // moving on before the cover round's result is public
    expect(coach({ m: at(cover + 1), dashing: false }).title).toMatch(/cover broke/);
  });

  it("tells the player whether the last sniff smelled them", () => {
    const h = hist([{ round: 1, txs: [], moved: true, houndsAfter: [27, 28, 36], sniffer: 0, caught: false }]);
    expect(coach({ m: at(2), history: h, at: 26, dashing: false }).title).toMatch(/smelled you/); // C4, next to D4
    expect(coach({ m: at(2), history: h, at: 0, dashing: false }).title).toMatch(/smelled nothing/);
  });

  it("walks through a dash", () => {
    expect(coach({ m: at(2), dashing: true }).title).toMatch(/first square/);
    expect(coach({ m: at(2), dashing: true, planned: 9 }).title).toMatch(/second square/);
  });
});
