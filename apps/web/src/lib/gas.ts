import { parseEther } from "ethers";
import { requestGas } from "./api";
import { provider } from "./chain";
import { NET } from "./env";

/** Below this, ask the faucet for more before sending a transaction. */
export const LOW_GAS = parseEther(NET.name === "localhost" ? "0.05" : "0.0005");

/** Make sure the address can pay for a few transactions, asking the faucet if not. */
export async function ensureGas(address: string, onWait?: () => void): Promise<void> {
  if ((await provider.getBalance(address)) >= LOW_GAS) return;
  onWait?.();
  const res = await requestGas(address);
  if (!res.ok) throw new Error(`The faucet said: ${res.reason}`);
  for (let i = 0; i < 60 && (await provider.getBalance(address)) < LOW_GAS; i++) {
    await new Promise((r) => setTimeout(r, 1000));
  }
}
