import { useState } from "react";
import { HEATH } from "@quarry/core";
import { Outcome, type MatchHistory, type MatchState } from "@quarry/client";
import { NET } from "../lib/env";
import { downloadCard, shareUrl, type CardInput } from "../lib/card";

/** Share a finished chase: a post on X with the replay link, and the result card as an image. */
export function ShareResult({ m, history }: { m: MatchState; history: MatchHistory }) {
  const [error, setError] = useState<string>();
  if (!history.route) return null;
  const escaped = m.outcome === Outcome.Escaped;
  const card: CardInput = {
    map: HEATH,
    id: m.id.toString(),
    escaped,
    rounds: escaped ? m.round : Math.max(0, m.round - 1),
    total: HEATH.rounds,
    route: [history.route.den, ...history.route.cells],
    hounds: m.houndCells,
    checked: history.route.legal,
    chain: NET.name === "sepolia" ? "Sepolia" : "a local test chain",
  };
  const replay = `${location.origin}/chase/${m.id}`;
  return (
    <div className="share-result">
      <a className="primary" href={shareUrl(card, replay)} target="_blank" rel="noreferrer">
        Share on X
      </a>
      <button onClick={() => downloadCard(card).catch((e) => setError(String(e?.message ?? e)))}>
        Download the result card
      </button>
      {error && <p className="bad">{error}</p>}
    </div>
  );
}
