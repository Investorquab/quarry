import { parseEther } from "ethers";
import { requestGas } from "./api";
import { provider } from "./chain";
import { NET } from "./env";

/** Below this, ask the faucet for more before sending a transaction. */
export const LOW_GAS = parseEther(NET.name === "localhost" ? "0.05" : "0.0005");

const inFlight = new Map<string, Promise<void>>();

/**
 * Make sure the address can pay for a few transactions, asking the faucet if not. Calls for the same
 * address share one request, so warming up early and pressing Start never ask twice.
 */
export function ensureGas(address: string, onWait?: () => void): Promise<void> {
  const key = address.toLowerCase();
  let p = inFlight.get(key);
  if (!p) {
    p = topUp(address, onWait).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
  } else onWait?.();
  return p;
}

async function topUp(address: string, onWait?: () => void): Promise<void> {
  if ((await provider.getBalance(address)) >= LOW_GAS) return;
  onWait?.();
  const res = await requestGas(address);
  if (!res.ok) throw new Error(`The faucet said: ${res.reason}`);
  for (let i = 0; i < 60 && (await provider.getBalance(address)) < LOW_GAS; i++) {
    await new Promise((r) => setTimeout(r, 1000));
  }
}
