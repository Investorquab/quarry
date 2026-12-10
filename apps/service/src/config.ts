import { LOCALHOST, SEPOLIA, type NetworkInfo } from "@quarry/client";
import { parseEther } from "ethers";

/** Hardhat's first default account: a publicly known key, used only against a local node. */
const LOCAL_HOUSE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export interface Config {
  net: NetworkInfo;
  rpcUrl: string;
  quarry: string;
  houseKey: string;
  dripKey: string;
  dripAmount: bigint;
  dripDailyCap: bigint;
  dripReserve: bigint;
  dripPerIp: number;
  port: number;
  host: string;
  corsOrigin: string;
  trustProxy: boolean;
  pollMs: number;
  /** Where packs, display names and the event archive are saved. */
  dataDir: string;
  /** An RPC for old blocks the main one has pruned: free plans that answer 100-block ranges are enough. */
  /** RPCs for blocks the main one has pruned, tried in order (ARCHIVE_RPC_URL, comma separated). */
  archiveRpcUrls: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const net = env.CHAIN === "localhost" ? LOCALHOST : SEPOLIA;
  const houseKey = env.HOUSE_PRIVATE_KEY || (net.name === "localhost" ? LOCAL_HOUSE_KEY : "");
  if (!houseKey) throw new Error("HOUSE_PRIVATE_KEY is required");
  const quarry = env.QUARRY_ADDRESS || net.quarry;
  if (!quarry) throw new Error("QUARRY_ADDRESS is required");
  return {
    net,
    rpcUrl: env.RPC_URL || net.rpcUrl,
    quarry,
    houseKey,
    dripKey: env.DRIP_PRIVATE_KEY || houseKey,
    dripAmount: parseEther(env.DRIP_AMOUNT_ETH || "0.0015"),
    dripDailyCap: parseEther(env.DRIP_DAILY_CAP_ETH || "0.02"),
    // kept back for the hounds' own transactions
    dripReserve: parseEther(env.DRIP_RESERVE_ETH || (net.name === "localhost" ? "0" : "0.006")),
    dripPerIp: Number(env.DRIP_PER_IP || (net.name === "localhost" ? 1000 : 5)),
    port: Number(env.PORT || 8787),
    // behind a reverse proxy by default; set HOST=0.0.0.0 to expose it directly
    host: env.HOST || "127.0.0.1",
    corsOrigin: env.CORS_ORIGIN || "*",
    trustProxy: env.TRUST_PROXY === "1",
    pollMs: Number(env.POLL_MS || (net.name === "localhost" ? 500 : 1000)),
    dataDir: env.DATA_DIR || "data",
    archiveRpcUrls: (env.ARCHIVE_RPC_URL || (net.name === "localhost" ? "" : "https://sepolia.drpc.org"))
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean),
  };
}
