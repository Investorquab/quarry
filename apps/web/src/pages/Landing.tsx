import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { HEATH, HOUNDS } from "@quarry/core";
import { Outcome, quarryContract, readHistory, readMatch, type MatchHistory } from "@quarry/client";
import type { Contract } from "ethers";
import { IsoBoard, type BoardProps } from "../components/IsoBoard";
import { GameLogo } from "../components/GameLogo";
import { PieceIcon } from "../components/Pieces";
import { FindQuarry } from "../components/FindQuarry";
import { TxLink } from "../components/TxLink";
import { fetchChases, fetchStats, type Stats, fetchArchived } from "../lib/api";
import { provider, readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";
import { CONTRACT_TESTS, HIDDEN, LINKS, REPO } from "../lib/facts";
import { HoundBadge, houndName } from "../components/Hound";

const START = [...HEATH.houndStarts] as [number, number, number];
const STEP_MS = 600;
const HOLD_MS = 2500;

/** The newest finished chase whose route was published and checked, on `c`, among chase ids `ids`. */
async function firstVerified(c: Contract, ids: bigint[], fromBlock: number) {
  for (const id of ids.slice(0, 10)) {
    const m = await readMatch(c, id);
    if (!m.routeChecked || !m.routeLegal) continue;
    return readHistory(c, id, START, fromBlock, (await fetchArchived(id)) ?? undefined);
  }
  return undefined;
}

const newestIds = async (c: Contract) => {
  const count = Number(await c.matchCount());
  return Array.from({ length: Math.min(10, count) }, (_, i) => BigInt(count - i));
};

/**
 * The chase the landing page replays: the newest checked one on the current contract or, until it
 * has one, on the previous deploy (said so in the caption).
 */
async function latestVerified(): Promise<{ h: MatchHistory; previous: boolean } | undefined> {
  const listed = await fetchChases();
  const ids = listed?.filter((c) => c.routeLegal).map((c) => BigInt(c.id)) ?? (await newestIds(readOnlyQuarry));
  const h = await firstVerified(readOnlyQuarry, ids, NET.fromBlock);
  if (h) return { h, previous: false };
  if (!NET.previous) return undefined;
  const old = quarryContract(NET.previous.quarry, provider);
  const p = await firstVerified(old, await newestIds(old), NET.previous.fromBlock);
  return p && { h: p, previous: true };
}

/** A real chase from the chain, drawing itself on a loop, each step ticked as it is checked. */
function HeroReplay() {
  const [found, setFound] = useState<{ h: MatchHistory; previous: boolean } | null>();
  const h = found?.h;
  const [drawn, setDrawn] = useState(0);
  const route = h?.route ? [h.route.den, ...h.route.cells] : undefined;
  const last = route ? route.length - 1 : 0;

  useEffect(() => {
    latestVerified().then(
      (x) => setFound(x ?? null),
      () => setFound(null),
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
      <IsoBoard
        sway
        map={HEATH}
        hounds={hounds}
        route={route}
        drawn={drawn}
        checked={route ? drawn : undefined}
        you={route?.[drawn]}
        youLabel="QUARRY"
      />
      <figcaption>
        {h && found?.previous ? (
          <>
            Chase #{h.id.toString()} on our previous {NET.name} contract,{" "}
            {h.ended?.outcome === Outcome.Escaped ? "the Quarry got away" : "caught"}: every step checked on chain.{" "}
            <TxLink hash={h.route?.hash}>The check</TxLink>. Finish a chase and yours plays here.
          </>
        ) : h ? (
          <>
            Chase #{h.id.toString()} on {NET.name},{" "}
            {h.ended?.outcome === Outcome.Escaped ? "the Quarry got away" : "caught"}: every step checked on chain.{" "}
            <Link to={`/chase/${h.id}`}>Replay it</Link> · <TxLink hash={h.route?.hash}>the check</TxLink>
          </>
        ) : found === null ? (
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

const STEPS: { title: string; text: string; board: BoardProps }[] = [
  {
    title: "1. You move in secret",
    text: "Your move is encrypted in your browser. The contract checks it without seeing it: walls and hounds block you.",
    board: { map: HEATH, hounds: [27, 28, 36], route: [15, 14] },
  },
  {
    title: "2. The hounds move and sniff",
    text: "The hounds move in the open. One sniffs, and only the hounds learn the answer: are you within two squares?",
    board: { map: HEATH, hounds: [19, 12, 37], sniff: { hound: 1, cell: 12 } },
  },
  {
    title: "3. One bit is revealed",
    text: "Did a hound land on you? That single bit is decrypted with a proof the contract verifies. Nothing else is.",
    board: { map: HEATH, hounds: [19, 12, 37], route: [15, 14], checked: true },
  },
];

/** The contract's settings, read live so the page can't drift from what is deployed. */
function useSettings() {
  const [s, setS] = useState<{ rounds: number; timeout: number; house: string }>();
  useEffect(() => {
    Promise.all([readOnlyQuarry.rounds(), readOnlyQuarry.turnTimeout(), readOnlyQuarry.house()]).then(
      ([rounds, timeout, house]) => setS({ rounds: Number(rounds), timeout: Number(timeout), house }),
      () => undefined,
    );
  }, []);
  return s;
}

const RULES: [string, string][] = [
  ["The map", "Heath: 8 by 8 squares, with thickets and cliffs you can't cross."],
  ["Your den", "You pick one of eight dens near the edges. Your choice is encrypted: nobody else learns which."],
  ["Your turn", "Step north, south, west or east, or hold. You can't step onto a wall or a hound."],
  ["Dash", "Twice a chase, take two secret steps in one turn. Nobody sees when you dash, or how many you have left."],
  ["The hounds", "They move in the open, up to two squares each. One may sniff: are you within two squares?"],
  ["Cover", "At the end of rounds 3 and 6 your square is shown to everyone, once."],
  ["The end", "A hound lands on you and you're caught. Survive 8 rounds and you escape."],
];

const TESTS: [string, string][] = [
  ["Moves", "every direction, map edges, stepping onto a hound, the same FHE cost whether the move is legal or not"],
  ["Dashes", "every turn is two sealed steps, so a dash looks like a move; an encrypted count stops a third"],
  ["Your den", "picked from eight under encryption, unreadable by the hounds, the same FHE cost whichever den"],
  ["Hounds", "at most two steps through open cells, no walls, no cutting corners, sniffs answered privately"],
  ["Settling", "the caught bit and cover cells need a valid KMS proof; forged results are rejected"],
  [
    "Settle and move",
    "the result rides in the next move; if someone settled first it only moves; a catch drops the move",
  ],
  ["Timeouts", "a side that stalls loses; nobody can be stalled out while a round is settling"],
  ["Route check", "the published route matches the plaintext rules, can't be forged, is published once"],
  ["Parity", "a whole chase on the real map gives the same result as the plaintext rules in @quarry/core"],
  ["Wagers", "friends' stakes stay secret, the winner takes the smaller stake, a lone stake comes back, one payout"],
];

const FHE_OPS: { op: string; what: string }[] = [
  {
    op: "FHE.select · eq",
    what: "puts you in the den you picked, from your encrypted choice, so only you know it until the chase ends",
  },
  { op: "FHE.fromExternal", what: "takes your encrypted move from the browser, with a proof you made the ciphertext" },
  {
    op: "FHE.select · eq · and · shr",
    what: "works out your next square under encryption; walls and hounds hold you in place",
  },
  { op: "FHE.allow", what: "lets only you read your square, and only the hounds read a sniff" },
  {
    op: "FHE.makePubliclyDecryptable",
    what: "marks the one public bit a round (caught or not), the cover squares and, at the end, the route and the hounds' sniffs",
  },
  {
    op: "FHE.min · add · sub",
    what: "settles a wager between friends: the winner takes the smaller stake, and nobody learns either one",
  },
  {
    op: "FHE.checkSignatures",
    what: "accepts a decrypted result only with the Zama KMS signatures over exactly those values",
  },
];

/** Scroll to the section in the address (/#fair), including when the page is opened from a link. */
function useHashScroll() {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth" }), 50);
    return () => clearTimeout(t);
  }, [hash]);
}

export function Landing() {
  useHashScroll();
  const settings = useSettings();
  const [stats, setStats] = useState<Stats | null>();
  useEffect(() => {
    fetchStats().then(setStats);
  }, []);

  return (
    <main className="landing">
      <section className="hero">
        <div className="hero-copy">
          <h1>
            <GameLogo variant="full" className="hero-logo" />
          </h1>
          <p className="lede">
            Slip past the Royal Hunt for {HEATH.rounds} rounds. Your square is encrypted on {NET.name}, so the hounds
            hunt blind, and when the chase ends the contract proves every step you took was fair.
          </p>
          <div className="cta">
            <Link className="primary big" to="/play">
              Play now
            </Link>
            <a className="secondary" href="#how">
              How it plays
            </a>
          </div>
          <p className="fine">No wallet needed. A guest key is made in this browser and given free test gas.</p>
        </div>
        <HeroReplay />
      </section>

      <ProofStrip />

      <section id="how">
        <h2>How a round works</h2>
        <div className="steps3">
          {STEPS.map((s) => (
            <div key={s.title}>
              <div className="mini">
                <IsoBoard island="short" {...s.board} />
              </div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
        <p className="fine">Illustrations, drawn with the real map and the real board.</p>
        <h3>The rules</h3>
        <table className="hidden-table rules pairs">
          <tbody>
            {RULES.map(([k, v]) => (
              <tr key={k}>
                <th scope="row">{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section id="hounds">
        <h2>The Royal Hunt</h2>
        <p className="sub">
          Three hounds, each with its own way of hunting. They play only on what any hound player could know: where they
          stand, the squares shown when your cover broke, and their own sniffs. Or send a friend a link and let them
          hunt you instead, just as blind.
        </p>
        <div className="court">
          {HOUNDS.map((h, i) => (
            <div key={h.name} className="court-card">
              <HoundBadge i={i} size={84} />
              <h3>{houndName(i, true)}</h3>
              <p>{h.habit}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="fair" className="prose">
        <h2>How it&apos;s fair</h2>
        <p className="lede">
          Your position lives on chain, encrypted with Zama&apos;s FHE. The contract does the game&apos;s maths on it
          without decrypting it, and its access list decides who may ever read it.
        </p>

        <h3>Who sees what</h3>
        <HiddenTable />

        <h3>How each round is checked</h3>
        <ol>
          <li>
            <strong>Your move</strong> is encrypted in your browser, with a proof that you made the ciphertext yourself.
            The contract works out your new square under encryption. A move into a wall, off the map or onto a hound
            leaves you where you are, and runs the same encrypted operations as a legal move, so nobody can tell which
            happened.
          </li>
          <li>
            <strong>The hounds</strong> move in the open, and the contract rejects an illegal hound move outright. If
            one sniffs, the answer (are you within two squares?) is encrypted to the hounds only.
          </li>
          <li>
            <strong>The result</strong> of the round, caught or not, is the only thing decrypted. Zama&apos;s key
            management network decrypts it and signs the answer, and the contract checks the signatures before it
            accepts it. Your next move carries that proof, so the round settles in the same transaction. After rounds 3
            and 6 your square is revealed the same way.
          </li>
          <li>
            <strong>At the end</strong> your den and every step are decrypted with one proof, and the contract replays
            the whole route: each step a hold, or one step to an open square no hound stood on. Every chase&apos;s
            replay shows that check.
          </li>
        </ol>

        <div className="two-col">
          <div>
            <h3>What you have to trust</h3>
            <ul>
              <li>
                Zama&apos;s FHE and its key management network, to keep secrets secret and sign only true answers.
              </li>
              <li>The contract, whose source is public.</li>
            </ul>
          </div>
          <div>
            <h3>What you don&apos;t</h3>
            <ul>
              <li>
                <strong>Our server.</strong> It plays the house hounds
                {settings ? (
                  <>
                    {" "}
                    from <code>{settings.house.slice(0, 10)}…</code>
                  </>
                ) : null}{" "}
                and can only read what a human hound player could: the sniff answers. It can&apos;t read your square,
                and it can&apos;t make up a result, because the contract needs the network&apos;s signatures.
              </li>
              <li>
                <strong>Either side stalling.</strong> If the side to move waits more than{" "}
                {settings ? `${Math.round(settings.timeout / 60)} minutes` : "the timeout"}, anyone can end the chase
                against it.
              </li>
            </ul>
          </div>
        </div>

        <div className="find-section">
          <h3>Try to find the Quarry</h3>
          <p>
            The access list in action. A fresh key signs a real request to decrypt a live player&apos;s square and sends
            it to Zama&apos;s relayer, which checks the contract&apos;s access list.
          </p>
          <FindQuarry />
        </div>

        <h3>The tests</h3>
        <p>
          {CONTRACT_TESTS} contract tests, run against Zama&apos;s FHE mock.{" "}
          <a href={`${REPO}/tree/main/contracts/test`} target="_blank" rel="noreferrer">
            Read them
          </a>
          .
        </p>
        <table className="hidden-table pairs">
          <tbody>
            {TESTS.map(([k, v]) => (
              <tr key={k}>
                <th scope="row">{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>Live numbers</h3>
        {stats ? (
          <p>
            {stats.chases} {stats.chases === 1 ? "chase" : "chases"}, {stats.movesChecked} secret steps checked,{" "}
            {stats.proofsVerified} decryption proofs verified, {stats.routesVerified}{" "}
            {stats.routesVerified === 1 ? "route" : "routes"} replayed ({stats.routeMismatches} with an illegal step).
            The median round, from your move to its result, takes{" "}
            {stats.medianRoundSeconds ? `${Math.round(stats.medianRoundSeconds)} seconds` : "–"} on {NET.name}.
          </p>
        ) : (
          <p className="fine">{stats === null ? "The live numbers are unavailable right now." : "Loading…"}</p>
        )}
      </section>

      <section id="fhe">
        <h2>Under the hood</h2>
        <p className="sub">
          FHE does the game logic here, not just the storage. These are the operations in{" "}
          <a href={`${REPO}/blob/main/contracts/contracts/Quarry.sol`} target="_blank" rel="noreferrer">
            Quarry.sol
          </a>{" "}
          and what each one is for.
        </p>
        <div className="table-wrap">
          <table className="hidden-table ops pairs">
            <tbody>
              {FHE_OPS.map((o) => (
                <tr key={o.op}>
                  <th scope="row">
                    <code>{o.op}</code>
                  </th>
                  <td>{o.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>Limits</h2>
        <ul>
          <li>Testnet only. The contract has been reviewed by us, not audited by a third party.</li>
          <li>The house hounds are bots run by our server. They only ever see what any hound player would.</li>
          <li>
            Each round waits for a {NET.name} block and Zama&apos;s relayer, so it takes seconds, not milliseconds.
          </li>
          <li>If our server is down, the house hounds time out and the chase ends.</li>
        </ul>
      </section>

      <section>
        <h2>Links</h2>
        <ul className="links">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noreferrer">
                {l.label}
              </a>
              {l.note ? `: ${l.note}` : ""}
            </li>
          ))}
        </ul>
      </section>

      <aside className="final-cta">
        <div className="cast" aria-hidden="true">
          <PieceIcon kind="baron" size={112} />
          <PieceIcon kind="duchess" size={112} />
          <PieceIcon kind="fox" size={150} className="cast-fox" />
          <PieceIcon kind="warden" size={112} />
        </div>
        <h2>Ready to hide?</h2>
        <Link className="primary big" to="/play">
          Play now
        </Link>
        <p className="fine">No wallet, no sign-up. A chase takes a few minutes.</p>
      </aside>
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
