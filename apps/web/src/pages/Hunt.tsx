import { ZeroAddress } from "ethers";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { HEATH, HOUNDS, distances, isLegalHoundMove, label, openCells, planHoundTurn } from "@quarry/core";
import { NO_SNIFF, Outcome, Phase, readMatch, type MatchState } from "@quarry/client";
import { TableBoard } from "../components/TableBoard";
import { BackLink } from "../components/BackLink";
import { Loading } from "../components/Slow";
import { useAccount, type Account } from "../lib/account";
import { WagerPanel } from "../components/Wager";
import { readOnlyQuarry } from "../lib/chain";
import { myHunts, useHunt } from "../game/useHunt";
import type { CoachLine } from "../game/coach";
import { HoundBadge, houndName } from "../components/Hound";

const OPEN = openCells(HEATH);
const DIST = distances(HEATH);

/** /hunt: your challenge link and the chases where you play the hounds. /hunt/:id: play one. */
export function Hunt() {
  const account = useAccount();
  const { id } = useParams();
  if (id && /^\d+$/.test(id)) return <HuntGame key={`${account.address}-${id}`} account={account} id={BigInt(id)} />;
  return <HuntHome key={account.address} account={account} />;
}

function HuntHome({ account }: { account: Account }) {
  const link = `${location.origin}/play?hunter=${account.address}`;
  const [copied, setCopied] = useState(false);
  const [hunts, setHunts] = useState<MatchState[]>();
  const navigate = useNavigate();
  /** The chases already there when the page opened: a new one is a friend who just accepted. */
  const seen = useRef<Set<string>>();

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const ids = await myHunts(account.address);
        const ms = await Promise.all(ids.slice(0, 20).map((i) => readMatch(readOnlyQuarry, i)));
        if (stop) return;
        if (!seen.current) seen.current = new Set(ids.map(String));
        else {
          const fresh = ms.find((m) => !seen.current!.has(m.id.toString()) && m.phase !== Phase.Ended);
          ids.forEach((i) => seen.current!.add(i.toString()));
          // the friend just accepted: go straight to the chase
          if (fresh) return navigate(`/hunt/${fresh.id}`);
        }
        setHunts(ms);
      } catch {
        if (!stop) setHunts((h) => h ?? []);
      }
    };
    void load();
    const t = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [account.address, navigate]);

  const copy = async () => {
    await navigator.clipboard?.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <main className="page">
      <h1>Challenge a friend</h1>
      <p className="lede">
        This time you play the hounds and your friend hides. You can&apos;t see them either: you hunt with the sniffs,
        which only you can read.
      </p>
      <ol className="rules big">
        <li>Send your friend this link.</li>
        <li>Keep this page open. When they accept, their chase opens here by itself.</li>
        <li>Each round, move your three hounds and pick one to sniff. Land on them to win.</li>
      </ol>
      <div className="share">
        <input readOnly value={link} aria-label="Your challenge link" onFocus={(e) => e.target.select()} />
        <button className="primary" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="fine">
        The link carries your {account.kind === "guest" ? "guest key's" : "wallet's"} address, so open the chase in this
        same browser{account.kind === "wallet" ? " with this wallet" : ""}.
      </p>
      <h2>Your hunts</h2>
      {!hunts ? (
        <p className="fine">Looking for chases…</p>
      ) : hunts.length === 0 ? (
        <p className="fine">Waiting for your friend. Their chase opens here by itself when they accept.</p>
      ) : (
        <ul className="hunts">
          {hunts.map((m) => (
            <li key={m.id.toString()}>
              <Link to={`/hunt/${m.id}`}>Chase #{m.id.toString()}</Link> · {huntStatus(m)}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function huntStatus(m: MatchState): string {
  if (m.phase === Phase.HoundTurn) return `round ${m.round}: your turn`;
  if (m.phase !== Phase.Ended) return `round ${m.round}: waiting for them`;
  if (m.outcome === Outcome.Caught) return `you caught them in round ${m.round}`;
  if (m.outcome === Outcome.Escaped) return "they got away";
  return m.outcome === Outcome.HoundsTimedOut ? "you ran out of time" : "they ran out of time";
}

function hunterCoach(m: MatchState): CoachLine {
  switch (m.phase) {
    case Phase.QuarryTurn:
      return {
        tone: "wait",
        title: "Your friend is hiding…",
        body: "They're making their move in secret. Nobody can see it, not even you.",
      };
    case Phase.HoundTurn:
      return {
        tone: "act",
        title: "Your turn: move the hounds.",
        body: "Click a hound's card, then a highlighted square (up to two steps). Choose who sniffs: only you learn whether your friend is within two squares of that hound. Then send them.",
      };
    case Phase.Settling:
      return {
        tone: "wait",
        title: "Did you land on them?",
        body: "Only that yes-or-no answer is decrypted, with a proof the contract checks.",
      };
  }
  if (m.outcome === Outcome.Caught)
    return { tone: "good", title: `You caught them in round ${m.round}!`, body: "Their whole route is now public." };
  if (m.outcome === Outcome.Escaped)
    return { tone: "bad", title: "They got away.", body: "Eight rounds and you never landed on them." };
  return {
    tone: "bad",
    title: "The chase timed out.",
    body: m.outcome === Outcome.HoundsTimedOut ? "The hounds didn't move in time." : "Your friend didn't move in time.",
  };
}

function HuntGame({ account, id }: { account: Account; id: bigint }) {
  const { view, send, dismiss } = useHunt(account, id);
  const { m, history, trail, sniffs } = view;
  const [plan, setPlan] = useState<[number, number, number]>();
  const [sel, setSel] = useState(0);
  const [sniffer, setSniffer] = useState<number>(0);

  const mine = m && m.hounds.toLowerCase() === account.address.toLowerCase();
  const busy = view.status.kind === "busy";
  const myTurn = !!mine && m?.phase === Phase.HoundTurn && !busy;
  // start each turn's plan from where the hounds stand
  const turnKey = `${m?.round}-${m?.phase}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPlan(m ? [...m.houndCells] : undefined), [turnKey]);

  const targets = useMemo(
    () => (myTurn && m ? OPEN.filter((c) => c !== plan?.[sel] && isLegalHoundMove(HEATH, m.houndCells[sel], c)) : []),
    [myTurn, m, plan, sel],
  );

  if (view.error && !m)
    return (
      <main className="page not-found">
        <BackLink to="/hunt">Challenges</BackLink>
        <h1>{view.error}</h1>
        <div className="btn-row">
          <Link className="primary big" to="/hunt">
            Back to your challenges
          </Link>
        </div>
      </main>
    );
  if (!m || !plan)
    return <Loading text="Reading the chase from the chain…" back={<BackLink to="/hunt">Challenges</BackLink>} />;
  if (m.quarry === ZeroAddress)
    return (
      <main className="page not-found">
        <BackLink to="/hunt">Challenges</BackLink>
        <h1>There is no chase #{m.id.toString()} yet.</h1>
        <div className="btn-row">
          <Link className="primary big" to="/hunt">
            Back to your challenges
          </Link>
        </div>
      </main>
    );
  if (!mine)
    return (
      <main className="page">
        <BackLink to="/hunt">Challenges</BackLink>
        <h1>Chase #{m.id.toString()}</h1>
        <p>
          You aren&apos;t the hounds in this chase. <Link to={`/chase/${m.id}`}>Watch the replay</Link> instead.
        </p>
      </main>
    );

  const line = hunterCoach(m);
  const suggest = () => {
    if (!trail) return;
    const t = planHoundTurn(HEATH, DIST, m.houndCells, trail);
    setPlan([...t.cells] as [number, number, number]);
    setSniffer(t.sniffer < 0 ? NO_SNIFF : t.sniffer); // the planner says -1 for no sniff
  };
  const covers = history?.rounds.flatMap((r) => (r.cover !== undefined ? [r.cover] : [])) ?? [];
  const lastSniff = history?.rounds.filter((r) => r.houndsAfter).at(-1);

  return (
    <main className="play">
      <section className="board-col">
        <div className="board-head">
          <BackLink to="/hunt">Challenges</BackLink>
          <h1>{m.phase === Phase.Ended ? "Hunt over" : `Round ${m.round} of ${HEATH.rounds}`}</h1>
        </div>
        <div className={`coach ${line.tone}`} role="status" aria-live="polite">
          <strong>{line.title}</strong>
          <span>{line.body}</span>
        </div>
        <div className="board">
          <TableBoard
            map={HEATH}
            hounds={plan}
            possible={m.phase === Phase.Ended ? undefined : trail?.possible}
            sniff={
              myTurn && sniffer !== NO_SNIFF
                ? { hound: sniffer, cell: plan[sniffer] }
                : lastSniff?.sniffer !== undefined && lastSniff.sniffer !== NO_SNIFF && lastSniff.houndsAfter
                  ? {
                      hound: lastSniff.sniffer,
                      cell: lastSniff.houndsAfter[lastSniff.sniffer],
                      near: sniffs.get(lastSniff.round),
                    }
                  : undefined
            }
            covers={covers}
            targets={targets}
            onCell={(c) => setPlan((p) => p && (p.map((x, i) => (i === sel ? c : x)) as [number, number, number]))}
          />
          <div className="legend">
            <span>
              <i className="lg-scent" /> where your friend could be, from what you know
            </span>
          </div>
        </div>
      </section>
      <aside className="panel">
        <h2>Your hounds</h2>
        <div className="hounds">
          {HOUNDS.map((h, i) => (
            <button
              key={h.name}
              className={`hound-card pick ${sel === i && myTurn ? "on" : ""}`}
              onClick={() => setSel(i)}
              disabled={!myTurn}
            >
              <HoundBadge i={i} size={30} />
              <span>
                <strong>{houndName(i, true)}</strong>{" "}
                {plan[i] === m.houndCells[i] ? `stays at ${label(plan[i])}` : `to ${label(plan[i])}`}
              </span>
            </button>
          ))}
        </div>
        {m.phase !== Phase.Ended && (
          <>
            <h2>Who sniffs?</h2>
            <div className="sniff-pick">
              {HOUNDS.map((h, i) => (
                <label key={h.name}>
                  <input
                    type="radio"
                    name="sniffer"
                    checked={sniffer === i}
                    disabled={!myTurn}
                    onChange={() => setSniffer(i)}
                  />{" "}
                  {houndName(i, true)}
                </label>
              ))}
              <label>
                <input
                  type="radio"
                  name="sniffer"
                  checked={sniffer === NO_SNIFF}
                  disabled={!myTurn}
                  onChange={() => setSniffer(NO_SNIFF)}
                />{" "}
                Nobody
              </label>
            </div>
            <div className="end-actions">
              <button className="primary" disabled={!myTurn} onClick={() => void send(plan, sniffer)}>
                Send the hounds
              </button>
              <button onClick={suggest} disabled={!myTurn}>
                Suggest a move
              </button>
              <button onClick={() => setPlan([...m.houndCells])} disabled={!myTurn}>
                Reset
              </button>
            </div>
          </>
        )}
        {mine && <WagerPanel m={m} account={account} />}
        <h2>What your sniffs told you</h2>
        {sniffs.size === 0 ? (
          <p className="fine">Nothing yet. Only you can read these: they are encrypted to your key.</p>
        ) : (
          <ul className="sniffs">
            {[...sniffs.entries()].map(([round, near]) => {
              const r = history?.rounds[round - 1];
              const who = r?.sniffer !== undefined && r.sniffer !== NO_SNIFF ? houndName(r.sniffer, true) : "A hound";
              return (
                <li key={round}>
                  Round {round}: {who} {near ? <strong className="bad">smelled them</strong> : "smelled nothing"}{" "}
                  (within two squares of{" "}
                  {r?.houndsAfter && r.sniffer !== undefined ? label(r.houndsAfter[r.sniffer]) : "?"})
                </li>
              );
            })}
          </ul>
        )}
        {m.phase === Phase.Ended && (
          <p>
            <Link to={`/chase/${m.id}`}>Replay the chase</Link> · <Link to="/hunt">Challenge again</Link>
          </p>
        )}
      </aside>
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
