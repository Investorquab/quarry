import { describe, expect, it } from "vitest";
import { Interface } from "ethers";
import { QUARRY_ABI } from "@quarry/client";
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
  it("decodes the contract's own errors, however deep ethers nests them", () => {
    const data = new Interface(QUARRY_ABI).encodeErrorResult("WrongPhase", [1, 2]);
    const e = { shortMessage: "execution reverted (unknown custom error)", info: { error: { data } } };
    expect(friendly(e)).toMatch(/turn is already over/);
    expect(friendly({ data: new Interface(QUARRY_ABI).encodeErrorResult("NoDashesLeft", []) })).toMatch(/no dashes/);
  });
});
