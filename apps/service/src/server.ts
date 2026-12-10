import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { EventArchive } from "./archive.js";
import type { Drip } from "./drip.js";
import { leaders, type StatsIndexer } from "./stats.js";
import { RateLimiter } from "./limit.js";
import { PACK_MAX, PACK_MOVE_S, type ChaseCheck, type Pack, type PackStore } from "./packs.js";

export interface ServerDeps {
  drip: Drip;
  stats: StatsIndexer;
  /** Every contract event, for chase histories older than the RPC keeps. */
  archive?: EventArchive;
  health: () => Promise<Record<string, unknown>>;
  /** A player's move was broadcast (chase id, transaction hash); handled in the background. */
  onTurn?: (id: bigint, hash: string, raw?: string) => void;
  /** The house's planned hound squares for a chase, once it has decided its early turn. */
  preview?: (id: string) => { round: number; cells: number[]; at: number } | undefined;
  corsOrigin: string;
  /** The house's address: its hound play doesn't count on the hunters' board. */
  house: string;
  trustProxy: boolean;
  /** Packs and display names; absent, those endpoints answer 404. */
  packs?: PackStore;
  /** A chase as the contract has it, to accept it into a pack. */
  checkChase?: (matchId: string) => Promise<ChaseCheck>;
  /** Requests per client per minute on the routes that write or make the service call the chain. */
  limits?: Partial<typeof LIMITS>;
  now?: () => number;
}

/**
 * Per-client limits on every route that writes or makes the service call the chain. A player sends
 * one move announcement per move and a handful of the others per chase; these leave lots of room.
 */
export const LIMITS = { turn: 60, drip: 10, pack: 30, name: 10 };

function packView(p: Pack, store: PackStore) {
  return {
    id: p.id,
    host: p.host,
    createdAt: p.createdAt,
    startedAt: p.startedAt ?? null,
    finishedAt: p.finishedAt ?? null,
    winners: p.winners ?? [],
    max: PACK_MAX,
    moveSeconds: PACK_MOVE_S,
    players: p.players.map((pl) => ({ ...pl, name: store.nameOf(pl.address) ?? null })),
  };
}

