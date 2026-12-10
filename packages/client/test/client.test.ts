import { describe, expect, it } from "vitest";
import { HEATH, Trail, distances, planHoundTurn, quarryStep, reach, rng, sniffAnswer, type Dir } from "@quarry/core";
import {
  NO_SNIFF,
  checkHouseHounds,
  isNotReady,
  tryToFind,
  type Fhe,
  linkHounds,
  trailFrom,
  turnResult,
  type MatchHistory,
  type RoundRecord,
} from "../src/index.js";

const START = [...HEATH.houndStarts] as [number, number, number];

function history(rounds: Omit<RoundRecord, "txs" | "houndsBefore">[]): MatchHistory {
  return linkHounds({ id: 1n, rounds: rounds.map((r) => ({ ...r, txs: [] })) }, START);
}

describe("linkHounds", () => {
  it("puts each round's blocking hounds where the previous round left them", () => {
    const h = history([
      {
        round: 1,
        moved: true,
        houndsAfter: [26, 28, 36],
        sniffer: NO_SNIFF,
        caught: false,
      },
      { round: 2, moved: true },
    ]);
    expect(h.rounds[0].houndsBefore).toEqual(START);
    expect(h.rounds[1].houndsBefore).toEqual([26, 28, 36]);
  });
});

describe("trailFrom", () => {
  it("starts from the eight dens and grows by one step per move", () => {
    const t = trailFrom(HEATH, history([{ round: 1, moved: true }]), new Map());
    const expected = new Trail(HEATH);
    expected.quarryMoved(START);
    expect([...t.possible].sort()).toEqual([...expected.possible].sort());
  });

  it("always contains the Quarry, replaying a played chase with sniffs and a cover break", () => {
    let at = 8;
    const dirs: Dir[] = [3, 1, 3, 3];
    const rounds: Omit<RoundRecord, "txs" | "houndsBefore">[] = [];
    const sniffs = new Map<number, boolean>();
    let hounds = START;
    const moves: [number, number, number][] = [
      [26, 20, 37],
      [25, 19, 38],
      [24, 10, 39],
      [32, 17, 47],
    ];
    dirs.forEach((d, i) => {
      at = quarryStep(HEATH, at, d, hounds);
      hounds = moves[i];
      sniffs.set(i + 1, sniffAnswer(HEATH, at, hounds[0]));
      rounds.push({
        round: i + 1,
        moved: true,
        houndsAfter: hounds,
        sniffer: 0,
        caught: false,
        cover: i === 2 ? at : undefined,
      });
    });
    const t = trailFrom(HEATH, history(rounds), sniffs);
    expect(t.possible.has(at)).toBe(true);
    expect(t.possible.size).toBeLessThan(10);
  });

  it("stops at a round that is not settled yet", () => {
    const t = trailFrom(
      HEATH,
      history([
        {
          round: 1,
          moved: true,
          houndsAfter: [26, 28, 36],
          sniffer: NO_SNIFF,
        },
      ]),
      new Map(),
    );
    const expected = new Trail(HEATH);
    expected.quarryMoved(START);
    expect(t.possible.size).toBe(expected.possible.size);
  });
});

