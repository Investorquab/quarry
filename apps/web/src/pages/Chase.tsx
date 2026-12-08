import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { HEATH, label } from "@quarry/core";
import { Outcome, readHistory, readMatch, txUrl, type MatchHistory, type MatchState } from "@quarry/client";
import { Board } from "../components/Board";
import { readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";

const START = [...HEATH.houndStarts] as [number, number, number];
const STEP_MS = 650;

/** The replay of one finished chase: the published route draws itself over the hounds' moves. */
export function Chase() {
  const { id } = useParams();
  const [m, setM] = useState<MatchState>();
  const [h, setH] = useState<MatchHistory>();
  const [error, setError] = useState<string>();
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    if (!id || !/^\d+$/.test(id)) return setError("No such chase.");
    const matchId = BigInt(id);
    Promise.all([readMatch(readOnlyQuarry, matchId), readHistory(readOnlyQuarry, matchId, START, NET.fromBlock)])
      .then(([mm, hh]) => {
        setM(mm);
        setH(hh);
      })
      .catch((e) => setError(String(e?.shortMessage ?? e?.message ?? e)));
  }, [id]);

  const route = h?.route ? [h.route.den, ...h.route.cells] : undefined;
  useEffect(() => {
    if (!route) return;
    setDrawn(0);
    const t = setInterval(() => setDrawn((d) => (d >= route.length - 1 ? d : d + 1)), STEP_MS);
    return () => clearInterval(t);
  }, [h?.route]);

  if (error) return <main className="page">{error}</main>;
  if (!m || !h) return <main className="page">Loading the chase from the chain…</main>;

  // hounds as they stood when the step being drawn was taken
  const stepRound = drawn === 0 ? 1 : (h.route?.stepRounds[drawn - 1] ?? 1);
  const hounds = h.rounds[stepRound - 1]?.houndsBefore ?? START;
  const done = route !== undefined && drawn >= route.length - 1;

  return (
    <main className="play">
      <section className="board-col">
        <div className="board-head">
          <h1>Chase #{m.id.toString()}</h1>
          <p className="sub">
            {m.outcome === Outcome.Escaped
              ? "The Quarry got away"
              : m.outcome === Outcome.Caught
                ? `Caught in round ${m.round}`
                : "Ended on a timeout"}
            {route ? ` · started at ${label(route[0])}` : ""}
          </p>
        </div>
        <div className="board">
          <Board map={HEATH} hounds={hounds} route={route} drawn={drawn} checked={done && h.route?.legal} />
        </div>
      </section>
      <aside>
        <h2>The proof</h2>
        {h.route ? (
          <p className={h.route.legal ? "ok" : "bad"}>
            {h.route.legal
              ? `All ${h.route.cells.length} secret steps were published with the KMS proof and checked on chain: each one a hold or one step to an open cell no hound stood on.`
              : "The published route has an illegal step."}{" "}
            {txUrl(NET, h.route.hash) && (
              <a href={txUrl(NET, h.route.hash)} target="_blank" rel="noreferrer">
                See the transaction
              </a>
            )}
          </p>
        ) : (
          <p className="fine">The route has not been published yet. It is published as soon as the chase ends.</p>
        )}
        <p>
          <Link to="/play">Play a chase</Link>
        </p>
      </aside>
    </main>
  );
}
