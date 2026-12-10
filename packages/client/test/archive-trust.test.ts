import { describe, expect, it } from "vitest";
import { Outcome, Phase, disagreements, type MatchHistory, type MatchState } from "../src/quarry.js";

const A = "0x1111111111111111111111111111111111111111";
const H = "0x2222222222222222222222222222222222222222";

const m = {
  id: 1n,
  quarry: A,
  hounds: H,
  phase: Phase.Ended,
  outcome: Outcome.Caught,
  round: 3,
  routeChecked: true,
  routeLegal: true,
} as unknown as MatchState;

const honest = (): MatchHistory => ({
  id: 1n,
  created: { quarry: A, hounds: H, block: 1, hash: "0x" },
  rounds: [],
  ended: { outcome: Outcome.Caught, round: 3, block: 9, hash: "0x" },
  route: { legal: true, den: 5, cells: [13, 14, 15], stepRounds: [1, 2, 3], hash: "0x" },
});

describe("an archived history is checked against the contract", () => {
  it("accepts a history that matches the contract", () => {
    expect(disagreements(honest(), m, [1, 2, 3])).toEqual([]);
  });

  it("catches a tampered ending, route check, step count or player", () => {
    const escaped = honest();
    escaped.ended!.outcome = Outcome.Escaped;
    expect(disagreements(escaped, m, [1, 2, 3])).toContain("ending");

    const legal = honest();
    legal.route!.legal = false;
    expect(disagreements(legal, m, [1, 2, 3])).toContain("route check");

    const longer = honest();
    longer.route!.cells.push(16);
    longer.route!.stepRounds.push(3);
    expect(disagreements(longer, m, [1, 2, 3])).toContain("steps");

    const someoneElse = honest();
    someoneElse.created!.quarry = H;
    expect(disagreements(someoneElse, m, [1, 2, 3])).toContain("player");
  });

  it("catches a history that hides the end, or invents one", () => {
    const cut = honest();
    delete cut.ended;
    delete cut.route;
    expect(disagreements(cut, m, [1, 2, 3])).toEqual(["missing end", "missing route"]);
    const live = { ...m, phase: Phase.HoundTurn, outcome: Outcome.None, routeChecked: false } as MatchState;
    expect(disagreements(honest(), live, [1, 2, 3])).toEqual(["ended early", "route published early"]);
  });
});
