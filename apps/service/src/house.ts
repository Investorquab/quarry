import { Transaction, dataSlice, type Contract, type Provider } from "ethers";
import { distances, planHoundTurn, type GameMap, type Trail } from "@quarry/core";
import { PACK_MOVE_S, standings, type Pack, type PackStore } from "./packs.js";
import {
  DEFAULT_TIP,
  Decryptor,
  NO_SNIFF,
  Outcome,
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
  /** Packs of players sharing one set of hounds; their hound turns are taken together. */
  packs?: PackStore;
  log?: (msg: string) => void;
  logError?: (msg: string) => void;
}

/** A pack that hasn't started this long after it was made is given up: its chases go on solo. */
const PACK_LOBBY_MS = 10 * 60_000;

/** The player calls that can start a hounds' turn. */
const EARLY_CALLS = new Set(["move", "dash", "settleAndMove", "settleAndDash"]);
/** Announced moves looked up at once; more are left to the normal loop. */
const EARLY_MAX_BUSY = 8;
/** Gas limit for an early hound turn, which can't be estimated before the move lands (Sepolia turns have needed over 1.1M). */
const EARLY_GAS = 2_200_000n;

/** Reads of a chase that a lagging node shows a turn behind, and the wait between them. */
const LAG_READS = 8;
const LAG_WAIT_MS = 400;
/** How long an early hound turn keeps the turn to itself before the normal loop may take it. */
const EARLY_CLAIM_MS = 30_000;

/** A pack player's pending move: the round it is for, and what the round before it showed. */
interface Announced {
  round: number;
  dashed: boolean;
  /** The round this move settles, if it settles one (then it wasn't caught). */
  settles?: number;
  cover?: number;
  /** The move ends the chase (caught, or the last round settled): this player is out of the hounds' plans. */
  ends?: boolean;
  at: number;
}

/** Longest one match's step may take (a hound turn, its receipt, the settlement) before the house moves on. */
const STEP_TIMEOUT_MS = 120_000;

