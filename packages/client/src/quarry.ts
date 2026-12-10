import { Contract, toBeHex, zeroPadValue, type ContractRunner, type Filter, type Log, type Provider } from "ethers";
import { Dir, Trail, distances, planHoundTurn, quarryStep, type GameMap } from "@quarry/core";
import { QUARRY_ABI } from "./abi.js";

export const NO_SNIFF = 255;

export const Phase = {
  None: 0,
  QuarryTurn: 1,
  HoundTurn: 2,
  Settling: 3,
  Ended: 4,
} as const;
export type Phase = (typeof Phase)[keyof typeof Phase];

export const Outcome = {
  None: 0,
  Escaped: 1,
  Caught: 2,
  QuarryTimedOut: 3,
  HoundsTimedOut: 4,
} as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export function quarryContract(address: string, runner: ContractRunner): Contract {
  return new Contract(address, QUARRY_ABI, runner);
}

/** A match as the contract stores it, with numbers instead of bigints. Handles are bytes32 hex. */
export interface MatchState {
  id: bigint;
  quarry: string;
  hounds: string;
  phase: Phase;
  outcome: Outcome;
  round: number;
  /** Encrypted count of dashes left (a handle): only the Quarry can read it. */
  dashesLeft: string;
  houndCells: [number, number, number];
  lastAction: number;
  routeChecked: boolean;
  routeLegal: boolean;
  pos: string;
  den: string;
  caught: string;
  coverPos: string;
}

/** Read a match; pass `blockTag` to read it as of a given block (e.g. the one a transaction landed in). */
export async function readMatch(c: Contract, id: bigint, blockTag?: number): Promise<MatchState> {
  const m = blockTag === undefined ? await c.getMatch(id) : await c.getMatch(id, { blockTag });
  return {
    id,
    quarry: m.quarry,
    hounds: m.hounds,
    phase: Number(m.phase) as Phase,
    outcome: Number(m.outcome) as Outcome,
    round: Number(m.round),
    dashesLeft: m.dashesLeft,
    houndCells: m.houndCells.map(Number) as [number, number, number],
    lastAction: Number(m.lastAction),
    routeChecked: m.routeChecked,
    routeLegal: m.routeLegal,
    pos: m.pos,
    den: m.den,
    caught: m.caught,
    coverPos: m.coverPos,
  };
}

/** Everything public about one round, gathered from events. */
export interface RoundRecord {
  round: number;
  /** Set once the Quarry has moved this round. Whether it dashed is secret until the route is out. */
  moved?: boolean;
  /** Where the hounds stood when the Quarry moved (they block its steps). */
  houndsBefore?: [number, number, number];
  /** Where the hounds went this round, and which one sniffed (or NO_SNIFF). */
  houndsAfter?: [number, number, number];
  sniffer?: number;
  /** Encrypted sniff answer handle, readable only by the hound controller. */
  sniffHandle?: string;
  /** Set once the round is settled. */
  caught?: boolean;
  /** The Quarry's cell, published on cover rounds. */
  cover?: number;
  txs: { kind: "move" | "hounds" | "settle"; hash: string; block: number }[];
}

export interface MatchHistory {
  id: bigint;
  created?: { quarry: string; hounds: string; block: number; hash: string };
  rounds: RoundRecord[];
  ended?: { outcome: Outcome; round: number; block: number; hash: string };
  route?: {
    legal: boolean;
    den: number;
    cells: number[];
    stepRounds: number[];
    hash: string;
  };
}

/**
 * Blocks of logs a pruning RPC is sure to keep. Public Sepolia nodes drop logs older than about
 * 10,000 blocks (a day and a half), and answer older ranges with "pruned history unavailable".
 */
export const KEPT_BLOCKS = 9_000;

/** The node has dropped the logs asked for. */
export function isPruned(e: unknown): boolean {
  const s = String((e as { message?: string })?.message ?? e);
  return /pruned|history unavailable|missing trie node|block range.*(too old|not available)/i.test(s);
}

/** The oldest block a pruning node still serves logs for, never before `fromBlock`. */
export async function keptFrom(provider: Provider, fromBlock: number): Promise<number> {
  return Math.max(fromBlock, (await provider.getBlockNumber()) - KEPT_BLOCKS);
}

/**
 * getLogs from `fromBlock`, or, on a node that has pruned that far back, from the oldest block it
 * keeps. A live chase is always inside that window; an older one may come back without its start.
 */
export async function getLogsKept(provider: Provider, filter: Filter & { fromBlock: number }): Promise<Log[]> {
  try {
    return await provider.getLogs(filter);
  } catch (e) {
    if (!isPruned(e)) throw e;
    return provider.getLogs({ ...filter, fromBlock: await keptFrom(provider, filter.fromBlock) });
  }
}

