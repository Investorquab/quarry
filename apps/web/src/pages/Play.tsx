import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isAddress, ZeroAddress } from "ethers";
import { DIRS, Dir, HEATH, HOUNDS, isWall, label, quarryStep, towards } from "@quarry/core";
import { NO_SNIFF, Outcome, Phase, txUrl, type MatchHistory, type MatchState } from "@quarry/client";
import { TxLink } from "../components/TxLink";
import { ShareResult } from "../components/ShareResult";
import { connectWallet, hasWallet, useAccount, type Account } from "../lib/account";
import { play as sfx } from "../lib/sound";
import { IsoBoard } from "../components/IsoBoard";
import { TableBoard } from "../components/TableBoard";
import { ClaimSeals } from "../components/Seals";
import { WagerPanel } from "../components/Wager";
import { BackLink } from "../components/BackLink";
import { Slow } from "../components/Slow";
import { SoundToggle } from "../components/Toggles";
import { useChase } from "../game/useChase";
import { aheadOf } from "../game/ahead";
import { houseAddress } from "../lib/chain";
import { fetchChases, recordOf } from "../lib/api";
import { coach, type CoachLine } from "../game/coach";
import { NET } from "../lib/env";
import { HoundBadge, houndName } from "../components/Hound";
import { PackPanel } from "../components/PackPanel";
import { PieceIcon } from "../components/Pieces";
import { usePackOfMatch } from "../lib/pack";
import { useChallengeCount } from "./Profile";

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

function Rules({
  onStart,
  busy,
  account,
  hunter,
  ownLink,
}: {
  onStart: (den: number) => void;
  busy: boolean;
  account: Account;
  hunter?: string;
  ownLink?: boolean;
}) {
  // the den is picked here and sent encrypted: nobody, our server included, learns which one
  const [den, setDen] = useState(() => randomDen());
  return (
    <section className="intro intro-split">
      <div className="intro-text">
        {hunter && (
          <p className="challenge">
            <strong>You&apos;ve been challenged.</strong> Your friend{" "}
            <code>
              {hunter.slice(0, 6)}…{hunter.slice(-4)}
            </code>{" "}
            plays the hounds this time. They&apos;ll never see where you are either.
          </p>
        )}
        {ownLink && (
          <p className="challenge">
            This is your own challenge link: send it to a friend. <Link to="/hunt">Back to your hunts</Link>
          </p>
        )}
        <h1>Hide from the hounds.</h1>
        <MyRecord address={account.address} />
        <ol className="rules big">
          <li>You pick one of {HEATH.dens.length} dens to hide in. Three hounds hunt you.</li>
          <li>Each round you move one square in secret, then the hounds move. Twice a chase you can dash two.</li>
          <li>If a hound lands on your square, you&apos;re caught. Survive {HEATH.rounds} rounds and you escape.</li>
        </ol>
        <p className="lede">
          <strong>The twist:</strong> your position is encrypted on chain. The hounds, our server and everyone else
          can&apos;t see you. When the chase ends, the contract proves you never cheated.
        </p>
        <div className="start-row">
          <button className="primary" onClick={() => onStart(den)} disabled={busy}>
            {hunter ? (account.kind === "guest" ? "Accept as a guest" : "Accept and start hiding") : "Start a chase"}
          </button>
          {hunter && account.kind === "guest" && hasWallet() && (
            <button className="secondary" onClick={() => void connectWallet().catch(() => undefined)} disabled={busy}>
              Use my wallet instead
            </button>
          )}
        </div>
        {!hunter && (
          <p>
            Or <Link to="/hunt">challenge a friend</Link>: you play the hounds, they hide.
          </p>
        )}
        <p className="fine">
          {account.kind === "guest"
            ? `No wallet needed: a guest key is made in this browser and topped up with free test gas on ${NET.name}. You can use your own wallet from the top right instead.`
            : `Playing with your wallet ${account.address.slice(0, 6)}…. If it is low on ${NET.name} gas, the faucet tops it up.`}
        </p>
        <p className="fine">The game explains each new thing as it happens.</p>
      </div>
      <aside className="intro-side">
        <div className="intro-board den-pick">
          <IsoBoard
            map={HEATH}
            hounds={[...HEATH.houndStarts]}
            you={HEATH.dens[den]}
            youLabel="DEN"
            targets={HEATH.dens.filter((_, i) => i !== den)}
            onCell={(c) => {
              const i = HEATH.dens.indexOf(c);
              if (i >= 0) setDen(i);
            }}
          />
        </div>
        <p className="den-line">
          Your den: <strong>{label(HEATH.dens[den])}</strong>. Tap a glowing square to pick another, or{" "}
          <button type="button" className="linkish" onClick={() => setDen(randomDen(den))}>
            pick one at random
          </button>
          . It is encrypted before it leaves this browser: the hounds never learn which den you chose.
        </p>
        <QuickLinks address={account.address} />
      </aside>
    </section>
  );
}

