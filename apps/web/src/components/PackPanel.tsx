import { Link } from "react-router-dom";
import { displayName, ranked, type Pack, type PackRow } from "../lib/pack";

export const STANDING_TEXT: Record<PackRow["standing"], string> = {
  waiting: "ready",
  moving: "moving…",
  moved: "moved",
  caught: "caught",
  escaped: "escaped",
  out: "left",
};

/** The other players in a pack: who has moved, who is out, and at the end who won. */
export function PackPanel({ pack, rows, me }: { pack: Pack; rows: PackRow[]; me: string }) {
  const { order, winners, over } = ranked(rows);
  const mine = (r: PackRow) => r.player.address.toLowerCase() === me.toLowerCase();
  const won = winners.some(mine);
  return (
    <div className="pack-panel">
      <h2>
        Pack {pack.id} · {rows.filter((r) => r.standing === "moving" || r.standing === "moved").length} still hiding
      </h2>
      {over && (
        <p className={won ? "ok" : "fine"}>
          {won
            ? winners.length > 1
              ? "You share the win!"
              : "You won the pack!"
            : `${winners.map((w) => displayName(w.player)).join(" and ")} won the pack.`}
        </p>
      )}
      <ol className="pack-list compact">
        {(over ? order : rows).map((r) => (
          <li key={r.player.matchId} className={mine(r) ? "in me" : "in"}>
            <Link to={`/player/${r.player.address}`}>
              <strong>{displayName(r.player)}</strong>
            </Link>
            {mine(r) && <em> (you)</em>}
            <span className={`st st-${r.standing}`}>
              {r.standing === "caught" ? `caught in round ${r.round}` : STANDING_TEXT[r.standing]}
            </span>
          </li>
        ))}
      </ol>
      {over && (
        <Link className="secondary" to="/pack">
          New pack
        </Link>
      )}
    </div>
  );
}
