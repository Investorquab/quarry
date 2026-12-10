import { describe, expect, it } from "vitest";
import { Interface } from "ethers";
import { QUARRY_ABI, SEALS_ABI } from "@quarry/client";
import { friendly } from "./errors";

describe("friendly", () => {
  it("explains running out of gas", () => {
    expect(friendly({ shortMessage: "insufficient funds for intrinsic transaction cost" })).toMatch(/Out of test gas/);
  });
  it("blames the relayer, not the player, when it is down", () => {
    expect(friendly(new Error("RelayerV2ResponseApiError: relayer returned 500"))).toMatch(/testnet relayer/);
  });
  it("says the network is unreachable, without blaming the relayer, when a request can't get out", () => {
    for (const e of [
      new TypeError("Failed to fetch"),
      { code: "NETWORK_ERROR", shortMessage: "network error" },
      new Error("fetch failed"),
    ])
      expect(friendly(e)).toMatch(/Can't reach the network/);
  });
  it("explains the Royal Seals contract's refusals too", () => {
    expect(friendly({ data: new Interface(SEALS_ABI).encodeErrorResult("NoPrize", [3]) })).toMatch(/pays no seals/);
  });
  it("keeps other messages short", () => {
    expect(friendly(new Error("x".repeat(500))).length).toBe(220);
  });
  it("decodes the contract's own errors, however deep ethers nests them", () => {
    const data = new Interface(QUARRY_ABI).encodeErrorResult("WrongPhase", [1, 2]);
    const e = { shortMessage: "execution reverted (unknown custom error)", info: { error: { data } } };
    expect(friendly(e)).toMatch(/turn is already over/);
    expect(friendly({ data: new Interface(QUARRY_ABI).encodeErrorResult("AlreadyChecked", []) })).toMatch(
      /already published/,
    );
  });
  it("shows the wallet's own words when ethers can't read its error", () => {
    const e = {
      shortMessage: "could not coalesce error",
      error: { code: -32603, message: "Internal JSON-RPC error.", data: { message: "nonce too low" } },
    };
    expect(friendly(e)).toBe("Your wallet refused it: nonce too low");
    expect(friendly({ shortMessage: "could not coalesce error", error: { code: -32000 } })).toMatch(
      /without saying why/,
    );
    expect(
      friendly({ shortMessage: "could not coalesce error", error: { message: "User denied transaction" } }),
    ).toMatch(/cancelled/);
  });
});
