import { LOCALHOST, SEPOLIA, type NetworkInfo } from "@quarry/client";

/** Which chain this build talks to: VITE_CHAIN=localhost for a local Hardhat node, Sepolia otherwise. */
export const NET: NetworkInfo = (() => {
  const base = import.meta.env.VITE_CHAIN === "localhost" ? LOCALHOST : SEPOLIA;
  return {
    ...base,
    rpcUrl: import.meta.env.VITE_RPC_URL || base.rpcUrl,
    quarry: import.meta.env.VITE_QUARRY_ADDRESS || base.quarry,
  };
})();

/** The service (house hounds, gas drip, stats). Same origin under /api by default. */
export const API = (import.meta.env.VITE_API || "").replace(/\/$/, "");
