import { describe, expect, it } from "vitest";
import { Phase, type MatchState } from "@quarry/client";
import { aheadOf, settleOutlook } from "./ahead";

const at = (round: number, phase: number, houndCells: [number, number, number] = [27, 28, 36]) =>
  ({ id: 1n, round, phase, houndCells, dashesLeft: 2 }) as unknown as MatchState;

describe("settling ahead", function () {
  it("lets a player who wasn't caught move on into the next round", function () {
    expect(settleOutlook(at(2, Phase.Settling), 10)).toBe("safe");
    const m = aheadOf(at(2, Phase.Settling), 10);
    expect(m.round).toBe(3);
    expect(m.phase).toBe(Phase.QuarryTurn);
  });

  it("waits for the result when a hound is on the player's square", function () {
    expect(settleOutlook(at(2, Phase.Settling), 28)).toBe("over");
    expect(aheadOf(at(2, Phase.Settling), 28).phase).toBe(Phase.Settling);
  });

  it("waits for the result after the last round", function () {
    expect(settleOutlook(at(8, Phase.Settling), 10)).toBe("over");
    expect(aheadOf(at(8, Phase.Settling), 10).round).toBe(8);
  });

  it("changes nothing outside settling, or before the player's square is known", function () {
    expect(settleOutlook(at(2, Phase.HoundTurn), 10)).toBeUndefined();
    expect(settleOutlook(at(2, Phase.Settling), undefined)).toBeUndefined();
    expect(aheadOf(at(2, Phase.QuarryTurn), 10).round).toBe(2);
  });
});
