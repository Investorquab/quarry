import type { Archived } from "@quarry/client";
import { API } from "./env";

export interface Stats {
  chases: number;
  finished: number;
  escaped: number;
  caught: number;
  movesChecked: number;
  roundsSettled: number;
  proofsVerified: number;
  routesVerified: number;
  routeMismatches: number;
  medianRoundSeconds: number | null;
  block: number;
}

export async function requestGas(address: string): Promise<{ ok: boolean; hash?: string; reason?: string }> {
  const res = await fetch(`${API}/api/drip`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  return res.json();
}

/**
 * Tell the house a move was just broadcast, so its hounds go out in the same block instead of the
 * next one. Best effort: if this fails the house still moves once the move lands.
 */
export function announceMove(id: bigint, hash: string, raw?: string): void {
  fetch(`${API}/api/turn`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: id.toString(), hash, raw }),
  }).catch(() => undefined);
}

/** The house's planned hound squares for a chase, once it has decided (before its turn is mined). */
export async function fetchPreview(id: bigint): Promise<{ round: number; cells: number[] } | null> {
  try {
    const res = await fetch(`${API}/api/turn?id=${id}`);
    const p = res.ok ? await res.json() : null;
    return Array.isArray(p?.cells) ? p : null;
  } catch {
    return null;
  }
}

export async function fetchStats(): Promise<Stats | null> {
  try {
    const res = await fetch(`${API}/api/stats`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

/** One chase as the service's index lists it. `outcome` is the contract's Outcome (0 while playing). */
export interface ChaseSummary {
  id: string;
  quarry: string;
  /** Who played the hounds: the house, or a friend (missing when read straight from the chain). */
  hounds?: string;
  startedAt: number;
  rounds: number;
  outcome: number;
  endedAt?: number;
  routeLegal?: boolean;
}

export async function fetchChases(quarry?: string, hounds?: string): Promise<ChaseSummary[] | null> {
  try {
    const q = quarry ? `?quarry=${quarry}` : hounds ? `?hounds=${hounds}` : "";
    const res = await fetch(`${API}/api/chases${q}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

export interface Leaders {
  hiders: { address: string; played: number; escapes: number; best: number; rounds: number }[];
  hunters: { address: string; hunts: number; catches: number; fastest?: number }[];
}

export async function fetchLeaders(): Promise<Leaders | null> {
  try {
    const res = await fetch(`${API}/api/leaders`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

/** One player's record as a hider, from their finished chases. */
export function recordOf(chases: ChaseSummary[]) {
  const done = chases.filter((c) => c.outcome !== 0);
  const survived = (c: ChaseSummary) => (c.outcome === 1 ? c.rounds : Math.max(0, c.rounds - 1));
  return {
    played: done.length,
    escapes: done.filter((c) => c.outcome === 1).length,
    best: done.reduce((m, c) => Math.max(m, survived(c)), 0),
  };
}

export interface PlayerInfo {
  address: string;
  name: string | null;
  packs: { played: number; won: number };
}

export async function fetchPlayer(address: string): Promise<PlayerInfo | null> {
  try {
    const res = await fetch(`${API}/api/player?a=${address}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

/**
 * A chase's events as the service archived them, so a replay older than the RPC's day and a half
 * still comes back whole. Null when the service can't answer: then the chain alone is asked.
 */
export async function fetchArchived(id: bigint): Promise<Archived | null> {
  try {
    const res = await fetch(`${API}/api/history?id=${id}`);
    if (!res.ok) return null;
    const body = (await res.json()) as Archived;
    return Array.isArray(body.logs) && typeof body.next === "number" ? body : null;
  } catch {
    return null;
  }
}
