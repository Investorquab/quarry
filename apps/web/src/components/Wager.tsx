import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ZeroHash } from "ethers";
import {
  Decryptor,
  Outcome,
  Phase,
  encryptStake,
  readWager,
  wagerContract,
  type MatchState,
  type WagerState,
} from "@quarry/client";
import type { Account } from "../lib/account";
import { confirm, getFhe, houseAddress, provider, send } from "../lib/chain";
import { NET } from "../lib/env";
import { friendly } from "../lib/errors";
import { ensureGas } from "../lib/gas";
import { sealsContract } from "./Seals";

/** How long the wager contract may move a player's seals: long enough for any chase. */
const OPERATOR_DAYS = 30;

const decryptors = new Map<string, Decryptor>();
async function readOwn(account: Account, handle: string): Promise<bigint> {
  if (handle === ZeroHash) return 0n;
  let d = decryptors.get(account.address);
  if (!d) decryptors.set(account.address, (d = new Decryptor(await getFhe(), NET.wager!, account.signer)));
  return BigInt((await d.decryptOne(handle)) ?? 0n);
}

const seals = (n: bigint | number) => `${n} Royal ${BigInt(n) === 1n ? "Seal" : "Seals"}`;

/** Who takes the wager, by the same rule as ChaseWager.quarryWins. */
function quarryWins(m: MatchState): boolean {
  return m.outcome === Outcome.HoundsTimedOut || (m.outcome === Outcome.Escaped && m.routeLegal);
}

/**
 * A secret Royal Seals stake on a chase between two friends. Each side stakes a number only they can
 * read; the smaller stake is what's at risk, worked out by the contract under encryption.
 */
