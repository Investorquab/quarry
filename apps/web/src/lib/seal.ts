import { MOVES_PER_CHASE, MOVES_PER_SEAL, encryptPacks, encryptStartPacks, type DirPack } from "@quarry/client";
import { getFhe } from "./chain";
import { NET } from "./env";
import type { SealReply, SealRequest } from "./seal.worker";

/**
 * Sealing in a worker keeps the page smooth while a pack is made. The local mock is quick and needs
 * the page's own provider, so it stays here, as does any browser that can't start the worker.
 */
const useWorker = NET.name !== "localhost" && typeof Worker !== "undefined";

/** Moves per seal: the local mock's cost grows with every value (the real proof's doesn't), so one there. */
export const SEAL_MOVES = NET.name === "localhost" ? 1 : MOVES_PER_SEAL;
/** A chase's first seal covers every round, so nothing is sealed while the chase is on. */
export const START_MOVES = NET.name === "localhost" ? 1 : MOVES_PER_CHASE;
/**
 * The longest one seal may take before it is restarted. Almost all of it is proving in this browser
 * (Zama's relayer answers in under a second), which a slow phone can take a minute or more to do.
 */
const SEAL_TIMEOUT_MS = 150_000;
const TOO_SLOW = "Sealing your moves is taking longer than usual on this device. Trying again…";

/** Fail a seal that never finishes, and restart the worker so the seals queued behind it can run. */
export async function withSealLimit<T>(p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        t = setTimeout(() => {
          const e = new Error(TOO_SLOW);
          stopWorker(e);
          reject(e);
        }, SEAL_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(t);
  }
}

let worker: Worker | undefined;
let nextId = 0;
type Sealed = { packs: DirPack[]; den?: DirPack };
const pending = new Map<number, { resolve: (p: Sealed) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./seal.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<SealReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if ("error" in r) p.reject(new Error(r.error));
    else p.resolve({ packs: r.packs, den: r.den });
  };
  w.onerror = (e) => {
    e.preventDefault();
    stopWorker(new Error(e.message || "The sealing worker failed."));
  };
  worker = w;
  return w;
}

/** Drop the worker (after a stall or a crash) and fail what it still owed; the next seal starts afresh. */
export function stopWorker(why = new Error("Sealing was restarted.")) {
  worker?.terminate();
  worker = undefined;
  for (const p of pending.values()) p.reject(why);
  pending.clear();
}

/** Load the encryption keys in the worker ahead of the first seal. */
export function warmSealer() {
  if (useWorker) getWorker().postMessage({ warm: NET.rpcUrl });
}

/** Seal the next few moves (MOVES_PER_SEAL of them) under one proof: only for a chase resumed here. */
export async function seal(user: string): Promise<DirPack[]> {
  if (!useWorker) return withSealLimit(encryptPacks(await getFhe(), NET.quarry, user, SEAL_MOVES));
  return (await withSealLimit(ask(user, false, SEAL_MOVES))).packs;
}

export type StartSeal = { den: DirPack; packs: DirPack[] };

/** A chase's first seal: the eight den choices and every round's move, under one proof. */
async function sealStart(user: string): Promise<StartSeal> {
  if (!useWorker) return withSealLimit(encryptStartPacks(await getFhe(), NET.quarry, user, START_MOVES));
  const r = await withSealLimit(ask(user, true, START_MOVES));
  if (!r.den) throw new Error("The sealing worker returned no den choices.");
  return { den: r.den, packs: r.packs };
}

/**
 * The next chase's first seal, made as early as possible: as soon as the app opens, so it is usually
 * ready by the time the player has picked a den. One per player and contract; a failed one is retried.
 */
const starts = new Map<string, Promise<StartSeal>>();
const startKey = (user: string) => `${NET.quarry}:${user}`.toLowerCase();
export function prefetchStart(user: string): Promise<StartSeal> {
  const key = startKey(user);
  let p = starts.get(key);
  if (!p) {
    p = sealStart(user);
    const mine = p;
    p.catch(() => {
      if (starts.get(key) === mine) starts.delete(key);
    });
    starts.set(key, p);
  }
  return p;
}
/** Hand the prepared seal to a chase that is starting (each seal starts one chase), retrying once. */
export async function takeStart(user: string): Promise<StartSeal> {
  const key = startKey(user);
  try {
    return await prefetchStart(user);
  } catch {
    return await prefetchStart(user);
  } finally {
    starts.delete(key);
  }
}

function ask(user: string, start: boolean, moves: number): Promise<Sealed> {
  const w = getWorker();
  const id = ++nextId;
  return new Promise<Sealed>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, rpcUrl: NET.rpcUrl, contract: NET.quarry, user, start, moves } satisfies SealRequest);
  });
}

/** Moves sealed by a chase started outside the play screen (a pack), kept for the play screen to use. */
const stashed = new Map<string, DirPack[]>();
export function stashPacks(user: string, packs: DirPack[]) {
  stashed.set(startKey(user), packs);
}
export function takeStashed(user: string): DirPack[] {
  const p = stashed.get(startKey(user)) ?? [];
  stashed.delete(startKey(user));
  return p;
}
