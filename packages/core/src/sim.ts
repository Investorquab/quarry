/** Plaintext simulator used to balance the map and the house hounds. Not used in real matches. */
import { type GameMap, Dir, distances } from "./map.js";
import { Trail, planHoundTurn } from "./hounds.js";
import { catches, quarryStep, sniffAnswer } from "./rules.js";

export type Rng = () => number;

/** Small deterministic PRNG (mulberry32) so balance runs are reproducible. */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface QuarryChoice {
  dirs: Dir[]; // one dir, or two on a dash
}

export type QuarryPolicy = (
  map: GameMap,
  dist: number[][],
  at: number,
  hounds: readonly number[],
  dashesLeft: number,
  r: Rng,
) => QuarryChoice;

const ALL: Dir[] = [Dir.N, Dir.S, Dir.W, Dir.E, Dir.HOLD];

/** Wanders at random. A floor for how strong the hounds are. */
export const randomQuarry: QuarryPolicy = (_m, _d, _at, _h, _dl, r) => ({ dirs: [ALL[Math.floor(r() * 5)]] });

/** Knows where the hounds are (it's public) and keeps away from them; dashes when one gets close. */
export const evasiveQuarry: QuarryPolicy = (map, dist, at, hounds, dashesLeft, r) => {
  const safety = (c: number) => Math.min(...hounds.map((h) => dist[h][c])) + r() * 0.3;
  const danger = Math.min(...hounds.map((h) => dist[h][at])) <= 2;
  if (danger && dashesLeft > 0) {
    let best: Dir[] = [Dir.HOLD, Dir.HOLD];
    let bestS = -1;
    for (const a of ALL)
      for (const b of ALL) {
        const c = quarryStep(map, quarryStep(map, at, a, hounds), b, hounds);
        const s = safety(c);
        if (s > bestS) {
          bestS = s;
          best = [a, b];
        }
      }
    return { dirs: best };
  }
  let best: Dir = Dir.HOLD;
  let bestS = -1;
  for (const d of ALL) {
    const s = safety(quarryStep(map, at, d, hounds));
    if (s > bestS) {
      bestS = s;
      best = d;
    }
  }
  return { dirs: [best] };
};

export interface SimResult {
  caught: boolean;
  /** Round in which the Quarry was caught, or rounds+1 if it got away. */
  round: number;
}

export function simulate(map: GameMap, policy: QuarryPolicy, seed: number): SimResult {
  const r = rng(seed);
  const dist = distances(map);
  let at = map.dens[Math.floor(r() * map.dens.length)];
  let hounds = [...map.houndStarts];
  let dashes = map.dashes;
  const trail = new Trail(map);
  for (let round = 1; round <= map.rounds; round++) {
    const choice = policy(map, dist, at, hounds, dashes, r);
    const dashed = choice.dirs.length === 2;
    if (dashed) dashes--;
    for (const d of choice.dirs) at = quarryStep(map, at, d, hounds);
    trail.quarryMoved(hounds);
    const turn = planHoundTurn(map, dist, hounds, trail);
    hounds = turn.cells;
    if (hounds.some((h) => catches(map, h, at))) return { caught: true, round };
    trail.notCaught(hounds);
    if (turn.sniffer >= 0) trail.sniffed(hounds[turn.sniffer], sniffAnswer(map, at, hounds[turn.sniffer]));
    if (map.coverRounds.includes(round)) trail.brokeCover(at);
  }
  return { caught: false, round: map.rounds + 1 };
}

export function balance(map: GameMap, policy: QuarryPolicy, games: number, seed = 1) {
  let caught = 0;
  const byRound = new Array<number>(map.rounds + 2).fill(0);
  for (let g = 0; g < games; g++) {
    const res = simulate(map, policy, seed + g);
    if (res.caught) caught++;
    byRound[res.round]++;
  }
  return { games, caught, caughtRate: caught / games, byRound };
}
