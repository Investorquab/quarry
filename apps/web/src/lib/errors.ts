import { Interface } from "ethers";
import { QUARRY_ABI, SEALS_ABI, WAGER_ABI } from "@quarry/client";

const QUARRY = new Interface(QUARRY_ABI);
const SEALS = new Interface(SEALS_ABI);
const WAGER = new Interface(WAGER_ABI);

/** The contract's own reasons, in plain words. */
const REASONS: Record<string, string> = {
  WrongPhase: "That turn is already over. The board is catching up; try again in a moment.",
  NotQuarry: "Only the player hiding in this chase can move.",
  NotHounds: "Only the hounds' player can move the hounds in this chase.",
  IllegalHoundMove: "A hound can't go there: at most two steps, through open squares.",
  BadSniffer: "Pick one of your three hounds to sniff, or nobody.",
  NoHouse: "The house hounds aren't set up on this contract.",
  NotTimedOut: "It isn't past the turn timer yet.",
  AlreadyChecked: "This chase's route was already published.",
  // Royal Seals
  NotFinished: "That chase isn't over yet.",
  RouteNotChecked: "The chase's route hasn't been checked yet. It is published a few seconds after the end.",
  NoPrize: "This chase pays no seals: only chases against the house hounds that end in an escape or a catch do.",
  AlreadyClaimed: "The seals for this chase were already claimed.",
  // Chase wagers
  NotFriendChase: "Wagers are for chases between two friends, not against the house hounds.",
  NotAPlayer: "Only the two players of this chase can stake on it.",
  StakesClosed: "Stakes are closed: they are open in round 1 only, before anyone knows how it is going.",
  AlreadyStaked: "You already staked on this chase.",
  NotSettleable: "The wager pays out once the chase is over and its route is checked.",
  AlreadySettled: "This wager was already paid out.",
  NothingStaked: "Nobody staked on this chase.",
};

/** Find revert data anywhere in an ethers error (it nests it differently per provider). */
function revertData(e: unknown): string | undefined {
  const seen = new Set<unknown>();
  const walk = (x: unknown): string | undefined => {
    if (!x || typeof x !== "object" || seen.has(x)) return undefined;
    seen.add(x);
    const o = x as Record<string, unknown>;
    if (typeof o.data === "string" && /^0x[0-9a-f]{8}/i.test(o.data)) return o.data;
    for (const k of ["error", "info", "cause", "data"]) {
      const v = walk(o[k]);
      if (v) return v;
    }
    return undefined;
  };
  return walk(e);
}

/** The contract error's name, if the failure was one of Quarry's custom errors. */
export function contractError(e: unknown): string | undefined {
  const data = revertData(e);
  if (!data) return undefined;
  for (const iface of [QUARRY, SEALS, WAGER]) {
    try {
      const name = iface.parseError(data)?.name;
      if (name) return name;
    } catch {
      // not one of this contract's errors
    }
  }
  return undefined;
}

/** The wallet's own words, from deep inside an error ethers could not read ("could not coalesce error"). */
function innerMessage(e: unknown): string | undefined {
  const seen = new Set<unknown>();
  let found: string | undefined;
  const walk = (x: unknown) => {
    if (!x || typeof x !== "object" || seen.has(x)) return;
    seen.add(x);
    const o = x as Record<string, unknown>;
    if (x !== e && typeof o.message === "string" && !/could not coalesce/i.test(o.message)) found = o.message;
    for (const k of ["error", "info", "cause", "data", "payload"]) walk(o[k]);
  };
  walk(e);
  return found;
}

/** Plain words for what went wrong, and what happens next. */
export function friendly(e: unknown): string {
  const name = contractError(e);
  if (name) return REASONS[name] ?? `The contract refused it (${name}).`;
  const err = e as { shortMessage?: string; message?: string } | undefined;
  let msg = String(err?.shortMessage ?? err?.message ?? e);
  if (/could not coalesce/i.test(msg)) {
    const inner = innerMessage(e);
    msg = inner
      ? /unauthori[sz]ed|URL: http|Request body|failed to fetch/i.test(inner)
        ? "Your wallet's Sepolia connection is failing (its network RPC refused the request). In your wallet, edit the Sepolia network and set its RPC to https://ethereum-sepolia-rpc.publicnode.com, or play with the guest key from the wallet menu."
        : `Your wallet refused it: ${inner}`
      : "Your wallet refused the transaction without saying why. Try again, or play with the guest key from the wallet menu.";
  }
  if (/insufficient funds/i.test(msg)) return "Out of test gas. Asking the faucet for more; try again in a moment.";
  if (/user rejected|user denied|rejected the request/i.test(msg)) return "You cancelled it in your wallet.";
  if (/relayer|gateway/i.test(msg))
    return "The Zama relayer did not answer. It retries on its own; if it persists, the testnet relayer may be down.";
  const code = (e as { code?: string } | undefined)?.code;
  if (
    code === "NETWORK_ERROR" ||
    code === "TIMEOUT" ||
    /fetch failed|failed to fetch|networkerror|load failed|network changed|could not detect network|ERR_CONNECTION|ECONNREFUSED/i.test(
      msg,
    )
  )
    return "Can't reach the network right now. Check your connection, then try again: nothing was lost.";
  return msg.slice(0, 220);
}
