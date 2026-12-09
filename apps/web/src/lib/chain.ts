import { JsonRpcProvider, Transaction, Wallet, type Contract, type HDNodeWallet, type Signer } from "ethers";
import { lowFees, quarryContract, type Fhe } from "@quarry/client";
import { announceMove } from "./api";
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
 * Send a contract call with fees and the gas limit worked out on our own RPC. A browser wallet
 * then only has to sign: some wallets estimate FHE calls badly through their own node and fail
 * with replies ethers can't read ("could not coalesce error"). A revert shows up here instead,
 * with the contract's own reason.
 */
export async function send(c: Contract, fn: string, ...args: unknown[]) {
  const from = await (c.runner as Signer).getAddress();
  const data = c.interface.encodeFunctionData(fn, args);
  const [fees, gas] = await Promise.all([
    lowFees(provider),
    provider.estimateGas({ from, to: await c.getAddress(), data }),
  ]);
  // FHE calls use more than the estimate: on Sepolia a third of the house's transactions ran out of
  // gas at exactly the estimate. Unused gas is not charged.
  return c.getFunction(fn)(...args, { ...fees, gasLimit: (gas * 3n) / 2n });
}

/**
 * Send a move and tell the house straight away, so the hounds' turn can land in the same block.
 * The guest key signs here and hands the house the signed transaction itself: the house can read
 * it at once instead of waiting for its own node to hear of it, which took 6 to 18 s on Sepolia.
 * A browser wallet signs and sends in one step, so the house gets only the hash.
 */
export async function sendMove(c: Contract, fn: string, id: bigint, ...args: unknown[]) {
  const signer = c.runner;
  if (!(signer instanceof Wallet)) {
    const tx = await send(c, fn, id, ...args);
    announceMove(id, tx.hash);
    return tx;
  }
  const to = await c.getAddress();
  const data = c.interface.encodeFunctionData(fn, [id, ...args]);
  const [fees, gas, nonce] = await Promise.all([
    lowFees(provider),
    provider.estimateGas({ from: signer.address, to, data }),
    provider.getTransactionCount(signer.address, "pending"),
  ]);
  const raw = await signer.signTransaction({
    type: 2,
    chainId: NET.chainId,
    to,
    data,
    nonce,
    gasLimit: (gas * 3n) / 2n,
    ...fees,
  });
  const hash = Transaction.from(raw).hash!;
  announceMove(id, hash, raw);
  try {
    await provider.broadcastTransaction(raw);
  } catch (e) {
    // the house passes the move on through its own node too, and may get there first, even have it
    // mined already: then our copy is refused ("already known", "nonce too low"), and that's fine
    for (let i = 0; i < 4; i++) {
      if (await provider.getTransaction(hash).catch(() => null)) return { hash };
      await new Promise((r) => setTimeout(r, 750));
    }
    throw e;
  }
  return { hash };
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

/**
 * Play as the same guest on this device: the profile code is the guest key from another browser.
 * Throws if it isn't a key. The key this browser had is replaced, so the player copies it first.
 */
export function importGuestKey(code: string): void {
  const key = code.trim().startsWith("0x") ? code.trim() : `0x${code.trim()}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key))
    throw new Error("That isn't a profile code: it should be 64 letters and digits.");
  new Wallet(key); // a valid secp256k1 key, or this throws
  localStorage.setItem(KEY, key);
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
