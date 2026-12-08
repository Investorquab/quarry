/** Plain words for what went wrong, and what happens next. */
export function friendly(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string } | undefined;
  const msg = String(err?.shortMessage ?? err?.message ?? e);
  if (/insufficient funds/i.test(msg)) return "Out of test gas. Asking the faucet for more; try again in a moment.";
  if (/user rejected/i.test(msg)) return "You cancelled the transaction.";
  if (/relayer|gateway|fetch failed|Failed to fetch/i.test(msg))
    return "The Zama relayer did not answer. It retries on its own; if it persists, the testnet relayer may be down.";
  return msg.slice(0, 220);
}
