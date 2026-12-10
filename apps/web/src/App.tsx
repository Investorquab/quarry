import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { formatEther } from "ethers";
import { Play } from "./pages/Play";
import { Chase } from "./pages/Chase";
import { Chases } from "./pages/Chases";
import { Landing } from "./pages/Landing";
import { Hunt } from "./pages/Hunt";
import { Leaders } from "./pages/Leaders";
import { PackPage } from "./pages/Pack";
import { Profile, useChallengeCount } from "./pages/Profile";
import { exportGuestKey, getFhe, provider } from "./lib/chain";
import { applyProfileCode, connectWallet, hasWallet, switchToGuest, useAccount } from "./lib/account";
import { prefetchStart, warmSealer } from "./lib/seal";
import { matchKey } from "./game/useChase";
import { friendly } from "./lib/errors";
import { NET } from "./lib/env";
import { GameLogo } from "./components/GameLogo";
import { World } from "./components/World";
import { PieceIcon } from "./components/Pieces";
import { SoundToggle, ThemeToggle } from "./components/Toggles";

function AccountChip() {
  const account = useAccount();
  const [bal, setBal] = useState<string>();
  const [error, setError] = useState<string>();
  const [connecting, setConnecting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const { address, kind } = account;
  useEffect(() => {
    setBal(undefined);
    const load = () =>
      provider.getBalance(address).then(
        (b) => setBal(formatEther(b)),
        () => undefined,
      );
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [address]);

  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => ref.current?.removeAttribute("open");
  // close the menu on a click anywhere else
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, []);

  const connect = async () => {
    setConnecting(true);
    setError(undefined);
    try {
      await connectWallet();
      close();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <details className="chip" ref={ref}>
      <summary>
        {kind === "guest" ? "Guest" : "Wallet"} {address.slice(0, 6)}… ·{" "}
        {bal === undefined ? "…" : Number(bal).toFixed(4)} ETH
      </summary>
      <div className="chip-menu">
        <Link className="profile-link" to={`/player/${address}`} onClick={() => ref.current?.removeAttribute("open")}>
          My profile, seals and challenges
        </Link>
        {kind === "guest" ? (
          <>
            <p className="fine">
              Your guest profile lives in this browser and holds free {NET.name} test ETH. To play as the same player on
              another phone or computer, copy your profile code and paste it there. Keep it private: whoever has it
              plays as you.
            </p>
            <button
              onClick={() => {
                void navigator.clipboard?.writeText(exportGuestKey() ?? "");
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy my profile code"}
            </button>
            <details className="code-in">
              <summary>I have a profile code</summary>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Paste your profile code"
                aria-label="Profile code"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                disabled={!code.trim()}
                onClick={() => {
                  if (
                    !confirm(
                      "Switch this browser to that profile? Copy this browser's own code first if you want it back.",
                    )
                  )
                    return;
                  try {
                    applyProfileCode(code);
                    setCode("");
                    setError(undefined);
                    close();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Use this profile here
              </button>
            </details>
            <button onClick={connect} disabled={connecting}>
              {connecting ? "Waiting for your wallet…" : "Use my own wallet"}
            </button>
            {!hasWallet() && <p className="fine">No browser wallet found in this browser.</p>}
          </>
        ) : (
          <>
            <p className="fine">
              Playing with your own wallet on {NET.name}. It signs each move, and once to let you read your own den.
            </p>
            <button
              onClick={() => {
                switchToGuest();
                close();
              }}
            >
              Back to the guest key
            </button>
          </>
        )}
        {error && <p className="bad">{error}</p>}
      </div>
    </details>
  );
}

/** The game's own pages: Play now opens these, with the in-game navigation and the account. */
function GameHeader() {
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenu(false), [pathname]);
  return (
    <header className="top">
      <Link to="/" className="logo" aria-label="Quarry home">
        <GameLogo variant="mark" />
      </Link>
      <button
        className="menu-btn"
        aria-expanded={menu}
        aria-controls="main-nav"
        aria-label="Menu"
        onClick={() => setMenu(!menu)}
      >
        {menu ? "✕" : "☰"}
      </button>
      <nav id="main-nav" className={menu ? "open" : ""} onClick={() => setMenu(false)}>
        <NavLink to="/play">Play</NavLink>
        <NavLink to="/hunt">Challenge a friend</NavLink>
        <NavLink to="/pack">Hunt together</NavLink>
        <NavLink to="/chases">Chases</NavLink>
        <NavLink to="/leaders">Leaderboard</NavLink>
      </nav>
      <span className="top-tools">
        <ThemeToggle />
        <SoundToggle />
      </span>
      <ProfileButton />
      <AccountChip />
    </header>
  );
}

/** The player's profile, with their challenges inside it: one button, with the count of challenges done. */
function ProfileButton() {
  const { address } = useAccount();
  const count = useChallengeCount(address);
  return (
    <NavLink
      to={`/player/${address}`}
      end
      className="profile-btn"
      aria-label={count ? `My profile: ${count.got} of ${count.of} challenges done` : "My profile"}
    >
      <PieceIcon kind="fox" size={34} />
      <span className="pb-label">Profile</span>
      {count && (
        <span className="pb-count" title="Challenges done">
          {count.got}/{count.of}
        </span>
      )}
    </NavLink>
  );
}

/** The landing page is one long page: its header only jumps between sections and opens the game. */
function LandingHeader() {
  return (
    <header className="top landing-top">
      <Link to="/" className="logo" aria-label="Quarry home">
        <GameLogo variant="mark" />
      </Link>
      <nav>
        <a href="#how">How it plays</a>
        <a href="#hounds">The hounds</a>
        <a href="#fair">How it&apos;s fair</a>
        <a href="#fhe">Under the hood</a>
      </nav>
      <span className="top-tools">
        <ThemeToggle />
      </span>
      <Link className="primary play-now" to="/play">
        Play now
      </Link>
    </header>
  );
}

function GamePage({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <>
      <GameHeader />
      {/* each page eases in as it opens */}
      <div className="route" key={pathname.split("/")[1]}>
        {children}
      </div>
    </>
  );
}

export function App() {
  // fetch the encryption library and keys in the background, so the first move doesn't wait for them
  useEffect(() => {
    const t = setTimeout(() => void getFhe().catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, []);
  // seal the next chase's den and moves while the player reads the landing page: proving takes a
  // while on a phone, and this way it is usually done before they press Start
  const { address } = useAccount();
  useEffect(() => {
    const t = setTimeout(() => {
      if (localStorage.getItem(matchKey(address))) return; // a chase is on: the play screen takes over
      warmSealer();
      prefetchStart(address).catch(() => undefined);
    }, 1500);
    return () => clearTimeout(t);
  }, [address]);
  return (
    <>
      <World />
      <Routes>
        <Route
          path="/"
          element={
            <>
              <LandingHeader />
              <Landing />
            </>
          }
        />
        <Route
          path="/play"
          element={
            <GamePage>
              <Play />
            </GamePage>
          }
        />
        <Route
          path="/chase/:id"
          element={
            <GamePage>
              <Chase />
            </GamePage>
          }
        />
        <Route
          path="/chases"
          element={
            <GamePage>
              <Chases />
            </GamePage>
          }
        />
        <Route
          path="/leaders"
          element={
            <GamePage>
              <Leaders />
            </GamePage>
          }
        />
        <Route
          path="/hunt"
          element={
            <GamePage>
              <Hunt />
            </GamePage>
          }
        />
        <Route
          path="/hunt/:id"
          element={
            <GamePage>
              <Hunt />
            </GamePage>
          }
        />
        <Route
          path="/pack"
          element={
            <GamePage>
              <PackPage />
            </GamePage>
          }
        />
        <Route
          path="/pack/:id"
          element={
            <GamePage>
              <PackPage />
            </GamePage>
          }
        />
        <Route
          path="/player/:address"
          element={
            <GamePage>
              <Profile />
            </GamePage>
          }
        />
        {/* How it's fair is a section of the landing page now */}
        <Route path="/fair" element={<Navigate to="/#fair" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
