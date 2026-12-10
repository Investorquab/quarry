import { describe, expect, it } from "vitest";
import { Interface, Transaction, Wallet, parseEther } from "ethers";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HEATH, distances, manhattan } from "@quarry/core";
import { Outcome, Phase, QUARRY_ABI, linkHounds, type MatchHistory, type MatchState } from "@quarry/client";
import { Drip, DripLimiter } from "../src/drip.js";
import { House, decideTurn, type HouseOptions } from "../src/house.js";
import { EventArchive } from "../src/archive.js";
import { StatsIndexer, leaders, median, type ChaseSummary } from "../src/stats.js";
import type { Contract, Provider } from "ethers";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const HOUR = 60 * 60 * 1000;

describe("DripLimiter", () => {
  const make = (cap = "0.05") => {
    let t = 1_000 * HOUR;
    const l = new DripLimiter(parseEther("0.003"), parseEther(cap), () => t);
    return { l, advance: (ms: number) => (t += ms) };
  };

  it("funds a new address once a day", () => {
    const { l, advance } = make();
    expect(l.check(A, "ip1").ok).toBe(true);
    l.record(A, "ip1");
    expect(l.check(A, "ip2")).toEqual({ ok: false, reason: "this address was funded today" });
    advance(25 * HOUR);
    expect(l.check(A, "ip2").ok).toBe(true);
  });

  it("funds a few addresses per network a day", () => {
    let t = 0;
    const l = new DripLimiter(parseEther("0.003"), parseEther("1"), () => t, 2);
    l.record(A, "ip1");
    expect(l.check(B, "ip1").ok).toBe(true);
    l.record(B, "ip1");
    const C = "0x3333333333333333333333333333333333333333";
    expect(l.check(C, "ip1")).toEqual({ ok: false, reason: "this network has had its gas for today" });
    expect(l.check(C, "ip2").ok).toBe(true);
    t += 25 * HOUR;
    expect(l.check(C, "ip1").ok).toBe(true);
  });

  it("stops at the daily cap and starts again the next day", () => {
    const { l, advance } = make("0.006");
    l.record(A, "ip1");
    l.record(B, "ip2");
    expect(l.check("0x3333333333333333333333333333333333333333", "ip3")).toEqual({
      ok: false,
      reason: "today's gas is used up",
    });
    advance(24 * HOUR);
    expect(l.check("0x3333333333333333333333333333333333333333", "ip3").ok).toBe(true);
  });

  it("rejects something that is not an address", () => {
    expect(make().l.check("0x123", "ip").ok).toBe(false);
  });
});