/** A den index chosen at random (from crypto randomness), different from `not` if given. */
function randomDen(not?: number): number {
  const n = HEATH.dens.length;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const i = buf[0] % n; // n = 8 divides 2^32: no bias
    if (i !== not) return i;
  }
}

/** Big tiles for the places a returning player goes: their profile (with challenges), packs, the board. */
function QuickLinks({ address }: { address: string }) {
  const count = useChallengeCount(address);
  return (
    <nav className="quick" aria-label="More to do">
      <Link to={`/player/${address}`} className="quick-tile qt-gold">
        <PieceIcon kind="fox" size={64} />
        <span>
          <strong>My profile</strong>
          <span>{count ? `${count.got} of ${count.of} challenges done` : "Your record and challenges"}</span>
        </span>
      </Link>
      <Link to="/pack" className="quick-tile">
        <span className="qt-trio" aria-hidden="true">
          <PieceIcon kind="baron" size={50} />
          <PieceIcon kind="fox" size={50} />
        </span>
        <span>
          <strong>Hunt as a pack</strong>
          <span>Up to four players, one set of hounds</span>
        </span>
      </Link>
      <Link to="/hunt" className="quick-tile">
        <PieceIcon kind="duchess" size={64} />
        <span>
          <strong>Challenge a friend</strong>
          <span>You play the hounds, they hide</span>
        </span>
      </Link>
      <Link to="/leaders" className="quick-tile">
        <PieceIcon kind="warden" size={64} />
        <span>
          <strong>Leaderboard</strong>
          <span>Who escapes the most</span>
        </span>
      </Link>
    </nav>
  );
}

/** "Your record" from the service's index: a reason to beat yesterday's run. */
function MyRecord({ address }: { address: string }) {
  const [r, setR] = useState<ReturnType<typeof recordOf>>();
  useEffect(() => {
    fetchChases(address).then(
      (c) => c && setR(recordOf(c)),
      () => undefined,
    );
  }, [address]);
  if (!r || r.played === 0) return null;
  return (
    <p className="record-line">
      Your record: {r.played} {r.played === 1 ? "chase" : "chases"} · {r.escapes}{" "}
      {r.escapes === 1 ? "escape" : "escapes"} · best run {r.best} of {HEATH.rounds} rounds ·{" "}
      <Link to="/leaders">Leaderboard</Link>
    </p>
  );
}

/** A short "Safe!" when a round is survived, and a stamp when the chase ends (dismissed by a click). */
function useMoments(m: MatchState | undefined, missedRound?: number) {
  const [safe, setSafe] = useState<number>();
  const [stamp, setStamp] = useState<"caught" | "escaped">();
  const seen = useRef<{ round?: number; ended?: boolean }>({});
  /** Rounds already celebrated: each once, whichever sign of it comes first. */
  const flashed = useRef(new Set<number>());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const flash = (round: number) => {
    if (round < 1 || flashed.current.has(round)) return;
    flashed.current.add(round);
    setSafe(round);
    sfx("safe");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSafe(undefined), 2200);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // the hounds' reply missed the player's square: they are safe, before the chain has caught up
  useEffect(() => {
    if (missedRound !== undefined) flash(missedRound);
  }, [missedRound]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!m) return;
    const prev = seen.current;
    const ended = m.phase === Phase.Ended;
    if (prev.round !== undefined && !ended && m.round > prev.round && m.phase === Phase.QuarryTurn) {
      flash(m.round - 1);
      seen.current = { round: m.round, ended };
      return;
    }
    // only celebrate an ending seen live, not one reloaded long after
    if (prev.round !== undefined && !prev.ended && ended) {
      if (m.outcome === Outcome.Caught) {
        setStamp("caught");
        sfx("caught");
      }
      if (m.outcome === Outcome.Escaped) {
        setStamp("escaped");
        sfx("escaped");
      }
    }
    seen.current = { round: m.round, ended };
  }, [m?.round, m?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  return { safe, stamp, clearStamp: () => setStamp(undefined) };
}

