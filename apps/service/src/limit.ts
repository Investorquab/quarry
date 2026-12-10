/** Requests allowed per key (a client IP) in a sliding minute; with an injectable clock, for tests. */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly perMinute: number,
    readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < 60_000);
    if (recent.length >= this.perMinute) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    // forget idle clients now and then, so the map can't grow without bound
    if (this.hits.size > 10_000)
      for (const [k, v] of this.hits) if (!v.length || t - v[v.length - 1] >= 60_000) this.hits.delete(k);
    return true;
  }
}
