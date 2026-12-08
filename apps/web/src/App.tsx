import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { formatEther } from "ethers";
import { Play } from "./pages/Play";
import { Chase } from "./pages/Chase";
import { Chases } from "./pages/Chases";
import { Fair } from "./pages/Fair";
import { Landing } from "./pages/Landing";
import { Hunt } from "./pages/Hunt";
import { Leaders } from "./pages/Leaders";
import { exportGuestKey, getFhe, provider } from "./lib/chain";
import { connectWallet, hasWallet, switchToGuest, useAccount } from "./lib/account";
import { friendly } from "./lib/errors";
import { NET } from "./lib/env";

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="12.5" cy="12.5" r="9" fill="none" stroke="var(--course)" strokeWidth="3" />
      <path d="M18.5 18.5 L26 26" stroke="var(--course)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function AccountChip() {
  const account = useAccount();
  const [bal, setBal] = useState<string>();
  const [error, setError] = useState<string>();
  const [connecting, setConnecting] = useState(false);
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
        {kind === "guest" ? (
          <>
            <p className="fine">
              This key lives only in this browser and holds free {NET.name} test ETH. Export it to keep your chases.
            </p>
            <button onClick={() => navigator.clipboard?.writeText(exportGuestKey() ?? "")}>Copy guest key</button>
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

export function App() {
  // fetch the encryption library and keys in the background, so the first move doesn't wait for them
  useEffect(() => {
    const t = setTimeout(() => void getFhe().catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, []);
  return (
    <>
      <header className="top">
        <Link to="/" className="logo">
          <Logo />
          Quarry
        </Link>
        <nav>
          <NavLink to="/play">Play</NavLink>
          <NavLink to="/hunt">Challenge a friend</NavLink>
          <NavLink to="/chases">Chases</NavLink>
          <NavLink to="/leaders">Leaderboard</NavLink>
          <NavLink to="/fair">How it&apos;s fair</NavLink>
        </nav>
        <AccountChip />
      </header>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/play" element={<Play />} />
        <Route path="/chase/:id" element={<Chase />} />
        <Route path="/chases" element={<Chases />} />
        <Route path="/leaders" element={<Leaders />} />
        <Route path="/hunt" element={<Hunt />} />
        <Route path="/hunt/:id" element={<Hunt />} />
        <Route path="/fair" element={<Fair />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
