import { useState } from "react";
import { Phase, readMatch, tryToFind, type FindAttempt, type MatchState } from "@quarry/client";
import { getFhe, readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";

/** The newest chase still being played, else the newest chase. */
async function newestLive(look = 20): Promise<MatchState | undefined> {
  const count: bigint = await readOnlyQuarry.matchCount();
  let newest: MatchState | undefined;
  for (let id = count; id >= 1n && id > count - BigInt(look); id--) {
    const m = await readMatch(readOnlyQuarry, id);
    newest ??= m;
    if (m.phase !== Phase.Ended) return m;
  }
  return newest;
}

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

/**
 * A live attempt to read where the Quarry is, from a key that is not the player's. The request is real:
 * a fresh key signs it and the relayer checks it against the contract's access list, which refuses.
 */
export function FindQuarry({ matchId }: { matchId?: bigint }) {
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<{ id: bigint; live: boolean }>();
  const [out, setOut] = useState<FindAttempt>();
  const [error, setError] = useState<string>();
  const relayer = NET.name === "localhost" ? "the local test relayer" : "Zama's relayer";

  async function run() {
    setBusy(true);
    setOut(undefined);
    setError(undefined);
    try {
      const m = matchId ? await readMatch(readOnlyQuarry, matchId) : await newestLive();
      if (!m) throw new Error("No chase has been played yet. Start one, then try to find yourself.");
      setTarget({ id: m.id, live: m.phase !== Phase.Ended });
      setOut(await tryToFind(await getFhe(), NET.quarry, m.pos));
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="find">
      <button className="primary" onClick={run} disabled={busy}>
        {busy ? "Asking the relayer…" : "Try to find the Quarry"}
      </button>
      {error && <p className="bad">{error}</p>}
      {target && out && (
        <ol className="find-steps">
          <li>
            Made a brand-new key, <code>{short(out.stranger)}</code>.
          </li>
          <li>
            It signed a real request to read the Quarry&apos;s cell in chase #{target.id.toString()}
            {target.live
              ? " (still being played)"
              : ". No chase is being played right now, so this one has ended and its route is already public; the access list still refuses a key it never named"}
            : handle <code>{short(out.handle)}</code>.
          </li>
          <li>
            Sent it to {relayer}, which checks the contract&apos;s access list.{" "}
            {out.refused ? (
              <strong className="ok">
                Refused, in {out.ms < 1000 ? `${out.ms} ms` : `${(out.ms / 1000).toFixed(1)} s`}.
              </strong>
            ) : out.value !== undefined ? (
              <strong className="bad">It answered. That is a bug: please report it.</strong>
            ) : (
              <strong className="bad">The relayer could not be reached, so nothing was learned. Try again.</strong>
            )}
          </li>
        </ol>
      )}
      {out && <pre className="find-msg">{out.message}</pre>}
    </div>
  );
}
