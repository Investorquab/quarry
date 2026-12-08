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
  startedAt: number;
  rounds: number;
  outcome: number;
  endedAt?: number;
  routeLegal?: boolean;
}

export async function fetchChases(quarry?: string): Promise<ChaseSummary[] | null> {
  try {
    const res = await fetch(`${API}/api/chases${quarry ? `?quarry=${quarry}` : ""}`);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}