describe("checkHouseHounds", () => {
  /** Play a chase with the house plan on both sides of the check, the Quarry wandering at random. */
  function played(rounds: number, tamper?: number) {
    const dist = distances(HEATH);
    const trail = new Trail(HEATH);
    let at = HEATH.dens[3];
    let hounds = START;
    const recs: Omit<RoundRecord, "txs" | "houndsBefore">[] = [];
    const sniffs = new Map<number, boolean>();
    const r = rng(11);
    for (let round = 1; round <= rounds; round++) {
      at = quarryStep(HEATH, at, Math.floor(r() * 5) as Dir, hounds);
      trail.quarryMoved(hounds);
      const plan = planHoundTurn(HEATH, dist, hounds, trail);
      let cells = plan.cells;
      if (round === tamper) {
        // the house "peeks": a hound jumps next to the Quarry's real square instead of following the plan
        const peek = reach(HEATH, cells[0], HEATH.houndSteps).find((c) => c !== cells[0] && !cells.includes(c))!;
        cells = [peek, cells[1], cells[2]];
      }
      const sniffer = plan.sniffer < 0 ? NO_SNIFF : plan.sniffer;
      if (sniffer !== NO_SNIFF) {
        const near = sniffAnswer(HEATH, at, cells[sniffer]);
        sniffs.set(round, near);
        trail.sniffed(cells[sniffer], near);
      }
      const caught = cells.includes(at);
      const cover = HEATH.coverRounds.includes(round) ? at : undefined;
      recs.push({ round, moved: true, houndsAfter: cells, sniffer, caught, cover });
      if (caught) break;
      trail.notCaught(cells);
      if (cover !== undefined) trail.brokeCover(cover);
      hounds = cells;
    }
    return { h: history(recs), sniffs };
  }

  it("matches every round of hounds that played the published plan", () => {
    const { h, sniffs } = played(HEATH.rounds);
    const c = checkHouseHounds(HEATH, h, sniffs);
    expect(c.differs).toBeUndefined();
    expect(c.stopped).toBeUndefined();
    expect(c.matched).toBe(h.rounds.length);
  });

  it("names the first round where the hounds left the plan", () => {
    const { h, sniffs } = played(HEATH.rounds, 3);
    const c = checkHouseHounds(HEATH, h, sniffs);
    expect(c.differs?.round).toBe(3);
    expect(c.matched).toBe(2);
  });

  it("stops, without a verdict, where a sniff answer is not public yet", () => {
    const { h, sniffs } = played(HEATH.rounds);
    const first = [...sniffs.keys()][0];
    sniffs.delete(first);
    const c = checkHouseHounds(HEATH, h, sniffs);
    expect(c.differs).toBeUndefined();
    expect(c.stopped).toContain(`round ${first}`);
  });
});

describe("isNotReady", () => {
  it("retries only on not-ready answers", () => {
    expect(isNotReady(new Error("Handle is not initialized"))).toBe(true);
    expect(isNotReady(new Error("User address 0x1 is not authorized to user decrypt handle"))).toBe(true);
    expect(isNotReady(new Error("insufficient funds"))).toBe(false);
  });
});

describe("pickFromPack", () => {
  const pack = { handles: ["n", "s", "w", "e", "h", "n2", "s2", "w2", "e2", "h2"], proof: "0xp" };
  it("always picks two handles: a move's second step is the hold from the second half", async () => {
    const { pickFromPack } = await import("../src/index.js");
    expect(pickFromPack(pack, [3]).handles).toEqual(["e", "h2"]);
    expect(pickFromPack(pack, [0, 0]).handles).toEqual(["n", "n2"]);
    expect(pickFromPack(pack, [2, 1]).proof).toBe("0xp");
  });
});

