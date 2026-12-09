import { encryptPack, type DirPack } from "@quarry/client";
import { getFhe } from "./chain";
import { NET } from "./env";
import type { SealReply, SealRequest } from "./seal.worker";

/**
 * Sealing in a worker keeps the page smooth while a pack is made. The local mock is quick and needs
 * the page's own provider, so it stays here, as does any browser that can't start the worker.
 */
const useWorker = NET.name !== "localhost" && typeof Worker !== "undefined";

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (p: DirPack) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./seal.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<SealReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if ("error" in r) p.reject(new Error(r.error));
    else p.resolve({ handles: r.handles, proof: r.proof });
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

export async function seal(user: string): Promise<DirPack> {
  if (!useWorker) return encryptPack(await getFhe(), NET.quarry, user);
  const w = getWorker();
  const id = ++nextId;
  return new Promise<DirPack>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, rpcUrl: NET.rpcUrl, contract: NET.quarry, user } satisfies SealRequest);
  });
}
