import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { DIRS, Dir, HEATH, HOUNDS, label, quarryStep, towards } from "@quarry/core";
import { NO_SNIFF, Outcome, Phase, txUrl, type MatchHistory } from "@quarry/client";
import { TxLink } from "../components/TxLink";
import { useAccount, type Account } from "../lib/account";
import { Board, HOUND_LETTERS } from "../components/Board";
import { useChase } from "../game/useChase";
import { NET } from "../lib/env";

const KEYS: Record<string, Dir> = {
  ArrowUp: Dir.N,
  w: Dir.N,
  ArrowDown: Dir.S,
  s: Dir.S,
  ArrowLeft: Dir.W,
  a: Dir.W,
  ArrowRight: Dir.E,
  d: Dir.E,
  " ": Dir.HOLD,
};

/** A link to the transaction on the block explorer; nothing on a local chain, which has none. */
function Rules({ onStart, busy, account }: { onStart: () => void; busy: boolean; account: Account }) {
  return (
    <section className="intro">
      <h1>You are the Quarry.</h1>
      <p className="lede">
        Three hounds hunt you across the heath for eight rounds. Your position and every move are encrypted: the
        contract checks each step is legal <em>without seeing it</em>, and nobody else can read where you are.
      </p>
      <ol className="rules">
        <li>Move one cell a turn, or hold. Twice a match you can dash two cells.</li>
        <li>The hounds move in the open and sniff: a sniff tells them only whether you are within two cells.</li>
        <li>After rounds 3 and 6 you break cover and everyone sees where you are. Survive round 8 to get away.</li>
      </ol>
      <button className="primary" onClick={onStart} disabled={busy}>
        Start a chase
      </button>
      <p className="fine">
        {account.kind === "guest"
          ? `No wallet needed: a guest key is made in this browser and topped up with free test gas on ${NET.name}. You can use your own wallet from the top right instead.`
          : `Playing with your wallet ${account.address.slice(0, 6)}…. If it is low on ${NET.name} gas, the faucet tops it up.`}
      </p>
    </section>
  );
}

