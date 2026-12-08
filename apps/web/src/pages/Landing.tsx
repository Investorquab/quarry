import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { HEATH } from "@quarry/core";
import { Outcome, readHistory, readMatch, type MatchHistory } from "@quarry/client";
import { Board } from "../components/Board";
import { FindQuarry } from "../components/FindQuarry";
import { TxLink } from "../components/TxLink";
import { fetchChases, fetchStats, type Stats } from "../lib/api";
import { readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";
import { HIDDEN, LINKS } from "../lib/facts";

const START = [...HEATH.houndStarts] as [number, number, number];
const STEP_MS = 600;
const HOLD_MS = 2500;

/** The newest finished chase whose route was published and checked: the landing page replays it. */
async function latestVerified(): Promise<MatchHistory | undefined> {
  const listed = await fetchChases();
  let ids = listed?.filter((c) => c.routeLegal).map((c) => BigInt(c.id));
  if (!ids) {
    const count = Number(await readOnlyQuarry.matchCount());
    ids = Array.from({ length: Math.min(10, count) }, (_, i) => BigInt(count - i));
  }
  for (const id of ids.slice(0, 10)) {
    const m = await readMatch(readOnlyQuarry, id);
    if (!m.routeChecked || !m.routeLegal) continue;
    return readHistory(readOnlyQuarry, id, START, NET.fromBlock);
  }
  return undefined;
}

/** A real chase from the chain, drawing itself on a loop, each step ticked as it is checked. */
function HeroReplay() {
  const [h, setH] = useState<MatchHistory | null>();
  const [drawn, setDrawn] = useState(0);
  const route = h?.route ? [h.route.den, ...h.route.cells] : undefined;
  const last = route ? route.length - 1 : 0;

  useEffect(() => {
    latestVerified().then(
      (x) => setH(x ?? null),
      () => setH(null),
    );
  }, []);
  useEffect(() => {
    if (!route) return;
    const t = setTimeout(() => setDrawn((d) => (d >= last ? 0 : d + 1)), drawn >= last ? HOLD_MS : STEP_MS);
    return () => clearTimeout(t);
  }, [route, drawn, last]);

  const round = drawn === 0 ? 1 : (h?.route?.stepRounds[drawn - 1] ?? 1);
  const hounds = h?.rounds[round - 1]?.houndsBefore ?? START;
  return (
    <figure className="hero-board">
      <Board map={HEATH} hounds={hounds} route={route} drawn={drawn} checked={route ? drawn : undefined} />
      <figcaption>
        {h ? (
          <>
            Chase #{h.id.toString()} on {NET.name},{" "}
            {h.ended?.outcome === Outcome.Escaped ? "the Quarry got away" : "caught"}: every step checked on chain.{" "}
            <Link to={`/chase/${h.id}`}>Replay it</Link> · <TxLink hash={h.route?.hash}>the check</TxLink>
          </>
        ) : h === null ? (
          "No finished chase yet: yours could be the first."
        ) : (
          "Loading a real chase from the chain…"
        )}
      </figcaption>
    </figure>
  );
}

function ProofStrip() {
  const [s, setS] = useState<Stats | null>();
  useEffect(() => {
    const load = () => fetchStats().then(setS);
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  const n = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toLocaleString());
  const items: [string, string][] = [
    [n(s?.chases), "chases played"],
    [n(s?.movesChecked), "moves checked in secret"],
    [n(s?.proofsVerified), "decryption proofs verified"],
    [n(s?.routesVerified), "routes replayed and checked"],
    [s?.medianRoundSeconds ? `${Math.round(s.medianRoundSeconds)} s` : "–", "median round, move to result"],
  ];
  return (
    <section className="proof-strip" aria-label="Live counts">
      {items.map(([v, k]) => (
        <div key={k}>
          <strong>{v}</strong>
          <span>{k}</span>
        </div>
      ))}
      <p className="fine">
        {s ? `Read live from the contract's events on ${NET.name}, up to block ${s.block.toLocaleString()}.` : ""}
        {s === null ? "The counts are unavailable right now." : ""}
      </p>
    </section>
  );
}

const STEPS: { title: string; text: string; board: Parameters<typeof Board>[0] }[] = [
  {
    title: "1. You move in secret",
    text: "Your move is encrypted in your browser. The contract checks it without seeing it: walls and hounds block you.",
    board: { map: HEATH, hounds: [27, 28, 36], route: [15, 14] },
  },
  {
    title: "2. The hounds move and sniff",
    text: "The hounds move in the open. One sniffs, and only the hounds learn the answer: are you within two cells?",
    board: { map: HEATH, hounds: [19, 12, 37], sniff: { hound: 1, cell: 12 } },
  },
  {
    title: "3. One bit is revealed",
    text: "Did a hound land on you? That single bit is decrypted with a proof the contract verifies. Nothing else is.",
    board: { map: HEATH, hounds: [19, 12, 37], route: [15, 14], checked: true },
  },
];

export function Landing() {
  return (
    <main className="landing">
      <section className="hero">
        <div>
          <h1>Hide on the map. Prove you were never cheated.</h1>
          <p className="lede">
            A chase game on {NET.name} where your position is encrypted. The hounds, the chain and we can&apos;t see
            you. Every move is checked in secret, and your whole route is proven when the chase ends.
          </p>
          <div className="cta">
            <Link className="primary" to="/play">
              Play now
            </Link>
            <Link to="/fair">How it&apos;s fair</Link>
          </div>
          <p className="fine">No wallet needed. A guest key is made in this browser and given free test gas.</p>
        </div>
        <HeroReplay />
      </section>

      <ProofStrip />

      <section>
        <h2>How a round works</h2>
        <div className="steps3">
          {STEPS.map((s) => (
            <div key={s.title}>
              <div className="mini">
                <Board {...s.board} />
              </div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
        <p className="fine">Illustrations. After rounds 3 and 6 you break cover; survive round 8 to get away.</p>
      </section>

      <section>
        <h2>What stays hidden</h2>
        <HiddenTable />
      </section>

      <section className="find-section">
        <h2>Try to find the Quarry</h2>
        <p>
          Ask for a player&apos;s hidden cell yourself. A fresh key signs a real decryption request and sends it to the
          relayer, which checks the contract&apos;s access list.
        </p>
        <FindQuarry />
      </section>

      <section>
        <h2>For judges</h2>
        <ul className="links">
          <li>
            <Link to="/play">Play a chase</Link>: no wallet needed.
          </li>
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noreferrer">
                {l.label}
              </a>
              {l.note ? `: ${l.note}` : ""}
            </li>
          ))}
          <li>
            <Link to="/fair">How it&apos;s fair</Link>: the trust model, the tests and the limits.
          </li>
        </ul>
      </section>

      <section>
        <h2>Limits</h2>
        <ul>
          <li>Testnet only. The contract has not been audited by a third party.</li>
          <li>The hounds are bots run by our server. They only ever see what any hound player would.</li>
          <li>Each round waits for Sepolia blocks and Zama&apos;s relayer, so a round takes tens of seconds.</li>
        </ul>
      </section>
    </main>
  );
}

export function HiddenTable() {
  return (
    <div className="table-wrap">
      <table className="hidden-table">
        <thead>
          <tr>
            <th>What</th>
            <th>You</th>
            <th>The hounds</th>
            <th>Everyone</th>
            <th>After the chase</th>
          </tr>
        </thead>
        <tbody>
          {HIDDEN.map((r) => (
            <tr key={r.what}>
              <th scope="row">{r.what}</th>
              {r.cols.map((c, i) => (
                <td key={i} className={c === "yes" ? "ok" : c === "no" ? "muted" : ""}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
