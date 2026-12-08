import { DEPLOYMENTS } from "./deployments.js";

export interface NetworkInfo {
  name: "sepolia" | "localhost";
  chainId: number;
  rpcUrl: string;
  explorer?: string;
  quarry: string;
  fromBlock: number;
}

export const SEPOLIA: NetworkInfo = {
  name: "sepolia",
  chainId: 11155111,
  rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
  explorer: "https://sepolia.etherscan.io",
  quarry: DEPLOYMENTS.sepolia?.address ?? "",
  fromBlock: DEPLOYMENTS.sepolia?.fromBlock ?? 0,
};

/** A local Hardhat node with the FHEVM mock; the address is the first deploy from the default account. */
export const LOCALHOST: NetworkInfo = {
  name: "localhost",
  chainId: 31337,
  rpcUrl: "http://127.0.0.1:8545",
  quarry: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  fromBlock: 0,
};

export function txUrl(net: NetworkInfo, hash: string): string | undefined {
  return net.explorer ? `${net.explorer}/tx/${hash}` : undefined;
}