/** The hounds padding off when they move, and a sniff when one sniffs. */
function useHoundSounds(hounds: number[] | undefined, sniffKey: string | undefined = "") {
  const key = hounds?.join(",");
  const last = useRef(key);
  useEffect(() => {
    if (last.current !== undefined && key !== undefined && key !== last.current) sfx("hounds");
    last.current = key;
  }, [key]);
  const lastSniff = useRef(sniffKey);
  useEffect(() => {
    if (sniffKey && sniffKey !== lastSniff.current) sfx("sniff");
    lastSniff.current = sniffKey;
  }, [sniffKey]);
}

/** Seconds since the chase entered its current phase, ticking while the player waits. */
function useWaited(key: string, waiting: boolean): number {
  const since = useRef({ key, at: Date.now() });
  const [, tick] = useState(0);
  if (since.current.key !== key) since.current = { key, at: Date.now() };
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  return Math.floor((Date.now() - since.current.at) / 1000);
}

/** What the hounds are doing while their turn goes out: one line at a time, like a commentator. */
const PROWL = [
  "The Baron lifts his nose to the wind…",
  "The Duchess circles the thicket, listening…",
  "The Warden swings the lantern low over the heath…",
  "Paws on wet grass. They're picking a direction…",
];

function Coach({ line, waited }: { line: CoachLine; waited: number }) {
  const wait = line.tone === "wait";
  const flavour = wait && waited >= 2 ? PROWL[Math.floor(waited / 3) % PROWL.length] : undefined;
  return (
    <div className={`coach ${line.tone}`} role="status" aria-live="polite">
      <strong>
        {line.title}
        {wait && <i className="dots" aria-hidden="true" />}
      </strong>
      <span key={flavour ?? line.body} className={flavour ? "fade-in" : undefined}>
        {flavour ?? line.body}
      </span>
      {wait && waited > 45 && (
        <span className="fine">The test network is slow right now. Your move is safe; the hounds will get there.</span>
      )}
    </div>
  );
}

