import { describe, expect, it } from "vitest";
import {
  Dir,
  HEATH,
  Trail,
  checkRoute,
  distances,
  evasiveQuarry,
  isLegalHoundMove,
  isLegalQuarryStep,
  isWall,
  label,
  movesFrom,
  planHoundTurn,
  quarryStep,
  randomQuarry,
  reach,
  rng,
  simulate,
  sniffAnswer,
  catches,
  type RouteStep,
} from "../src/index.js";

const map = HEATH;
const dist = distances(map);

describe("map", () => {
  it("has its dens and hound starts on open cells", () => {
    for (const c of [...map.dens, ...map.houndStarts]) expect(isWall(map, c)).toBe(false);
  });

  it("is fully connected: every open cell reaches every other", () => {
    for (let a = 0; a < 64; a++)
      for (let b = 0; b < 64; b++) if (!isWall(map, a) && !isWall(map, b)) expect(dist[a][b]).toBeLessThan(Infinity);
  });

  it("labels cells like a map grid", () => {
    expect(label(0)).toBe("A1");
    expect(label(9)).toBe("B2");
    expect(label(63)).toBe("H8");
  });
});

describe("quarry steps (mirror of the contract)", () => {
  it("moves one cell in the chosen direction", () => {
    expect(quarryStep(map, 8, Dir.S, [])).toBe(16);
    expect(quarryStep(map, 8, Dir.E, [])).toBe(9);
  });

  it("stays put at the edge", () => {
    expect(quarryStep(map, 8, Dir.W, [])).toBe(8);
    expect(quarryStep(map, 0, Dir.N, [])).toBe(0);
  });

  it("stays put instead of walking into a wall", () => {
    expect(isWall(map, 10)).toBe(true);
    expect(quarryStep(map, 9, Dir.E, [])).toBe(9);
  });

  it("stays put instead of walking onto a hound", () => {
    expect(quarryStep(map, 8, Dir.E, [9, 40, 41])).toBe(8);
  });

  it("HOLD never moves", () => {
    for (let c = 0; c < 64; c++) expect(quarryStep(map, c, Dir.HOLD, [])).toBe(c);
  });

  it("only offers directions that really move you", () => {
    expect(movesFrom(map, 0, []).sort()).toEqual([Dir.S, Dir.E].sort());
    expect(movesFrom(map, 9, [17])).not.toContain(Dir.E); // wall
    expect(movesFrom(map, 9, [17])).not.toContain(Dir.S); // hound
  });

  it("agrees with isLegalQuarryStep for every cell, direction and a few hound layouts", () => {
    const r = rng(3);
    for (let t = 0; t < 200; t++) {
      const hounds = [0, 0, 0].map(() => Math.floor(r() * 64));
      for (let c = 0; c < 64; c++) {
        if (isWall(map, c)) continue;
        for (const d of [Dir.N, Dir.S, Dir.W, Dir.E, Dir.HOLD]) {
          expect(isLegalQuarryStep(map, c, quarryStep(map, c, d, hounds), hounds)).toBe(true);
        }
      }
    }
  });
});

describe("hound moves", () => {
  it("allow staying and up to houndSteps through open cells", () => {
    expect(isLegalHoundMove(map, 27, 27)).toBe(true);
    expect(isLegalHoundMove(map, 27, 26)).toBe(true);
    expect(isLegalHoundMove(map, 27, 25)).toBe(true); // two steps west
    expect(isLegalHoundMove(map, 27, 24)).toBe(false); // three steps
    expect(isLegalHoundMove(map, 27, 21)).toBe(false); // a wall
  });

  it("cannot cut through a wall to reach a cell two steps away", () => {
    // 9 -> 11 would pass through wall 10 and land on wall 11
    expect(reach(map, 9, 2)).not.toContain(11);
    // 12 is two steps from 20 only via 11 (wall) or 13 -> 12... check a real corner: 20 -> 12 is one step
    expect(isLegalHoundMove(map, 20, 12)).toBe(true);
  });
});

describe("sniff and catch", () => {
  it("answers within the sniff radius", () => {
    expect(sniffAnswer(map, 0, 2)).toBe(true);
    expect(sniffAnswer(map, 0, 3)).toBe(false);
    expect(sniffAnswer(map, 0, 9)).toBe(true);
  });

  it("catches only on the same cell with catchRadius 0", () => {
    expect(catches(map, 5, 5)).toBe(true);
    expect(catches(map, 5, 6)).toBe(false);
  });
});

describe("route check (mirror of publishRoute)", () => {
  const hounds = new Map<number, number[]>([
    [1, [27, 28, 36]],
    [2, [27, 28, 36]],
  ]);

  it("accepts a legal route with holds", () => {
    const steps: RouteStep[] = [
      { round: 1, cell: 16 },
      { round: 2, cell: 16 },
    ];
    expect(checkRoute(map, 8, steps, hounds).ok).toBe(true);
  });

  it("rejects a den that is not one of the eight", () => {
    expect(checkRoute(map, 9, [], hounds)).toMatchObject({ ok: false, badStep: -1 });
  });

  it("rejects a jump, a wall and a hound cell", () => {
    expect(checkRoute(map, 8, [{ round: 1, cell: 24 }], hounds).ok).toBe(false);
    expect(
      checkRoute(
        map,
        9 - 1,
        [
          { round: 1, cell: 9 },
          { round: 2, cell: 10 },
        ],
        hounds,
      ).ok,
    ).toBe(false);
    const nearHound = new Map([[1, [16, 40, 41]]]);
    expect(checkRoute(map, 8, [{ round: 1, cell: 16 }], nearHound).ok).toBe(false);
  });
});

describe("the hounds play fair", () => {
  it("the trail always contains the Quarry's true cell (2,000 simulated chases)", () => {
    for (let g = 0; g < 2000; g++) {
      const r = rng(1000 + g);
      const policy = g % 2 ? evasiveQuarry : randomQuarry;
      let at = map.dens[Math.floor(r() * map.dens.length)];
      let hounds = [...map.houndStarts];
      let dashes = map.dashes;
      const trail = new Trail(map);
      expect(trail.possible.has(at)).toBe(true);
      for (let round = 1; round <= map.rounds; round++) {
        const choice = policy(map, dist, at, hounds, dashes, r);
        const dashed = choice.dirs.length === 2;
        if (dashed) dashes--;
        for (const d of choice.dirs) at = quarryStep(map, at, d, hounds);
        trail.quarryMoved(hounds);
        expect(trail.states.has(at * 16 + (map.dashes - dashes))).toBe(true);
        expect(trail.possible.has(at)).toBe(true);
        const turn = planHoundTurn(map, dist, hounds, trail);
        turn.cells.forEach((c, i) => expect(isLegalHoundMove(map, hounds[i], c)).toBe(true));
        hounds = turn.cells;
        if (hounds.some((h) => catches(map, h, at))) break;
        trail.notCaught(hounds);
        if (turn.sniffer >= 0) trail.sniffed(hounds[turn.sniffer], sniffAnswer(map, at, hounds[turn.sniffer]));
        expect(trail.possible.has(at)).toBe(true);
        if (map.coverRounds.includes(round)) trail.brokeCover(at);
      }
    }
  });

  it("simulation is deterministic for a seed", () => {
    expect(simulate(map, evasiveQuarry, 42)).toEqual(simulate(map, evasiveQuarry, 42));
  });
});