/** A contract event as the service keeps it on disk, with its block's time. */
export interface ArchivedLog {
  blockNumber: number;
  transactionHash: string;
  index: number;
  topics: string[];
  data: string;
  time?: number;
}

/** Events of one chase from an archive, and the first block the archive hasn't read yet. */
export interface Archived {
  logs: ArchivedLog[];
  next: number;
}

/**
 * Rebuild a match's public history from its events. With `archived`, the chain is only asked for
 * blocks the archive hasn't read, so a chase older than a pruning node's window still comes back whole.
 */
export async function readHistory(
  c: Contract,
  id: bigint,
  start: [number, number, number],
  fromBlock = 0,
  archived?: Archived,
): Promise<MatchHistory> {
  // one query for every event of this chase: each event has the chase number as its first indexed topic
  const provider = (c.runner as { provider?: Provider } | null)?.provider ?? (c.runner as unknown as Provider);
  const fresh = await getLogsKept(provider, {
    address: await c.getAddress(),
    topics: [null, zeroPadValue(toBeHex(id), 32)],
    fromBlock: Math.max(fromBlock, archived?.next ?? 0),
  });
  const seen = new Set<string>();
  const logs = [...(archived?.logs ?? []), ...fresh]
    .filter((l) => {
      const k = `${l.transactionHash}:${l.index}`;
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  const parsed = logs.flatMap((l) => {
    const e = c.interface.parseLog(l);
    return e ? [{ name: e.name, args: e.args, blockNumber: l.blockNumber, transactionHash: l.transactionHash }] : [];
  });
  const of = (name: string) => parsed.filter((e) => e.name === name);
  const [created, moved, hounds, sniffed, settled, cover, ended, route] = [
    "MatchCreated",
    "QuarryMoved",
    "HoundsMoved",
    "Sniffed",
    "RoundSettled",
    "BrokeCover",
    "MatchEnded",
    "RouteChecked",
  ].map(of);
  const h: MatchHistory = { id, rounds: [] };
  const roundOf = (r: number): RoundRecord => {
    while (h.rounds.length < r) h.rounds.push({ round: h.rounds.length + 1, txs: [] });
    return h.rounds[r - 1];
  };
  for (const e of created) {
    h.created = {
      quarry: e.args.quarry,
      hounds: e.args.hounds,
      block: e.blockNumber,
      hash: e.transactionHash,
    };
  }
  for (const e of moved) {
    const r = roundOf(Number(e.args.round));
    r.moved = true;
    r.txs.push({ kind: "move", hash: e.transactionHash, block: e.blockNumber });
  }
  for (const e of hounds) {
    const r = roundOf(Number(e.args.round));
    r.houndsAfter = [...e.args.cells].map(Number) as [number, number, number];
    r.sniffer = Number(e.args.sniffer);
    r.txs.push({
      kind: "hounds",
      hash: e.transactionHash,
      block: e.blockNumber,
    });
  }
  for (const e of sniffed) roundOf(Number(e.args.round)).sniffHandle = e.args.answer;
  for (const e of settled) {
    const r = roundOf(Number(e.args.round));
    r.caught = e.args.caught;
    r.txs.push({
      kind: "settle",
      hash: e.transactionHash,
      block: e.blockNumber,
    });
  }
  for (const e of cover) roundOf(Number(e.args.round)).cover = Number(e.args.cell);
  for (const e of ended) {
    h.ended = {
      outcome: Number(e.args.outcome) as Outcome,
      round: Number(e.args.round),
      block: e.blockNumber,
      hash: e.transactionHash,
    };
  }
  for (const e of route) {
    h.route = {
      legal: e.args.legal,
      den: Number(e.args.den),
      cells: [...e.args.cells].map(Number),
      stepRounds: [...e.args.stepRounds].map(Number),
      hash: e.transactionHash,
    };
  }
  linkHounds(h, start);
  return h;
}

/** The hounds that blocked the Quarry in round r stood where round r-1 left them (or at their starts). */
export function linkHounds(h: MatchHistory, start: [number, number, number]): MatchHistory {
  let at = start;
  for (const r of h.rounds) {
    if (r.moved) r.houndsBefore = at;
    if (r.houndsAfter) at = r.houndsAfter;
  }
  return h;
}

/**
 * What the hounds can know: every cell the Quarry could be on, given the public history and the sniff
 * answers. `sniffs` maps round to the answer (the hound controller decrypts its own; the Quarry can
 * work them out from its own position). Missing answers are skipped, which only widens the trail.
 */
export function trailFrom(map: GameMap, history: MatchHistory, sniffs: ReadonlyMap<number, boolean>): Trail {
  const trail = new Trail(map);
  for (const r of history.rounds) {
    if (!r.moved || !r.houndsBefore) break;
    trail.quarryMoved(r.houndsBefore);
    if (!r.houndsAfter) break;
    if (r.sniffer !== undefined && r.sniffer !== NO_SNIFF) {
      const near = sniffs.get(r.round);
      if (near !== undefined) trail.sniffed(r.houndsAfter[r.sniffer], near);
    }
    if (r.caught === undefined) break;
    if (r.caught) break;
    trail.notCaught(r.houndsAfter);
    if (r.cover !== undefined) trail.brokeCover(r.cover);
  }
  return trail;
}

/**
 * Where a chase's history disagrees with the contract's own state. A history rebuilt from our
 * server's archive (for chases older than the RPC keeps) is only shown if this is empty, so a
 * tampered archive can't put a different ending or route check on an old chase.
 */
export function disagreements(h: MatchHistory, m: MatchState, stepRounds: number[]): string[] {
  const out: string[] = [];
  if (h.created && h.created.quarry.toLowerCase() !== m.quarry.toLowerCase()) out.push("player");
  if (h.created && h.created.hounds.toLowerCase() !== m.hounds.toLowerCase()) out.push("hounds");
  if (m.phase === Phase.Ended) {
    if (!h.ended) out.push("missing end");
    else if (h.ended.outcome !== m.outcome || h.ended.round !== m.round) out.push("ending");
  } else if (h.ended) out.push("ended early");
  if (m.routeChecked) {
    if (!h.route) out.push("missing route");
    else {
      if (h.route.legal !== m.routeLegal) out.push("route check");
      if (h.route.stepRounds.join() !== stepRounds.join() || h.route.cells.length !== stepRounds.length)
        out.push("steps");
    }
  } else if (h.route) out.push("route published early");
  return out;
}

/** How a chase's house hounds compare with the published hound plan, round by round. */
export interface HoundCheck {
  /** Rounds whose hound move was replayed and matched. */
  matched: number;
  /** The first round where the hounds did something else than the plan, if any. */
  differs?: { round: number; planned: [number, number, number]; sniffer: number };
  /** Why the check stopped before the last round (a sniff answer not public yet, say). */
  stopped?: string;
}

/**
 * Replay the house hounds from public facts only: the plan in @quarry/core, the hounds' moves, the
 * cover reveals, and the sniff answers (public once the chase ends). If every round matches, the
 * house played the published plan and could not have used the Quarry's hidden square.
 */
export function checkHouseHounds(
  map: GameMap,
  history: MatchHistory,
  sniffs: ReadonlyMap<number, boolean>,
  dist: number[][] = distances(map),
): HoundCheck {
  const trail = new Trail(map);
  const out: HoundCheck = { matched: 0 };
  for (const r of history.rounds) {
    if (!r.moved || !r.houndsBefore || !r.houndsAfter) break;
    trail.quarryMoved(r.houndsBefore);
    const plan = planHoundTurn(map, dist, r.houndsBefore, trail);
    const sniffer = plan.sniffer < 0 ? NO_SNIFF : plan.sniffer;
    if (plan.cells.join() !== r.houndsAfter.join() || sniffer !== r.sniffer) {
      out.differs = { round: r.round, planned: plan.cells, sniffer };
      return out;
    }
    out.matched++;
    if (r.sniffer !== undefined && r.sniffer !== NO_SNIFF) {
      const near = sniffs.get(r.round);
      if (near === undefined) {
        out.stopped = `the sniff answer of round ${r.round} is not public yet`;
        return out;
      }
      trail.sniffed(r.houndsAfter[r.sniffer], near);
    }
    if (r.caught === undefined || r.caught) break;
    trail.notCaught(r.houndsAfter);
    if (r.cover !== undefined) trail.brokeCover(r.cover);
  }
  return out;
}

/**
 * Where one turn takes the Quarry, worked out the way `Quarry._turn` does: the first step always counts
 * (a hold, a wall or a hound keeps it in place); the second only as a dash, which needs a direction and a
 * dash left, and is spent even when it runs into a wall. The player knows their own moves, so the browser
 * can show the result at once instead of waiting to decrypt it.
 */
export function turnResult(
  map: GameMap,
  from: number,
  dirs: readonly number[],
  hounds: readonly number[],
  dashesLeft: number,
): { cells: [number, number]; dashesLeft: number } {
  const a = quarryStep(map, from, dirs[0] as Dir, hounds);
  const second = dirs[1] ?? Dir.HOLD;
  const dash = second < Dir.HOLD && dashesLeft > 0;
  const b = dash ? quarryStep(map, a, second as Dir, hounds) : a;
  return { cells: [a, b], dashesLeft: dash ? dashesLeft - 1 : dashesLeft };
}
