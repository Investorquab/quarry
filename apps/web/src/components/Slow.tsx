import { useEffect, useState, type ReactNode } from "react";

/**
 * Shown only once something has taken longer than `after` seconds: what is going on, and a way out,
 * so a slow network or relayer never leaves a player looking at a spinner with nothing to do.
 */
export function Slow({ after = 12, children }: { after?: number; children: ReactNode }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), after * 1000);
    return () => clearTimeout(t);
  }, [after]);
  return late ? (
    <div className="slow" role="status">
      {children}
    </div>
  ) : null;
}

/** A page that is still reading from the chain: says so, and after a while offers a retry and a way back. */
export function Loading({ text, back }: { text: string; back?: ReactNode }) {
  return (
    <main className="page loading-page">
      {back}
      <p className="lede">{text}</p>
      <Slow>
        <p>This is taking longer than usual. The network or Zama's relayer may be slow; it keeps trying on its own.</p>
        <button className="secondary" onClick={() => location.reload()}>
          Try again
        </button>
      </Slow>
    </main>
  );
}