function Record({ history, stepRounds, route }: { history: MatchHistory; stepRounds: number[]; route: number[] }) {
  const rows = [...history.rounds].reverse();
  // only this player knows their own route: a turn's second step moving means it was a dash
  const dashed = (round: number) => {
    const i = stepRounds.lastIndexOf(round);
    return i > 0 && stepRounds[i - 1] === round && route[i + 1] !== undefined && route[i + 1] !== route[i];
  };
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
            {r.moved && (
              <div className="row">
                You {dashed(r.round) ? "dashed" : "moved"} in secret
                {steps > 1 ? " (two sealed steps, as every turn)" : ""}. <TxLink hash={move?.hash}>tx</TxLink>
              </div>
            )}
            {r.houndsAfter && (
              <div className="row">
                Hounds to {r.houndsAfter.map(label).join(", ")}
                {r.sniffer !== undefined && r.sniffer !== NO_SNIFF
                  ? `; ${houndName(r.sniffer)} sniffed (answer sealed to the hounds)`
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

/** An arrow pointing up its button; north is up the board. */
function Arrow() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path d="M12,3 L21,13 H15 V21 H9 V13 H3 Z" />
    </svg>
  );
}

/** Remount the game when the player switches between the guest key and their wallet. */
export function Play() {
  const account = useAccount();
  return <Game key={account.address} account={account} />;
}

function Game({ account }: { account: Account }) {
  const { view, start, play, leave, dismiss } = useChase(account);
  // a friend's challenge link: /play?hunter=0x… makes them the hounds
  const [params] = useSearchParams();
  const linkHunter = params.get("hunter") ?? undefined;
  const hunter = linkHunter && isAddress(linkHunter) && linkHunter !== ZeroAddress ? linkHunter : undefined;
  const ownLink = hunter?.toLowerCase() === account.address.toLowerCase();
  const [house, setHouse] = useState<string>();
  useEffect(() => {
    houseAddress().then(setHouse, () => undefined);
  }, []);
  const [dashing, setDashing] = useState(false);
  const [planned, setPlanned] = useState<number>();
  /** Where the player just moved to, shown at once while the move goes out (they know it; nobody else does). */
  const [sent, setSent] = useState<{ round: number; to: number; from?: number; dashed?: boolean }>();
  /** A move chosen before the chain caught up with the last one: it goes out as soon as it can. */
  const [queued, setQueued] = useState<{ round: number; dirs: Dir[]; from: number; to: number }>();
  const { at, history, trail } = view;
  // the last move is out but not yet read back: the player knows where they went, so show that
  const unread = !!sent && at !== undefined && at === sent.from && sent.to !== sent.from;
  const here = unread ? sent!.to : at;
  // a round the player survived is still settling: let them move on (their move settles it)
  const m = useMemo(() => view.m && aheadOf(view.m, here), [view.m, here]);
  const busy = view.status.kind === "busy";
  // a pack chase: the hounds wait for the host to start, then for everyone to move each round
  const { pack, rows: packRows } = usePackOfMatch(view.matchId);
  const packMe = pack?.players.find((p) => p.matchId === view.matchId?.toString());
  const inPack = !!pack && !!packMe && !packMe.droppedAt;
  const packWaiting = inPack && !pack.startedAt;
  // a move for this round has gone out (its "sending" status may not show yet): one move per round
  const sentThisRound = !!sent && !!m && sent.round === m.round;
  const myTurn =
    m?.phase === Phase.QuarryTurn &&
    at !== undefined &&
    !busy &&
    view.movedRound !== m.round &&
    !packWaiting &&
    !sentThisRound;

  /**
   * The hounds' reply to the move just sent, before the chain has it: if it misses the player (they know
   * their own square), the next round is theirs already. Their next move waits in the browser until the
   * chain is ready for it, so the chain's catching up overlaps with the player's thinking.
   */
  const early = useMemo(() => {
    const pv = view.preview;
    if (!m || !sent || !pv || queued || m.phase === Phase.Ended || packWaiting) return undefined;
    if (pv.id !== m.id || pv.round !== sent.round || m.round > sent.round) return undefined;
    if (pv.cells.includes(sent.to) || sent.round >= HEATH.rounds) return undefined;
    const dashesLeft = (view.dashesLeft ?? 0) - (sent.dashed && at === sent.from ? 1 : 0);
    return { round: sent.round + 1, at: sent.to, cells: pv.cells, dashesLeft };
  }, [m, sent, view.preview, view.m, queued, packWaiting, at]);
  const canMove = myTurn || !!early;
  const turnFrom = early ? early.at : at;
  const turnCells = early ? early.cells : m?.houndCells;
  const dashesLeft = early ? early.dashesLeft : (view.dashesLeft ?? 0);

  const targets = useMemo(() => {
    if (!canMove || !turnCells || turnFrom === undefined) return [];
    const from = planned ?? turnFrom;
    return DIRS.filter((d) => d !== Dir.HOLD)
      .map((d) => quarryStep(HEATH, from, d, turnCells))
      .filter((c, i, all) => c !== from && all.indexOf(c) === i);
  }, [canMove, turnCells, turnFrom, planned]);

  const dirTo = (from: number, to: number) => DIRS.find((d) => towards(from, d) === to) ?? Dir.HOLD;

  const go = (dir: Dir) => {
    if (!canMove || !m || !turnCells || turnFrom === undefined) return;
    sfx("step");
    let dirs: Dir[] = [dir];
    let to: number;
    if (dashing) {
      if (planned === undefined) {
        setPlanned(quarryStep(HEATH, turnFrom, dir, turnCells));
        return;
      }
      dirs = [dirTo(turnFrom, planned), dir];
      to = quarryStep(HEATH, planned, dir, turnCells);
      setPlanned(undefined);
      setDashing(false);
    } else to = quarryStep(HEATH, turnFrom, dir, turnCells);
    if (early) {
      setQueued({ round: early.round, dirs, from: turnFrom, to });
      return;
    }
    setSent({ round: m.round, from: turnFrom, to, dashed: dirs.length > 1 });
    void play(dirs);
  };
  // the queued move goes out the moment the chain shows the round it is for
  useEffect(() => {
    if (!queued || !m) return;
    if (m.phase === Phase.Ended || m.round > queued.round) return setQueued(undefined);
    if (myTurn && m.round === queued.round) {
      setSent({ round: queued.round, from: queued.from, to: queued.to, dashed: queued.dirs.length > 1 });
      setQueued(undefined);
      void play(queued.dirs);
    }
  }, [queued, m, myTurn, play]);
  useEffect(() => {
    if (view.status.kind === "error") {
      setSent(undefined);
      setQueued(undefined);
    }
  }, [view.status.kind]);
  // the sent move shows until the board catches up with it, or the move fails
  const moving = !!sent && !!m && sent.round === m.round && m.phase === Phase.QuarryTurn && at === sent.from;
  const shownAt = queued ? queued.to : early ? early.at : moving ? sent!.to : here;
  // from the click on, the hounds' turn has started as far as the player is concerned
  const shown =
    m && queued
      ? { ...m, round: queued.round, phase: Phase.HoundTurn }
      : m && early
        ? {
            ...m,
            round: early.round,
            phase: Phase.QuarryTurn,
            houndCells: early.cells as MatchState["houndCells"],
          }
        : m && moving
          ? { ...m, phase: Phase.HoundTurn }
          : m;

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

  const others = packRows.filter((r) => r.player.matchId !== packMe?.matchId);
  const stillMoving = others.filter((r) => r.standing === "moving").length;
  const packLine: CoachLine | undefined =
    !shown || shown.phase === Phase.Ended || !pack || !packMe
      ? undefined
      : packMe.droppedAt
        ? {
            tone: "act",
            title: "You left the pack.",
            body: "You didn't move in time, so the pack went on without you. Your chase goes on alone against the house.",
          }
        : packWaiting
          ? {
              tone: "wait",
              title: "Waiting for the host to start the pack.",
              body: `${pack.players.length} of ${pack.max} seats taken. You can move as soon as the hunt starts.`,
            }
          : shown.phase === Phase.HoundTurn && stillMoving > 0
            ? {
                tone: "wait",
                title: `Waiting for ${stillMoving} more ${stillMoving === 1 ? "player" : "players"}.`,
                body: `The hounds move once everyone has, or after ${pack.moveSeconds} seconds; whoever is too slow goes on alone.`,
              }
            : undefined;
  const aheadLine: CoachLine | undefined = queued
    ? {
        tone: "wait",
        title: `Round ${queued.round}: move locked in.`,
        body: "It goes out the moment the chain has recorded your last round. Nobody else can see it.",
      }
    : early
      ? {
          tone: "act",
          title: `Missed you! Round ${early.round}: your move.`,
          body: "The hounds' move just missed your square. Choose now; the chain catches up behind you.",
        }
      : undefined;
  const line =
    aheadLine ??
    packLine ??
    (shown
      ? coach({
          m: shown,
          history,
          at,
          possible: trail?.possible.size,
          dashing,
          dashesLeft,
          planned,
          friend: house !== undefined && shown.hounds.toLowerCase() !== house.toLowerCase(),
        })
      : undefined);
  const { safe, stamp, clearStamp } = useMoments(m, early ? early.round - 1 : undefined);
  // the house's plan, until the chain shows its turn: the hounds move on screen as soon as it decides
  const pv = view.preview;
  const ahead =
    m &&
    pv &&
    pv.id === m.id &&
    (m.round < pv.round || (m.round === pv.round && (m.phase === Phase.QuarryTurn || m.phase === Phase.HoundTurn)));
  const hounds = ahead ? pv.cells : m?.houndCells;
  useHoundSounds(hounds, sniff && `${lastRound!.round}:${sniff.hound}`);
  const waiting = line?.tone === "wait";
  const waited = useWaited(`${m?.id}-${m?.round}-${waiting}`, waiting);

  /** The move buttons: beside the board on a wide screen, in a thumb bar under it on a phone. */
  const controls = (where: "desk" | "phone") =>
    m && (
      <div className={`controls ${where}`}>
        <div className="pad">
          <span />
          <button onClick={() => go(Dir.N)} disabled={!canMove} aria-label="North" className="arrow n">
            <Arrow />
          </button>
          <span />
          <button onClick={() => go(Dir.W)} disabled={!canMove} aria-label="West" className="arrow w">
            <Arrow />
          </button>
          <button onClick={() => go(Dir.HOLD)} disabled={!canMove || dashing} className="hold">
            <span>Hold</span>
          </button>
          <button onClick={() => go(Dir.E)} disabled={!canMove} aria-label="East" className="arrow e">
            <Arrow />
          </button>
          <span />
          <button onClick={() => go(Dir.S)} disabled={!canMove} aria-label="South" className="arrow s">
            <Arrow />
          </button>
          <span />
        </div>
        <button
          className={`btn dash ${dashing ? "on" : ""}`}
          disabled={!canMove || dashesLeft === 0}
          onClick={() => {
            setDashing(!dashing);
            setPlanned(undefined);
          }}
        >
          {dashing ? "Cancel dash" : `Dash (${dashesLeft} left)`}
        </button>
      </div>
    );

  return (
    <main className={`play${m ? " in-match" : ""}${ended ? " ended" : ""}`}>
      {view.matchId === undefined || !m ? (
        view.matchId !== undefined ? (
          <section className="intro loading-chase">
            <BackLink to="/">Home</BackLink>
            <p className="lede">Loading your chase…</p>
            <p className="fine">Reading it from the chain and decrypting your square. Only your browser can.</p>
            {view.status.kind === "error" && <p className="bad">{view.status.text}</p>}
            <Slow>
              <p>
                This is taking longer than usual. The network or Zama's relayer may be slow; it keeps trying on its own,
                and your chase is safe on chain.
              </p>
              <button className="secondary" onClick={() => location.reload()}>
                Try again
              </button>
            </Slow>
            <button className="primary big new-chase" onClick={leave}>
              Start a new chase
            </button>
          </section>
        ) : (
          <Rules
            onStart={(den) => void start(den, ownLink ? undefined : hunter)}
            busy={busy}
            account={account}
            hunter={ownLink ? undefined : hunter}
            ownLink={ownLink}
          />
        )
      ) : (
        <>
          <div className="match-head">
            <h1 className="round-plaque">{ended ? "Chase over" : `Round ${shown!.round} of ${HEATH.rounds}`}</h1>
            <div className="rounds" role="list" aria-label="Rounds">
              {Array.from({ length: HEATH.rounds }, (_, i) => i + 1).map((r) => (
                <div
                  key={r}
                  role="listitem"
                  title={HEATH.coverRounds.includes(r) ? `Round ${r}: your square is shown after it` : `Round ${r}`}
                  className={[
                    r < shown!.round || (ended && r <= m.round) ? "done" : "",
                    r === shown!.round && !ended ? "now" : "",
                    HEATH.coverRounds.includes(r) ? "cv" : "",
                  ].join(" ")}
                >
                  {r}
                </div>
              ))}
            </div>
            <span className="head-tools">
              <SoundToggle />
            </span>
          </div>
          {line && (
            <div className="coach-slot">
              <Coach line={line} waited={waited} />
            </div>
          )}
          <section className="board-col">
            <div className={`board stage ${waiting && !ended ? "prowl" : ""}`}>
              {safe !== undefined && (
                <div className="flash safe" aria-hidden="true">
                  <span>Safe!</span>
                  <small>Round {safe} survived</small>
                </div>
              )}
              {stamp && (
                <button className={`stamp ${stamp}`} onClick={clearStamp} aria-label="Close">
                  <span>{stamp === "caught" ? "Caught!" : "Escaped!"}</span>
                  <small>{stamp === "caught" ? "A hound landed on you." : "The hounds never found you."}</small>
                </button>
              )}
              <TableBoard
                prowl={waiting && !ended}
                map={HEATH}
                hounds={hounds}
                route={view.route}
                possible={ended ? undefined : trail?.possible}
                sniff={ended ? undefined : sniff}
                covers={covers}
                targets={targets}
                planned={planned}
                you={ended ? undefined : shownAt}
                checked={history?.route?.legal}
                onCell={(c) => turnFrom !== undefined && go(dirTo(planned ?? turnFrom, c))}
              />
            </div>
            <div className="legend">
              <span>
                <i className="lg-course" /> your route (only you see it)
              </span>
              <span>
                <i className="lg-scent" /> where the hounds think you could be
              </span>
              <span>
                <i className="lg-wall" /> boulders block everyone
              </span>
            </div>
            {!ended && controls("phone")}
          </section>
          <aside className="side-right">
            {!ended && (
              <div className="panel move-panel">
                <h2>Your move</h2>
                {controls("desk")}
                <p className="fine">Tap a glowing square, or use the arrow keys. Space holds.</p>
              </div>
            )}
            {ended && (
              <div className="panel end-actions">
                <h2>
                  {m.outcome === Outcome.Escaped
                    ? "You got away"
                    : m.outcome === Outcome.Caught
                      ? "Caught"
                      : "Chase over"}
                </h2>
                {history?.route ? (
                  <p className={history.route.legal ? "ok" : "bad"}>
                    {history.route.legal
                      ? `Your whole route is public now, and the contract checked all ${history.route.cells.length} steps.`
                      : "The route check failed."}
                  </p>
                ) : (
                  <p className="fine">Publishing your route with its proof…</p>
                )}
                <div className="btn-row">
                  <button
                    className="primary big new-chase"
                    onClick={() => {
                      leave();
                      // a rematch keeps the same hounds: the house, or the same friend
                      void start(randomDen(), m.hounds.toLowerCase() === house?.toLowerCase() ? undefined : m.hounds);
                    }}
                  >
                    Start a new chase
                  </button>
                  <Link className="secondary" to={`/chase/${m.id}`}>
                    Replay
                  </Link>
                </div>
                <ClaimSeals m={m} account={account} house={house} />
                {history && <ShareResult m={m} history={history} />}
              </div>
            )}
            <WagerPanel m={m} account={account} />
            {history && (
              <details className="panel more">
                <summary>Public record: what everyone else can see</summary>
                <Record history={history} stepRounds={view.stepRounds} route={view.route} />
              </details>
            )}
          </aside>
          <aside className="side-left">
            {pack && packRows.length > 0 && <PackPanel pack={pack} rows={packRows} me={account.address} />}
            <div className="panel hounds-panel">
              <h2>The hounds</h2>
              <div className="hounds">
                {HOUNDS.map((h, i) => (
                  <div key={h.name} className={`hound-card h${i}${sniff?.hound === i ? " sniffed" : ""}`}>
                    <HoundBadge i={i} size={34} />
                    <div>
                      <strong>{houndName(i, true)}</strong> <span className="at">{label(hounds![i])}</span>
                      <div className="fine">{h.habit}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </>
      )}
      {(view.status.kind === "error" || (view.status.kind === "busy" && !m)) && (
        <div className={`status ${view.status.kind}`} role="status">
          {view.status.kind === "busy" && <span className="spinner" />}
          <span>{view.status.text}</span>
          {view.status.kind === "error" && <button onClick={dismiss}>OK</button>}
        </div>
      )}
    </main>
  );
}
