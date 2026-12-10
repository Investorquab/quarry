import { useCallback, useEffect, useRef, useState } from "react";
import { ZeroAddress, formatEther, type Contract } from "ethers";
import { HEATH, manhattan, type Trail } from "@quarry/core";
import {
  Decryptor,
  NO_SNIFF,
  Phase,
  pickFromPack,
  publicDecrypt,
  quarryContract,
  readHistory,
  readMatch,
  trailFrom,
  turnResult,
  type DirPack,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";
import { confirm, getFhe, provider, readOnlyQuarry, send, sendMove } from "../lib/chain";
import type { Account } from "../lib/account";
import { ensureGas as ensureGasFor } from "../lib/gas";
import { SEAL_MOVES, prefetchStart, seal, takeStart, takeStashed, warmSealer } from "../lib/seal";
import { fetchPreview } from "../lib/api";
import { NET } from "../lib/env";
import { friendly } from "../lib/errors";
import { settleOutlook } from "./ahead";

/**
 * The chase in progress, remembered per contract and per player: a redeployed contract starts its own
 * numbering, and a wallet and the guest key never share a chase.
 */
export const matchKey = (address: string) => `quarry.match.v2.${NET.quarry.toLowerCase()}.${address.toLowerCase()}`;
/** Reads in a row that find no chase of ours under the saved number before it is forgotten. */
const MISSING_LIMIT = 20;
/** The longest a public decryption may take before it is asked again. */
const DECRYPT_TIMEOUT_MS = 40_000;

/** A relayer request that never answers must not leave the player waiting forever. */
async function withLimit<T>(p: Promise<T>, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        t = setTimeout(
          () => reject(new Error(`Zama's relayer took too long to ${what}. Try again.`)),
          DECRYPT_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(t);
  }
}

/**
 * The player's own route, as their browser worked it out when they moved: the den, then each round's two
 * cells and the dashes left after it. The board shows it at once, instead of waiting for Zama's relayer
 * to decrypt what the player already knows; the decryption still runs, in the background, and wins if
 * it ever disagrees. A chase opened on another device has none, and decrypts as before.
 */
interface LocalRoute {
  den?: number;
  turns: Record<number, [number, number, number]>;
}
const routeKey = (id: bigint) => `quarry.route.v3.${NET.quarry.toLowerCase()}.${id}`;
function loadRoute(id: bigint): LocalRoute {
  try {
    const r = JSON.parse(localStorage.getItem(routeKey(id)) ?? "null") as LocalRoute | null;
    if (r && typeof r === "object" && r.turns) return r;
  } catch {
    // unreadable: start afresh
  }
  return { turns: {} };
}
function saveRoute(id: bigint, r: LocalRoute) {
  try {
    localStorage.setItem(routeKey(id), JSON.stringify(r));
  } catch {
    // storage full or blocked: the board falls back to decrypting
  }
}

/** Remember the den a chase started from (its index, 0-7), for a chase started outside the play screen. */
export function rememberDen(id: bigint, den: number) {
  saveRoute(id, { den: HEATH.dens[den] ?? HEATH.dens[0], turns: {} });
}

/** How far a chase has got, so a read from a lagging node can't move the board backwards. */
function progress(m: MatchState): number {
  if (m.phase === Phase.Ended) return 1_000 + (m.routeChecked ? 1 : 0);
  return m.round * 10 + m.phase;
}
/** Each poll is one cheap read unless the chase changed, so it can run often. */
const POLL_MS = NET.name === "localhost" ? 500 : 1000;
/** If nobody settles a round for this long, the player's browser settles it (anyone may). */
const SELF_SETTLE_AFTER_MS = 25_000;

type RoundResult = Awaited<ReturnType<typeof publicDecrypt>>;

/** Whether the events read so far include everything the match state says has happened. */
function historyCaughtUp(m: MatchState, h: MatchHistory): boolean {
  const r = h.rounds[m.round - 1];
  switch (m.phase) {
    case Phase.QuarryTurn:
      return m.round === 1 || h.rounds[m.round - 2]?.caught !== undefined;
    case Phase.HoundTurn:
      return r?.moved === true;
    case Phase.Settling:
      return r?.houndsAfter !== undefined;
    case Phase.Ended:
      return h.ended !== undefined && (!m.routeChecked || h.route !== undefined);
    default:
      return true;
  }
}

const START = [...HEATH.houndStarts] as [number, number, number];

/** Saved chases from before the key named the contract point at an old contract: drop them. */
function dropOldKeys() {
  for (const k of Object.keys(localStorage)) if (k.startsWith("quarry.match.v1")) localStorage.removeItem(k);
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
  /** Dashes this player has left: secret on chain, decrypted for them alone. */
  dashesLeft?: number;
  status: Status;
  /** The round this player already sent a move for: controls stay locked even if a lagging node still shows it. */
  movedRound?: number;
  /** Where the house's hounds are going this round, as soon as it has decided: shown before the block lands. */
  preview?: { id: bigint; round: number; cells: number[] };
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
  /**
   * Moves sealed ahead of time (each pack holds every direction), so a move goes out as soon as the
   * player picks it. A seal takes about 13 s (11 s of proving here, 2 s at Zama's relayer) whatever its
   * size, so each seal makes several moves' packs; a seal that stalls is dropped and retried.
   */
  const packsRef = useRef<Promise<DirPack | undefined>[]>(takeStashed(account.address).map((p) => Promise.resolve(p)));
  const prefetchPack = useCallback((need = 1) => {
    const packs = packsRef.current;
    if (packs.length >= need) return;
    // one seal makes several moves' packs; the next seal starts only once this one is done
    const after = packs.at(-1) ?? Promise.resolve(undefined);
    const batch = after.catch(() => undefined).then(() => seal(walletRef.current.address));
    const mine: Promise<DirPack | undefined>[] = Array.from({ length: SEAL_MOVES }, (_, i) =>
      batch.then(
        (b) => b[i],
        () => {
          // stalled or failed: drop the whole batch, the next prefetch asks again
          for (const p of mine) {
            const at = packsRef.current.indexOf(p);
            if (at >= 0) packsRef.current.splice(at, 1);
          }
          return undefined;
        },
      ),
    );
    packs.push(...mine);
  }, []);
  /** The oldest ready pack, or a freshly sealed one. */
  const takePack = useCallback(async (): Promise<DirPack> => {
    prefetchPack();
    for (let tries = 0; tries < 3; tries++) {
      const p = packsRef.current.shift();
      prefetchPack();
      const pack = await p;
      if (pack) return pack;
    }
    return (await seal(walletRef.current.address))[0];
  }, [prefetchPack]);
  const [view, setView] = useState<ChaseView>(() => {
    dropOldKeys();
    const saved = localStorage.getItem(matchKey(account.address));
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
  const missingRef = useRef(0);
  /** The furthest state read so far, per chase: older reads (from a lagging node) are ignored. */
  const latestRef = useRef<{ id: bigint; progress: number }>();
  /** Background decryptions running, so each handle is asked for once at a time. */
  const verifyingRef = useRef(new Set<string>());
  /** The chase state the history was last read for, and where each chase's events start. */
  const fullKeyRef = useRef<string>();
  const fromBlockRef = useRef(new Map<bigint, number>());
  /** Forget the saved chase and go back to the start screen. */
  const forget = useCallback(() => {
    localStorage.removeItem(matchKey(walletRef.current.address));
    clearRef.current.clear();
    missingRef.current = 0;
    fullKeyRef.current = undefined;
    patch({
      matchId: undefined,
      m: undefined,
      history: undefined,
      route: [],
      stepRounds: [],
      at: undefined,
      trail: undefined,
      movedRound: undefined,
      status: { kind: "idle" },
    });
  }, [patch]);
  // warm up before the player presses Start: test gas, the encryption keys and a pack of
  // encrypted moves, so the chase starts in one transaction's time
  useEffect(() => {
    if (view.matchId !== undefined) return;
    void ensureGasFor(walletRef.current.address).catch(() => undefined);
    warmSealer();
    prefetchStart(walletRef.current.address).catch(() => undefined);
  }, [view.matchId]);
  const atRef = useRef<number>();
  const currentAt = useCallback(() => atRef.current, []);
  const setStatus = useCallback((status: Status) => patch({ status }), [patch]);

  const roundResult = useCallback((m: MatchState) => {
    const key = `${m.id}:${m.round}`;
    if (resultRef.current?.key !== key) {
      const cover = HEATH.coverRounds.includes(m.round);
      const p = getFhe().then((fhe) =>
        withLimit(publicDecrypt(fhe, cover ? [m.caught, m.coverPos] : [m.caught]), "read the round's result"),
      );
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
      if (m.quarry.toLowerCase() !== walletRef.current.address.toLowerCase()) {
        // someone else's chase, or none at all: a lagging node may not show a brand-new chase yet,
        // so only give up on an empty one after several reads
        missingRef.current = m.quarry === ZeroAddress ? missingRef.current + 1 : MISSING_LIMIT;
        if (missingRef.current >= MISSING_LIMIT) forget();
        return;
      }
      missingRef.current = 0;
      // a load-balanced RPC can answer from a node a block behind: never move the board backwards
      const prev = latestRef.current;
      if (prev?.id === id && progress(m) < prev.progress) return;
      latestRef.current = { id, progress: progress(m) };
      // the cheap read above runs every poll; the history and decryption only when the chase changed
      const key = `${id}:${m.round}:${m.phase}:${m.outcome}:${m.routeChecked}:${m.dashesLeft}`;
      if (key === fullKeyRef.current) {
        patch({ m });
        return m;
      }
      const [history, stepHandles, stepRounds] = await Promise.all([
        readHistory(c, id, START, fromBlockRef.current.get(id) ?? NET.fromBlock),
        c.getStepHandles(id) as Promise<string[]>,
        c.getStepRounds(id).then((r: bigint[]) => r.map(Number)),
      ]);
      const handles = [m.den, ...stepHandles];
      // what this browser already knows: the den it chose and the cells of each turn it sent
      const mine = loadRoute(id);
      const known = handles.map((_, i) => {
        if (i === 0) return mine.den;
        const r = stepRounds[i - 1];
        const second = i > 1 && stepRounds[i - 2] === r ? 1 : 0;
        return mine.turns[r]?.[second];
      });
      const lastTurn = stepRounds.length ? mine.turns[stepRounds[stepRounds.length - 1]] : undefined;
      const knownDashes = stepRounds.length === 0 ? HEATH.dashes : lastTurn?.[2];
      const unread = [...handles, m.dashesLeft].filter((h) => !clearRef.current.has(h.toLowerCase()));
      const decrypt = async (hs: string[]) => {
        const res = await (await decryptor()).decrypt(hs);
        for (const [h, v] of res) clearRef.current.set(h, Number(v));
      };
      if (
        known.some((v, i) => v === undefined && !clearRef.current.has(handles[i].toLowerCase())) ||
        (knownDashes === undefined && unread.length)
      ) {
        // a chase from another device, or a turn this browser didn't record: decrypt before showing it
        await decrypt(unread);
      } else if (unread.length) {
        // everything is known here: check it against the chain in the background
        const ask = unread.filter((h) => !verifyingRef.current.has(h));
        if (ask.length) {
          ask.forEach((h) => verifyingRef.current.add(h));
          decrypt(ask)
            .then(() => {
              const differs = handles.some((h, i) => {
                const v = clearRef.current.get(h.toLowerCase());
                return v !== undefined && known[i] !== undefined && v !== known[i];
              });
              if (differs) fullKeyRef.current = undefined; // the chain's answer wins on the next poll
            })
            .catch(() => undefined)
            .finally(() => ask.forEach((h) => verifyingRef.current.delete(h)));
        }
      }
      const cells = handles.map((h, i) => clearRef.current.get(h.toLowerCase()) ?? known[i]);
      if (cells.some((v) => v === undefined)) return;
      const path = cells as number[];
      // the hounds' sniffs are sealed to them, but the player can work out each answer from their own route
      const sniffs = new Map<number, boolean>();
      for (const r of history.rounds) {
        if (r.sniffer === undefined || r.sniffer === NO_SNIFF || !r.houndsAfter) continue;
        const last = stepRounds.lastIndexOf(r.round);
        const pos = last >= 0 ? path[last + 1] : path[0];
        sniffs.set(r.round, manhattan(pos, r.houndsAfter[r.sniffer]) <= HEATH.sniffRadius);
      }
      atRef.current = path[path.length - 1];
      // a load-balanced node can serve the state before the events: read again next poll if so
      if (historyCaughtUp(m, history)) fullKeyRef.current = key;
      if (history.created) fromBlockRef.current.set(id, history.created.block);
      patch({
        m,
        history,
        route: path,
        stepRounds,
        at: path[path.length - 1],
        dashesLeft: clearRef.current.get(m.dashesLeft.toLowerCase()) ?? knownDashes,
        trail: trailFrom(HEATH, history, sniffs),
      });
      return m;
    },
    [decryptor, patch, forget],
  );

  // poll the match while it is on
  useEffect(() => {
    let stop = false;
    let ticks = 0;
    const tick = async () => {
      if (ticks++ % 5 === 0) {
        const bal = await provider.getBalance(walletRef.current.address).catch(() => undefined);
        if (bal !== undefined) patch({ balance: formatEther(bal) });
      }
      const id = view.matchId;
      if (id === undefined) return;
      try {
        const m = await refresh(id);
        if (!m) return;
        // the first seal covers the whole chase; only a chase resumed here (no packs left) seals more
        if (m.phase !== Phase.Ended) {
          const movesLeft = HEATH.rounds - m.round + (m.phase === Phase.QuarryTurn ? 1 : 0);
          prefetchPack(Math.min(2, movesLeft));
        }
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
      const tx = await send(contractRef.current, "settleRound", m.id, r.abiEncodedClearValues, r.decryptionProof);
      await confirm(tx);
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

  /** Ask the house where its hounds are going, a few times a second, until it says or the chain does. */
  const watchPreview = useCallback(
    async (id: bigint, round: number) => {
      // a pack's hounds wait for everyone (up to 90 s), so keep asking, less often after the first seconds
      const begun = Date.now();
      while (Date.now() < begun + 120_000) {
        const p = await fetchPreview(id);
        if (p && p.round === round) return patch({ preview: { id, round, cells: p.cells } });
        if (p && p.round > round) return;
        await new Promise((r) => setTimeout(r, Date.now() - begun < 25_000 ? 400 : 1500));
      }
    },
    [patch],
  );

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

  /**
   * Start a chase from den `den` (0-7): against the house hounds, or against a friend who plays them
   * (`hunter`). The den goes out encrypted, so nobody but this player knows where they start.
   */
  const start = useCallback(
    async (den: number, hunter?: string) => {
      try {
        // the keys are only needed to read the den back, so they load while the chase is being created
        const keys = getFhe();
        keys.catch(() => undefined);
        await ensureGas();
        setStatus({ kind: "busy", text: "Sealing your den and moves in this browser (only you will know them)…" });
        const sealed = await takeStart(walletRef.current.address);
        // the moves sealed with the den are the chase's first moves
        packsRef.current.unshift(...sealed.packs.map((p) => Promise.resolve(p)));
        setStatus({ kind: "busy", text: "Hiding you in your den…" });
        const c = contractRef.current;
        const rc = await confirm(
          await send(c, "createMatch", hunter ?? ZeroAddress, sealed.den.handles[den], sealed.den.proof),
        );
        const ev = rc.logs.map((l) => c.interface.parseLog(l)).find((e) => e?.name === "MatchCreated");
        const id: bigint = ev!.args.matchId;
        fromBlockRef.current.set(id, rc.blockNumber);
        // the den index past the last means den 0, as in the contract
        rememberDen(id, den);
        await keys;
        localStorage.setItem(matchKey(walletRef.current.address), id.toString());
        clearRef.current.clear();
        setStatus({ kind: "busy", text: "Hiding you in your den…" });
        patch({
          matchId: id,
          route: [],
          stepRounds: [],
          at: undefined,
          m: undefined,
          history: undefined,
          trail: undefined,
        });
        for (let i = 0; i < 60; i++) {
          if (await refresh(id)) break;
          await new Promise((r) => setTimeout(r, 800));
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
        setStatus({ kind: "busy", text: "Sealing your move…" });
        const enc = pickFromPack(await takePack(), dirs);
        setStatus({ kind: "busy", text: "Sending it to the contract, which checks it without seeing it…" });
        const c = contractRef.current;
        const m = view.m;
        // the last round is still waiting for its result: settle it in the same transaction
        // (if someone else settles it first, the contract just makes the move)
        // (a slow relayer answer is asked for again once before giving up)
        const pending = m?.phase === Phase.Settling ? await roundResult(m).catch(() => roundResult(m)) : undefined;
        // remember where this turn takes the player, so the board needn't wait to decrypt it
        const from = atRef.current;
        if (m && from !== undefined) {
          const round = pending ? m.round + 1 : m.round;
          const t = turnResult(HEATH, from, dirs, m.houndCells, view.dashesLeft ?? HEATH.dashes);
          const mine = loadRoute(id);
          mine.turns[round] = [t.cells[0], t.cells[1], t.dashesLeft];
          saveRoute(id, mine);
        }
        // a turn is always two sealed steps (the second a hold unless it dashes), so a dash looks like a move
        const tx = pending
          ? await sendMove(
              c,
              "settleAndMove",
              id,
              pending.abiEncodedClearValues,
              pending.decryptionProof,
              enc.handles[0],
              enc.handles[1],
              enc.proof,
            )
          : await sendMove(c, "move", id, enc.handles[0], enc.handles[1], enc.proof);
        void watchPreview(id, m ? (pending ? m.round + 1 : m.round) : 1);
        await confirm(tx);
        // show the new turn before unlocking the controls, so a second click can't land in a finished turn
        patch({ movedRound: m && (pending ? m.round + 1 : m.round) });
        setStatus({ kind: "busy", text: "Move confirmed. Updating the board…" });
        await refresh(id).catch(() => undefined);
        setStatus({ kind: "idle" });
      } catch (e) {
        setStatus({ kind: "error", text: friendly(e) });
      }
    },
    [ensureGas, patch, takePack, refresh, roundResult, setStatus, view.matchId, view.m, view.dashesLeft],
  );

  const leave = forget;

  return { view, start, play, leave, dismiss: () => setStatus({ kind: "idle" }) };
}
