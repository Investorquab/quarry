import { JsonRpcProvider, Wallet, type HDNodeWallet } from "ethers";
import { quarryContract, type Fhe } from "@quarry/client";
import { NET } from "./env";

const KEY = "quarry.guest.v1";

// no response cache: a match sends transactions back to back and must always see fresh state
export const provider = new JsonRpcProvider(NET.rpcUrl, NET.chainId, { cacheTimeout: -1, staticNetwork: true });
// check for new blocks and receipts every second, not the default four
provider.pollingInterval = NET.name === "localhost" ? 250 : 1000;

/**
 * Wait for a transaction through our own provider, whoever sent it: a browser wallet's provider
 * polls slowly, and every second counts when the next turn waits on this one.
 */
export async function confirm(tx: { hash: string }) {
  const rc = await provider.waitForTransaction(tx.hash, 1, 5 * 60_000);
  if (!rc) throw new Error("The transaction was not confirmed in time.");
  if (rc.status === 0) throw new Error("The transaction was reverted.");
  return rc;
}

/**
 * The guest key: made on first visit and kept in this browser, so a player starts without a wallet.
 * It only ever holds a little test ETH from the drip; it can be exported from the header.
 */
export function guestWallet(): Wallet | HDNodeWallet {
  let key = localStorage.getItem(KEY);
  if (!key) {
    key = Wallet.createRandom().privateKey;
    localStorage.setItem(KEY, key);
  }
  return new Wallet(key, provider);
}

export function exportGuestKey(): string | null {
  return localStorage.getItem(KEY);
}

export const readOnlyQuarry = quarryContract(NET.quarry, provider);

let fhePromise: Promise<Fhe> | undefined;

/** The Zama relayer SDK on Sepolia, or the mock on a local node. Created once, on first use. */
export function getFhe(): Promise<Fhe> {
  fhePromise ??= (async () => {
    const sdk = await import("@zama-fhe/relayer-sdk/web");
    await sdk.initSDK(); // loads the WASM; the mock needs it too, for user-decryption keypairs
    if (NET.name === "localhost") {
      const { createMockFhe } = await import("@quarry/client/mock");
      return createMockFhe(provider);
    }
    return (await sdk.createInstance({ ...sdk.SepoliaConfig, network: NET.rpcUrl })) as unknown as Fhe;
  })();
  fhePromise.catch(() => (fhePromise = undefined));
  return fhePromise;
}

let housePromise: Promise<string> | undefined;
/** The address of the house hounds (our server), read once from the contract. */
export function houseAddress(): Promise<string> {
  housePromise ??= readOnlyQuarry.house() as Promise<string>;
  housePromise.catch(() => (housePromise = undefined));
  return housePromise;
}
