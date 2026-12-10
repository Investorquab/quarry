import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Provider } from "ethers";
import { isPruned, keptFrom, type ArchivedLog } from "@quarry/client";

/** Blocks per log query on the main RPC, and on the fallback (free plans cap ranges at 100). */
const CHUNK = 9_000;
const SMALL_CHUNK = 100;
/** A pause between fallback queries, to stay well inside a free plan's rate limit. */
const SMALL_PAUSE_MS = 250;
/** How often blocks no fallback could read are tried again. */
const GAP_RETRY_MS = 10 * 60_000;

interface Saved {
  next: number;
  logs: ArchivedLog[];
  /** Pruned block ranges no fallback could read yet; tried again later. */
  gaps?: [number, number][];
}

/** The useful part of an RPC error: its message and, for HTTP errors, what the server said. */
export function describe(e: unknown): string {
  const x = e as { shortMessage?: string; message?: string; info?: { responseStatus?: string; responseBody?: string } };
  const body = x.info?.responseBody ? ` (${x.info.responseStatus ?? ""} ${x.info.responseBody})` : "";
  return `${x.shortMessage ?? x.message ?? String(e)}${body}`.replace(/\s+/g, " ").slice(0, 300);
}

/**
 * Every event the contract has emitted, kept on disk. Public RPCs drop logs after a day and a half,
 * so replays, the chases list and the leaderboard read from here instead of asking for old blocks.
 * Blocks the main RPC has already pruned are fetched in small ranges from the fallbacks, in order.
 * Blocks none of them can read are skipped for now and tried again every ten minutes.
 */
export class EventArchive {
  logs: ArchivedLog[] = [];
  /** The first block not yet archived. */
  next: number;
  /** Pruned ranges still missing. */
  gaps: [number, number][] = [];
  /** Goes up when older events are filled in, so counts built on `logs` know to start over. */
  revision = 0;
  private readonly fallbacks: Provider[];
  private gapRetryAt = 0;
  private byMatch = new Map<string, ArchivedLog[]>();
  private blockTime = new Map<number, number>();

  constructor(
    readonly provider: Provider,
    readonly address: string,
    fromBlock: number,
    readonly file?: string,
    fallback?: Provider | Provider[],
    readonly headLag = 2,
    readonly log: (msg: string) => void = (m) => console.log(m),
    readonly now: () => number = Date.now,
  ) {
    this.fallbacks = fallback ? (Array.isArray(fallback) ? fallback : [fallback]) : [];
    this.next = fromBlock;
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
      if (saved.next >= fromBlock) {
        this.next = saved.next;
        for (const l of saved.logs) this.add(l);
        this.gaps = saved.gaps ?? [];
        // a file from before gaps were kept: anything before its first event may have been skipped
        const first = saved.logs[0]?.blockNumber;
        if (!saved.gaps && first !== undefined && first > fromBlock) this.gaps.push([fromBlock, first - 1]);
      }
    } catch {
      // no file yet, or unreadable: start from the deploy block
    }
  }

  /** The archived events of one chase (its id is every event's first indexed topic). */
  of(id: bigint): ArchivedLog[] {
    return this.byMatch.get(id.toString()) ?? [];
  }

  private add(l: ArchivedLog) {
    this.logs.push(l);
    if (l.topics.length > 1) {
      const id = BigInt(l.topics[1]).toString();
      const list = this.byMatch.get(id) ?? [];
      list.push(l);
      this.byMatch.set(id, list);
    }
  }

  private async time(p: Provider, block: number): Promise<number> {
    let t = this.blockTime.get(block);
    if (t === undefined) {
      t = (await p.getBlock(block))?.timestamp ?? 0;
      this.blockTime.set(block, t);
      if (this.blockTime.size > 2_000) this.blockTime.delete(this.blockTime.keys().next().value!);
    }
    return t;
  }

  private async fetch(p: Provider, from: number, to: number): Promise<ArchivedLog[]> {
    const raw = await p.getLogs({ address: this.address, fromBlock: from, toBlock: to });
    const out: ArchivedLog[] = [];
    for (const l of raw)
      out.push({
        blockNumber: l.blockNumber,
        transactionHash: l.transactionHash,
        index: l.index,
        topics: [...l.topics],
        data: l.data,
        time: await this.time(p, l.blockNumber),
      });
    return out.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  }

  /** Blocks the main RPC has pruned, from the fallbacks in small ranges; false if none can. */
  private async backfill(from: number, to: number): Promise<ArchivedLog[] | false> {
    const out: ArchivedLog[] = [];
    for (let a = from; a <= to; a += SMALL_CHUNK) {
      const b = Math.min(to, a + SMALL_CHUNK - 1);
      let got: ArchivedLog[] | undefined;
      for (const [i, p] of this.fallbacks.entries()) {
        try {
          got = await this.fetch(p, a, b);
          break;
        } catch (e) {
          this.log(`[archive] fallback ${i + 1} failed at block ${a}: ${describe(e)}`);
        }
      }
      if (!got) return false;
      out.push(...got);
      await new Promise((r) => setTimeout(r, SMALL_PAUSE_MS));
    }
    return out;
  }

  /** Try the skipped ranges again; older events found are merged in order. */
  private async fillGaps() {
    if (!this.gaps.length || this.now() < this.gapRetryAt) return;
    this.gapRetryAt = this.now() + GAP_RETRY_MS;
    const left: [number, number][] = [];
    let found: ArchivedLog[] = [];
    for (const [from, to] of this.gaps) {
      const old = await this.backfill(from, to);
      if (old === false) left.push([from, to]);
      else {
        this.log(`[archive] blocks ${from}-${to} read from the fallback: ${old.length} events`);
        found = found.concat(old);
      }
    }
    if (left.length === this.gaps.length) return;
    this.gaps = left;
    const all = this.logs.concat(found).sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
    this.logs = [];
    this.byMatch.clear();
    for (const l of all) this.add(l);
    this.revision++;
    this.save();
  }

  /** Archive new blocks; returns the events added. */
  async update(): Promise<ArchivedLog[]> {
    const head = (await this.provider.getBlockNumber()) - this.headLag;
    const added: ArchivedLog[] = [];
    while (this.next <= head) {
      const to = Math.min(head, this.next + CHUNK);
      let got: ArchivedLog[];
      try {
        got = await this.fetch(this.provider, this.next, to);
      } catch (e) {
        if (!isPruned(e)) throw e;
        const kept = await keptFrom(this.provider, this.next);
        if (kept <= this.next) throw e;
        this.log(
          `[archive] blocks ${this.next}-${kept - 1} are pruned on the main RPC; reading them from the fallback`,
        );
        const old = await this.backfill(this.next, kept - 1);
        if (old === false) {
          this.log(`[archive] blocks ${this.next}-${kept - 1} could not be read; skipped for now, tried again later`);
          this.gaps.push([this.next, kept - 1]);
          this.gapRetryAt = this.now() + GAP_RETRY_MS;
        } else for (const l of old) (added.push(l), this.add(l));
        this.next = kept;
        this.save();
        continue;
      }
      for (const l of got) (added.push(l), this.add(l));
      this.next = to + 1;
      if (got.length) this.save();
    }
    await this.fillGaps();
    return added;
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(
        this.file + ".tmp",
        JSON.stringify({ next: this.next, logs: this.logs, gaps: this.gaps } satisfies Saved),
      );
      renameSync(this.file + ".tmp", this.file);
    } catch (e) {
      this.log(`[archive] could not save ${this.file}: ${(e as Error).message}`);
    }
  }
}
