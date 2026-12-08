import type { Provider } from "ethers";

/** 0.001 gwei: enough for Sepolia, where the base fee is a small fraction of a gwei. */
export const DEFAULT_TIP = 1_000_000n;

/**
 * EIP-1559 fees priced from the latest base fee. Wallet defaults tip 1 gwei or more, which on Sepolia
 * costs a guest hundreds of times what the transaction needs (Quarry moves use about 1M gas).
 */
export async function lowFees(provider: Provider, tip = DEFAULT_TIP) {
  const block = await provider.getBlock("latest");
  const base = block?.baseFeePerGas ?? 0n;
  return { maxPriorityFeePerGas: tip, maxFeePerGas: base * 3n + tip };
}
