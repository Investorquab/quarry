import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Outcome, readMatch } from "@quarry/client";
import { fetchChases, type ChaseSummary } from "../lib/api";
import { readOnlyQuarry } from "../lib/chain";
import { useAccount } from "../lib/account";

const RESULT: Record<number, string> = {
  [Outcome.None]: "Playing",
  [Outcome.Escaped]: "Got away",
  [Outcome.Caught]: "Caught",
  [Outcome.QuarryTimedOut]: "Quarry timed out",
  [Outcome.HoundsTimedOut]: "Hounds timed out",
};

/** Without the service, read the newest chases straight from the contract (no times, no route flag). */
async function fromChain(n = 20): Promise<ChaseSummary[]> {
  const count = Number(await readOnlyQuarry.matchCount());
  const ids = Array.from({ length: Math.min(n, count) }, (_, i) => BigInt(count - i));
  const ms = await Promise.all(ids.map((id) => readMatch(readOnlyQuarry, id)));
  return ms.map((m) => ({
    id: m.id.toString(),
    quarry: m.quarry.toLowerCase(),
    startedAt: 0,
    rounds: m.round,
    outcome: m.outcome,
    routeLegal: m.routeChecked ? m.routeLegal : undefined,
  }));
}

function ago(t: number): string {
  if (!t) return "";
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function Table({ rows, empty }: { rows: ChaseSummary[]; empty: React.ReactNode }) {
  if (rows.length === 0) return <p className="fine">{empty}</p>;
  return (
    <div className="table-wrap">
      <table className="chases">
        <thead>
          <tr>
            <th>Chase</th>
            <th>Result</th>
            <th>Rounds</th>
            <th>Route checked</th>
            <th>Started</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>
                <Link to={`/chase/${c.id}`}>#{c.id}</Link>
              </td>
              <td className={c.outcome === Outcome.Escaped ? "ok" : c.outcome === Outcome.Caught ? "bad" : ""}>
                {RESULT[c.outcome] ?? "?"}
              </td>
              <td>{c.rounds}</td>
              <td>
                {c.routeLegal === true ? (
                  <span className="ok">✓ every step</span>
                ) : c.routeLegal === false ? (
                  <span className="bad">illegal step</span>
                ) : c.outcome === Outcome.None ? (
                  <span className="fine">sealed while playing</span>
                ) : (
                  <span className="fine">publishing</span>
                )}
              </td>
              <td className="fine">{ago(c.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Chases() {
  const me = useAccount().address.toLowerCase();
  const [all, setAll] = useState<ChaseSummary[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let stop = false;
    const load = async () => {
      const list = (await fetchChases()) ?? (await fromChain().catch((e) => (setError(String(e?.message ?? e)), [])));
      if (!stop) setAll(list);
    };
    load();
    const t = setInterval(load, 15000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  return (
    <main className="page">
      <h1>Chases</h1>
      <p className="sub">Every chase on the contract. Open one to replay it and see each step checked.</p>
      {error && <p className="bad">{error}</p>}
      {!all ? (
        <p className="fine">Reading chases…</p>
      ) : (
        <>
          <h2>Yours</h2>
          <Table
            rows={all.filter((c) => c.quarry === me)}
            empty={
              <>
                None yet from this account. <Link to="/play">Start a chase</Link>.
              </>
            }
          />
          <h2>Everyone&apos;s</h2>
          <Table rows={all} empty="No chases have been played yet." />
        </>
      )}
    </main>
  );
}
