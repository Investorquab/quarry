import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { isAddress } from "ethers";
import { HEATH } from "@quarry/core";
import { Outcome } from "@quarry/client";
import { fetchChases, fetchPlayer, recordOf, type ChaseSummary, type PlayerInfo } from "../lib/api";
import { houseAddress } from "../lib/chain";
import { useAccount } from "../lib/account";
import { shortAddr } from "../lib/pack";
import { NameField } from "../components/NameField";
import { Table } from "./Chases";

interface Data {
  info: PlayerInfo | null;
  hid: ChaseSummary[];
  hunted: ChaseSummary[];
  house?: string;
}

interface Challenge {
  title: string;
  how: string;
  /** Progress towards `goal`. */
  have: number;
  goal: number;
}

/** Goals a player works towards, all counted from public results: chases, hunts and packs. */
export function challengesOf(d: Data): Challenge[] {
  const house = d.house?.toLowerCase();
  const vsHouse = d.hid.filter((c) => !house || !c.hounds || c.hounds === house);
  const done = vsHouse.filter((c) => c.outcome !== Outcome.None);
  const escapes = done.filter((c) => c.outcome === Outcome.Escaped).length;
  const deep = done.filter((c) => c.rounds >= Math.ceil(HEATH.rounds / 2)).length;
  const clean = d.hid.filter((c) => c.routeLegal === true).length;
  const own = (c: ChaseSummary) => c.quarry.toLowerCase() === c.hounds?.toLowerCase();
  const hunts = d.hunted.filter((c) => !own(c) && c.outcome !== Outcome.None);
  const catches = hunts.filter((c) => c.outcome === Outcome.Caught);
  const quick = catches.filter((c) => c.rounds <= 4).length;
  const packs = d.info?.packs ?? { played: 0, won: 0 };
  return [
    { title: "First steps", how: "Finish a chase against the house hounds.", have: done.length, goal: 1 },
    {
      title: "Halfway there",
      how: `Last ${Math.ceil(HEATH.rounds / 2)} rounds in a chase, three times.`,
      have: deep,
      goal: 3,
    },
    { title: "Got away", how: `Survive all ${HEATH.rounds} rounds against the house.`, have: escapes, goal: 1 },
    { title: "Old fox", how: "Escape the house hounds five times.", have: escapes, goal: 5 },
    { title: "Clean record", how: "Have ten routes checked by the contract, every step legal.", have: clean, goal: 10 },
    { title: "Master of hounds", how: "Hunt a friend and catch them.", have: catches.length, goal: 1 },
    { title: "Quick kill", how: "Catch a friend by round 4.", have: quick, goal: 1 },
    { title: "Pack animal", how: "Finish a pack with friends.", have: packs.played, goal: 1 },
    { title: "Last one standing", how: "Win a pack.", have: packs.won, goal: 1 },
  ];
}

/** How many challenges a player has done, for the header's badge (refreshed now and then). */
export function useChallengeCount(address: string) {
  const [count, setCount] = useState<{ got: number; of: number }>();
  useEffect(() => {
    let stop = false;
    const load = async () => {
      const [info, hid, hunted, house] = await Promise.all([
        fetchPlayer(address),
        fetchChases(address),
        fetchChases(undefined, address),
        houseAddress().catch(() => undefined),
      ]);
      if (stop) return;
      const ch = challengesOf({ info, hid: hid ?? [], hunted: hunted ?? [], house });
      setCount({ got: ch.filter((c) => c.have >= c.goal).length, of: ch.length });
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [address]);
  return count;
}

export function Profile() {
  const { address = "" } = useParams();
  const account = useAccount();
  const mine = address.toLowerCase() === account.address.toLowerCase();
  const [d, setD] = useState<Data | null>();
  useEffect(() => {
    if (!isAddress(address)) return setD(null);
    let stop = false;
    setD(undefined);
    void Promise.all([
      fetchPlayer(address),
      fetchChases(address),
      fetchChases(undefined, address),
      houseAddress().catch(() => undefined),
    ]).then(([info, hid, hunted, house]) => {
      if (!stop) setD({ info, hid: hid ?? [], hunted: hunted ?? [], house });
    });
    return () => {
      stop = true;
    };
  }, [address, account.address]);
  const { hash } = useLocation();
  // the header's Challenges button lands on that section once the page has loaded
  useEffect(() => {
    if (d && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [d, hash]);

  if (!isAddress(address))
    return (
      <main className="page">
        <h1>No such player</h1>
        <p>
          That isn&apos;t an address. <Link to="/leaders">See the leaderboard</Link>.
        </p>
      </main>
    );
  if (d === undefined) return <main className="page">Loading the player…</main>;
  if (d === null) return <main className="page">This player can&apos;t be loaded right now.</main>;

  const house = d.house?.toLowerCase();
  const vsHouse = d.hid.filter((c) => !house || !c.hounds || c.hounds === house);
  const rec = recordOf(vsHouse);
  const hunts = d.hunted.filter((c) => c.quarry !== c.hounds && c.outcome !== Outcome.None);
  const catches = hunts.filter((c) => c.outcome === Outcome.Caught).length;
  const ch = challengesOf(d);
  const got = ch.filter((c) => c.have >= c.goal).length;
  const name = d.info?.name;

  return (
    <main className="page profile">
      <p className="kicker">{mine ? "Your profile" : "Player"}</p>
      <h1>{name ?? shortAddr(address)}</h1>
      <p className="fine">
        <code>{address}</code>
      </p>
      {mine && (
        <NameField
          account={account}
          onSaved={(n) => setD({ ...d, info: { ...(d.info ?? { address, packs: { played: 0, won: 0 } }), name: n } })}
        />
      )}

      <div className="stat-tiles">
        <div>
          <strong>{rec.played}</strong>
          <span>chases</span>
        </div>
        <div>
          <strong>{rec.escapes}</strong>
          <span>escapes</span>
        </div>
        <div>
          <strong>
            {rec.best}
            <small>/{HEATH.rounds}</small>
          </strong>
          <span>best run</span>
        </div>
        <div>
          <strong>{catches}</strong>
          <span>friends caught</span>
        </div>
        <div>
          <strong>{d.info?.packs.won ?? 0}</strong>
          <span>packs won</span>
        </div>
      </div>

      <h2 id="challenges">
        Challenges · {got} of {ch.length}
      </h2>
      <ul className="challenges">
        {ch.map((c) => {
          const done = c.have >= c.goal;
          return (
            <li key={c.title} className={done ? "done" : ""}>
              <span className="mark" aria-hidden="true">
                {done ? "✓" : ""}
              </span>
              <div>
                <strong>{c.title}</strong>
                <div className="fine">{c.how}</div>
              </div>
              <span className="prog">
                {Math.min(c.have, c.goal)}/{c.goal}
              </span>
            </li>
          );
        })}
      </ul>
      {mine && got < ch.length && (
        <p>
          <Link className="primary" to="/play">
            Play a chase
          </Link>{" "}
          <Link className="secondary" to="/pack">
            Hunt together
          </Link>
        </p>
      )}

      <h2>Recent chases</h2>
      <Table rows={d.hid.slice(0, 15)} empty={mine ? "No chases yet." : "This player hasn't played yet."} />
      {hunts.length > 0 && (
        <>
          <h2>Friends hunted</h2>
          <Table rows={hunts.slice(0, 15)} empty="" />
        </>
      )}
    </main>
  );
}
