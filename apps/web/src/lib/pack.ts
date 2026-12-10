import { useEffect, useState } from "react";
import { ZeroAddress } from "ethers";
import { Outcome, Phase, quarryContract, readMatch, type MatchState } from "@quarry/client";
import type { Account } from "./account";
import { API } from "./env";
import { NET } from "./env";
import { confirm, readOnlyQuarry, send } from "./chain";
import { ensureGas } from "./gas";
import { stashPacks, takeStart } from "./seal";
import { matchKey, rememberDen } from "../game/useChase";

/**
 * Packs: up to four players hide from the same three hounds. Each plays their own chase on the
 * contract; the house moves the hounds to the same squares in all of them once everyone still in
 * has moved. The service keeps who joined which pack; joining is signed by the chase's own player.
 */
export interface PackPlayer {
  address: string;
  matchId: string;
  name: string | null;
  joinedAt: number;
  droppedAt?: number;
  droppedRound?: number;
}
export interface Pack {
  id: string;
  host: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Everyone tied at the top, once it has finished. */
  winners: string[];
  max: number;
  moveSeconds: number;
  players: PackPlayer[];
}

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newPackId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => ID_CHARS[x % ID_CHARS.length]).join("");
export const joinMessage = (packId: string, matchId: string) => `Quarry: join pack ${packId} with chase #${matchId}`;
export const startMessage = (packId: string) => `Quarry: start pack ${packId}`;
export const nameMessage = (name: string) => `Quarry: my name is ${name}`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.reason ?? j.error ?? `The server said ${res.status}`);
  return j as T;
}

export async function getPack(id: string): Promise<Pack | null> {
  const res = await fetch(`${API}/api/pack?id=${encodeURIComponent(id)}`);
  const j = res.ok ? await res.json() : null;
  return j?.id ? (j as Pack) : null;
}

export async function packOfMatch(matchId: bigint): Promise<Pack | null> {
  const res = await fetch(`${API}/api/pack?match=${matchId}`).catch(() => null);
  const j = res?.ok ? await res.json() : null;
  return j?.id ? (j as Pack) : null;
}

/**
 * Join a pack (or make one, with `create`): a fresh chase against the house hounds, then a signed
 * request to add it. The chase is remembered as this player's current one, so /play opens it.
 */
export async function joinPack(
  account: Account,
  packId: string,
  create: boolean,
  onStatus: (s: string) => void,
): Promise<Pack> {
  onStatus("Getting free test gas…");
  await ensureGas(account.address);
  onStatus("Sealing your den (a random one of the eight; only you will know which)…");
  const sealed = await takeStart(account.address);
  const den = crypto.getRandomValues(new Uint32Array(1))[0] % sealed.den.handles.length;
  const c = quarryContract(NET.quarry, account.signer);
  const rc = await confirm(await send(c, "createMatch", ZeroAddress, sealed.den.handles[den], sealed.den.proof));
  const ev = rc.logs.map((l) => c.interface.parseLog(l)).find((e) => e?.name === "MatchCreated");
  const matchId: string = ev!.args.matchId.toString();
  localStorage.setItem(matchKey(account.address), matchId);
  rememberDen(BigInt(matchId), den);
  stashPacks(account.address, sealed.packs);
  onStatus(account.kind === "wallet" ? "Sign in your wallet to join the pack…" : "Joining the pack…");
  const signature = await account.signer.signMessage(joinMessage(packId, matchId));
  return post<Pack>("/api/pack", { packId, matchId, signature, create });
}

export async function startPack(account: Account, packId: string): Promise<Pack> {
  const signature = await account.signer.signMessage(startMessage(packId));
  return post<Pack>("/api/pack/start", { packId, signature });
}

export async function setName(account: Account, name: string): Promise<string> {
  const clean = name.trim().replace(/\s+/g, " ");
  const signature = await account.signer.signMessage(nameMessage(clean));
  return (await post<{ name: string }>("/api/name", { name: clean, signature })).name;
}

