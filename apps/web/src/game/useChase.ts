import { useCallback, useEffect, useRef, useState } from "react";
import { ZeroAddress, formatEther, type Contract } from "ethers";
import { HEATH, manhattan, type Trail } from "@quarry/core";
import {
  Decryptor,
  NO_SNIFF,
  Phase,
  encryptPack,
  pickFromPack,
  lowFees,
  publicDecrypt,
  quarryContract,
  readHistory,
  readMatch,
  trailFrom,
  type DirPack,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";
import { getFhe, provider, readOnlyQuarry } from "../lib/chain";
import type { Account } from "../lib/account";
import { ensureGas as ensureGasFor } from "../lib/gas";
import { NET } from "../lib/env";
import { friendly } from "../lib/errors";
import { settleOutlook } from "./ahead";

/** The chase in progress, remembered per player so a wallet and the guest key never share one. */
const matchKey = (address: string) => `quarry.match.v1.${address.toLowerCase()}`;
const POLL_MS = NET.name === "localhost" ? 800 : 2500;
/** If nobody settles a round for this long, the player's browser settles it (anyone may). */
const SELF_SETTLE_AFTER_MS = 25_000;

type RoundResult = Awaited<ReturnType<typeof publicDecrypt>>;

const START = [...HEATH.houndStarts] as [number, number, number];

/** Chases started before matches were remembered per player belong to the guest key. */
function migrateGuestMatch(account: Account): string | null {
  const old = localStorage.getItem("quarry.match.v1");
  if (old === null || account.kind !== "guest") return null;
  localStorage.removeItem("quarry.match.v1");
  localStorage.setItem(matchKey(account.address), old);
  return old;
}

export type Status = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "error"; text: string };

export interface ChaseView {
  address: string;
  balance: string;
  matchId?: bigint;
  m?: MatchState;
  history?: MatchHistory;
  /** The den, then the cell after each secret step: known to this player only until the route is published. */
  route: number[];
  stepRounds: number[];
  at?: number;
  /** Every cell the hounds could believe the Quarry is on. */
  trail?: Trail;
  status: Status;
  /** The round this player already sent a move for: controls stay locked even if a lagging node still shows it. */
  movedRound?: number;
}

