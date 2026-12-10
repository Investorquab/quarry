import type { Contract, EventLog, Log, Provider } from "ethers";
import { isPruned, keptFrom } from "@quarry/client";

/** Live counts from contract events: the proof numbers on the landing page. */
export interface Stats {
  chases: number;
  finished: number;
  escaped: number;
  caught: number;
  /** Secret steps the contract checked without seeing them (a dash counts two). */
  movesChecked: number;
  roundsSettled: number;
  /** Proofs verified on chain: one per settled round plus one per published route. */
  proofsVerified: number;
  routesVerified: number;
  /** Routes whose replay found an illegal step. Should stay 0. */
  routeMismatches: number;
  /** Median seconds from the Quarry's move to the round's settlement, over recent rounds. */
  medianRoundSeconds: number | null;
  updatedAt: number;
  block: number;
}

/** One chase as the Chases page lists it, built from its public events only. */
export interface ChaseSummary {
  id: string;
  quarry: string;
  /** Who played the hounds: the house, or a friend. */
  hounds: string;
  startedAt: number;
  /** Rounds the Quarry has moved in. */
  rounds: number;
  /** 0 while playing, then 1 escaped, 2 caught, 3 timed out (the contract's Outcome). */
  outcome: number;
  endedAt?: number;
  /** Set once the route is published: whether every step checked out. */
  routeLegal?: boolean;
}

const OUTCOME_ESCAPED = 1;
const OUTCOME_CAUGHT = 2;
const CHUNK = 9_000;
/** Blocks to stay behind the head on a public RPC, where load-balanced nodes can lag. */
export const HEAD_LAG = 2;