// a signed move carries its encrypted inputs and proofs: a few kilobytes
const MAX_BODY = 32 * 1024;

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const fwd = req.headers["x-forwarded-for"];
  // the last entry is the one our reverse proxy appended; earlier ones are whatever the client sent
  if (trustProxy && typeof fwd === "string" && fwd) return fwd.split(",").at(-1)!.trim();
  return req.socket.remoteAddress ?? "unknown";
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HttpError(413, "body too large");
  }
  let v: unknown;
  try {
    v = JSON.parse(body || "{}");
  } catch {
    throw new HttpError(400, "not JSON");
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** A small JSON API: GET /api/health, /api/stats, /api/chases[?quarry=0x…], /api/leaders, POST /api/drip {address}. */
export function makeServer(d: ServerDeps): Server {
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": d.corsOrigin,
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(body));
  };

  const lim = Object.fromEntries(
    Object.entries({ ...LIMITS, ...d.limits }).map(([k, n]) => [k, new RateLimiter(n, d.now)]),
  ) as Record<keyof typeof LIMITS, RateLimiter>;

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://local");
      const path = url.pathname;
      if (req.method === "OPTIONS") return send(res, 204, null);
      if (req.method === "POST") {
        const route =
          path === "/api/turn" ? "turn" : path === "/api/drip" ? "drip" : path === "/api/name" ? "name" : "pack";
        if (!lim[route].allow(clientIp(req, d.trustProxy)))
          return send(res, 429, { ok: false, reason: "too many requests, try again in a minute" });
      }
      if (req.method === "GET" && path === "/api/health") return send(res, 200, await d.health());
      if (req.method === "GET" && path === "/api/stats") return send(res, 200, d.stats.stats);
      if (req.method === "GET" && path === "/api/chases") {
        const quarry = url.searchParams.get("quarry") ?? undefined;
        const hounds = url.searchParams.get("hounds") ?? undefined;
        if ([quarry, hounds].some((a) => a !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(a)))
          return send(res, 400, { error: "bad address" });
        return send(res, 200, d.stats.list({ quarry, hounds, limit: 200 }));
      }
      if (req.method === "GET" && path === "/api/history") {
        const id = url.searchParams.get("id") ?? "";
        if (!/^\d{1,12}$/.test(id) || !d.archive) return send(res, 400, { error: "bad id" });
        return send(res, 200, { next: d.archive.next, logs: d.archive.of(BigInt(id)) });
      }
      if (req.method === "GET" && path === "/api/leaders") return send(res, 200, leaders(d.stats.all(), d.house));
      if (req.method === "GET" && path === "/api/player") {
        const a = url.searchParams.get("a") ?? "";
        if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return send(res, 400, { error: "bad address" });
        return send(res, 200, {
          address: a.toLowerCase(),
          name: d.packs?.nameOf(a) ?? null,
          packs: d.packs?.recordOf(a) ?? { played: 0, won: 0 },
        });
      }
      if (path.startsWith("/api/pack") || path.startsWith("/api/name")) {
        const store = d.packs;
        if (!store) return send(res, 404, { error: "not found" });
        const fail = (e: unknown) => send(res, 400, { ok: false, reason: (e as Error).message });
        if (req.method === "GET" && path === "/api/pack") {
          const id = url.searchParams.get("id") ?? "";
          const match = url.searchParams.get("match") ?? "";
          const p = id ? store.get(id) : /^\d{1,12}$/.test(match) ? store.packOf(match) : undefined;
          return send(res, 200, p ? packView(p, store) : {});
        }
        if (req.method === "POST" && path === "/api/pack") {
          const { packId, matchId, signature, create } = await readJson(req);
          if (typeof matchId !== "string" || !/^\d{1,12}$/.test(matchId) || typeof signature !== "string")
            return send(res, 400, { ok: false, reason: "matchId and signature required" });
          if (typeof packId !== "string" || !/^[A-Za-z0-9]{6}$/.test(packId))
            return send(res, 400, { ok: false, reason: "bad pack code" });
          if (!d.checkChase) return send(res, 404, { error: "not found" });
          try {
            const p = store.join(packId, matchId, signature, await d.checkChase(matchId), d.house, create === true);
            return send(res, 200, packView(p, store));
          } catch (e) {
            return fail(e);
          }
        }
        if (req.method === "POST" && path === "/api/pack/start") {
          const { packId, signature } = await readJson(req);
          if (typeof packId !== "string" || typeof signature !== "string")
            return send(res, 400, { ok: false, reason: "packId and signature required" });
          try {
            return send(res, 200, packView(store.start(packId, signature), store));
          } catch (e) {
            return fail(e);
          }
        }
        if (req.method === "POST" && path === "/api/name") {
          const { name, signature } = await readJson(req);
          if (typeof name !== "string" || typeof signature !== "string")
            return send(res, 400, { ok: false, reason: "name and signature required" });
          try {
            return send(res, 200, store.setName(name, signature));
          } catch (e) {
            return fail(e);
          }
        }
        if (req.method === "GET" && path === "/api/names") {
          const list = (url.searchParams.get("a") ?? "").split(",").filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
          return send(res, 200, store.namesOf(list.slice(0, 200)));
        }
        return send(res, 404, { error: "not found" });
      }
      if (req.method === "GET" && path === "/api/turn") {
        const id = url.searchParams.get("id") ?? "";
        const p = /^\d{1,12}$/.test(id) ? d.preview?.(id) : undefined;
        // nothing planned yet is a normal answer while the browser asks a few times a second
        return send(res, 200, p && Date.now() - p.at < 120_000 ? p : {});
      }
      if (req.method === "POST" && path === "/api/turn") {
        // the player's browser just broadcast a move: the house can send its hounds without waiting for it to land
        const { id, hash, raw } = await readJson(req);
        if (
          typeof id !== "string" ||
          !/^\d{1,12}$/.test(id) ||
          typeof hash !== "string" ||
          !/^0x[0-9a-fA-F]{64}$/.test(hash) ||
          (raw !== undefined && (typeof raw !== "string" || !/^0x[0-9a-fA-F]{2,30000}$/.test(raw)))
        )
          return send(res, 400, { ok: false });
        if (!d.onTurn) return send(res, 404, { ok: false });
        d.onTurn(BigInt(id), hash, raw);
        return send(res, 202, { ok: true });
      }
      if (req.method === "POST" && path === "/api/drip") {
        const { address } = await readJson(req);
        if (typeof address !== "string") return send(res, 400, { ok: false, reason: "address required" });
        const out = await d.drip.request(address, clientIp(req, d.trustProxy));
        return send(res, out.ok ? 200 : out.reason === "not an address" ? 400 : 429, out);
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { ok: false, reason: e.message });
      // details go to the log, not to whoever sent the request
      console.error(`[api] ${req.method} ${req.url?.slice(0, 80)}: ${(e as Error).message?.slice(0, 200)}`);
      send(res, 500, { ok: false, reason: "something went wrong, try again" });
    }
  });
}