export async function namesOf(addresses: string[]): Promise<Record<string, string>> {
  if (addresses.length === 0) return {};
  const res = await fetch(`${API}/api/names?a=${addresses.join(",")}`).catch(() => null);
  return res?.ok ? res.json() : {};
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const displayName = (p: { name?: string | null; address: string }) => p.name || shortAddr(p.address);

export type Standing = "moving" | "moved" | "caught" | "escaped" | "out" | "waiting";

/** Each player's chase, read from the chain, with where they stand in the pack. */
export interface PackRow {
  player: PackPlayer;
  m?: MatchState;
  standing: Standing;
  /** The round they reached (caught in, or playing). */
  round: number;
}

export function standingOf(pack: Pack, pl: PackPlayer, m: MatchState | undefined, round: number): Standing {
  if (pl.droppedAt) return "out";
  if (!m) return "waiting";
  if (m.phase === Phase.Ended)
    return m.outcome === Outcome.Escaped || m.outcome === Outcome.HoundsTimedOut
      ? "escaped"
      : m.outcome === Outcome.Caught
        ? "caught"
        : "out";
  if (!pack.startedAt) return "waiting";
  return m.phase === Phase.HoundTurn && m.round === round ? "moved" : "moving";
}

/** Best first: escaped, then whoever lasted longest; those who left last. */
export function ranked(rows: PackRow[]): { order: PackRow[]; winners: PackRow[]; over: boolean } {
  const score = (r: PackRow) =>
    r.standing === "escaped" ? 1000 : r.standing === "caught" ? r.round : r.standing === "out" ? -1 : 500 + r.round;
  const order = [...rows].sort((a, b) => score(b) - score(a));
  const over = rows.length > 0 && rows.every((r) => ["escaped", "caught", "out"].includes(r.standing));
  const top = order[0] ? score(order[0]) : -1;
  return { order, winners: over && top >= 0 ? order.filter((r) => score(r) === top) : [], over };
}

/** The pack and every player's chase, kept fresh (every two seconds). */
export function usePack(id: string | undefined) {
  const [pack, setPack] = useState<Pack | null>();
  const [rows, setRows] = useState<PackRow[]>([]);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    const load = async () => {
      try {
        const p = await getPack(id);
        if (stop) return;
        setPack(p);
        if (!p) return;
        const ms = await Promise.all(
          p.players.map((pl) => readMatch(readOnlyQuarry, BigInt(pl.matchId)).catch(() => undefined)),
        );
        if (stop) return;
        const live = ms.filter((m, i) => m && m.phase !== Phase.Ended && !p.players[i].droppedAt) as MatchState[];
        const next = (m: MatchState) => (m.phase === Phase.Settling ? m.round + 1 : m.round);
        const round = live.length ? Math.min(...live.map(next)) : 0;
        setRows(
          p.players.map((pl, i) => ({
            player: pl,
            m: ms[i],
            standing: standingOf(p, pl, ms[i], round),
            round: ms[i]?.round ?? 0,
          })),
        );
      } catch {
        // keep what we had; the next read tries again
      }
    };
    void load();
    const t = setInterval(load, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [id]);
  return { pack, rows };
}

/** The pack a chase belongs to, if any (asked a few times, since joining finishes just after the chase starts). */
export function usePackOfMatch(matchId: bigint | undefined) {
  const [id, setId] = useState<string | null>();
  useEffect(() => {
    setId(undefined);
    if (matchId === undefined) return;
    let stop = false;
    let tries = 0;
    const ask = async () => {
      const p = await packOfMatch(matchId).catch(() => null);
      if (stop) return;
      if (p) return setId(p.id);
      if (++tries < 4) setTimeout(ask, 3000);
      else setId(null);
    };
    void ask();
    return () => {
      stop = true;
    };
  }, [matchId]);
  return usePack(id ?? undefined);
}