/** One player's chase. The caller remounts it (with a React key) when the account changes. */
export function useChase(account: Account) {
  const walletRef = useRef(account);
  /** Sends transactions; reads go through our own provider, which sees fresh state. */
  const contractRef = useRef<Contract>(quarryContract(NET.quarry, account.signer));
  const decryptorRef = useRef<Decryptor>();
  const clearRef = useRef(new Map<string, number>());
  const settlingSince = useRef<number>();
  /** The round's public result with its proof, fetched as soon as the round waits for it. */
  const resultRef = useRef<{ key: string; p: Promise<RoundResult> }>();
  const settledRef = useRef<string>();
  /** Directions encrypted ahead of time, so a move goes out as soon as the player picks it. */
  const packRef = useRef<Promise<DirPack | undefined>>();

  const prefetchPack = useCallback(() => {
    packRef.current ??= getFhe()
      .then((fhe) => encryptPack(fhe, NET.quarry, walletRef.current.address))
      .catch(() => {
        packRef.current = undefined; // try again later, or encrypt on demand
        return undefined;
      });
  }, []);
  const [view, setView] = useState<ChaseView>(() => {
    const saved = localStorage.getItem(matchKey(account.address)) ?? migrateGuestMatch(account);
    return {
      address: walletRef.current.address,
      balance: "…",
      matchId: saved ? BigInt(saved) : undefined,
      route: [],
      stepRounds: [],
      status: { kind: "idle" },
    };
  });
  const patch = useCallback((p: Partial<ChaseView>) => setView((v) => ({ ...v, ...p })), []);
  const atRef = useRef<number>();
  const currentAt = useCallback(() => atRef.current, []);
  const setStatus = useCallback((status: Status) => patch({ status }), [patch]);

  const roundResult = useCallback((m: MatchState) => {
    const key = `${m.id}:${m.round}`;
    if (resultRef.current?.key !== key) {
      const cover = HEATH.coverRounds.includes(m.round);
      const p = getFhe().then((fhe) => publicDecrypt(fhe, cover ? [m.caught, m.coverPos] : [m.caught]));
      p.catch(() => {
        if (resultRef.current?.p === p) resultRef.current = undefined; // fetch again next time
      });
      resultRef.current = { key, p };
    }
    return resultRef.current.p;
  }, []);

  const decryptor = useCallback(async () => {
    decryptorRef.current ??= new Decryptor(await getFhe(), NET.quarry, walletRef.current.signer);
    return decryptorRef.current;
  }, []);

  /** Read the match, its public history, and decrypt this player's own steps. */
  const refresh = useCallback(
    async (id: bigint) => {
      const c = readOnlyQuarry;
      const m = await readMatch(c, id);
      if (m.quarry.toLowerCase() !== walletRef.current.address.toLowerCase()) return;
      const [history, stepHandles, stepRounds] = await Promise.all([
        readHistory(c, id, START, NET.fromBlock),
        c.getStepHandles(id) as Promise<string[]>,
        c.getStepRounds(id).then((r: bigint[]) => r.map(Number)),
      ]);
      const handles = [m.den, ...stepHandles];
      const missing = handles.filter((h) => !clearRef.current.has(h.toLowerCase()));
      if (missing.length) {
        const d = await decryptor();
        const res = await d.decrypt(missing);
        for (const [h, v] of res) clearRef.current.set(h, Number(v));
      }
      const route = handles.map((h) => clearRef.current.get(h.toLowerCase()));
      if (route.some((v) => v === undefined)) return;
      const cells = route as number[];
      // the hounds' sniffs are sealed to them, but the player can work out each answer from their own route
      const sniffs = new Map<number, boolean>();
      for (const r of history.rounds) {
        if (r.sniffer === undefined || r.sniffer === NO_SNIFF || !r.houndsAfter) continue;
        const last = stepRounds.lastIndexOf(r.round);
        const pos = last >= 0 ? cells[last + 1] : cells[0];
        sniffs.set(r.round, manhattan(pos, r.houndsAfter[r.sniffer]) <= HEATH.sniffRadius);
      }
      atRef.current = cells[cells.length - 1];
      patch({
        m,
        history,
        route: cells,
        stepRounds,
        at: cells[cells.length - 1],
        trail: trailFrom(HEATH, history, sniffs),
      });
      return m;
    },
    [decryptor, patch],
  );

  // poll the match while it is on
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const bal = await provider.getBalance(walletRef.current.address).catch(() => undefined);
      if (bal !== undefined) patch({ balance: formatEther(bal) });
      const id = view.matchId;
      if (id === undefined) return;
      try {
        const m = await refresh(id);
        if (!m) return;
        // get the next move's encryption ready while the hounds move and the player thinks
        if (m.phase !== Phase.Ended) prefetchPack();
        if (m.phase === Phase.Settling) {
          settlingSince.current ??= Date.now();
          void roundResult(m).catch(() => undefined); // ready for the next move, which settles this round
          const outlook = settleOutlook(m, currentAt());
          const key = `${m.id}:${m.round}`;
          // a result that ends the chase is shown at once; a stuck round is settled after a while
          if (
            settledRef.current !== key &&
            (outlook === "over" || Date.now() - settlingSince.current > SELF_SETTLE_AFTER_MS)
          ) {
            settledRef.current = key;
            await settleMyself(m).catch((e) => {
              settledRef.current = undefined;
              throw e;
            });
          }
        } else settlingSince.current = undefined;
      } catch (e) {
        console.warn(e);
      }
    };
    const settleMyself = async (m: MatchState) => {
      settlingSince.current = Date.now();
      const r = await roundResult(m);
      const tx = await contractRef.current.settleRound(
        m.id,
        r.abiEncodedClearValues,
        r.decryptionProof,
        await lowFees(provider),
      );
      await tx.wait();
    };
    const loop = async () => {
      while (!stop) {
        await tick();
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    };
    void loop();
    return () => {
      stop = true;
    };
  }, [view.matchId, refresh, patch, prefetchPack, roundResult, currentAt]);

  const ensureGas = useCallback(
    () =>
      ensureGasFor(walletRef.current.address, () =>
        setStatus({
          kind: "busy",
          text: `Getting free test gas for your ${walletRef.current.kind === "guest" ? "guest key" : "wallet"}…`,
        }),
      ),
    [setStatus],
  );

  /** Start a chase: against the house hounds, or against a friend who plays them (`hunter`). */
  const start = useCallback(
    async (hunter?: string) => {
      try {
        await ensureGas();
        setStatus({ kind: "busy", text: "Loading the encryption keys…" });
        await getFhe();
        setStatus({ kind: "busy", text: "Drawing your den with on-chain randomness…" });
        const c = contractRef.current;
        const rc = await (await c.createMatch(hunter ?? ZeroAddress, await lowFees(provider))).wait();
        const ev = (rc!.logs as { topics: string[]; data: string }[])
          .map((l) => c.interface.parseLog(l))
          .find((e) => e?.name === "MatchCreated");
        const id: bigint = ev!.args.matchId;
        localStorage.setItem(matchKey(walletRef.current.address), id.toString());
        clearRef.current.clear();
        setStatus({
          kind: "busy",
          text:
            walletRef.current.kind === "wallet"
              ? "Decrypting your den (only you can). Your wallet asks you to sign once: it costs nothing…"
              : "Decrypting your den (only you can)…",
        });
        patch({
          matchId: id,
          route: [],
          stepRounds: [],
          at: undefined,
          m: undefined,
          history: undefined,
          trail: undefined,
        });
        for (let i = 0; i < 40; i++) {
          if (await refresh(id)) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
        setStatus({ kind: "idle" });
      } catch (e) {
        setStatus({ kind: "error", text: friendly(e) });
      }
    },
    [ensureGas, patch, refresh, setStatus],
  );

  const play = useCallback(
    async (dirs: number[]) => {
      const id = view.matchId;
      if (id === undefined) return;
      try {
        await ensureGas();
        setStatus({ kind: "busy", text: dirs.length > 1 ? "Sealing your dash…" : "Sealing your move…" });
        prefetchPack();
        const pack = await packRef.current;
        packRef.current = undefined;
        const enc = pickFromPack(
          pack ?? (await encryptPack(await getFhe(), NET.quarry, walletRef.current.address)),
          dirs,
        );
        setStatus({ kind: "busy", text: "Sending it to the contract, which checks it without seeing it…" });
        const c = contractRef.current;
        const fees = await lowFees(provider);
        const m = view.m;
        // the last round is still waiting for its result: settle it in the same transaction
        // (if someone else settles it first, the contract just makes the move)
        const pending = m?.phase === Phase.Settling ? await roundResult(m) : undefined;
        const tx = pending
          ? dirs.length > 1
            ? await c.settleAndDash(
                id,
                pending.abiEncodedClearValues,
                pending.decryptionProof,
                enc.handles[0],
                enc.handles[1],
                enc.proof,
                fees,
              )
            : await c.settleAndMove(
                id,
                pending.abiEncodedClearValues,
                pending.decryptionProof,
                enc.handles[0],
                enc.proof,
                fees,
              )
          : dirs.length > 1
            ? await c.dash(id, enc.handles[0], enc.handles[1], enc.proof, fees)
            : await c.move(id, enc.handles[0], enc.proof, fees);
        await tx.wait();
        // show the new turn before unlocking the controls, so a second click can't land in a finished turn
        patch({ movedRound: m && (pending ? m.round + 1 : m.round) });
        setStatus({ kind: "busy", text: "Move confirmed. Updating the board…" });
        await refresh(id).catch(() => undefined);
        setStatus({ kind: "idle" });
      } catch (e) {
        setStatus({ kind: "error", text: friendly(e) });
      }
    },
    [ensureGas, patch, prefetchPack, refresh, roundResult, setStatus, view.matchId, view.m],
  );

  const leave = useCallback(() => {
    localStorage.removeItem(matchKey(walletRef.current.address));
    clearRef.current.clear();
    patch({
      matchId: undefined,
      m: undefined,
      history: undefined,
      route: [],
      stepRounds: [],
      at: undefined,
      trail: undefined,
      status: { kind: "idle" },
    });
  }, [patch]);

  return { view, start, play, leave, dismiss: () => setStatus({ kind: "idle" }) };
}
