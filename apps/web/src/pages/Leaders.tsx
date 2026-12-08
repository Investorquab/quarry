import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { HEATH } from "@quarry/core";
import { fetchLeaders, type Leaders as Board } from "../lib/api";
import { useAccount } from "../lib/account";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function Leaders() {
  const me = useAccount().address.toLowerCase();
  const [b, setB] = useState<Board | null>();
  useEffect(() => {
    const load = () => fetchLeaders().then(setB);
    void load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  const who = (a: string) => (
    <>
      <code>{short(a)}</code> {a === me && <span className="you-tag">you</span>}
    </>
  );

  return (
    <main className="page">
      <h1>Leaderboard</h1>
      <p className="sub">From every finished chase on the contract. Updated live.</p>
      {b === undefined && <p className="fine">Loading…</p>}
      {b === null && <p className="fine">The leaderboard is unavailable right now.</p>}
      {b && (
        <>
          <h2>Best hiders</h2>
          <p className="fine">Chases against the house hounds. Friend chases rank the hunter only.</p>
          {b.hiders.length === 0 ? (
            <p className="fine">
              Nobody yet. <Link to="/play">Be the first</Link>.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="chases">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Player</th>
                    <th>Escapes</th>
                    <th>Best run</th>
                    <th>Chases</th>
                  </tr>
                </thead>
                <tbody>
                  {b.hiders.map((h, i) => (
                    <tr key={h.address} className={h.address === me ? "me" : ""}>
                      <td>{i + 1}</td>
                      <td>{who(h.address)}</td>
                      <td>{h.escapes}</td>
                      <td>
                        {h.best} of {HEATH.rounds} rounds
                      </td>
                      <td>{h.played}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h2>Best hunters</h2>
          <p className="fine">
            Players who hunted a friend. The house bots don&apos;t count, and nor does hunting yourself.
          </p>
          {b.hunters.length === 0 ? (
            <p className="fine">
              Nobody yet. <Link to="/hunt">Challenge a friend</Link>.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="chases">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Player</th>
                    <th>Catches</th>
                    <th>Fastest catch</th>
                    <th>Hunts</th>
                  </tr>
                </thead>
                <tbody>
                  {b.hunters.map((h, i) => (
                    <tr key={h.address} className={h.address === me ? "me" : ""}>
                      <td>{i + 1}</td>
                      <td>{who(h.address)}</td>
                      <td>{h.catches}</td>
                      <td>{h.fastest ? `round ${h.fastest}` : "–"}</td>
                      <td>{h.hunts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </main>
  );
}
