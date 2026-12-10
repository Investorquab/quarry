import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Contract, ZeroHash, type ContractRunner } from "ethers";
import { Decryptor, Outcome, SEALS_ABI, type MatchState } from "@quarry/client";
import type { Account } from "../lib/account";
import { confirm, getFhe, provider, send } from "../lib/chain";
import { NET } from "../lib/env";
import { friendly } from "../lib/errors";
import { ensureGas } from "../lib/gas";

/** The Royal Seals prize token (ERC-7984) on this network, if it is deployed. */
export const sealsContract = (runner: ContractRunner = provider) =>
  NET.seals ? new Contract(NET.seals, SEALS_ABI, runner) : undefined;

const decryptors = new Map<string, Decryptor>();
/** One decryptor per player, so a wallet asks for its signature once a session. */
async function reveal(account: Account, handle: string): Promise<bigint> {
  if (handle === ZeroHash) return 0n;
  let d = decryptors.get(account.address);
  if (!d) decryptors.set(account.address, (d = new Decryptor(await getFhe(), NET.seals!, account.signer)));
  return BigInt((await d.decryptOne(handle)) ?? 0n);
}

const seals = (n: bigint) => `${n} Royal ${n === 1n ? "Seal" : "Seals"}`;

type ClaimState =
  | { kind: "checking" }
  | { kind: "ready" }
  | { kind: "busy"; text: string }
  | { kind: "won"; amount?: bigint }
  | { kind: "claimed" }
  | { kind: "error"; text: string };

/**
 * After a chase whose route the contract checked: claim the hidden prize. The amount is drawn on chain
 * with encrypted randomness and only the player can read it.
 */
export function ClaimSeals({ m, account, house }: { m: MatchState; account: Account; house?: string }) {
  const [s, setS] = useState<ClaimState>({ kind: "checking" });
  // only chases against the house hounds pay: a friend running the hounds could just let you escape
  const eligible =
    !!NET.seals &&
    !!house &&
    m.hounds.toLowerCase() === house.toLowerCase() &&
    m.routeChecked &&
    m.routeLegal &&
    (m.outcome === Outcome.Escaped || m.outcome === Outcome.Caught) &&
    m.quarry.toLowerCase() === account.address.toLowerCase();

  useEffect(() => {
    if (!eligible) return;
    let stop = false;
    sealsContract()!
      .claimed(m.id)
      .then((done: boolean) => !stop && setS(done ? { kind: "claimed" } : { kind: "ready" }))
      .catch(() => !stop && setS({ kind: "ready" }));
    return () => {
      stop = true;
    };
  }, [eligible, m.id]);

  if (!eligible) return null;

  const claim = async () => {
    try {
      setS({ kind: "busy", text: "Claiming your seals…" });
      await ensureGas(account.address);
      const c = sealsContract(account.signer)!;
      const rc = await confirm(await send(c, "claim", m.id));
      const ev = rc.logs.map((l) => c.interface.parseLog(l)).find((e) => e?.name === "SealsClaimed");
      setS({ kind: "busy", text: "Opening your prize (only you can)…" });
      setS({ kind: "won", amount: ev ? await reveal(account, ev.args.amount) : undefined });
    } catch (e) {
      setS({ kind: "error", text: friendly(e) });
    }
  };

  return (
    <div className="seals-claim">
      <SealIcon />
      <div>
        {s.kind === "won" ? (
          <>
            <strong>{s.amount !== undefined ? `You won ${seals(s.amount)}` : "Seals claimed"}</strong>
            <p className="fine">Only you can see this number. It was drawn on chain, encrypted.</p>
            <Link className="fine" to={`/player/${account.address}#seals`}>
              See all your seals on your profile
            </Link>
          </>
        ) : s.kind === "claimed" ? (
          <>
            <strong>Seals claimed</strong>
            <p className="fine">Only you can see how many you hold.</p>
            <Link className="fine" to={`/player/${account.address}#seals`}>
              See your seals on your profile
            </Link>
          </>
        ) : (
          <>
            <strong>{m.outcome === Outcome.Escaped ? "A prize for your escape" : "A prize for the chase"}</strong>
            <p className="fine">
              Royal Seals: a confidential token. Nobody else can see how many you win
              {m.outcome === Outcome.Escaped ? " (20 to 51 for an escape)" : " (1 to 8 when caught)"}.
            </p>
            {s.kind === "error" && <p className="bad">{s.text}</p>}
            <button className="primary" onClick={claim} disabled={s.kind !== "ready" && s.kind !== "error"}>
              {s.kind === "busy" ? s.text : s.kind === "checking" ? "Checking…" : "Claim your seals"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Your seal balance on your own profile: encrypted on chain, opened in your browser on request. */
export function SealBalance({ account }: { account: Account }) {
  const [n, setN] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // arriving from "see your seals": bring the balance into view
  useEffect(() => {
    if (location.hash === "#seals") document.getElementById("seals")?.scrollIntoView({ block: "center" });
  }, []);
  if (!NET.seals) return null;
  const open = async () => {
    try {
      setBusy(true);
      setError(undefined);
      const handle: string = await sealsContract()!.confidentialBalanceOf(account.address);
      setN(await reveal(account, handle));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="seal-balance panel-in" id="seals">
      <SealIcon />
      <div>
        <strong>{n === undefined ? "Royal Seals" : seals(n)}</strong>
        <p className="fine">
          {n === undefined
            ? "Your balance is encrypted on chain. Only you can open it."
            : "Only you can see this. Others see an encrypted number."}
        </p>
        {error && <p className="bad">{error}</p>}
      </div>
      {n === undefined && (
        <button className="secondary" onClick={open} disabled={busy}>
          {busy ? "Opening…" : "Show my seals"}
        </button>
      )}
    </div>
  );
}

/** A wax seal with the hunt's crown. */
export function SealIcon({ size = 56 }: { size?: number }) {
  return (
    <svg className="seal-icon" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <path
        d="M32 4c4 0 5 4 9 5s7-2 10 1 0 7 2 10 6 4 6 9-4 5-5 9 2 7-1 10-7 0-10 2-5 6-11 6-7-4-11-6-7 1-10-2 1-7-1-10-6-4-6-9 4-6 6-9-1-7 2-10 6 0 10-1 5-5 9-5z"
        fill="#d8343c"
        stroke="#2a1a0c"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="33" r="15" fill="#b8222a" stroke="#7a1218" strokeWidth="2" />
      <path
        d="M22 38h20l2-12-7 5-5-8-5 8-7-5z"
        fill="#ffd23f"
        stroke="#2a1a0c"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
