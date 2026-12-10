import { describe, expect, it } from "vitest";
import type { Provider } from "ethers";
import { KEPT_BLOCKS, getLogsKept, isPruned } from "../src/quarry.js";

/** A node that has dropped logs before `oldest`, as public Sepolia RPCs do. */
function prunedNode(head: number, oldest: number) {
  const asked: number[] = [];
  const p = {
    getBlockNumber: async () => head,
    getLogs: async (f: { fromBlock: number }) => {
      asked.push(f.fromBlock);
      if (f.fromBlock < oldest)
        throw new Error('could not coalesce error (error={ "code": 4444, "message": "pruned history unavailable" })');
      return [];
    },
  };
  return { provider: p as unknown as Provider, asked };
}

describe("logs on a pruning node", () => {
  it("recognises the pruned error and nothing else", () => {
    expect(isPruned(new Error("pruned history unavailable"))).toBe(true);
    expect(isPruned(new Error("header not found"))).toBe(false);
  });

  it("reads again from the oldest block the node keeps", async () => {
    const { provider, asked } = prunedNode(20_000, 10_000);
    await getLogsKept(provider, { fromBlock: 1_000 });
    expect(asked).toEqual([1_000, 20_000 - KEPT_BLOCKS]);
  });

  it("never reads from before the block asked for", async () => {
    const { provider, asked } = prunedNode(20_000, 0);
    await getLogsKept(provider, { fromBlock: 15_000 });
    expect(asked).toEqual([15_000]);
  });
});
