import { MOVES_PER_SEAL, encryptPacks, type DirPack } from "@quarry/client";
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

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (p: DirPack[]) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./seal.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<SealReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if ("error" in r) p.reject(new Error(r.error));
    else p.resolve(r.packs);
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

/** Seal the next few moves (MOVES_PER_SEAL of them) under one proof. */
export async function seal(user: string): Promise<DirPack[]> {
  if (!useWorker) return encryptPacks(await getFhe(), NET.quarry, user, SEAL_MOVES);
  const w = getWorker();
  const id = ++nextId;
  return new Promise<DirPack[]>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, rpcUrl: NET.rpcUrl, contract: NET.quarry, user } satisfies SealRequest);
  });
}