describe("StatsIndexer and EventArchive", () => {
  const iface = new Interface(QUARRY_ABI);
  const QUARRY = "0x4e0c68e4A34CE23E1321EaFAa32B32E1DD605fd7";
  let n = 0;
  const ev = (blockNumber: number, name: string, args: unknown[]) => {
    const { data, topics } = iface.encodeEventLog(name, args);
    return { blockNumber, index: n, transactionHash: `0x${(n++).toString(16).padStart(64, "0")}`, topics, data };
  };
  const events = [
    ev(1, "MatchCreated", [1n, A, B]),
    ev(2, "MatchCreated", [2n, B, A]),
    ev(3, "QuarryMoved", [1n, 1, true]),
    ev(5, "RoundSettled", [1n, 1, true]),
    ev(5, "MatchEnded", [1n, 2, 1]),
    ev(6, "RouteChecked", [1n, true, 0, [], []]),
  ];
  const contract = { interface: iface } as unknown as Contract;
  /** A node whose head is `head` and which has dropped logs before `oldest`. */
  const node = (head: number, oldest = 0) => {
    const asked: [number, number][] = [];
    const p = {
      getBlockNumber: async () => head,
      getBlock: async (b: number) => ({ timestamp: 1000 + b * 12 }),
      getLogs: async (f: { fromBlock: number; toBlock: number }) => {
        asked.push([f.fromBlock, f.toBlock]);
        if (f.fromBlock < oldest) throw new Error("pruned history unavailable");
        return events.filter((e) => e.blockNumber >= f.fromBlock && e.blockNumber <= f.toBlock);
      },
    };
    return { p: p as unknown as Provider, asked };
  };
  const quiet = () => {};

  it("counts proofs and lists chases newest first, per player", async () => {
    const idx = new StatsIndexer(contract, new EventArchive(node(8).p, QUARRY, 0, undefined, undefined, 2, quiet));
    const s = await idx.update();
    expect(s).toMatchObject({ chases: 2, finished: 1, caught: 1, movesChecked: 2, proofsVerified: 2, block: 6 });
    expect(s.medianRoundSeconds).toBe(24);
    expect(idx.list().map((c) => c.id)).toEqual(["2", "1"]);
    expect(idx.list({ quarry: A.toUpperCase().replace("0X", "0x") })).toEqual([
      { id: "1", quarry: A, hounds: B, startedAt: 1012, rounds: 1, outcome: 2, endedAt: 1060, routeLegal: true },
    ]);
  });

  it("stays two blocks behind the head", async () => {
    const idx = new StatsIndexer(contract, new EventArchive(node(5).p, QUARRY, 0, undefined, undefined, 2, quiet));
    expect((await idx.update()).block).toBe(3);
    expect(idx.list({ quarry: A })[0].outcome).toBe(0);
  });

  it("reads blocks the main RPC has pruned from the fallback, in small ranges", async () => {
    const main = node(11_000, 1_500);
    const fallback = node(11_000);
    const archive = new EventArchive(main.p, QUARRY, 0, undefined, fallback.p, 2, quiet);
    await archive.update();
    expect(archive.of(1n).length).toBe(5);
    expect(fallback.asked[0]).toEqual([0, 99]);
    expect(fallback.asked.every(([a, b]) => b - a < 100)).toBe(true);
  }, 30_000);

  it("tries the next fallback when one refuses", async () => {
    const broken = node(11_000, 99_999);
    const good = node(11_000);
    const archive = new EventArchive(node(11_000, 1_500).p, QUARRY, 0, undefined, [broken.p, good.p], 2, quiet);
    await archive.update();
    expect(archive.of(1n).length).toBe(5);
    expect(archive.gaps).toEqual([]);
  }, 30_000);

  it("skips blocks no fallback can read, then fills them in later and counts again", async () => {
    let t = 0;
    let down = true;
    const fb = node(11_000);
    const flaky = {
      ...fb.p,
      getBlock: fb.p.getBlock.bind(fb.p),
      getLogs: async (f: { fromBlock: number; toBlock: number }) => {
        if (down) throw new Error("server response 400 Bad Request");
        return fb.p.getLogs(f);
      },
    } as unknown as Provider;
    const archive = new EventArchive(node(11_000, 1_500).p, QUARRY, 0, undefined, flaky, 2, quiet, () => t);
    const idx = new StatsIndexer(contract, archive);
    expect((await idx.update()).chases).toBe(0);
    expect(archive.gaps.length).toBe(1);
    down = false;
    expect((await idx.update()).chases).toBe(0); // not time to retry yet
    t += 11 * 60_000;
    const s = await idx.update();
    expect(s.chases).toBe(2);
    expect(archive.gaps).toEqual([]);
    expect(idx.list({ quarry: A })[0].routeLegal).toBe(true);
  }, 30_000);

  it("treats blocks before an old file's first event as a gap", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "quarry-")), "events.json");
    writeFileSync(file, JSON.stringify({ next: 9_000, logs: [] }));
    expect(new EventArchive(node(10_000).p, QUARRY, 0, file, undefined, 2, quiet).gaps).toEqual([]);
    writeFileSync(
      file,
      JSON.stringify({
        next: 9_000,
        logs: [{ blockNumber: 5_000, transactionHash: "0x", index: 0, topics: [], data: "0x" }],
      }),
    );
    expect(new EventArchive(node(10_000).p, QUARRY, 100, file, undefined, 2, quiet).gaps).toEqual([[100, 4_999]]);
  });

  it("keeps what it read on disk, so a restart has the old chases", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "quarry-")), "events.json");
    await new EventArchive(node(8).p, QUARRY, 0, file, undefined, 2, quiet).update();
    // the node has since forgotten everything, and there is no fallback
    const later = new StatsIndexer(
      contract,
      new EventArchive(node(10_000, 500).p, QUARRY, 0, file, undefined, 2, quiet),
    );
    expect((await later.update()).chases).toBe(2);
    expect(later.list({ quarry: A })[0].routeLegal).toBe(true);
  });
});

