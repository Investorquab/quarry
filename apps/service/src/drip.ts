import { isAddress, type Wallet } from "ethers";
import { lowFees } from "@quarry/client";

const DAY = 24 * 60 * 60 * 1000;

export type DripDecision = { ok: true } | { ok: false; reason: string };

/** Who may get gas, and how much is left today. Pure, with an injectable clock, so it is easy to test. */
export class DripLimiter {
  private byAddress = new Map<string, number>();
  private byIp = new Map<string, number[]>();
  private day = 0;
  private spent = 0n;

  constructor(
    readonly amount: bigint,
    readonly dailyCap: bigint,
    readonly now: () => number = Date.now,
    /** Grants per IP per day: several players can share one network (an office, a venue). */
    readonly perIp = 5,
  ) {}

  private ipGrants(ip: string, t: number): number[] {
    const recent = (this.byIp.get(ip) ?? []).filter((g) => t - g < DAY);
    this.byIp.set(ip, recent);
    return recent;
  }

  check(address: string, ip: string): DripDecision {
    if (!isAddress(address)) return { ok: false, reason: "not an address" };
    const t = this.now();
    this.rollDay(t);
    const a = address.toLowerCase();
    if (t - (this.byAddress.get(a) ?? -Infinity) < DAY) return { ok: false, reason: "this address was funded today" };
    if (this.ipGrants(ip, t).length >= this.perIp)
      return { ok: false, reason: "this network has had its gas for today" };
    if (this.spent + this.amount > this.dailyCap) return { ok: false, reason: "today's gas is used up" };
    return { ok: true };
  }

  record(address: string, ip: string): void {
    const t = this.now();
    this.rollDay(t);
    this.byAddress.set(address.toLowerCase(), t);
    this.ipGrants(ip, t).push(t);
    this.spent += this.amount;
  }

  private rollDay(t: number) {
    const d = Math.floor(t / DAY);
    if (d !== this.day) {
      this.day = d;
      this.spent = 0n;
    }
  }
}

/** Sends a guest enough Sepolia ETH to play, once a day per address and per IP. */
export class Drip {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly wallet: Wallet,
    readonly limiter: DripLimiter,
    /** The drip pays from the house key: never go below this, so the hounds can always move. */
    readonly reserve = 0n,
  ) {}

  request(address: string, ip: string): Promise<{ ok: boolean; hash?: string; reason?: string }> {
    // one transfer at a time, so nonces never collide and the limiter sees every grant
    const run = async () => {
      const d = this.limiter.check(address, ip);
      if (!d.ok) return { ok: false, reason: d.reason };
      const provider = this.wallet.provider!;
      if ((await provider.getBalance(address)) >= this.limiter.amount / 2n) {
        return { ok: true, reason: "already has gas" };
      }
      const own = await provider.getBalance(this.wallet.address);
      if (own - this.limiter.amount < this.reserve) return { ok: false, reason: "today's gas is used up" };
      this.limiter.record(address, ip);
      const tx = await this.wallet.sendTransaction({
        to: address,
        value: this.limiter.amount,
        ...(await lowFees(provider)),
      });
      await tx.wait();
      return { ok: true, hash: tx.hash };
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