describe("encryptPacks", () => {
  // a stand-in encryptor: each handle names the position it was sealed at and the value sealed there
  const fake = () => {
    const sealed: number[][] = [];
    const fhe = {
      createEncryptedInput: () => {
        const vals: number[] = [];
        return {
          add8: (v: number) => vals.push(v),
          encrypt: async () => {
            sealed.push(vals);
            return {
              handles: vals.map((v, i) => Uint8Array.from([i, v])),
              inputProof: Uint8Array.from([9]),
            };
          },
        };
      },
    };
    return { fhe, sealed };
  };
  const decode = (h: string) => ({ pos: parseInt(h.slice(2, 4), 16), value: parseInt(h.slice(4, 6), 16) });

  it("seals several moves under one proof, each handle holding the direction its slot names", async () => {
    const { encryptPacks } = await import("../src/index.js");
    const { fhe, sealed } = fake();
    const packs = await encryptPacks(fhe as never, "0xc", "0xu", 4);
    expect(sealed).toHaveLength(1);
    expect(packs).toHaveLength(4);
    const positions = new Set<number>();
    for (const p of packs) {
      expect(p.proof).toBe("0x09");
      p.handles.forEach((h, k) => {
        const { pos, value } = decode(h);
        expect(value).toBe(k % 5);
        positions.add(pos);
      });
    }
    expect(positions.size).toBe(40); // every handle used once
  });

  it("seals the eight den choices with the first moves under the same single proof", async () => {
    const { encryptStartPacks } = await import("../src/index.js");
    const { fhe, sealed } = fake();
    const { den, packs } = await encryptStartPacks(fhe as never, "0xc", "0xu", 4);
    expect(sealed).toHaveLength(1);
    expect(sealed[0]).toHaveLength(48);
    expect(den.proof).toBe(packs[0].proof);
    den.handles.forEach((h, k) => expect(decode(h).value).toBe(k));
    const positions = new Set([...den.handles, ...packs.flatMap((p) => p.handles)].map((h) => decode(h).pos));
    expect(positions.size).toBe(48);
  });

  it("puts the directions in a random order, so a handle's index says nothing", async () => {
    const { encryptPacks } = await import("../src/index.js");
    const north = new Set<number>();
    for (let i = 0; i < 30; i++) {
      const { fhe } = fake();
      const [p] = await encryptPacks(fhe as never, "0xc", "0xu", 1);
      north.add(decode(p.handles[0]).pos);
    }
    expect(north.size).toBeGreaterThan(4);
  });

  it("shuffles without bias", async () => {
    const { shuffled } = await import("../src/index.js");
    const first = new Array(5).fill(0);
    for (let i = 0; i < 5000; i++) first[shuffled(5)[0]]++;
    for (const c of first) expect(c).toBeGreaterThan(850);
    expect([...shuffled(40)].sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });
});

describe("tryToFind", () => {
  const H = "0x" + "ab".repeat(32);
  const fake = (userDecrypt: () => Promise<never>): Fhe =>
    ({
      generateKeypair: () => ({ publicKey: "0x01", privateKey: "0x02" }),
      createEIP712: () => ({
        domain: { name: "test", version: "1", chainId: 1 },
        types: { UserDecryptRequestVerification: [{ name: "publicKey", type: "bytes" }] },
        message: { publicKey: "0x01" },
      }),
      userDecrypt,
    }) as unknown as Fhe;

  it("reports a refusal once, without retrying", async () => {
    let calls = 0;
    const r = await tryToFind(
      fake(async () => {
        calls++;
        throw new Error(`User 0xabc is not authorized to user decrypt handle ${H}!`);
      }),
      "0x" + "11".repeat(20),
      H,
    );
    expect(calls).toBe(1);
    expect(r).toMatchObject({ refused: true, handle: H });
    expect(r.value).toBeUndefined();
    expect(r.stranger).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("tells an outage apart from a refusal", async () => {
    const r = await tryToFind(
      fake(async () => {
        throw new Error("fetch failed");
      }),
      "0x" + "11".repeat(20),
      H,
    );
    expect(r.refused).toBe(false);
  });
});

describe("turnResult", () => {
  const far = [63, 62, 61]; // hounds out of the way
  it("moves one step on a plain turn and keeps the dashes", () => {
    const from = HEATH.dens[1]; // 6, top row
    const r = turnResult(HEATH, from, [1], far, 2);
    expect(r.cells).toEqual([quarryStep(HEATH, from, 1 as Dir, far), quarryStep(HEATH, from, 1 as Dir, far)]);
    expect(r.dashesLeft).toBe(2);
  });
  it("takes a second step on a dash and spends one", () => {
    const from = 27;
    const a = quarryStep(HEATH, from, 3 as Dir, far);
    const r = turnResult(HEATH, from, [3, 3], far, 2);
    expect(r.cells).toEqual([a, quarryStep(HEATH, a, 3 as Dir, far)]);
    expect(r.dashesLeft).toBe(1);
  });
  it("ignores the second step with no dashes left, and a hold never spends one", () => {
    expect(turnResult(HEATH, 27, [3, 3], far, 0).dashesLeft).toBe(0);
    expect(turnResult(HEATH, 27, [3, 3], far, 0).cells[1]).toBe(quarryStep(HEATH, 27, 3 as Dir, far));
    expect(turnResult(HEATH, 27, [3, 4], far, 2).dashesLeft).toBe(2);
  });
  it("spends a dash that runs into the edge", () => {
    const r = turnResult(HEATH, 0, [4, 0], far, 1); // hold, then north off the map
    expect(r.cells).toEqual([0, 0]);
    expect(r.dashesLeft).toBe(0);
  });
});