describe("leaders", () => {
  const H = "0x9999999999999999999999999999999999999999";
  const c = (quarry: string, hounds: string, outcome: number, rounds: number): ChaseSummary => ({
    id: String(Math.random()),
    quarry,
    hounds,
    outcome,
    rounds,
    startedAt: 0,
  });

  it("ranks hiders by escapes, then best survival, and skips chases still on", () => {
    const { hiders } = leaders([c(A, H, 2, 6), c(A, H, 1, 8), c(B, H, 2, 7), c(B, H, 2, 3), c(A, H, 0, 2)], H);
    expect(hiders).toEqual([
      { address: A, played: 2, escapes: 1, best: 8, rounds: 13 },
      { address: B, played: 2, escapes: 0, best: 6, rounds: 8 },
    ]);
  });

  it("counts only friends as hunters, never the house", () => {
    const { hunters } = leaders([c(A, B, 2, 4), c(A, B, 1, 8), c(B, H, 2, 2), c(B, A, 2, 6)], H.toUpperCase());
    expect(hunters).toEqual([
      { address: B, hunts: 2, catches: 1, fastest: 4 },
      { address: A, hunts: 1, catches: 1, fastest: 6 },
    ]);
  });

  it("ranks hiders on house chases only, so an easy friend can't farm escapes", () => {
    const { hiders } = leaders([c(A, B, 1, 8), c(A, B, 1, 8), c(B, H, 2, 3)], H);
    expect(hiders).toEqual([{ address: B, played: 1, escapes: 0, best: 2, rounds: 2 }]);
  });

  it("ignores hunting yourself", () => {
    const { hunters, hiders } = leaders([c(A, A, 2, 1), c(A, A, 1, 8)], H);
    expect(hunters).toEqual([]);
    expect(hiders).toEqual([]);
  });
});

describe("Drip", () => {
  const fake = (own: bigint, player = 0n) => {
    const sent: string[] = [];
    const provider = {
      getBalance: async (a: string) => (a === H2 ? own : player),
      getBlock: async () => ({ baseFeePerGas: 1n }),
    };
    const wallet = {
      address: H2,
      provider,
      sendTransaction: async (tx: { to: string }) => {
        sent.push(tx.to);
        return { hash: "0xabc", wait: async () => ({}) };
      },
    } as unknown as Wallet;
    return { wallet, sent };
  };
  const H2 = "0x8888888888888888888888888888888888888888";

  it("never drips below the reserve kept for the hounds", async () => {
    const { wallet, sent } = fake(parseEther("0.007"));
    const d = new Drip(wallet, new DripLimiter(parseEther("0.0015"), parseEther("1")), parseEther("0.006"));
    expect(await d.request(A, "ip")).toEqual({ ok: false, reason: "today's gas is used up" });
    expect(sent).toEqual([]);
  });

  it("drips while there is enough above the reserve", async () => {
    const { wallet, sent } = fake(parseEther("0.01"));
    const d = new Drip(wallet, new DripLimiter(parseEther("0.0015"), parseEther("1")), parseEther("0.006"));
    expect((await d.request(A, "ip")).ok).toBe(true);
    expect(sent).toEqual([A]);
  });
});

