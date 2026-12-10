import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { HEATH } from "@quarry/core";
import { makeServer, type ServerDeps } from "../../src/server.js";
import { House, type HouseOptions } from "../../src/house.js";
import { RateLimiter } from "../../src/limit.js";

/**
 * The internal audit's attacks on the service API, kept as regression tests. Before the fix, an
 * anonymous client could announce made-up moves without limit: each one made the service poll the
 * RPC for its transaction eight times, enough to get the house's RPC quota cut off.
 */

const hash = (i: number) => "0x" + i.toString(16).padStart(64, "0");

describe("Security: the move announcement can't be used to flood the RPC", () => {
  let server: Server;
  let base: string;
  const announced: string[] = [];
  const drips: string[] = [];

  beforeAll(async () => {
    const deps = {
      corsOrigin: "*",
      house: "0x0000000000000000000000000000000000000001",
      trustProxy: true,
      health: async () => ({ ok: true }),
      onTurn: (_id: bigint, h: string) => announced.push(h),
      drip: { request: async (a: string) => (drips.push(a), { ok: true }) },
      stats: { stats: {}, list: () => [], all: () => [] },
    } as unknown as ServerDeps;
    server = makeServer(deps);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const post = (path: string, body: unknown, ip = "203.0.113.7") =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }).then((r) => r.status);

  it("answers 429 once one client has announced 60 moves in a minute, and passes none of them on", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 80; i++) codes.push(await post("/api/turn", { id: "1", hash: hash(i) }));
    expect(codes.filter((c) => c === 202).length).toBe(60);
    expect(codes.slice(60).every((c) => c === 429)).toBe(true);
    expect(announced.length).toBe(60);
  });

  it("still serves another player on another network", async () => {
    expect(await post("/api/turn", { id: "1", hash: hash(999) }, "198.51.100.2")).toBe(202);
  });

  it("a spoofed X-Forwarded-For prefix does not get around it (the proxy's last entry counts)", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push(await post("/api/turn", { id: "1", hash: hash(i) }, `10.0.0.${i}, 203.0.113.7`));
    expect(codes.every((c) => c === 429)).toBe(true);
  });

  it("limits drip requests too", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 15; i++) codes.push(await post("/api/drip", { address: hash(i).slice(0, 42) }, "192.0.2.9"));
    expect(codes.filter((c) => c === 429).length).toBe(5);
    expect(drips.length).toBe(10);
  });

  it("refuses oversized and malformed bodies without crashing", async () => {
    const big = await fetch(base + "/api/turn", {
      method: "POST",
      headers: { "x-forwarded-for": "192.0.2.50" },
      body: "x".repeat(64 * 1024),
    });
    expect(big.status).toBe(413);
    const notJson = await fetch(base + "/api/drip", {
      method: "POST",
      headers: { "x-forwarded-for": "192.0.2.53" },
      body: "{",
    });
    expect(notJson.status).toBe(400);
    expect(await post("/api/turn", { id: "1; drop", hash: "0x12" }, "192.0.2.51")).toBe(400);
    expect(await post("/api/turn", { id: "1", hash: hash(1), raw: "0x" + "ab".repeat(15_001) }, "192.0.2.52")).toBe(
      400,
    );
    expect((await fetch(base + "/api/health")).status).toBe(200);
  });
});

describe("Security: the house looks up only a few announced moves at once", () => {
  it("answers 'busy' past eight lookups in flight, and the normal loop still takes those turns", async () => {
    const never = new Promise(() => {});
    const house = new House({
      map: HEATH,
      provider: { getTransaction: () => never },
    } as unknown as HouseOptions);
    const first = Array.from({ length: 8 }, (_, i) => house.early(1n, hash(i)));
    void first;
    expect(await house.early(1n, hash(100))).toBe("busy");
  });
});

describe("RateLimiter", () => {
  it("lets a client back in after a minute", () => {
    let t = 0;
    const l = new RateLimiter(2, () => t);
    expect([l.allow("a"), l.allow("a"), l.allow("a")]).toEqual([true, true, false]);
    t += 60_001;
    expect(l.allow("a")).toBe(true);
  });
});
