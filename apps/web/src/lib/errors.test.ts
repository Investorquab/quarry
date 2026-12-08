import { describe, expect, it } from "vitest";
import { friendly } from "./errors";

describe("friendly", () => {
  it("explains running out of gas", () => {
    expect(friendly({ shortMessage: "insufficient funds for intrinsic transaction cost" })).toMatch(/Out of test gas/);
  });
  it("blames the relayer, not the player, when it is down", () => {
    expect(friendly(new Error("RelayerV2ResponseApiError: relayer returned 500"))).toMatch(/Zama relayer/);
  });
  it("keeps other messages short", () => {
    expect(friendly(new Error("x".repeat(500))).length).toBe(220);
  });
});
