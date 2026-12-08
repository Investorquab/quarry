/**
 * The house hounds. They play only on public facts (hound cells, dashes used, cover reveals,
 * "not caught") plus the answers to their own sniffs, which the contract lets them decrypt.
 * They never see the Quarry's cell.
 */
import { type GameMap, CELLS, isWall, manhattan, neighbours, reach } from "./map.js";

/** Where the Quarry could be, given everything the hounds legitimately know. */
export class Trail {
  possible: Set<number>;

  constructor(
    readonly map: GameMap,
    possible?: Iterable<number>,
  ) {
    this.possible = new Set(possible ?? map.dens);
  }

  clone(): Trail {
    return new Trail(this.map, this.possible);
  }

  /** The Quarry took its turn: one step (or two on a dash), never onto a wall or a hound. */
  quarryMoved(dashed: boolean, hounds: readonly number[]): void {
    for (let k = 0; k < (dashed ? 2 : 1); k++) {
      const next = new Set<number>();
      for (const c of this.possible) {
        next.add(c);
        for (const n of neighbours(this.map, c)) if (!hounds.includes(n)) next.add(n);
      }
      this.possible = next;
    }
  }

  /** The hounds moved and the round settled "not caught". */
  notCaught(hounds: readonly number[]): void {
    for (const c of [...this.possible]) {
      if (hounds.some((h) => manhattan(h, c) <= this.map.catchRadius)) this.possible.delete(c);
    }
  }

  sniffed(hound: number, near: boolean): void {
    for (const c of [...this.possible]) {
      if (manhattan(c, hound) <= this.map.sniffRadius !== near) this.possible.delete(c);
    }
  }

  brokeCover(c: number): void {
    this.possible = new Set([c]);
  }
}

export interface HoundStyle {
  name: string;
  /** One line the UI shows on the hound's card. */
  habit: string;
  /** Lower is better for this hound. */
  score: (cell: number, ctx: ScoreContext) => number;
}

interface ScoreContext {
  map: GameMap;
  dist: number[][];
  possible: number[];
  others: number[];
}

const avgDist = (c: number, ctx: ScoreContext) =>
  ctx.possible.reduce((s, p) => s + Math.min(ctx.dist[c][p], 20), 0) / Math.max(1, ctx.possible.length);

/** The three house hounds, the Royal Hunt, in the order they move. */
export const HOUNDS: readonly HoundStyle[] = [
  {
    name: "Baron",
    habit: "Charges at your freshest scent. Easy to bait, hard to shake.",
    score: avgDist,
  },
  {
    name: "Duchess",
    habit: "Cuts off the far corner of wherever you might be.",
    score: (c, ctx) => {
      // minimise the worst case: the possible cell farthest from every hound
      let worst = 0;
      for (const p of ctx.possible) {
        const nearest = Math.min(ctx.dist[c][p], ...ctx.others.map((o) => ctx.dist[o][p]));
        worst = Math.max(worst, Math.min(nearest, 20));
      }
      return worst + avgDist(c, ctx) / 100;
    },
  },
  {
    name: "Warden",
    habit: "Holds the gap between the others and listens.",
    score: (c, ctx) => {
      const covered = ctx.possible.filter((p) => manhattan(c, p) <= ctx.map.sniffRadius).length;
      const crowd = ctx.others.filter((o) => manhattan(o, c) <= 1).length;
      return -covered + crowd * 3 + avgDist(c, ctx) / 50;
    },
  },
];

export interface HoundTurn {
  cells: [number, number, number];
  /** Index of the hound that sniffs this round, or -1. */
  sniffer: number;
}

/** Choose the three hound moves and which hound sniffs. Deterministic for a given input. */
export function planHoundTurn(map: GameMap, dist: number[][], hounds: readonly number[], trail: Trail): HoundTurn {
  const possible = [...trail.possible];
  const cells = [...hounds] as [number, number, number];
  for (let i = 0; i < 3; i++) {
    const options = reach(map, cells[i], map.houndSteps);
    // a hound landing on a possible cell might catch the Quarry outright: prefer that slightly
    const ctx: ScoreContext = { map, dist, possible, others: cells.filter((_, j) => j !== i) };
    let best = cells[i];
    let bestScore = Infinity;
    for (const o of options) {
      const pounce = possible.filter((p) => manhattan(p, o) <= map.catchRadius).length / Math.max(1, possible.length);
      // two hounds on one cell waste a hound: only stack when it is a pounce
      const stacked = cells.some((h, j) => j !== i && h === o) ? 1.5 : 0;
      const s = HOUNDS[i].score(o, ctx) - pounce + stacked;
      if (s < bestScore - 1e-9) {
        bestScore = s;
        best = o;
      }
    }
    cells[i] = best;
  }
  // after moving, sniff with the hound whose answer splits the possible cells most evenly
  const left = possible.filter((p) => !cells.some((h) => manhattan(h, p) <= map.catchRadius));
  let sniffer = -1;
  let bestSplit = 0;
  for (let i = 0; i < 3; i++) {
    const near = left.filter((p) => manhattan(p, cells[i]) <= map.sniffRadius).length;
    const split = Math.min(near, left.length - near);
    if (split > bestSplit) {
      bestSplit = split;
      sniffer = i;
    }
  }
  return { cells, sniffer };
}

export function openCells(map: GameMap): number[] {
  return Array.from({ length: CELLS }, (_, i) => i).filter((c) => !isWall(map, c));
}
