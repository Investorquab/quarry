import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Drip } from "./drip.js";
import { leaders, type StatsIndexer } from "./stats.js";

export interface ServerDeps {
  drip: Drip;
  stats: StatsIndexer;
  health: () => Promise<Record<string, unknown>>;
  /** A player's move was broadcast (chase id, transaction hash); handled in the background. */
  onTurn?: (id: bigint, hash: string, raw?: string) => void;
  /** The house's planned hound squares for a chase, once it has decided its early turn. */
  preview?: (id: string) => { round: number; cells: number[]; at: number } | undefined;
  corsOrigin: string;
  /** The house's address: its hound play doesn't count on the hunters' board. */
  house: string;
  trustProxy: boolean;
}

// a signed move carries its encrypted inputs and proofs: a few kilobytes
const MAX_BODY = 32 * 1024;

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const fwd = req.headers["x-forwarded-for"];
  // the last entry is the one our reverse proxy appended; earlier ones are whatever the client sent
  if (trustProxy && typeof fwd === "string" && fwd) return fwd.split(",").at(-1)!.trim();
  return req.socket.remoteAddress ?? "unknown";
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error("body too large");
  }
  const v = JSON.parse(body || "{}");
  return v && typeof v === "object" ? v : {};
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

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://local");
      const path = url.pathname;
      if (req.method === "OPTIONS") return send(res, 204, null);
      if (req.method === "GET" && path === "/api/health") return send(res, 200, await d.health());
      if (req.method === "GET" && path === "/api/stats") return send(res, 200, d.stats.stats);
      if (req.method === "GET" && path === "/api/chases") {
        const quarry = url.searchParams.get("quarry") ?? undefined;
        if (quarry !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(quarry))
          return send(res, 400, { error: "bad address" });
        return send(res, 200, d.stats.list({ quarry }));
      }
      if (req.method === "GET" && path === "/api/leaders") return send(res, 200, leaders(d.stats.all(), d.house));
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
      send(res, 500, { error: (e as Error).message?.slice(0, 200) });
    }
  });
}
