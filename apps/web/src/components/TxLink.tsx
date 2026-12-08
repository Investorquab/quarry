import { txUrl } from "@quarry/client";
import { NET } from "../lib/env";

/** A link to a transaction on the explorer; nothing on a chain without one. */
export function TxLink({ hash, children }: { hash?: string; children: React.ReactNode }) {
  const url = hash ? txUrl(NET, hash) : undefined;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : null;
}
