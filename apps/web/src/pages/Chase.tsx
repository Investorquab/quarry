import { useEffect, useMemo, useState } from "react";
import { fetchArchived } from "../lib/api";
import { Link, useParams } from "react-router-dom";
import { HEATH, label } from "@quarry/core";
import {
  NO_SNIFF,
  Outcome,
  disagreements,
  readHistory,
  readMatch,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";
import { IsoBoard } from "../components/IsoBoard";
import { BackLink } from "../components/BackLink";
import { Loading } from "../components/Slow";
import { FindQuarry } from "../components/FindQuarry";
import { HoundCheck } from "../components/HoundCheck";
import { TxLink } from "../components/TxLink";
import { ShareResult } from "../components/ShareResult";
import { readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";
import { houndName } from "../components/Hound";

const START = [...HEATH.houndStarts] as [number, number, number];
const STEP_MS = 700;

function outcomeLine(m: MatchState): string {
  if (m.outcome === Outcome.Escaped) return "The Quarry got away";
  if (m.outcome === Outcome.Caught) return `Caught in round ${m.round}`;
  if (m.outcome === Outcome.None) return "Still being played";
  if (m.outcome === Outcome.QuarryTimedOut) return "The Quarry ran out of time";
  return "The hounds ran out of time";
}

/** Load one chase's state and public history, and reload it while it is still being played. */
function useChaseData(id: string | undefined) {
  const [m, setM] = useState<MatchState>();
  const [h, setH] = useState<MatchHistory>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!id || !/^\d+$/.test(id)) return setError("There is no chase with that number.");
    const matchId = BigInt(id);
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let mismatches = 0;
    const load = async () => {
      try {
        const count = await readOnlyQuarry.matchCount();
        if (matchId < 1n || matchId > count) return setError(`There is no chase #${id} yet.`);
        let archivedUsed = false;
        const [mm, hh, steps] = await Promise.all([
          readMatch(readOnlyQuarry, matchId),
          fetchArchived(matchId).then((a) => {
            archivedUsed = !!a?.logs.length;
            return readHistory(readOnlyQuarry, matchId, START, NET.fromBlock, a ?? undefined);
          }),
          readOnlyQuarry.getStepRounds(matchId).then((x: bigint[]) => x.map(Number)),
        ]);
        if (stop) return;
        // events from our server's archive must agree with the contract's own state, or nothing is shown
        const off = archivedUsed ? disagreements(hh, mm, steps) : [];
        if (off.length) {
          if (++mismatches >= 3)
            return setError(
              `Our server's copy of this chase disagrees with the contract (${off.join(", ")}), so it isn't shown.`,
            );
          timer = setTimeout(load, 4000);
          return;
        }
        mismatches = 0;
        setM(mm);
        setH(hh);
        if (!hh.route) timer = setTimeout(load, 6000);
      } catch (e) {
        if (!stop) setError(String((e as { shortMessage?: string; message?: string })?.shortMessage ?? e));
      }
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);
  return { m, h, error };
}

/**
 * The replay of one chase: the published route draws itself over the hounds' moves, and each step is
 * marked as the contract's check of it is passed. Every round links its transactions.
 */
export function Chase() {
  const { id } = useParams();
  const { m, h, error } = useChaseData(id);
  const [drawn, setDrawn] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [copied, setCopied] = useState(false);

  const route = useMemo(() => (h?.route ? [h.route.den, ...h.route.cells] : undefined), [h?.route]);
  const last = route ? route.length - 1 : 0;

  useEffect(() => {
    if (!route || !playing) return;
    const t = setInterval(() => setDrawn((d) => (d >= last ? d : d + 1)), STEP_MS);
    return () => clearInterval(t);
  }, [route, playing, last]);
  useEffect(() => {
    if (route && drawn >= last) setPlaying(false);
  }, [route, drawn, last]);

  if (error)
    return (
      <main className="page not-found">
        <BackLink to="/chases">Chases</BackLink>
        <h1>{error}</h1>
        <div className="btn-row">
          <Link className="primary big new-chase" to="/play">
            Start a new chase
          </Link>
          <Link className="secondary" to="/chases">
            See all chases
          </Link>
        </div>
      </main>
    );
  if (!m || !h)
    return <Loading text="Reading the chase from the chain…" back={<BackLink to="/chases">Chases</BackLink>} />;

  const stepRounds = h.route?.stepRounds ?? [];
  // the round of the step being drawn; the hounds stand where they did when it was taken
  const nowRound = drawn === 0 ? 0 : (stepRounds[drawn - 1] ?? 1);
  const hounds = h.rounds[Math.max(nowRound, 1) - 1]?.houndsBefore ?? START;
  const legal = h.route?.legal;

  const share = async () => {
    await navigator.clipboard?.writeText(location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <main className="play">
      <section className="board-col">
        <div className="board-head">
          <BackLink to="/chases">Chases</BackLink>
          <h1>Chase #{m.id.toString()}</h1>
          <p className="sub">
            {outcomeLine(m)} ·{" "}
            {((n) => `${n} ${n === 1 ? "round" : "rounds"}`)(h.rounds.filter((r) => r.caught !== undefined).length)}
            {route ? ` · started at ${label(route[0])}` : ""}
          </p>
        </div>
        <div className="board">
          <IsoBoard
            map={HEATH}
            hounds={route ? hounds : m.houndCells}
            route={route}
            drawn={drawn}
            checked={legal ? drawn : undefined}
            covers={h.rounds.flatMap((r) => (r.cover !== undefined && r.round <= nowRound ? [r.cover] : []))}
          />
        </div>
        {route && (
          <div className="replay-bar">
            <button
              onClick={() => {
                if (drawn >= last) setDrawn(0);
                setPlaying((p) => !p || drawn >= last);
              }}
            >
              {playing ? "Pause" : drawn >= last ? "Replay" : "Play"}
            </button>
            <button onClick={() => (setPlaying(false), setDrawn((d) => Math.max(0, d - 1)))} aria-label="Step back">
              ‹
            </button>
            <input
              type="range"
              min={0}
              max={last}
              value={drawn}
              aria-label="Step"
              onChange={(e) => (setPlaying(false), setDrawn(Number(e.target.value)))}
            />
            <button onClick={() => (setPlaying(false), setDrawn((d) => Math.min(last, d + 1)))} aria-label="Step on">
              ›
            </button>
            <span className="fine">
              step {drawn} of {last}
            </span>
          </div>
        )}
      </section>
      <aside className="panel">
        <h2>The proof</h2>
        {h.route ? (
          <p className={legal ? "ok" : "bad"}>
            {legal
              ? `When the chase ended, its ${h.route.cells.length} secret steps were published with Zama's decryption proof, and the contract replayed every one: each is a hold or one step to an open cell no hound stood on.`
              : "The published route has an illegal step."}{" "}
            <TxLink hash={h.route.hash}>See the check</TxLink>
          </p>
        ) : (
          <p className="fine">
            {m.outcome === Outcome.None
              ? "The route stays sealed while the chase is on. It is published, with a proof, the moment it ends."
              : "The route is being published now. This page updates by itself."}
          </p>
        )}
        {h.route && (
          <>
            <h2>The hounds</h2>
            <HoundCheck m={m} history={h} />
          </>
        )}
        <h2>Round by round</h2>
        <div className="record">
          {h.rounds.map((r) => {
            const tx = (k: "move" | "hounds" | "settle") => r.txs.find((t) => t.kind === k)?.hash;
            const steps = stepRounds.flatMap((s, k) => (s === r.round ? [k + 1] : []));
            const passed = steps.length > 0 && steps.every((k) => k <= drawn);
            // every turn is two sealed steps; the second only moves on a dash (known once the route is out)
            const dash = !!route && steps.length === 2 && route[steps[1]] !== route[steps[0]];
            const shown = dash ? steps : steps.slice(0, 1);
            return (
              <div key={r.round} className={`round-rec ${nowRound === r.round ? "now" : ""}`}>
                <div className="rnum">
                  Round {r.round} {legal && passed && <span className="ok">✓ checked</span>}
                </div>
                {r.moved && (
                  <div className="row">
                    {dash ? "Dashed" : "Moved"} in secret
                    {shown.length > 0 && route && `: ${shown.map((k) => label(route[k])).join(" → ")}`}.{" "}
                    <TxLink hash={tx("move")}>tx</TxLink>
                  </div>
                )}
                {r.houndsAfter && (
                  <div className="row">
                    Hounds to {r.houndsAfter.map(label).join(", ")}
                    {r.sniffer !== undefined && r.sniffer !== NO_SNIFF ? `; ${houndName(r.sniffer)} sniffed` : ""}.{" "}
                    <TxLink hash={tx("hounds")}>tx</TxLink>
                  </div>
                )}
                {r.caught !== undefined && (
                  <div className="row">
                    {r.caught ? <strong className="bad">Caught.</strong> : "Not caught."}
                    {r.cover !== undefined && <> Broke cover at {label(r.cover)}.</>} Answer decrypted with a proof the
                    contract verified. <TxLink hash={tx("settle")}>tx</TxLink>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {m.outcome !== Outcome.None && <ShareResult m={m} history={h} />}
        <div className="end-actions">
          <Link to="/play" className="primary">
            Play a chase
          </Link>
          <button className="secondary" onClick={share}>
            {copied ? "Link copied" : "Copy the replay link"}
          </button>
        </div>
        {m.outcome === Outcome.None && (
          <>
            <h2>Try it yourself</h2>
            <p className="fine">
              This chase is still on. Ask the relayer where the Quarry is, from a key that isn&apos;t the player&apos;s.
            </p>
            <FindQuarry matchId={m.id} />
          </>
        )}
      </aside>
    </main>
  );
}
