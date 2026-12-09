import { useSyncExternalStore } from "react";
import { BrowserProvider, toQuantity, type Eip1193Provider, type Signer } from "ethers";
import { guestWallet, importGuestKey } from "./chain";
import { NET } from "./env";

/** Who is playing: the guest key made in this browser, or the player's own wallet. */
export interface Account {
  kind: "guest" | "wallet";
  address: string;
  signer: Signer;
}

const CHOICE_KEY = "quarry.account.v1";

declare global {
  interface Window {
    ethereum?: Eip1193Provider & {
      on?: (event: string, f: (...args: unknown[]) => void) => void;
    };
  }
}

function guest(): Account {
  const w = guestWallet();
  return { kind: "guest", address: w.address, signer: w };
}

let current: Account = guest();
const listeners = new Set<() => void>();
const set = (a: Account) => {
  current = a;
  listeners.forEach((f) => f());
};

export function getAccount(): Account {
  return current;
}

export function useAccount(): Account {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => current,
  );
}

export const hasWallet = () => typeof window !== "undefined" && !!window.ethereum;

const CHAIN_PARAMS = {
  chainId: toQuantity(NET.chainId),
  chainName: NET.name === "sepolia" ? "Sepolia" : "Localhost 8545",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: [NET.rpcUrl],
  ...(NET.explorer ? { blockExplorerUrls: [NET.explorer] } : {}),
};

/** Ask the wallet to use this app's chain, adding it first if the wallet doesn't know it. */
async function ensureChain(eth: Eip1193Provider) {
  const now = Number(await eth.request({ method: "eth_chainId" }));
  if (now === NET.chainId) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_PARAMS.chainId }] });
  } catch (e) {
    if ((e as { code?: number })?.code !== 4902) throw e;
    await eth.request({ method: "wallet_addEthereumChain", params: [CHAIN_PARAMS] });
  }
}

async function fromWallet(prompt: boolean): Promise<Account | undefined> {
  const eth = window.ethereum;
  if (!eth) return undefined;
  const accounts = (await eth.request({ method: prompt ? "eth_requestAccounts" : "eth_accounts" })) as string[];
  if (!accounts?.length) return undefined;
  await ensureChain(eth);
  const signer = await new BrowserProvider(eth, NET.chainId).getSigner(accounts[0]);
  return { kind: "wallet", address: await signer.getAddress(), signer };
}

let watching = false;
/** The wallet changed account or network under us: start again from a clean page. */
function watch() {
  if (watching || !window.ethereum?.on) return;
  watching = true;
  const reload = () => location.reload();
  window.ethereum.on("accountsChanged", reload);
  window.ethereum.on("chainChanged", reload);
}

/** Connect the player's own wallet (it asks them). Throws with the wallet's own message on refusal. */
export async function connectWallet(): Promise<void> {
  if (!hasWallet()) throw new Error("No browser wallet found. Install one, or keep playing with the guest key.");
  const a = await fromWallet(true);
  if (!a) throw new Error("The wallet didn't share an account.");
  localStorage.setItem(CHOICE_KEY, "wallet");
  watch();
  set(a);
}

/** Switch this browser to the guest profile from another device (see importGuestKey). */
export function applyProfileCode(code: string): void {
  importGuestKey(code);
  localStorage.removeItem(CHOICE_KEY);
  set(guest());
}

export function switchToGuest(): void {
  localStorage.removeItem(CHOICE_KEY);
  set(guest());
}

/** On load, reconnect the wallet the player chose before, without a prompt. */
export async function restoreAccount(): Promise<void> {
  if (localStorage.getItem(CHOICE_KEY) !== "wallet" || !hasWallet()) return;
  try {
    const a = await fromWallet(false);
    if (a) {
      watch();
      set(a);
    }
  } catch {
    // stay on the guest key; the player can connect again from the header
  }
}
