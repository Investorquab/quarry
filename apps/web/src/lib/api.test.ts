import { describe, expect, it } from "vitest";
import { recordOf, type ChaseSummary } from "./api";

const c = (outcome: number, rounds: number): ChaseSummary => ({ id: "1", quarry: "0x", startedAt: 0, outcome, rounds });

describe("recordOf", () => {
  it("counts finished chases, escapes and the best run", () => {
    expect(recordOf([c(2, 5), c(1, 8), c(0, 3), c(3, 2)])).toEqual({ played: 3, escapes: 1, best: 8 });
    expect(recordOf([])).toEqual({ played: 0, escapes: 0, best: 0 });
  });
});
