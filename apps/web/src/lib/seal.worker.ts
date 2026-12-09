/// <reference lib="webworker" />
/**
 * Seals packs of encrypted moves (several moves under one proof) away from the page. Encrypting and proving a pack is about ten
 * seconds of WASM work; on the page's own thread it froze the board and every animation meanwhile.
 */
import { encryptPacks, type DirPack, type Fhe } from "@quarry/client";

export interface SealRequest {
  id: number;
  rpcUrl: string;
  contract: string;
  user: string;
}
export type SealReply = { id: number; packs: DirPack[] } | { id: number; error: string };

let fhe: Promise<Fhe> | undefined;

function load(rpcUrl: string): Promise<Fhe> {
  fhe ??= (async () => {
    const sdk = await import("@zama-fhe/relayer-sdk/web");
    await sdk.initSDK();
    return (await sdk.createInstance({ ...sdk.SepoliaConfig, network: rpcUrl })) as unknown as Fhe;
  })();
  fhe.catch(() => (fhe = undefined));
  return fhe;
}

self.onmessage = async (e: MessageEvent<SealRequest | { warm: string }>) => {
  const msg = e.data;
  if ("warm" in msg) {
    void load(msg.warm).catch(() => undefined);
    return;
  }
  try {
    const packs = await encryptPacks(await load(msg.rpcUrl), msg.contract, msg.user);
    self.postMessage({ id: msg.id, packs } satisfies SealReply);
  } catch (err) {
    self.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) } satisfies SealReply);
  }
};