describe("median", () => {
  it("handles empty, odd and even lists", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("decideTurn", () => {
  const dist = distances(HEATH);
  const start = [...HEATH.houndStarts] as [number, number, number];
  const state = (over: Partial<MatchState> = {}): MatchState => ({
    id: 1n,
    quarry: A,
    hounds: B,
    phase: Phase.HoundTurn,
    outcome: Outcome.None,
    round: 1,
    dashesLeft: 2,
    houndCells: start,
    lastAction: 0,
    routeChecked: false,
    routeLegal: false,
    pos: "0x",
    den: "0x",
    caught: "0x",
    coverPos: "0x",
    ...over,
  });

  it("moves every hound at most two steps and picks a valid sniffer", () => {
    const h: MatchHistory = linkHounds({ id: 1n, rounds: [{ round: 1, dashed: false, txs: [] }] }, start);
    const t = decideTurn(HEATH, dist, state(), h, new Map());
    t.cells.forEach((c, i) => expect(manhattan(c, start[i])).toBeLessThanOrEqual(2));
    expect([0, 1, 2, 255]).toContain(t.sniffer);
  });

  it("closes in on a Quarry whose cover broke", () => {
    const cells: [number, number, number] = [26, 30, 44 - 1];
    const h: MatchHistory = linkHounds(
      {
        id: 1n,
        rounds: [
          { round: 1, dashed: false, houndsAfter: cells, sniffer: 255, caught: false, cover: 56, txs: [] },
          { round: 2, dashed: false, txs: [] },
        ],
      },
      start,
    );
    const t = decideTurn(HEATH, dist, state({ round: 2, houndCells: cells }), h, new Map());
    const before = Math.min(...cells.map((c) => dist[c][56]));
    const after = Math.min(...t.cells.map((c) => dist[c][56]));
    expect(after).toBeLessThan(before);
  });
});

describe("House.graceOver", () => {
  const house = new House({ map: HEATH, settleGraceS: 20 } as unknown as HouseOptions);
  const m = { id: 7n, round: 3 } as MatchState;

  it("leaves a waiting round to the player for the grace period, counted from first sight", () => {
    expect(house.graceOver(m, 1_000_000)).toBe(false);
    expect(house.graceOver(m, 1_019_000)).toBe(false);
    expect(house.graceOver(m, 1_020_000)).toBe(true);
  });

  it("starts a new count for each round", () => {
    expect(house.graceOver({ ...m, round: 4 }, 1_030_000)).toBe(false);
  });

  it("settles at once with no grace", () => {
    const eager = new House({ map: HEATH, settleGraceS: 0 } as unknown as HouseOptions);
    expect(eager.graceOver(m)).toBe(true);
  });
});

describe("House.early with a signed move", () => {
  const player = Wallet.createRandom();
  const signed = () =>
    player.signTransaction({
      type: 2,
      chainId: 11155111,
      to: A,
      data: "0x",
      nonce: 0,
      gasLimit: 21000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
    });
  const houseWith = (broadcast: () => Promise<unknown>) =>
    new House({ map: HEATH, provider: { broadcastTransaction: broadcast } } as unknown as HouseOptions);

  it("refuses a signed move whose hash is not the one announced", async () => {
    const raw = await signed();
    expect(await houseWith(async () => ({})).early(1n, "0x" + "ab".repeat(32), raw)).toBe("hash does not match");
  });

  it("refuses a signed move our node will not accept, without looking it up", async () => {
    const raw = await signed();
    const out = await houseWith(async () => {
      throw new Error("nonce too low");
    }).early(1n, Transaction.from(raw).hash!, raw);
    expect(out).toMatch(/^node refused it: nonce too low/);
  });

  it("refuses something that is not a transaction", async () => {
    expect(await houseWith(async () => ({})).early(2n, "0x" + "cd".repeat(32), "0x1234")).toBe(
      "unreadable transaction",
    );
  });
});
