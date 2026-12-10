import { useEffect, useMemo, useState } from "react";
import { HEATH } from "@quarry/core";
import { Outcome, type MatchHistory, type MatchState } from "@quarry/client";
import { NET } from "../lib/env";
import { cardPng, saveCard, shareUrl, type CardInput } from "../lib/card";

/** Share a finished chase: the result card (previewed here, saved or shared), and a post on X. */
export function ShareResult({ m, history }: { m: MatchState; history: MatchHistory }) {
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [png, setPng] = useState<{ blob: Blob; url: string }>();
  const escaped = m.outcome === Outcome.Escaped;
  const card = useMemo<CardInput | undefined>(
    () =>
      history.route
        ? {
            map: HEATH,
            id: m.id.toString(),
            escaped,
            caught: m.outcome === Outcome.Caught,
            rounds: escaped ? m.round : Math.max(0, m.round - 1),
            total: HEATH.rounds,
            route: [history.route.den, ...history.route.cells],
            hounds: m.houndCells,
            checked: history.route.legal,
            chain: NET.name === "sepolia" ? "Sepolia" : "a local test chain",
          }
        : undefined,
    [history.route, m.id, m.round, m.outcome, m.houndCells, escaped],
  );
  // draw the card once, so it shows here and saves at once (a phone's share sheet must open on the tap)
  useEffect(() => {
    if (!card) return;
    let url: string | undefined;
    let stop = false;
    cardPng(card).then(
      (blob) => {
        if (stop) return;
        url = URL.createObjectURL(blob);
        setPng({ blob, url });
      },
      (e) => setError(String(e?.message ?? e)),
    );
    return () => {
      stop = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card]);
  if (!card) return null;
  const replay = `${location.origin}/chase/${m.id}`;
  const save = async () => {
    setError(undefined);
    try {
      const r = await saveCard(card, png?.blob);
      setDone(r === "shared" ? "Shared." : r === "downloaded" ? "Saved to your downloads." : undefined);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  };
  return (
    <div className="share-result">
      {png && (
        <button className="card-preview" onClick={() => void save()} aria-label="Save the result card">
          <img
            src={png.url}
            alt={escaped ? "Result card: I escaped the hounds" : `Result card: I survived ${card.rounds} rounds`}
          />
        </button>
      )}
      <div className="share-actions">
        <button className="primary" onClick={() => void save()} disabled={!png}>
          Save the card
        </button>
        <a className="secondary" href={shareUrl(card, replay)} target="_blank" rel="noreferrer">
          Post on X
        </a>
      </div>
      {done && <p className="fine">{done}</p>}
      {error && <p className="bad">{error}</p>}
    </div>
  );
}
