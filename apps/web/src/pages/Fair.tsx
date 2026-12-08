import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FindQuarry } from "../components/FindQuarry";
import { fetchStats, type Stats } from "../lib/api";
import { readOnlyQuarry } from "../lib/chain";
import { NET } from "../lib/env";
import { LINKS, REPO } from "../lib/facts";
import { HiddenTable } from "./Landing";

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

const TESTS: [string, string][] = [
  ["Moves", "every direction, map edges, stepping onto a hound, same FHE cost whether the move is legal or not"],
  ["Dashes", "two secret steps, announced but not located, at most two a chase"],
  ["Hounds", "at most two steps through open cells, no walls, no cutting corners, sniffs answered privately"],
  ["Settling", "the caught bit and cover cells need a valid KMS proof; forged results are rejected"],
  ["Timeouts", "a side that stalls loses; nobody can be stalled out while a round is settling"],
  ["Route check", "the published route matches the plaintext rules, can't be forged, is published once"],
  ["Parity", "a whole chase on the real map gives the same result as the plaintext rules in @quarry/core"],
];

export function Fair() {
  const settings = useSettings();
  const [stats, setStats] = useState<Stats | null>();
  useEffect(() => {
    fetchStats().then(setStats);
  }, []);

  return (
    <main className="page prose">
      <h1>How it&apos;s fair</h1>
      <p className="lede">
        Your position lives on chain, encrypted with Zama&apos;s FHE. The contract does the game&apos;s maths on it
        without decrypting it, and the access list decides who may ever read it.
      </p>

      <h2>Who sees what</h2>
      <HiddenTable />

      <h2>How each round is checked</h2>
      <ol>
        <li>
          <strong>Your move</strong> is encrypted in your browser, with a proof that you made the ciphertext yourself.
          The contract works out your new cell under encryption. A move into a wall, off the map or onto a hound leaves
          you where you are, and runs the same encrypted operations as a legal move, so nobody can tell which happened.
        </li>
        <li>
          <strong>The hounds</strong> move in the open, and the contract rejects an illegal hound move outright. If one
          sniffs, the answer (are you within two cells?) is encrypted to the hounds only.
        </li>
        <li>
          <strong>The result</strong> of the round, caught or not, is the only thing decrypted. Zama&apos;s key
          management network decrypts it and signs the answer, and the contract checks the signatures before it accepts
          it. After rounds 3 and 6 your cell is revealed the same way.
        </li>
        <li>
          <strong>At the end</strong> your den and every step are decrypted with the same proof, and the contract
          replays the whole route: each step a hold, or one step to an open cell no hound stood on. The replay page
          shows that check.
        </li>
      </ol>

      <h2>What you have to trust</h2>
      <ul>
        <li>Zama&apos;s FHE and its key management network to keep secrets secret and to sign only true answers.</li>
        <li>The contract, whose source is public in the repository.</li>
      </ul>
      <h2>What you don&apos;t have to trust</h2>
      <ul>
        <li>
          <strong>Our server.</strong> It plays the hounds
          {settings ? (
            <>
              {" "}
              from <code>{settings.house.slice(0, 10)}…</code>
            </>
          ) : null}{" "}
          and can only read what a human playing the hounds could: the sniff answers. It can&apos;t read your cell, and
          it can&apos;t make up a result, because the contract needs the network&apos;s signatures.
        </li>
        <li>
          <strong>Either side stalling.</strong> If the side to move waits more than{" "}
          {settings ? `${Math.round(settings.timeout / 60)} minutes` : "the timeout"}, anyone can end the chase against
          it.
        </li>
      </ul>

      <h2>Try to find the Quarry</h2>
      <p>The access list in action: a key that isn&apos;t the player&apos;s asks for the hidden cell.</p>
      <FindQuarry />

      <h2>The tests</h2>
      <p>
        61 contract tests, run against Zama&apos;s FHE mock. <a href={`${REPO}/tree/main/contracts/test`}>Read them</a>.
      </p>
      <table className="hidden-table">
        <tbody>
          {TESTS.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Live numbers</h2>
      {stats ? (
        <p>
          {stats.chases} chases, {stats.movesChecked} secret steps checked, {stats.proofsVerified} decryption proofs
          verified, {stats.routesVerified} {stats.routesVerified === 1 ? "route" : "routes"} replayed (
          {stats.routeMismatches} with an illegal step). The median round, from your move to its result, takes{" "}
          {stats.medianRoundSeconds ? `${Math.round(stats.medianRoundSeconds)} seconds` : "–"} on {NET.name}.
        </p>
      ) : (
        <p className="fine">{stats === null ? "The live numbers are unavailable right now." : "Loading…"}</p>
      )}

      <h2>Limits</h2>
      <ul>
        <li>Testnet only. The contract has not been audited by a third party.</li>
        <li>
          A chase lasts {settings?.rounds ?? 8} rounds, and each one waits for blocks and the relayer, so it is slow
          next to an ordinary game.
        </li>
        <li>The hound bots run on our server; if it is down, the hounds time out and the chase ends.</li>
      </ul>

      <h2>Links</h2>
      <ul>
        {LINKS.map((l) => (
          <li key={l.href}>
            <a href={l.href} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          </li>
        ))}
        <li>
          <Link to="/chases">Every chase, with its checks</Link>
        </li>
      </ul>
    </main>
  );
}
