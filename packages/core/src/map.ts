/** Board geometry and the default map. Cell index = y * 8 + x, with y = 0 at the top. */

export const SIZE = 8;
export const CELLS = SIZE * SIZE;

/** Directions in the order the contract decodes them. HOLD stays put and is encrypted like the others. */
export const Dir = { N: 0, S: 1, W: 2, E: 3, HOLD: 4 } as const;
export type Dir = (typeof Dir)[keyof typeof Dir];
export const DIRS: readonly Dir[] = [Dir.N, Dir.S, Dir.W, Dir.E, Dir.HOLD];

export interface GameMap {
  /** Short id shown in the UI. */
  name: string;
  /** Bit i set means cell i is a wall. Same encoding as the contract's uint64. */
  walls: bigint;
  /** The eight dens. The Quarry picks one, encrypted: nobody else learns which. */
  dens: readonly [number, number, number, number, number, number, number, number];
  /** Public starting cells of the three hounds. */
  houndStarts: readonly [number, number, number];
  /** Rounds the Quarry must survive. */
  rounds: number;
  /** Rounds (1-based) at the end of which the Quarry's cell is revealed to everyone. */
  coverRounds: readonly number[];
  /** Dashes (two steps in one turn) per match. */
  dashes: number;
  /** A sniff answers "is the Quarry within this many steps (Manhattan) of me?". */
  sniffRadius: number;
  /** Steps each hound may take per round (through open cells). */
  houndSteps: number;
  /** A hound catches the Quarry when it ends its move within this many steps (Manhattan). 0 = same cell. */
  catchRadius: number;
}

export const x = (c: number): number => c % SIZE;
export const y = (c: number): number => Math.floor(c / SIZE);
export const cell = (cx: number, cy: number): number => cy * SIZE + cx;

export function wallsFrom(cells: readonly number[]): bigint {
  return cells.reduce((m, c) => m | (1n << BigInt(c)), 0n);
}

export function isWall(map: GameMap, c: number): boolean {
  return ((map.walls >> BigInt(c)) & 1n) === 1n;
}

/** Open cells a hound can reach in up to `steps` steps, including where it stands. */
export function reach(map: GameMap, from: number, steps: number): number[] {
  const seen = new Set([from]);
  let frontier = [from];
  for (let i = 0; i < steps; i++) {
    const next: number[] = [];
    for (const c of frontier)
      for (const n of neighbours(map, c))
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
    frontier = next;
  }
  return [...seen];
}

export function manhattan(a: number, b: number): number {
  return Math.abs(x(a) - x(b)) + Math.abs(y(a) - y(b));
}

/** The cell one step in `dir` from `c`, clamped at the edges (the contract does the same). */
export function towards(c: number, dir: Dir): number {
  const cx = x(c);
  const cy = y(c);
  if (dir === Dir.N && cy > 0) return cell(cx, cy - 1);
  if (dir === Dir.S && cy < SIZE - 1) return cell(cx, cy + 1);
  if (dir === Dir.W && cx > 0) return cell(cx - 1, cy);
  if (dir === Dir.E && cx < SIZE - 1) return cell(cx + 1, cy);
  return c;
}

/** Open cells one step away (no walls), not counting staying put. */
export function neighbours(map: GameMap, c: number): number[] {
  const out: number[] = [];
  for (const d of [Dir.N, Dir.S, Dir.W, Dir.E]) {
    const n = towards(c, d);
    if (n !== c && !isWall(map, n)) out.push(n);
  }
  return out;
}

/** Shortest path lengths between every pair of open cells (walls block). Infinity if unreachable. */
export function distances(map: GameMap): number[][] {
  const d: number[][] = Array.from({ length: CELLS }, () => new Array<number>(CELLS).fill(Infinity));
  for (let s = 0; s < CELLS; s++) {
    if (isWall(map, s)) continue;
    d[s][s] = 0;
    const queue = [s];
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i];
      for (const n of neighbours(map, c)) {
        if (d[s][n] === Infinity) {
          d[s][n] = d[s][c] + 1;
          queue.push(n);
        }
      }
    }
  }
  return d;
}

/** Column letter and row number, e.g. cell 9 is "B2". */
export function label(c: number): string {
  return `${String.fromCharCode(65 + x(c))}${y(c) + 1}`;
}

/**
 * The map every match uses for now. Walls are cliffs and thickets on the course map.
 * Tuned with the simulator in `sim.ts` (see `private/evidence/balance.md`).
 */
export const HEATH: GameMap = {
  name: "Heath",
  walls: wallsFrom([10, 11, 21, 29, 33, 34, 44, 45, 50]),
  // two dens by each corner, so a hound can't tell even which corner you start in
  dens: [1, 6, 8, 15, 48, 55, 57, 62],
  houndStarts: [27, 28, 36],
  rounds: 8,
  coverRounds: [3, 6],
  dashes: 2,
  sniffRadius: 2,
  houndSteps: 2,
  catchRadius: 0,
};
