import { useCallback, useEffect, useRef, useState } from "react";
import { fetchArchived } from "../lib/api";
import { HEATH, type Trail } from "@quarry/core";
import {
  isPruned,
  keptFrom,
  Decryptor,
  NO_SNIFF,
  quarryContract,
  readHistory,
  readMatch,
  trailFrom,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";
import type { Account } from "../lib/account";
import { confirm, getFhe, provider, readOnlyQuarry, send as sendTx } from "../lib/chain";
import { NET } from "../lib/env";
import { friendly } from "../lib/errors";
import { ensureGas } from "../lib/gas";
import type { Status } from "./useChase";

const START = [...HEATH.houndStarts] as [number, number, number];
const POLL_MS = NET.name === "localhost" ? 800 : 2500;

export interface HuntView {
  m?: MatchState;
  history?: MatchHistory;
  /** Sniff answers by round: true when the hound smelled the Quarry. Only the hunter can read these. */
  sniffs: Map<number, boolean>;
  /** Every square the Quarry could be on, given what the hunter knows. */
  trail?: Trail;
  status: Status;
  error?: string;
}

/** The chases in which this account plays the hounds, newest first. */
export async function myHunts(address: string): Promise<bigint[]> {
  const filter = readOnlyQuarry.filters.MatchCreated(null, null, address);
  const logs = await readOnlyQuarry.queryFilter(filter, NET.fromBlock).catch(async (e) => {
    // a pruning node keeps only the last day and a half: the hunts in it are the ones still on
    if (!isPruned(e)) throw e;
    return readOnlyQuarry.queryFilter(filter, await keptFrom(provider, NET.fromBlock));
  });
  return logs.map((l) => BigInt((l as unknown as { args: { matchId: bigint } }).args.matchId)).reverse();
}

/** Play the hounds in one chase: watch it, read the private sniff answers, and send each hound turn. */
export function useHunt(account: Account, id: bigint) {
  const [view, setView] = useState<HuntView>({ sniffs: new Map(), status: { kind: "idle" } });
  const decryptor = useRef<Decryptor>();
  const sniffs = useRef(new Map<number, boolean>());
  const contract = useRef(quarryContract(NET.quarry, account.signer));

  const refresh = useCallback(async () => {
    const m = await readMatch(readOnlyQuarry, id);
    const history = await readHistory(readOnlyQuarry, id, START, NET.fromBlock, (await fetchArchived(id)) ?? undefined);
    if (m.hounds.toLowerCase() === account.address.toLowerCase()) {
      const sealed = history.rounds.filter((r) => r.sniffHandle && !sniffs.current.has(r.round));
      if (sealed.length) {
        decryptor.current ??= new Decryptor(await getFhe(), NET.quarry, account.signer);
        const res = await decryptor.current.decrypt(sealed.map((r) => r.sniffHandle!));
        for (const r of sealed) {
          const v = res.get(r.sniffHandle!.toLowerCase());
          if (typeof v === "boolean") sniffs.current.set(r.round, v);
        }
      }
    }
    setView((v) => ({
      ...v,
      m,
      history,
      sniffs: new Map(sniffs.current),
      trail: trailFrom(HEATH, history, sniffs.current),
      error: undefined,
    }));
  }, [account, id]);

  useEffect(() => {
    let stop = false;
    const loop = async () => {
      while (!stop) {
        try {
          await refresh();
        } catch (e) {
          if (!stop) setView((v) => ({ ...v, error: friendly(e) }));
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    };
    void loop();
    return () => {
      stop = true;
    };
  }, [refresh]);

  const setStatus = (status: Status) => setView((v) => ({ ...v, status }));

  /** Move the three hounds to `cells`; `sniffer` is 0-2, or 255 for no sniff. */
  const send = useCallback(
    async (cells: [number, number, number], sniffer: number) => {
      try {
        await ensureGas(account.address, () =>
          setStatus({ kind: "busy", text: "Getting free test gas for your hounds…" }),
        );
        setStatus({ kind: "busy", text: "Sending the hounds…" });
        const who = sniffer >= 0 && sniffer < 3 ? sniffer : NO_SNIFF;
        const tx = await sendTx(contract.current, "houndTurn", id, cells, who);
        await confirm(tx);
        setStatus({ kind: "idle" });
        await refresh();
      } catch (e) {
        setStatus({ kind: "error", text: friendly(e) });
      }
    },
    [account.address, id, refresh],
  );

  return { view, send, dismiss: () => setStatus({ kind: "idle" }) };
}
