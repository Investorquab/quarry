import { DEPLOYMENTS } from "./deployments.js";

export interface NetworkInfo {
  name: "sepolia" | "localhost";
  chainId: number;
  rpcUrl: string;
  explorer?: string;
  quarry: string;
  fromBlock: number;
  /** The Royal Seals prize token (ERC-7984), once deployed. */
  seals?: string;
  /** ChaseWager, the escrow for secret seal stakes on friend chases, once deployed. */
  wager?: string;
  /** An earlier deploy whose finished chases can still be replayed while the current one has none. */
  previous?: { quarry: string; fromBlock: number };
}

export const SEPOLIA: NetworkInfo = {
  name: "sepolia",
  chainId: 11155111,
  rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
  explorer: "https://sepolia.etherscan.io",
  quarry: DEPLOYMENTS.sepolia?.address ?? "",
  fromBlock: DEPLOYMENTS.sepolia?.fromBlock ?? 0,
  seals: DEPLOYMENTS.sepolia?.seals,
  wager: DEPLOYMENTS.sepolia?.wager,
};

/** A local Hardhat node with the FHEVM mock; the address is the first deploy from the default account. */
export const LOCALHOST: NetworkInfo = {
  name: "localhost",
  chainId: 31337,
  rpcUrl: "http://127.0.0.1:8545",
  quarry: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  fromBlock: 0,
  seals: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  wager: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
};

export function txUrl(net: NetworkInfo, hash: string): string | undefined {
  return net.explorer ? `${net.explorer}/tx/${hash}` : undefined;
}
