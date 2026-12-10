import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";

/**
 * A way back from a page reached from somewhere else: back through the history when the player came
 * from inside the site, or to `to` when they arrived on a shared link.
 */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <Link
      className="back-link"
      to={to}
      onClick={(e) => {
        if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) {
          e.preventDefault();
          navigate(-1);
        }
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M15 4 L7 12 L15 20" />
      </svg>
      {children}
    </Link>
  );
}