/** The name of a Quarry error the call reverted with (WrongPhase and the like), if that's what it was. */
function contractRefusal(c: Contract, e: unknown): string | undefined {
  const data = (e as { data?: unknown })?.data;
  // refused while estimating gas: nothing was sent, and the chain had already moved on
  if ((e as { action?: string })?.action === "estimateGas" && typeof data === "string" && data.length >= 10) {
    try {
      return c.interface.parseError(data)?.name ?? "no (it was already done)";
    } catch {
      return "no (it was already done)";
    }
  }
  if (typeof data !== "string" || data.length < 10) return undefined;
  try {
    return c.interface.parseError(data)?.name;
  } catch {
    return undefined;
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new Error(`${what} took over ${ms / 1000} s`)), ms);
    }),
  ]);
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
  /** When the last tick finished, so the health check can tell a stalled house from a quiet one. */
  lastTick = Date.now();
  private starts?: [number, number, number];
  private earlyDone = new Set<string>();
  /** Early turns still looking up their move: each can poll the RPC for seconds, so few at a time. */
  private earlyBusy = 0;
  /**
   * The hounds' next squares as soon as an early turn is planned, by chase: the player's screen
   * can show them moving before the block lands. They become public on chain anyway.
   */
  readonly previews = new Map<string, { round: number; cells: number[]; at: number }>();
  private warmed = new Set<string>();
  private sending: Promise<unknown> = Promise.resolve();
  /** When each pack was first seen waiting on round r, to leave a player behind who doesn't move. */
  private packRound = new Map<string, number>();
  /** Signed pack moves announced but not mined yet, by chase: enough to plan the hounds' turn now. */
  private announced = new Map<string, Announced>();
  /** Packs being stepped now, and those asked to step again once that is done. */
  private packBusy = new Set<string>();
  /** Each pack round's plan, so a turn sent again (it landed before its move) moves the same hounds. */
  /** Rounds a player's pending move settles (chase:round → when it was announced). */
  private settleAnnounced = new Map<string, number>();
  private packPlans = new Map<string, { cells: number[]; sniffer: number }>();
  private packAgain = new Set<string>();
  private nextNonce?: number;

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
    await this.tickPacks();
    for (const id of [...this.active]) {
      try {
        // one stuck RPC call or relayer request must never freeze every chase
        const done = await withTimeout(this.step(id), STEP_TIMEOUT_MS, `match ${id} step`);
        if (done) this.active.delete(id);
      } catch (e) {
        const refused = contractRefusal(this.o.contract, e);
        if (refused) this.log(`match ${id}: skipped, the contract said ${refused} (someone acted first)`);
        else (this.o.logError ?? console.error)(`[house] match ${id}: ${(e as Error).message?.slice(0, 300)}`);
      }
    }
    this.lastTick = Date.now();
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
          if (this.packFor(id)) return false; // taken with the rest of its pack
          block = await this.houndTurn(m);
          break;
        case Phase.QuarryTurn:
          this.warm(m);
          await this.maybeTimeout(m);
          return false;
        case Phase.Settling:
          this.warm(m);
          if (!this.graceOver(m)) return false;
          if (this.settlesPending(m)) return false; // the player's own move settles it, any second now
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

  /**
   * Send a transaction, wait for it, and return the block it landed in. Broadcasts go out one at a
   * time with nonces counted here, since an early hound turn can be in flight while the loop sends.
   */
  private async send(
    what: string,
    fn: string,
    args: unknown[],
    opts: { gasLimit?: bigint; tip?: bigint; onSent?: () => void } = {},
  ) {
    const c = this.o.contract;
    const next = this.sending.then(async () => {
      const pending = await this.o.provider.getTransactionCount(this.o.house, "pending");
      const nonce = Math.max(pending, this.nextNonce ?? 0);
      const fees = await lowFees(this.o.provider, opts.tip);
      // FHE calls use more gas than eth_estimateGas reports: on Sepolia a third of the house's
      // transactions ran out of gas at exactly the estimate. Unused gas is not charged.
      const gasLimit = opts.gasLimit ?? ((await c.getFunction(fn).estimateGas(...args)) * 3n) / 2n;
      try {
        const tx = await c.getFunction(fn)(...args, { ...fees, nonce, gasLimit });
        this.nextNonce = nonce + 1;
        return tx;
      } catch (e) {
        this.nextNonce = undefined;
        throw e;
      }
    }) as Promise<{ hash: string }>;
    this.sending = next.catch(() => undefined);
    const sent = await next;
    opts.onSent?.();
    const receipt = await this.o.provider.waitForTransaction(sent.hash, 1, 90_000);
    if (!receipt) throw new Error(`${what}: not confirmed in 90 s ${sent.hash}`);
    if (receipt.status === 0) throw new Error(`${what}: reverted ${sent.hash}`);
    this.log(`${what} ${sent.hash}`);
    return receipt.blockNumber;
  }

  /**
   * While the player thinks, read the house's own sniff answers, so the next early hound turn needs
   * no relayer round trip of its own. Once per round, in the background.
   */
  private warm(m: MatchState) {
    if (m.hounds.toLowerCase() !== this.o.house.toLowerCase()) return;
    const key = `${m.id}:${m.round}`;
    if (this.warmed.has(key)) return;
    this.warmed.add(key);
    void readHistory(this.o.contract, m.id, this.starts!, this.o.fromBlock)
      .then((h) => this.sniffsFor(m, h))
      .catch(() => this.warmed.delete(key));
  }

  /** The house's own sniff answers for every round so far (decrypted once, then kept). */
  private async sniffsFor(m: MatchState, history: MatchHistory) {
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
    return sniffs;
  }

  /**
   * The pack whose shared hounds move this chase, if any. A player left behind (they didn't move in
   * time) goes on alone against the house, as does everyone in a pack that never started: neither
   * may sit out the hounds' turn and claim a timeout win.
   */
  packFor(id: bigint, now = Date.now()): Pack | undefined {
    const p = this.o.packs?.packOf(id.toString());
    if (!p) return undefined;
    if (p.players.find((x) => x.matchId === id.toString())?.droppedAt) return undefined;
    if (!p.startedAt && now - p.createdAt > PACK_LOBBY_MS) return undefined;
    return p;
  }

  private async tickPacks() {
    for (const p of this.o.packs?.running() ?? []) {
      try {
        await withTimeout(this.stepPack(p), STEP_TIMEOUT_MS, `pack ${p.id} step`);
      } catch (e) {
        const refused = contractRefusal(this.o.contract, e);
        if (refused) this.log(`pack ${p.id}: skipped, the contract said ${refused}`);
        else (this.o.logError ?? console.error)(`[house] pack ${p.id}: ${(e as Error).message?.slice(0, 300)}`);
      }
    }
  }

  /** Step a pack, one step at a time: a step asked for meanwhile runs right after. */
  async stepPack(p: Pack): Promise<void> {
    if (this.packBusy.has(p.id)) {
      this.packAgain.add(p.id);
      return;
    }
    this.packBusy.add(p.id);
    try {
      do {
        this.packAgain.delete(p.id);
        await this.packStep(p);
      } while (this.packAgain.has(p.id));
    } finally {
      this.packBusy.delete(p.id);
    }
  }

  /**
   * One pack's turn: once everyone still in has moved this round (on chain, or announced and pending), plan one hound move against all of
   * them together (every square any of them could be on) and send it to each of their chases. A
   * player who hasn't moved within PACK_MOVE_S is left behind and plays on alone.
   */
  async packStep(p: Pack, now = Date.now()): Promise<void> {
    const store = this.o.packs!;
    const c = this.o.contract;
    const all = await Promise.all(p.players.map(async (pl) => ({ pl, m: await readMatch(c, BigInt(pl.matchId)) })));
    // the round each player moves next: a round waiting for its result means they've yet to move the next one
    const next = (m: MatchState) => (m.phase === Phase.Settling ? m.round + 1 : m.round);
    const pending = (m: MatchState) => {
      const a = this.announced.get(m.id.toString());
      if (a && a.round < next(m)) this.announced.delete(m.id.toString()); // mined and moved on
      return a && a.round === next(m) ? a : undefined;
    };
    const live = all.filter((x) => !x.pl.droppedAt && x.m.phase !== Phase.Ended && !pending(x.m)?.ends);
    if (all.every((x) => x.pl.droppedAt || x.m.phase === Phase.Ended)) {
      const { winners } = standings(
        all.map(({ pl, m }) => ({
          address: pl.address,
          matchId: pl.matchId,
          result: pl.droppedAt
            ? "out"
            : m.outcome === Outcome.Escaped || m.outcome === Outcome.HoundsTimedOut
              ? "escaped"
              : m.outcome === Outcome.Caught
                ? "caught"
                : "out",
          round: m.round,
        })),
      );
      store.finish(p, winners);
      this.log(`pack ${p.id}: finished`);
      return;
    }
    if (live.length === 0) return; // the last of them are ending their chases now
    const round = Math.min(...live.map((x) => next(x.m)));
    const mined = (m: MatchState) => m.phase === Phase.HoundTurn && m.round === round;
    const ready = (m: MatchState) => mined(m) || pending(m)?.round === round;
    // whoever is past this round already has its hounds (a turn sent again is catching up)
    const waiting = live.filter((x) => next(x.m) <= round && !ready(x.m));
    const key = `${p.id}:${round}`;
    if (!this.packRound.has(key)) this.packRound.set(key, now);
    if (waiting.length > 0) {
      if (now - this.packRound.get(key)! < PACK_MOVE_S * 1000) return;
      for (const w of waiting) {
        store.drop(p, w.pl.matchId, round);
        this.log(`pack ${p.id}: chase ${w.pl.matchId} didn't move round ${round} in time, the pack goes on without it`);
      }
      if (waiting.length === live.length) return;
    }
    const movers = live.filter((x) => ready(x.m));
    if (movers.some((x) => this.acted.has(`${x.m.id}:${round}:${Phase.HoundTurn}`))) return; // in flight
    const planKey = `${p.id}:${round}`;
    let plan = this.packPlans.get(planKey);
    if (!plan) {
      // every square any of them could be on, from what the hounds may know of each
      const possible = new Set<number>();
      for (const { m } of movers) {
        const history = await readHistory(c, m.id, this.starts!, this.o.fromBlock);
        const a = mined(m) ? undefined : pending(m);
        if (a) {
          // the move isn't mined yet: add what it will show (as a solo early turn does)
          if (a.settles !== undefined) {
            const r = history.rounds.find((x) => x.round === a.settles);
            if (!r) return; // history behind: try again next tick
            r.caught = false;
            if (a.cover !== undefined) r.cover = a.cover;
          }
          let rec = history.rounds.find((x) => x.round === round);
          if (!rec) history.rounds.push((rec = { round, txs: [] }));
          rec.dashed = a.dashed;
          rec.houndsBefore = m.houndCells;
        }
        for (const cell of trailFrom(this.o.map, history, await this.sniffsFor(m, history)).possible)
          possible.add(cell);
      }
      const from = movers[0].m.houndCells;
      const planned = planHoundTurn(this.o.map, this.dist, from, { possible } as unknown as Trail);
      plan = { cells: planned.cells, sniffer: planned.sniffer };
      this.packPlans.set(planKey, plan);
      if (this.packPlans.size > 200) this.packPlans.delete(this.packPlans.keys().next().value!);
    }
    const sniffer = plan.sniffer < 0 ? NO_SNIFF : plan.sniffer;
    for (const { m } of movers) {
      this.acted.set(`${m.id}:${round}:${Phase.HoundTurn}`, now);
      this.previews.set(m.id.toString(), { round, cells: plan.cells, at: now });
    }
    const results = await Promise.allSettled(
      movers.map(({ m }) =>
        this.send(
          `pack ${p.id} match ${m.id} round ${round}: hounds to ${plan.cells.join(",")} sniff ${sniffer}`,
          "houndTurn",
          [m.id, plan.cells, sniffer],
          // behind a pending move in the block: a smaller tip orders the hounds after it
          mined(m) ? { gasLimit: EARLY_GAS } : { gasLimit: EARLY_GAS, tip: DEFAULT_TIP / 2n },
        ),
      ),
    );
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        this.acted.delete(`${movers[i].m.id}:${round}:${Phase.HoundTurn}`);
        (this.o.logError ?? console.error)(
          `[house] pack ${p.id} match ${movers[i].m.id}: ${String(r.reason).slice(0, 200)}`,
        );
      }
    });
    this.packRound.delete(key);
  }

  async houndTurn(m: MatchState) {
    const history = await readHistory(this.o.contract, m.id, this.starts!, this.o.fromBlock);
    const turn = decideTurn(this.o.map, this.dist, m, history, await this.sniffsFor(m, history));
    return this.send(
      `match ${m.id} round ${m.round}: hounds to ${turn.cells.join(",")} sniff ${turn.sniffer}`,
      "houndTurn",
      [m.id, turn.cells, turn.sniffer],
    );
  }

  /**
   * The player's move was just broadcast (their browser tells us the hash): send the hounds' turn now
   * instead of after the move lands. The hounds never depend on the move itself (it is encrypted);
   * they plan from the public history, which the pending move only extends by "moved or dashed" and,
   * if it settles the last round, by the published result. Sent with a slightly lower tip, so in the
   * same block it is ordered after the move; if it lands first it reverts cheaply and the normal
   * loop sends the turn once the move lands, as before.
   */
  async early(id: bigint, hash: string, raw?: string): Promise<string> {
    const t0 = Date.now();
    if (this.earlyDone.has(`${id}:${hash}`)) return "seen";
    if (this.earlyBusy >= EARLY_MAX_BUSY) return "busy"; // the normal loop still takes the turn
    this.earlyDone.add(`${id}:${hash}`);
    if (this.earlyDone.size > 2_000) this.earlyDone.delete(this.earlyDone.values().next().value!);
    this.earlyBusy++;
    try {
      return await this.earlyTurn(id, hash, raw, t0);
    } finally {
      this.earlyBusy--;
    }
  }

  private async earlyTurn(id: bigint, hash: string, raw: string | undefined, t0: number): Promise<string> {
    const p = this.o.provider;
    let tx: { from: string; to: string | null; data: string; blockNumber: number | null } | null = null;
    if (raw) {
      // the signed move itself: its sender comes from the signature, and sending it on through our
      // own node proves it is valid and pending (a stale or made-up one is refused there)
      let t: Transaction;
      try {
        t = Transaction.from(raw);
      } catch {
        return "unreadable transaction";
      }
      if (t.hash !== hash || !t.from) return "hash does not match";
      try {
        await p.broadcastTransaction(raw);
      } catch (e) {
        const msg = (e as Error).message ?? "";
        if (!/already known|known transaction|already imported|already exists/i.test(msg))
          return `node refused it: ${msg.slice(0, 120)}`;
      }
      tx = { from: t.from, to: t.to, data: t.data, blockNumber: null };
    }
    for (let i = 0; i < 8 && !tx; i++) {
      tx = await p.getTransaction(hash);
      if (!tx) await new Promise((r) => setTimeout(r, 1000));
    }
    if (!tx) return "tx not found";
    if (tx.blockNumber) return "already mined";
    if (tx.to?.toLowerCase() !== (await this.o.contract.getAddress()).toLowerCase()) return "not this contract";
    const call = this.o.contract.interface.parseTransaction({ data: tx.data });
    if (!call || !EARLY_CALLS.has(call.name) || BigInt(call.args[0]) !== id) return "not a move";
    // a lagging node can still show the turn before this one: read again for a few seconds before
    // leaving the turn to the slower loop
    const settles0 = call.name.startsWith("settleAnd");
    const ready = (x: MatchState) =>
      x.phase === Phase.QuarryTurn || (settles0 && x.phase === Phase.Settling) || x.phase === Phase.Ended;
    let m = await readMatch(this.o.contract, id);
    for (let i = 0; i < LAG_READS && !ready(m); i++) {
      await new Promise((r) => setTimeout(r, LAG_WAIT_MS));
      m = await readMatch(this.o.contract, id);
    }
    if (m.hounds.toLowerCase() !== this.o.house.toLowerCase()) return "not a house chase";
    if (tx.from.toLowerCase() !== m.quarry.toLowerCase()) return "not the player";
    const pack = this.packFor(id);
    const settles = call.name.startsWith("settleAnd");
    const dashed = call.name === "dash" || call.name === "settleAndDash";
    let round = m.round;
    let cover: number | undefined;
    // the round may already be settled (by the house, or a lagging read): then the move is just a move
    const settling = settles && m.phase === Phase.Settling;
    if (settles && !settling && m.phase !== Phase.QuarryTurn) return "not the player's turn";
    if (settling) {
      this.settleAnnounced.set(`${id}:${m.round}`, Date.now());
      if (this.settleAnnounced.size > 500) this.settleAnnounced.delete(this.settleAnnounced.keys().next().value!);
      const clear: string = call.args[1];
      const caught = BigInt(dataSlice(clear, 0, 32)) !== 0n;
      if (pack && (caught || m.round >= this.o.map.rounds)) {
        this.announced.set(id.toString(), { round: m.round + 1, dashed, ends: true, at: Date.now() });
        await this.stepPack(pack);
        return caught ? "caught: out of the pack" : "last round";
      }
      if (caught) return "caught";
      if (m.round >= this.o.map.rounds) return "last round";
      if (this.o.map.coverRounds.includes(m.round)) cover = Number(BigInt(dataSlice(clear, 32, 64)));
      round = m.round + 1;
    } else if (!settles && m.phase !== Phase.QuarryTurn) return "not the player's turn";
    if (pack) {
      // a pack's hounds move once everyone has: plan as soon as the last of them has announced
      this.announced.set(id.toString(), {
        round,
        dashed,
        settles: settling ? m.round : undefined,
        cover,
        at: Date.now(),
      });
      await this.stepPack(pack);
      const done = this.acted.has(`${id}:${round}:${Phase.HoundTurn}`);
      return done ? `pack ${pack.id}: hounds sent` : `pack ${pack.id}: waiting for the others`;
    }
    const key = `${id}:${round}:${Phase.HoundTurn}`;
    if (this.acted.has(key)) return "already acted";

    let history = await readHistory(this.o.contract, id, this.starts!, this.o.fromBlock);
    for (let i = 0; i < LAG_READS && settling && !history.rounds.some((x) => x.round === m.round); i++) {
      await new Promise((r) => setTimeout(r, LAG_WAIT_MS));
      history = await readHistory(this.o.contract, id, this.starts!, this.o.fromBlock);
    }
    if (settling) {
      const r = history.rounds.find((x) => x.round === m.round);
      if (!r) return "history behind";
      r.caught = false;
      if (cover !== undefined) r.cover = cover;
    }
    let rec = history.rounds.find((x) => x.round === round);
    if (!rec) history.rounds.push((rec = { round, txs: [] }));
    rec.dashed = dashed;
    rec.houndsBefore = m.houndCells;
    const sniffs = await this.sniffsFor(m, history);
    const turn = decideTurn(this.o.map, this.dist, { ...m, round, phase: Phase.HoundTurn }, history, sniffs);
    this.acted.set(key, Date.now());
    const planned = Date.now() - t0;
    this.previews.set(id.toString(), { round, cells: turn.cells, at: Date.now() });
    if (this.previews.size > 500) this.previews.delete(this.previews.keys().next().value!);
    // the claim on this turn is short: if the early turn hasn't landed in 30 s, whatever the reason,
    // the normal loop may take the turn (it checks the chain first, so it never moves the hounds twice)
    const release = setTimeout(() => this.acted.get(key) === claimed && this.acted.delete(key), EARLY_CLAIM_MS);
    const claimed = this.acted.get(key);
    try {
      let broadcast = 0;
      const block = await this.send(
        `match ${id} round ${round}: hounds to ${turn.cells.join(",")} sniff ${turn.sniffer} (early)`,
        "houndTurn",
        [id, turn.cells, turn.sniffer],
        { gasLimit: EARLY_GAS, tip: DEFAULT_TIP / 2n, onSent: () => (broadcast = Date.now() - t0) },
      );
      const move = await p.getTransactionReceipt(hash).catch(() => null);
      const where = move
        ? move.blockNumber === block
          ? "same block as the move"
          : `move in block ${move.blockNumber}`
        : "";
      return `sent: planned in ${planned} ms, broadcast in ${broadcast} ms, mined in block ${block} ${where}`.trim();
    } catch (e) {
      this.acted.delete(key); // landed before the move: the normal loop takes the turn
      throw e;
    } finally {
      clearTimeout(release);
    }
  }

  /**
   * A move announced in the last minute settles this round: sending our own settle too would only
   * race it into the same block and revert, paying gas for nothing.
   */
  settlesPending(m: MatchState, now = Date.now()): boolean {
    const at = this.settleAnnounced.get(`${m.id}:${m.round}`);
    return at !== undefined && now - at < 60_000;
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
    return this.send(`match ${m.id} round ${m.round}: settled`, "settleRound", [
      m.id,
      r.abiEncodedClearValues,
      r.decryptionProof,
    ]);
  }

  async publishRoute(m: MatchState) {
    const steps: string[] = await this.o.contract.getStepHandles(m.id);
    const r = await publicDecrypt(this.o.fhe, [m.den, ...steps]);
    await this.send(`match ${m.id}: route published`, "publishRoute", [
      m.id,
      r.abiEncodedClearValues,
      r.decryptionProof,
    ]);
  }

  async maybeTimeout(m: MatchState) {
    const block = await this.o.provider.getBlock("latest");
    // Wait past the deadline: a lagging RPC node would still see the match as live and reject the claim.
    if (!block || block.timestamp <= m.lastAction + this.o.turnTimeout + TIMEOUT_GRACE_S) return;
    await this.send(`match ${m.id}: timed out`, "claimTimeout", [m.id]);
  }
}