function isEventLog(l: Log | EventLog): l is EventLog {
  return "args" in l;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export class StatsIndexer {
  private next: number;
  private blockTime = new Map<number, number>();
  private moveTime = new Map<string, number>();
  private roundSeconds: number[] = [];
  private chases = new Map<string, ChaseSummary>();
  readonly stats: Stats = {
    chases: 0,
    finished: 0,
    escaped: 0,
    caught: 0,
    movesChecked: 0,
    roundsSettled: 0,
    proofsVerified: 0,
    routesVerified: 0,
    routeMismatches: 0,
    medianRoundSeconds: null,
    updatedAt: 0,
    block: 0,
  };

  constructor(
    readonly contract: Contract,
    readonly provider: Provider,
    fromBlock: number,
    /** 0 on a local node, which only makes a block when a transaction arrives. */
    readonly headLag = HEAD_LAG,
  ) {
    this.next = fromBlock;
  }

  private async time(block: number): Promise<number> {
    let t = this.blockTime.get(block);
    if (t === undefined) {
      t = (await this.provider.getBlock(block))?.timestamp ?? 0;
      this.blockTime.set(block, t);
    }
    return t;
  }

  /** Read new events since the last call, in chunks public RPCs accept. */
  async update(): Promise<Stats> {
    // Stay a few blocks behind the head: load-balanced RPCs can answer from a node that lags.
    const head = (await this.provider.getBlockNumber()) - this.headLag;
    while (this.next <= head) {
      const to = Math.min(head, this.next + CHUNK);
      let logs: EventLog[];
      try {
        logs = (await this.contract.queryFilter("*", this.next, to)).filter(isEventLog);
      } catch (e) {
        // a pruning node no longer has these blocks: carry on from the oldest one it keeps
        if (!isPruned(e)) throw e;
        const kept = await keptFrom(this.provider, this.next);
        if (kept <= this.next) throw e;
        this.next = kept;
        continue;
      }
      logs.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
      for (const e of logs) await this.apply(e);
      this.next = to + 1;
    }
    this.stats.medianRoundSeconds = median(this.roundSeconds.slice(-200));
    this.stats.updatedAt = Date.now();
    this.stats.block = head;
    return this.stats;
  }

  /** Newest first; only one player's chases when `quarry` is given. */
  all(): Iterable<ChaseSummary> {
    return this.chases.values();
  }

  list(opts: { quarry?: string; hounds?: string; limit?: number } = {}): ChaseSummary[] {
    const who = opts.quarry?.toLowerCase();
    const hunter = opts.hounds?.toLowerCase();
    const all = [...this.chases.values()].filter((c) => (!who || c.quarry === who) && (!hunter || c.hounds === hunter));
    return all.reverse().slice(0, Math.min(opts.limit ?? 50, 200));
  }

  private async apply(e: EventLog) {
    const s = this.stats;
    switch (e.eventName) {
      case "MatchCreated":
        s.chases++;
        this.chases.set(String(e.args.matchId), {
          id: String(e.args.matchId),
          quarry: String(e.args.quarry).toLowerCase(),
          hounds: String(e.args.hounds).toLowerCase(),
          startedAt: await this.time(e.blockNumber),
          rounds: 0,
          outcome: 0,
        });
        break;
      case "QuarryMoved": {
        s.movesChecked += e.args.dashed ? 2 : 1;
        const c = this.chases.get(String(e.args.matchId));
        if (c) c.rounds = Math.max(c.rounds, Number(e.args.round));
        this.moveTime.set(`${e.args.matchId}:${e.args.round}`, await this.time(e.blockNumber));
        break;
      }
      case "RoundSettled": {
        s.roundsSettled++;
        s.proofsVerified++;
        const moved = this.moveTime.get(`${e.args.matchId}:${e.args.round}`);
        if (moved !== undefined) this.roundSeconds.push((await this.time(e.blockNumber)) - moved);
        break;
      }
      case "MatchEnded": {
        s.finished++;
        const c = this.chases.get(String(e.args.matchId));
        if (c) {
          c.outcome = Number(e.args.outcome);
          c.endedAt = await this.time(e.blockNumber);
        }
        if (Number(e.args.outcome) === OUTCOME_ESCAPED) s.escaped++;
        if (Number(e.args.outcome) === OUTCOME_CAUGHT) s.caught++;
        break;
      }
      case "RouteChecked": {
        s.routesVerified++;
        s.proofsVerified++;
        if (!e.args.legal) s.routeMismatches++;
        const c = this.chases.get(String(e.args.matchId));
        if (c) c.routeLegal = e.args.legal;
        break;
      }
    }
  }
}

export interface HiderRow {
  address: string;
  played: number;
  escapes: number;
  /** Most rounds survived in one chase. */
  best: number;
  /** Rounds survived over all chases. */
  rounds: number;
}

export interface HunterRow {
  address: string;
  hunts: number;
  catches: number;
  /** The earliest round they caught someone in, if ever. */
  fastest?: number;
}

/** Rounds the Quarry got through without being caught. */
export function survived(c: ChaseSummary): number {
  if (c.outcome === OUTCOME_ESCAPED) return c.rounds;
  return Math.max(0, c.rounds - 1);
}

/**
 * Leaderboards from finished chases. Hiders rank on chases against the house hounds only, by escapes, then
 * their best survival, then total rounds. Hunters are players who hunted someone else (never the house),
 * ranked by catches, then the fastest catch.
 */
export function leaders(chases: Iterable<ChaseSummary>, house: string, limit = 20) {
  const hiders = new Map<string, HiderRow>();
  const hunters = new Map<string, HunterRow>();
  const houseAddr = house.toLowerCase();
  for (const c of chases) {
    if (c.outcome === 0) continue;
    if (c.hounds !== houseAddr) {
      // a friend's hunt: it ranks the hunter only. A hider could pick a friend (or a second address of
      // their own) who never catches them, so only chases against the house hounds rank hiders.
      if (c.hounds === c.quarry) continue;
      const t = hunters.get(c.hounds) ?? { address: c.hounds, hunts: 0, catches: 0 };
      t.hunts++;
      if (c.outcome === OUTCOME_CAUGHT) {
        t.catches++;
        t.fastest = Math.min(t.fastest ?? Infinity, c.rounds);
      }
      hunters.set(c.hounds, t);
      continue;
    }
    const h = hiders.get(c.quarry) ?? { address: c.quarry, played: 0, escapes: 0, best: 0, rounds: 0 };
    h.played++;
    if (c.outcome === OUTCOME_ESCAPED) h.escapes++;
    h.best = Math.max(h.best, survived(c));
    h.rounds += survived(c);
    hiders.set(c.quarry, h);
  }
  return {
    hiders: [...hiders.values()]
      .sort((a, b) => b.escapes - a.escapes || b.best - a.best || b.rounds - a.rounds)
      .slice(0, limit),
    hunters: [...hunters.values()]
      .sort((a, b) => b.catches - a.catches || (a.fastest ?? 99) - (b.fastest ?? 99))
      .slice(0, limit),
  };
}
