import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BackLink } from "../components/BackLink";
import { Loading } from "../components/Slow";
import { connectWallet, hasWallet, useAccount, type Account } from "../lib/account";
import { displayName, joinPack, newPackId, startPack, usePack } from "../lib/pack";
import { STANDING_TEXT } from "../components/PackPanel";
import { friendly } from "../lib/errors";
import { NameField } from "../components/NameField";
import { HoundBadge } from "../components/Hound";

/** /pack: hunt together. /pack/:id: a pack's lobby, until the host lets the hounds loose. */
export function PackPage() {
  const account = useAccount();
  const { id } = useParams();
  if (id) return <Lobby key={`${account.address}-${id}`} account={account} id={id.toUpperCase()} />;
  return <PackHome key={account.address} account={account} />;
}

function useJoin(account: Account) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const run = async (packId: string, create: boolean) => {
    setError(undefined);
    try {
      await joinPack(account, packId, create, setBusy);
      return true;
    } catch (e) {
      setError(friendly(e));
      return false;
    } finally {
      setBusy(undefined);
    }
  };
  return { busy, error, run };
}

function PackHome({ account }: { account: Account }) {
  const navigate = useNavigate();
  const { busy, error, run } = useJoin(account);
  const [code, setCode] = useState("");
  const create = async () => {
    const id = newPackId();
    if (await run(id, true)) navigate(`/pack/${id}`);
  };
  return (
    <main className="page pack-page">
      <h1>Hunt together</h1>
      <p className="lede">
        Up to four of you hide on the same map from the same three hounds. Nobody sees anybody: not the hounds, not each
        other. Get caught and you&apos;re out; the others play on. Whoever lasts longest wins.
      </p>
      <div className="hounds-row" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <HoundBadge key={i} i={i} size={44} />
        ))}
      </div>
      <ol className="rules big">
        <li>Make a pack and send your friends the link (they can play on a phone, no wallet needed).</li>
        <li>When everyone is in, start it. Each round the hounds move once everyone has moved.</li>
        <li>Every chase is checked by the contract like a solo one, and the hounds are the same for all.</li>
      </ol>
      <NameField account={account} />
      <div className="start-row">
        <button className="primary" onClick={() => void create()} disabled={!!busy}>
          Make a pack
        </button>
        <span className="or">or join one:</span>
        <input
          className="code-input"
          value={code}
          onChange={(e) =>
            setCode(
              e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, "")
                .slice(0, 6),
            )
          }
          placeholder="PACK CODE"
          aria-label="Pack code"
        />
        <button className="secondary" disabled={code.length !== 6} onClick={() => navigate(`/pack/${code}`)}>
          Open
        </button>
      </div>
      {busy && (
        <p className="status-line">
          <span className="spinner dark" /> {busy}
        </p>
      )}
      {error && <p className="bad">{error}</p>}
    </main>
  );
}

function Lobby({ account, id }: { account: Account; id: string }) {
  const navigate = useNavigate();
  const { pack, rows } = usePack(id);
  const { busy, error, run } = useJoin(account);
  const [startError, setStartError] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const me = pack?.players.find((p) => p.address.toLowerCase() === account.address.toLowerCase());
  const host = pack && pack.host.toLowerCase() === account.address.toLowerCase();
  const link = `${location.origin}/pack/${id}`;

  // when the host starts it, everyone in the pack goes straight to their chase
  useEffect(() => {
    if (pack?.startedAt && me && !pack.finishedAt) navigate("/play");
  }, [pack?.startedAt, pack?.finishedAt, me, navigate]);

  if (pack === undefined) return <Loading text="Looking for the pack…" back={<BackLink to="/pack">Packs</BackLink>} />;
  if (pack === null)
    return (
      <main className="page not-found">
        <BackLink to="/pack">Packs</BackLink>
        <h1>No pack {id}</h1>
        <p>
          Check the code, or <Link to="/pack">make a new pack</Link>.
        </p>
      </main>
    );

  const full = pack.players.length >= pack.max;
  const copy = async () => {
    await navigator.clipboard?.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const start = async () => {
    setStarting(true);
    setStartError(undefined);
    try {
      await startPack(account, id);
    } catch (e) {
      setStartError(friendly(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <main className="page pack-page">
      <p className="kicker">Pack {pack.id}</p>
      <BackLink to="/pack">Packs</BackLink>
      <h1>{pack.startedAt ? "The hunt is on" : "Waiting for the pack"}</h1>
      <ul className="pack-list">
        {Array.from({ length: pack.max }, (_, i) => {
          const r = rows.find((x) => x.player.matchId === pack.players[i]?.matchId);
          const pl = pack.players[i];
          return (
            <li key={i} className={pl ? "in" : "empty"}>
              <span className="seat">{i + 1}</span>
              {pl ? (
                <>
                  <strong>{displayName(pl)}</strong>
                  {pl.address.toLowerCase() === account.address.toLowerCase() && <em> (you)</em>}
                  {pl.address.toLowerCase() === pack.host.toLowerCase() && <span className="tag">host</span>}
                  <span className={`st st-${r?.standing ?? "waiting"}`}>{STANDING_TEXT[r?.standing ?? "waiting"]}</span>
                </>
              ) : (
                <span className="fine">open seat</span>
              )}
            </li>
          );
        })}
      </ul>

      {!pack.startedAt && (
        <>
          <div className="share">
            <input readOnly value={link} aria-label="Pack link" onFocus={(e) => e.target.select()} />
            <button className="primary" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          {!me && !full && (
            <>
              <NameField account={account} />
              <div className="start-row">
                <button className="primary" onClick={() => void run(id, false)} disabled={!!busy}>
                  {account.kind === "guest" ? "Join as a guest" : "Join the pack"}
                </button>
                {account.kind === "guest" && hasWallet() && (
                  <button className="secondary" onClick={() => void connectWallet().catch(() => undefined)}>
                    Use my wallet instead
                  </button>
                )}
              </div>
            </>
          )}
          {!me && full && <p className="bad">This pack is full.</p>}
          {me && !host && <p className="lede">You&apos;re in. The host starts the hunt when everyone has joined.</p>}
          {host && (
            <div className="start-row">
              <button className="primary" disabled={pack.players.length < 2 || starting} onClick={() => void start()}>
                {starting
                  ? "Starting…"
                  : `Start the hunt (${pack.players.length} ${pack.players.length === 1 ? "player" : "players"})`}
              </button>
              {pack.players.length < 2 && <span className="fine">Waiting for at least one more player.</span>}
            </div>
          )}
          <p className="fine">
            Once it starts, each round the hounds wait up to {pack.moveSeconds} seconds for everyone to move; whoever
            hasn&apos;t moved by then plays on alone against the house.
          </p>
        </>
      )}
      {pack.startedAt && !me && <p className="lede">This hunt has started without you.</p>}
      {pack.startedAt && me && (
        <p>
          <Link className="primary" to="/play">
            Go to your chase
          </Link>
        </p>
      )}
      {busy && (
        <p className="status-line">
          <span className="spinner dark" /> {busy}
        </p>
      )}
      {(error || startError) && <p className="bad">{error ?? startError}</p>}
    </main>
  );
}
