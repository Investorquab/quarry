import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { BackLink } from "../components/BackLink";
import { Loading } from "../components/Slow";
import { SealBalance } from "../components/Seals";
import { isAddress } from "ethers";
import { HEATH } from "@quarry/core";
import { Outcome } from "@quarry/client";
import { fetchChases, fetchPlayer, recordOf, type ChaseSummary, type PlayerInfo } from "../lib/api";
import { houseAddress } from "../lib/chain";
import { useAccount } from "../lib/account";
import { shortAddr } from "../lib/pack";
import { NameField } from "../components/NameField";
import { Table } from "./Chases";
import { PieceIcon, type PieceKind } from "../components/Pieces";

interface Data {
  info: PlayerInfo | null;
  hid: ChaseSummary[];
  hunted: ChaseSummary[];
  house?: string;
}

interface Challenge {
  title: string;
  /** The figurine on its medal: the fox for hiding, a hound for hunting, the Warden for packs. */
  icon: PieceKind;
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
    { title: "First steps", icon: "fox", how: "Finish a chase against the house hounds.", have: done.length, goal: 1 },
    {
      title: "Halfway there",
      icon: "fox",
      how: `Last ${Math.ceil(HEATH.rounds / 2)} rounds in a chase, three times.`,
      have: deep,
      goal: 3,
    },
    {
      title: "Got away",
      icon: "fox",
      how: `Survive all ${HEATH.rounds} rounds against the house.`,
      have: escapes,
      goal: 1,
    },
    { title: "Old fox", icon: "fox", how: "Escape the house hounds five times.", have: escapes, goal: 5 },
    {
      title: "Clean record",
      icon: "fox",
      how: "Have ten routes checked by the contract, every step legal.",
      have: clean,
      goal: 10,
    },
    { title: "Master of hounds", icon: "baron", how: "Hunt a friend and catch them.", have: catches.length, goal: 1 },
    { title: "Quick kill", icon: "duchess", how: "Catch a friend by round 4.", have: quick, goal: 1 },
    { title: "Pack animal", icon: "warden", how: "Finish a pack with friends.", have: packs.played, goal: 1 },
    { title: "Last one standing", icon: "warden", how: "Win a pack.", have: packs.won, goal: 1 },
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
  if (d === undefined)
    return <Loading text="Loading the player…" back={<BackLink to="/leaders">Leaderboard</BackLink>} />;
  if (d === null)
    return (
      <main className="page not-found">
        <BackLink to="/leaders">Leaderboard</BackLink>
        <h1>This player can&apos;t be loaded right now.</h1>
        <p>The game server may be busy. Your chases are safe on chain.</p>
        <div className="btn-row">
          <button className="secondary" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </main>
    );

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
      <BackLink to="/leaders">Leaderboard</BackLink>
      <div className="profile-card">
        <div className="avatar" aria-hidden="true">
          <PieceIcon kind="fox" size={128} />
        </div>
        <div>
          <p className="kicker">{mine ? "Your profile" : "Player"}</p>
          <h1>{name ?? shortAddr(address)}</h1>
          <p className="addr">
            <code>{address}</code>
          </p>
          {mine && (
            <NameField
              account={account}
              onSaved={(n) =>
                setD({ ...d, info: { ...(d.info ?? { address, packs: { played: 0, won: 0 } }), name: n } })
              }
            />
          )}
        </div>
      </div>

      {mine && <SealBalance account={account} />}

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

      <div className="ch-head" id="challenges">
        <h2>Challenges</h2>
        <div className="ch-bar" role="img" aria-label={`${got} of ${ch.length} challenges done`}>
          <i style={{ width: `${(got / ch.length) * 100}%` }} />
        </div>
        <strong className="ch-count">
          {got} of {ch.length}
        </strong>
      </div>
      <ul className="challenges">
        {ch.map((c) => {
          const done = c.have >= c.goal;
          return (
            <li key={c.title} className={done ? "done" : ""}>
              <span className="medal" aria-hidden="true">
                <PieceIcon kind={c.icon} size={52} />
              </span>
              <strong>{c.title}</strong>
              <span className="fine">{c.how}</span>
              <span className="prog">
                <i>
                  <b style={{ width: `${(Math.min(c.have, c.goal) / c.goal) * 100}%` }} />
                </i>
                {done ? "Done" : `${Math.min(c.have, c.goal)}/${c.goal}`}
              </span>
            </li>
          );
        })}
      </ul>
      {mine && got < ch.length && (
        <div className="btn-row">
          <Link className="primary" to="/play">
            Play a chase
          </Link>
          <Link className="secondary" to="/pack">
            Hunt together
          </Link>
        </div>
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
