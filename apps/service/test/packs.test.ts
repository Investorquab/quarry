import { describe, expect, it } from "vitest";
import { Wallet } from "ethers";
import { PackStore, joinMessage, nameMessage, newPackId, standings, startMessage } from "../src/packs.js";

const HOUSE = "0x9999999999999999999999999999999999999999";
const fresh = (w: { address: string }) => ({ quarry: w.address, hounds: HOUSE, round: 1, fresh: true });

describe("PackStore", () => {
  const [a, b, c, d, e] = Array.from({ length: 5 }, () => Wallet.createRandom());

  it("refuses a join nobody signed, and unknown packs", () => {
    const s = new PackStore();
    expect(() => s.join("ABCDEF", "1", "0x" + "11".repeat(65), fresh(a), HOUSE, true)).toThrow(/not signed/);
    expect(() => s.join("ABCDEF", "1", "0x", fresh(a), HOUSE)).toThrow(/no such pack/);
    expect(() => s.join("abc", "1", "0x", fresh(a), HOUSE, true)).toThrow(/bad pack code/);
  });

  it("runs a whole lobby", async () => {
    const s = new PackStore();
    const id = newPackId();
    const p = s.join(id, "1", await a.signMessage(joinMessage(id, "1")), fresh(a), HOUSE, true);
    expect(p.host).toBe(a.address);
    await expect(async () =>
      s.join(id, "2", await b.signMessage(joinMessage(id, "2")), fresh(a), HOUSE),
    ).rejects.toThrow(/not signed/);
    s.join(id, "2", await b.signMessage(joinMessage(id, "2")), fresh(b), HOUSE);
    expect(() => s.join(id, "2", "0x", fresh(b), HOUSE)).toThrow(/already in a pack/);
    expect(() => s.join(id, "3", "0x", { ...fresh(c), hounds: c.address }, HOUSE)).toThrow(/house hounds/);
    expect(() => s.join(id, "3", "0x", { ...fresh(c), fresh: false }, HOUSE)).toThrow(/already started/);
    s.join(id, "3", await c.signMessage(joinMessage(id, "3")), fresh(c), HOUSE);
    s.join(id, "4", await d.signMessage(joinMessage(id, "4")), fresh(d), HOUSE);
    await expect(async () =>
      s.join(id, "5", await e.signMessage(joinMessage(id, "5")), fresh(e), HOUSE),
    ).rejects.toThrow(/full/);
    expect(() => s.start(id, "0x")).toThrow(/host/);
    await expect(async () => s.start(id, await b.signMessage(startMessage(id)))).rejects.toThrow(/host/);
    const started = s.start(id, await a.signMessage(startMessage(id)));
    expect(started.startedAt).toBeDefined();
    expect(s.running().map((x) => x.id)).toEqual([id]);
    expect(s.packOf("3")?.id).toBe(id);
    s.drop(started, "4", 2);
    expect(s.get(id)!.players.find((x) => x.matchId === "4")!.droppedRound).toBe(2);
    expect(s.recordOf(c.address)).toEqual({ played: 0, won: 0 });
    s.finish(started, [c.address]);
    expect(s.running()).toEqual([]);
    expect(s.recordOf(c.address)).toEqual({ played: 1, won: 1 });
    expect(s.recordOf(a.address)).toEqual({ played: 1, won: 0 });
    expect(s.recordOf(e.address)).toEqual({ played: 0, won: 0 });
  });

  it("needs two players to start", async () => {
    const s = new PackStore();
    const id = newPackId();
    s.join(id, "7", await a.signMessage(joinMessage(id, "7")), fresh(a), HOUSE, true);
    await expect(async () => s.start(id, await a.signMessage(startMessage(id)))).rejects.toThrow(/two players/);
  });

  it("keeps names unique and signed", async () => {
    const s = new PackStore();
    expect(s.setName("Ada", await a.signMessage(nameMessage("Ada")))).toEqual({ address: a.address, name: "Ada" });
    await expect(async () => s.setName("ada", await b.signMessage(nameMessage("ada")))).rejects.toThrow(/taken/);
    await expect(async () => s.setName("<b>", await b.signMessage(nameMessage("<b>")))).rejects.toThrow(/2 to 20/);
    expect(s.namesOf([a.address, b.address])).toEqual({ [a.address.toLowerCase()]: "Ada" });
  });
});

describe("standings", () => {
  const row = (address: string, result: "escaped" | "caught" | "out" | "playing", round: number) => ({
    address,
    matchId: address,
    result,
    round,
  });

  it("puts escapes first, then whoever lasted longest, and those who left last", () => {
    const r = standings([row("a", "caught", 3), row("b", "out", 2), row("c", "caught", 6), row("d", "escaped", 8)]);
    expect(r.order.map((x) => x.address)).toEqual(["d", "c", "a", "b"]);
    expect(r.winners).toEqual(["d"]);
  });

  it("shares the win between everyone who escaped, or the last ones caught", () => {
    expect(standings([row("a", "escaped", 8), row("b", "escaped", 8), row("c", "caught", 1)]).winners).toEqual([
      "a",
      "b",
    ]);
    expect(standings([row("a", "caught", 4), row("b", "caught", 4), row("c", "caught", 1)]).winners).toEqual([
      "a",
      "b",
    ]);
  });

  it("names no winner while anyone is still playing", () => {
    expect(standings([row("a", "caught", 2), row("b", "playing", 3)]).winners).toEqual([]);
  });
});