export function WagerPanel({ m, account }: { m: MatchState; account: Account }) {
  const [house, setHouse] = useState<string>();
  useEffect(() => {
    houseAddress().then(setHouse, () => undefined);
  }, []);
  const me = account.address.toLowerCase();
  const side = me === m.quarry.toLowerCase() ? "quarry" : me === m.hounds.toLowerCase() ? "hounds" : undefined;
  const friend = !!house && m.hounds.toLowerCase() !== house.toLowerCase() && m.hounds !== m.quarry;
  const shown = !!NET.wager && !!NET.seals && friend && !!side;

  const [w, setW] = useState<WagerState>();
  const [mine, setMine] = useState<bigint>();
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const readMine = useRef(false);

  useEffect(() => {
    if (!shown) return;
    let stop = false;
    const c = wagerContract(NET.wager!, provider);
    const load = async () => {
      try {
        const next = await readWager(c, m.id);
        if (stop) return;
        setW(next);
        const myIn = side === "quarry" ? next.quarryIn : next.houndsIn;
        if (myIn && !readMine.current) {
          readMine.current = true;
          const handle = side === "quarry" ? next.quarryStake : next.houndsStake;
          readOwn(account, handle).then(
            (v) => !stop && setMine(v),
            () => (readMine.current = false),
          );
        }
      } catch {
        // try again on the next tick
      }
    };
    void load();
    const t = setInterval(load, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [shown, m.id, side, account, m.phase, m.routeChecked]);

  if (!shown || !w || !side) return null;

  const myIn = side === "quarry" ? w.quarryIn : w.houndsIn;
  const theirIn = side === "quarry" ? w.houndsIn : w.quarryIn;
  const open = m.round === 1 && (m.phase === Phase.QuarryTurn || m.phase === Phase.HoundTurn);
  const ended = m.phase === Phase.Ended;
  const anyone = w.quarryIn || w.houndsIn;
  if (!open && !anyone) return null;

  const run = async (what: string, f: () => Promise<void>) => {
    setError(undefined);
    setBusy(what);
    try {
      await ensureGas(account.address);
      await f();
      setW(await readWager(wagerContract(NET.wager!, provider), m.id));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(undefined);
    }
  };

  const stake = () =>
    run("Sealing your stake…", async () => {
      const n = BigInt(Math.max(1, Math.floor(Number(amount) || 0)));
      const token = sealsContract(account.signer)!;
      if (!(await token.isOperator(account.address, NET.wager))) {
        setBusy("Letting the wager contract hold your stake (one transaction)…");
        const until = Math.floor(Date.now() / 1000) + OPERATOR_DAYS * 86_400;
        await confirm(await send(token, "setOperator", NET.wager, until));
      }
      setBusy("Sealing your stake: only you will know the number…");
      const enc = await encryptStake(await getFhe(), NET.wager!, account.address, n);
      setBusy("Placing your stake…");
      const c = wagerContract(NET.wager!, account.signer);
      await confirm(await send(c, "stake", m.id, enc.handles[0], enc.proof));
      readMine.current = false;
    });

  const settle = () =>
    run("Paying out the wager…", async () => {
      await confirm(await send(wagerContract(NET.wager!, account.signer), "settle", m.id));
    });

  const iWon = (side === "quarry") === quarryWins(m);
  const friendWord = side === "quarry" ? "the hounds' player" : "the Quarry";

  return (
    <div className="panel wager">
      <h2>Secret wager</h2>
      {!myIn && open && (
        <>
          <p>
            Stake Royal Seals on this chase. Your friend can&apos;t see how many, and you can&apos;t see theirs. Only
            the smaller of the two stakes is at risk: the winner takes that much, and any extra goes back to whoever put
            it in.
          </p>
          <div className="wager-row">
            <label>
              Seals{" "}
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={!!busy}
              />
            </label>
            <button className="primary" onClick={() => void stake()} disabled={!!busy}>
              Stake in secret
            </button>
          </div>
          <p className="fine">
            Open until the end of round 1. Staking more than you hold stakes nothing.{" "}
            {theirIn
              ? `${friendWord[0].toUpperCase()}${friendWord.slice(1)} has staked.`
              : `${friendWord[0].toUpperCase()}${friendWord.slice(1)} hasn't staked yet.`}{" "}
            <Link to={`/player/${account.address}#seals`}>Your seals</Link>
          </p>
        </>
      )}
      {myIn && !w.settled && (
        <p>
          You staked {mine === undefined ? "…" : seals(mine)} (only you can see this).{" "}
          {theirIn
            ? `${friendWord[0].toUpperCase()}${friendWord.slice(1)} staked too: the amount is hidden from you.`
            : open
              ? `Waiting to see if ${friendWord} stakes.`
              : `${friendWord[0].toUpperCase()}${friendWord.slice(1)} didn't stake, so yours comes back.`}
        </p>
      )}
      {!myIn && !open && theirIn && !w.settled && (
        <p className="fine">Only {friendWord} staked, so nothing of yours is at risk; their stake goes back to them.</p>
      )}
      {ended && anyone && !w.settled && (
        <>
          {m.routeChecked ? (
            <button className="primary" onClick={() => void settle()} disabled={!!busy}>
              Pay out the wager
            </button>
          ) : (
            <p className="fine">The wager pays out once the route is checked, a few seconds after the end.</p>
          )}
        </>
      )}
      {w.settled && (
        <p className={w.quarryIn && w.houndsIn ? (iWon ? "ok" : "bad") : undefined}>
          {w.quarryIn && w.houndsIn
            ? iWon
              ? "You won the wager: the matched stake is yours, and any extra came back to each side."
              : "You lost the wager: the matched stake went to your friend, and any extra came back to you."
            : "Only one side staked, so the stake went back."}{" "}
          <Link to={`/player/${account.address}#seals`}>See your seals</Link>
        </p>
      )}
      {busy && (
        <p className="fine" role="status">
          <span className="spinner" /> {busy}
        </p>
      )}
      {error && <p className="bad">{error}</p>}
    </div>
  );
}
