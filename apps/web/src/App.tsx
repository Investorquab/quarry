import { useEffect, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { formatEther } from "ethers";
import { Play } from "./pages/Play";
import { Chase } from "./pages/Chase";
import { Chases } from "./pages/Chases";
import { Fair } from "./pages/Fair";
import { Landing } from "./pages/Landing";
import { exportGuestKey, guestWallet, provider } from "./lib/chain";
import { NET } from "./lib/env";

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="12.5" cy="12.5" r="9" fill="none" stroke="var(--course)" strokeWidth="3" />
      <path d="M18.5 18.5 L26 26" stroke="var(--course)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function GuestChip() {
  const [bal, setBal] = useState<string>();
  const address = guestWallet().address;
  useEffect(() => {
    const t = setInterval(
      () =>
        provider.getBalance(address).then(
          (b) => setBal(formatEther(b)),
          () => undefined,
        ),
      5000,
    );
    provider.getBalance(address).then(
      (b) => setBal(formatEther(b)),
      () => undefined,
    );
    return () => clearInterval(t);
  }, [address]);
  return (
    <details className="chip">
      <summary>
        Guest {address.slice(0, 6)}… · {bal === undefined ? "…" : Number(bal).toFixed(4)} ETH
      </summary>
      <div className="chip-menu">
        <p className="fine">
          This key lives only in this browser and holds free {NET.name} test ETH. Export it to keep your chases.
        </p>
        <button onClick={() => navigator.clipboard?.writeText(exportGuestKey() ?? "")}>Copy guest key</button>
      </div>
    </details>
  );
}

export function App() {
  return (
    <>
      <header className="top">
        <Link to="/" className="logo">
          <Logo />
          Quarry
        </Link>
        <nav>
          <NavLink to="/play">Play</NavLink>
          <NavLink to="/chases">Chases</NavLink>
          <NavLink to="/fair">How it&apos;s fair</NavLink>
        </nav>
        <GuestChip />
      </header>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/play" element={<Play />} />
        <Route path="/chase/:id" element={<Chase />} />
        <Route path="/chases" element={<Chases />} />
        <Route path="/fair" element={<Fair />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