function Record({ history, stepRounds }: { history: MatchHistory; stepRounds: number[] }) {
  const rows = [...history.rounds].reverse();
  return (
    <div className="record">
      {history.route && (
        <div className="row">
          <strong>Route published.</strong> {history.route.cells.length} steps from {label(history.route.den)}:{" "}
          {history.route.legal ? (
            <span className="ok">every step legal, checked on chain</span>
          ) : (
            <span className="bad">illegal step found</span>
          )}{" "}
          <TxLink hash={history.route.hash}>tx</TxLink>
        </div>
      )}
      {rows.map((r) => {
        const move = r.txs.find((t) => t.kind === "move");
        const hounds = r.txs.find((t) => t.kind === "hounds");
        const settle = r.txs.find((t) => t.kind === "settle");
        const steps = stepRounds.filter((s) => s === r.round).length;
        return (
          <div key={r.round} className="round-rec">
            <div className="rnum">Round {r.round}</div>
            {r.dashed !== undefined && (
              <div className="row">
                You {r.dashed ? "dashed" : "moved"} in secret{steps > 1 ? ` (${steps} steps)` : ""}.{" "}
                <TxLink hash={move?.hash}>tx</TxLink>
              </div>
            )}
            {r.houndsAfter && (
              <div className="row">
                Hounds to {r.houndsAfter.map(label).join(", ")}
                {r.sniffer !== undefined && r.sniffer !== NO_SNIFF
                  ? `; ${HOUNDS[r.sniffer].name} sniffed (answer sealed to the hounds)`
                  : ""}
                . <TxLink hash={hounds?.hash}>tx</TxLink>
              </div>
            )}
            {r.caught !== undefined && (
              <div className="row">
                {r.caught ? <strong className="bad">Caught.</strong> : "Not caught."}
                {r.cover !== undefined && <> Broke cover at {label(r.cover)}, now public.</>}{" "}
                <span className="ok">proof checked</span> <TxLink hash={settle?.hash}>tx</TxLink>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function outcomeText(o: Outcome, round: number): [string, string] {
  switch (o) {
    case Outcome.Escaped:
      return ["You got away.", "Eight rounds and the hounds never landed on you."];
    case Outcome.Caught:
      return [
        `Caught in round ${round}.`,
        "A hound landed on your cell. The contract proved it without revealing where you were before.",
      ];
    case Outcome.QuarryTimedOut:
      return ["Out of time.", "You did not move before the turn timer ran out."];
    case Outcome.HoundsTimedOut:
      return ["The hounds gave up.", "They did not move in time, so the chase ended."];
    default:
      return ["", ""];
  }
}

/** Remount the game when the player switches between the guest key and their wallet. */
export function Play() {
  const account = useAccount();
  return <Game key={account.address} account={account} />;
}

function Game({ account }: { account: Account }) {
  const { view, start, play, leave, dismiss } = useChase(account);
  const [dashing, setDashing] = useState(false);
  const [planned, setPlanned] = useState<number>();
  const { m, at, history, trail } = view;
  const busy = view.status.kind === "busy";
  const myTurn = m?.phase === Phase.QuarryTurn && at !== undefined && !busy;

  const targets = useMemo(() => {
    if (!myTurn || !m) return [];
    const from = planned ?? at!;
    return DIRS.filter((d) => d !== Dir.HOLD)
      .map((d) => quarryStep(HEATH, from, d, m.houndCells))
      .filter((c, i, all) => c !== from && all.indexOf(c) === i);
  }, [myTurn, m, at, planned]);

  const dirTo = (from: number, to: number) => DIRS.find((d) => towards(from, d) === to) ?? Dir.HOLD;

  const go = (dir: Dir) => {
    if (!myTurn || !m) return;
    if (dashing) {
      if (planned === undefined) {
        setPlanned(quarryStep(HEATH, at!, dir, m.houndCells));
        return;
      }
      const first = dirTo(at!, planned);
      setPlanned(undefined);
      setDashing(false);
      void play([first, dir]);
      return;
    }
    void play([dir]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = KEYS[e.key];
      if (d === undefined || (e.target as HTMLElement)?.tagName === "INPUT") return;
      e.preventDefault();
      go(d);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const lastRound = history?.rounds.filter((r) => r.houndsAfter).at(-1);
  const sniff =
    lastRound && lastRound.sniffer !== undefined && lastRound.sniffer !== NO_SNIFF && lastRound.houndsAfter
      ? { hound: lastRound.sniffer, cell: lastRound.houndsAfter[lastRound.sniffer] }
      : undefined;
  const covers = history?.rounds.flatMap((r) => (r.cover !== undefined ? [r.cover] : [])) ?? [];
  const ended = m?.phase === Phase.Ended;

  const narration = !m
    ? ""
    : m.phase === Phase.QuarryTurn
      ? dashing
        ? planned === undefined
          ? "Dash: pick your first step."
          : "Dash: now your second step."
        : "Your move. Hatched cells are everywhere the hounds think you could be."
      : m.phase === Phase.HoundTurn
        ? "The hounds are moving and choosing who sniffs…"
        : m.phase === Phase.Settling
          ? "Decrypting one bit with a proof: were you caught?"
          : "";

  return (
    <main className="play">
      {view.matchId === undefined || !m ? (
        view.matchId !== undefined ? (
          <section className="intro">
            <p className="lede">Loading your chase…</p>
          </section>
        ) : (
          <Rules onStart={start} busy={busy} account={account} />
        )
      ) : (
        <>
          <section className="board-col">
            <div className="board-head">
              <h1>{ended ? outcomeText(m.outcome, m.round)[0] : `Round ${m.round} of ${HEATH.rounds}`}</h1>
              <p className="sub">{ended ? outcomeText(m.outcome, m.round)[1] : narration}</p>
            </div>
            <div className="board">
              <Board
                map={HEATH}
                hounds={m.houndCells}
                route={view.route}
                possible={ended ? undefined : trail?.possible}
                sniff={ended ? undefined : sniff}
                covers={covers}
                targets={targets}
                planned={planned}
                checked={history?.route?.legal}
                onCell={(c) => go(dirTo(planned ?? at!, c))}
              />
              <div className="legend">
                <span>
                  <i className="lg-course" /> your route, only you can see it
                </span>
                <span>
                  <i className="lg-scent" /> where the hounds think you could be
                </span>
                <span>
                  <i className="lg-wall" /> cliffs
                </span>
              </div>
            </div>
          </section>
          <aside>
            <h2>Rounds · cover breaks after 3 and 6</h2>
            <div className="rounds">
              {Array.from({ length: HEATH.rounds }, (_, i) => i + 1).map((r) => (
                <div
                  key={r}
                  className={[
                    r < m.round || (ended && r <= m.round) ? "done" : "",
                    r === m.round && !ended ? "now" : "",
                    HEATH.coverRounds.includes(r) ? "cv" : "",
                  ].join(" ")}
                >
                  {r}
                </div>
              ))}
            </div>
            {!ended && (
              <>
                <h2>Your move</h2>
                <div className="pad">
                  <span />
                  <button onClick={() => go(Dir.N)} disabled={!myTurn} aria-label="North">
                    N
                  </button>
                  <span />
                  <button onClick={() => go(Dir.W)} disabled={!myTurn} aria-label="West">
                    W
                  </button>
                  <button onClick={() => go(Dir.HOLD)} disabled={!myTurn || dashing} className="hold">
                    Hold
                  </button>
                  <button onClick={() => go(Dir.E)} disabled={!myTurn} aria-label="East">
                    E
                  </button>
                  <span />
                  <button onClick={() => go(Dir.S)} disabled={!myTurn} aria-label="South">
                    S
                  </button>
                  <span />
                </div>
                <button
                  className={`dash ${dashing ? "on" : ""}`}
                  disabled={!myTurn || m.dashesLeft === 0}
                  onClick={() => {
                    setDashing(!dashing);
                    setPlanned(undefined);
                  }}
                >
                  {dashing ? "Cancel dash" : `Dash · ${m.dashesLeft} left`}
                </button>
                <p className="fine">
                  Arrow keys or WASD move, space holds. A blocked step keeps you in place, and nobody can tell.
                </p>
              </>
            )}
            {ended && (
              <div className="end-actions">
                {history?.route ? (
                  <p className={history.route.legal ? "ok" : "bad"}>
                    {history.route.legal
                      ? `Your whole route is public now, and the contract checked all ${history.route.cells.length} steps.`
                      : "The route check failed."}
                  </p>
                ) : (
                  <p className="fine">Publishing your route with its proof…</p>
                )}
                <button
                  className="primary"
                  onClick={() => {
                    leave();
                    void start();
                  }}
                >
                  Play again
                </button>{" "}
                <Link to={`/chase/${m.id}`}>Replay this chase</Link>
              </div>
            )}
            <h2>The hounds</h2>
            <div className="hounds">
              {HOUNDS.map((h, i) => (
                <div key={h.name} className="hound-card">
                  <span className="hl">{HOUND_LETTERS[i]}</span>
                  <div>
                    <strong>{h.name}</strong> at {label(m.houndCells[i])}
                    <div className="fine">{h.habit}</div>
                  </div>
                </div>
              ))}
            </div>
            <h2>Public record</h2>
            {history && <Record history={history} stepRounds={view.stepRounds} />}
          </aside>
        </>
      )}
      {view.status.kind !== "idle" && (
        <div className={`status ${view.status.kind}`} role="status">
          {view.status.kind === "busy" && <span className="spinner" />}
          <span>{view.status.text}</span>
          {view.status.kind === "error" && <button onClick={dismiss}>OK</button>}
        </div>
      )}
    </main>
  );
}
