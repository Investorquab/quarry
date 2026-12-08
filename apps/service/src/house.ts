import type { Contract, Provider } from "ethers";
import { distances, planHoundTurn, type GameMap } from "@quarry/core";
import {
  Decryptor,
  NO_SNIFF,
  Phase,
  lowFees,
  publicDecrypt,
  readHistory,
  readMatch,
  retry,
  trailFrom,
  type Fhe,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";

/** Seconds to wait past a turn deadline before claiming it, so lagging RPC nodes agree it passed. */
const TIMEOUT_GRACE_S = 30;
/** Default seconds a round waits for the player to settle it in their next move. */
export const SETTLE_GRACE_S = 25;

export interface HouseTurn {
  cells: [number, number, number];
  sniffer: number;
}

/**
 * The house hounds' move: plan from the public history and the house's own sniff answers only.
 * The hounds never see the Quarry's position; `trailFrom` is exactly what the rules let them know.
 */
export function decideTurn(
  map: GameMap,
  dist: number[][],
  m: MatchState,
  history: MatchHistory,
  sniffs: ReadonlyMap<number, boolean>,
): HouseTurn {
  const trail = trailFrom(map, history, sniffs);
  const plan = planHoundTurn(map, dist, m.houndCells, trail);
  return { cells: plan.cells, sniffer: plan.sniffer < 0 ? NO_SNIFF : plan.sniffer };
}

export interface HouseOptions {
  map: GameMap;
  contract: Contract;
  provider: Provider;
  fhe: Fhe;
  decryptor: Decryptor;
  house: string;
  fromBlock: number;
  turnTimeout: number;
  /**
   * Seconds a round may wait in Settling before the house settles it. The player's browser settles it
   * inside their next move (settleAndMove), which saves a block, so the house only steps in if they don't.
   */
  settleGraceS?: number;
  log?: (msg: string) => void;
}

/**
 * Runs the house hounds and keeps every match moving:
 * - takes the hounds' turn in matches the house controls;
 * - settles any round waiting for its public result (anyone may, so players never wait on a human);
 * - publishes and checks the route of every finished match;
 * - ends matches abandoned past the turn timeout.
 * Transactions go out one at a time from one key, so nonces never collide.
 */
export class House {
  readonly dist: number[][];
  private sniffs = new Map<string, boolean>();
  /** (match, round, phase) the house already acted on, so a stale read never makes it act twice. */
  private acted = new Map<string, number>();
  private active = new Set<bigint>();
  /** When the house first saw each round waiting for its result. */
  private settlingSeen = new Map<string, number>();
  private scanned = 0n;
  private starts?: [number, number, number];

  constructor(readonly o: HouseOptions) {
    this.dist = distances(o.map);
  }

  private log(msg: string) {
    (this.o.log ?? console.log)(`[house] ${msg}`);
  }

  async tick(): Promise<void> {
    const hour = Date.now() - 60 * 60 * 1000;
    for (const [k, t] of this.acted) if (t < hour) this.acted.delete(k);
    for (const [k, t] of this.settlingSeen) if (t < hour) this.settlingSeen.delete(k);
    const c = this.o.contract;
    this.starts ??= (await c.getHoundStarts()).map(Number) as [number, number, number];
    const count: bigint = await c.matchCount();
    for (let id = this.scanned + 1n; id <= count; id++) this.active.add(id);
    this.scanned = count;
    for (const id of [...this.active]) {
      try {
        const done = await this.step(id);
        if (done) this.active.delete(id);
      } catch (e) {
        this.log(`match ${id}: ${(e as Error).message?.slice(0, 200)}`);
      }
    }
  }

  /** Do whatever the match is waiting for. Returns true once there is nothing left to do. */
  /**
   * Do whatever the match is waiting for, and keep going in the same call while the house can:
   * hounds' turn, then the settlement, then (if it ended) the route. Each next step reads the match
   * as of the block the last transaction landed in, so a lagging RPC node cannot make it act twice.
   * Returns true once there is nothing left to do.
   */
  async step(id: bigint): Promise<boolean> {
    let m = await readMatch(this.o.contract, id);
    for (let guard = 0; guard < 4; guard++) {
      const key = `${id}:${m.round}:${m.phase}`;
      if (this.acted.has(key)) return false; // already sent; wait for the chain to catch up
      let block: number | undefined;
      switch (m.phase) {
        case Phase.HoundTurn:
          if (m.hounds.toLowerCase() !== this.o.house.toLowerCase()) return this.maybeTimeout(m).then(() => false);
          block = await this.houndTurn(m);
          break;
        case Phase.QuarryTurn:
          await this.maybeTimeout(m);
          return false;
        case Phase.Settling:
          if (!this.graceOver(m)) return false;
          block = await this.settle(m);
          break;
        case Phase.Ended:
          if (m.routeChecked) return true;
          await this.publishRoute(m);
          return true;
        default:
          return true;
      }
      this.acted.set(key, Date.now());
      m = await retry(() => readMatch(this.o.contract, id, block), { tries: 10, waitMs: 1500 });
    }
    return false;
  }

  /** Send a transaction, wait for it, and return the block it landed in. */
  private async send(what: string, tx: Promise<{ wait(): Promise<{ blockNumber: number } | null>; hash: string }>) {
    const sent = await tx;
    const receipt = await sent.wait();
    this.log(`${what} ${sent.hash}`);
    return receipt?.blockNumber;
  }

  async houndTurn(m: MatchState) {
    const history = await readHistory(this.o.contract, m.id, this.starts!, this.o.fromBlock);
    const sniffs = new Map<number, boolean>();
    for (const r of history.rounds) {
      if (!r.sniffHandle) continue;
      const key = `${m.id}:${r.round}`;
      if (!this.sniffs.has(key)) {
        const v = await this.o.decryptor.decryptOne(r.sniffHandle);
        if (typeof v === "boolean") this.sniffs.set(key, v);
      }
      const v = this.sniffs.get(key);
      if (v !== undefined) sniffs.set(r.round, v);
    }
    const turn = decideTurn(this.o.map, this.dist, m, history, sniffs);
    const fees = await lowFees(this.o.provider);
    return this.send(
      `match ${m.id} round ${m.round}: hounds to ${turn.cells.join(",")} sniff ${turn.sniffer}`,
      this.o.contract.houndTurn(m.id, turn.cells, turn.sniffer, fees),
    );
  }

  /** Whether the player has had their chance to settle the round inside their next move. */
  graceOver(m: MatchState, now = Date.now()): boolean {
    const grace = this.o.settleGraceS ?? SETTLE_GRACE_S;
    if (grace <= 0) return true;
    // counted from when the house first saw the round waiting, on its own clock: block times drift
    // (a local chain runs ahead of the wall clock, Sepolia's lags a little)
    const key = `${m.id}:${m.round}`;
    const seen = this.settlingSeen.get(key) ?? now;
    this.settlingSeen.set(key, seen);
    if (now - seen < grace * 1000) return false;
    this.settlingSeen.delete(key);
    return true;
  }

  async settle(m: MatchState) {
    const cover = this.o.map.coverRounds.includes(m.round);
    const r = await publicDecrypt(this.o.fhe, cover ? [m.caught, m.coverPos] : [m.caught]);
    const fees = await lowFees(this.o.provider);
    return this.send(
      `match ${m.id} round ${m.round}: settled`,
      this.o.contract.settleRound(m.id, r.abiEncodedClearValues, r.decryptionProof, fees),
    );
  }

  async publishRoute(m: MatchState) {
    const steps: string[] = await this.o.contract.getStepHandles(m.id);
    const r = await publicDecrypt(this.o.fhe, [m.den, ...steps]);
    const fees = await lowFees(this.o.provider);
    await this.send(
      `match ${m.id}: route published`,
      this.o.contract.publishRoute(m.id, r.abiEncodedClearValues, r.decryptionProof, fees),
    );
  }

  async maybeTimeout(m: MatchState) {
    const block = await this.o.provider.getBlock("latest");
    // Wait past the deadline: a lagging RPC node would still see the match as live and reject the claim.
    if (!block || block.timestamp <= m.lastAction + this.o.turnTimeout + TIMEOUT_GRACE_S) return;
    const fees = await lowFees(this.o.provider);
    await this.send(`match ${m.id}: timed out`, this.o.contract.claimTimeout(m.id, fees));
  }
}
