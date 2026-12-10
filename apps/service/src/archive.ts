import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Provider } from "ethers";
import { isPruned, keptFrom, type ArchivedLog } from "@quarry/client";

/** Blocks per log query on the main RPC, and on the fallback (free plans cap ranges at 100). */
const CHUNK = 9_000;
const SMALL_CHUNK = 100;
/** A pause between fallback queries, to stay well inside a free plan's rate limit. */
const SMALL_PAUSE_MS = 250;

interface Saved {
  next: number;
  logs: ArchivedLog[];
}

/**
 * Every event the contract has emitted, kept on disk. Public RPCs drop logs after a day and a half,
 * so replays, the chases list and the leaderboard read from here instead of asking for old blocks.
 * Blocks the main RPC has already pruned are fetched in small ranges from `fallback`.
 */
export class EventArchive {
  logs: ArchivedLog[] = [];
  /** The first block not yet archived. */
  next: number;
  private byMatch = new Map<string, ArchivedLog[]>();
  private blockTime = new Map<number, number>();

  constructor(
    readonly provider: Provider,
    readonly address: string,
    fromBlock: number,
    readonly file?: string,
    readonly fallback?: Provider,
    readonly headLag = 2,
    readonly log: (msg: string) => void = (m) => console.log(m),
  ) {
    this.next = fromBlock;
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
      if (saved.next >= fromBlock) {
        this.next = saved.next;
        for (const l of saved.logs) this.add(l);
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

  /** Blocks the main RPC has pruned, from the fallback in small ranges; false if it can't. */
  private async backfill(from: number, to: number): Promise<ArchivedLog[] | false> {
    if (!this.fallback) return false;
    const out: ArchivedLog[] = [];
    for (let a = from; a <= to; a += SMALL_CHUNK) {
      try {
        out.push(...(await this.fetch(this.fallback, a, Math.min(to, a + SMALL_CHUNK - 1))));
      } catch (e) {
        this.log(`[archive] fallback failed at block ${a}: ${(e as Error).message?.slice(0, 160)}`);
        return false;
      }
      await new Promise((r) => setTimeout(r, SMALL_PAUSE_MS));
    }
    return out;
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
        if (old === false) this.log(`[archive] blocks ${this.next}-${kept - 1} could not be read and are skipped`);
        else for (const l of old) (added.push(l), this.add(l));
        this.next = kept;
        this.save();
        continue;
      }
      for (const l of got) (added.push(l), this.add(l));
      this.next = to + 1;
      if (got.length) this.save();
    }
    return added;
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file + ".tmp", JSON.stringify({ next: this.next, logs: this.logs } satisfies Saved));
      renameSync(this.file + ".tmp", this.file);
    } catch (e) {
      this.log(`[archive] could not save ${this.file}: ${(e as Error).message}`);
    }
  }
}
