import { useEffect, useState } from "react";
import { HEATH, label } from "@quarry/core";
import {
  NO_SNIFF,
  checkHouseHounds,
  publicDecrypt,
  type HoundCheck as Check,
  type MatchHistory,
  type MatchState,
} from "@quarry/client";
import { getFhe, houseAddress } from "../lib/chain";
import { packOfMatch } from "../lib/pack";

type State =
  | { kind: "reading" }
  | { kind: "friend" }
  | { kind: "pack" }
  | { kind: "failed"; why: string }
  | { kind: "done"; check: Check; sniffs: number };

/**
 * After a chase against the house, anyone can check the house hounds played the published plan:
 * every sniff answer becomes public when the chase ends, and the plan in @quarry/core is replayed
 * here, in this browser, from public facts only. A match means the house could not have used the
 * Quarry's hidden square.
 */
export function HoundCheck({ m, history }: { m: MatchState; history: MatchHistory }) {
  const [state, setState] = useState<State>({ kind: "reading" });
  useEffect(() => {
    let stop = false;
    void (async () => {
      try {
        const house = await houseAddress();
        if (m.hounds.toLowerCase() !== house.toLowerCase()) return !stop && setState({ kind: "friend" });
        // a pack's hounds plan for every player at once, so one chase alone can't replay them
        if (await packOfMatch(m.id).catch(() => null)) return !stop && setState({ kind: "pack" });
        const asked = history.rounds.filter((r) => r.sniffer !== undefined && r.sniffer !== NO_SNIFF && r.sniffHandle);
        const sniffs = new Map<number, boolean>();
        if (asked.length) {
          const out = await publicDecrypt(
            await getFhe(),
            asked.map((r) => r.sniffHandle!),
          );
          const values = Object.values(out.clearValues);
          asked.forEach((r, i) => sniffs.set(r.round, values[i] === true || values[i] === 1n));
        }
        if (!stop) setState({ kind: "done", check: checkHouseHounds(HEATH, history, sniffs), sniffs: sniffs.size });
      } catch (e) {
        if (!stop) setState({ kind: "failed", why: String((e as Error)?.message ?? e).slice(0, 140) });
      }
    })();
    return () => {
      stop = true;
    };
  }, [m.id, m.hounds, history]);

  switch (state.kind) {
    case "reading":
      return <p className="fine">Replaying the house hounds from public facts…</p>;
    case "friend":
      return <p className="fine">A friend played these hounds, so there is no house plan to check them against.</p>;
    case "pack":
      return (
        <p className="fine">
          This chase ran in a pack: the house hounds planned for every player in it together, so they are checked
          against the whole pack, not one chase.
        </p>
      );
    case "failed":
      return <p className="fine">Couldn&apos;t read the sniff answers right now ({state.why}). Reload to try again.</p>;
    case "done": {
      const { check } = state;
      if (check.differs)
        return (
          <p className="bad">
            In round {check.differs.round} the house hounds did not follow the published plan (it says{" "}
            {check.differs.planned.map(label).join(", ")}).
          </p>
        );
      return (
        <p className={check.stopped ? "fine" : "ok"}>
          {check.stopped
            ? `The house hounds followed the published plan for ${check.matched} rounds; ${check.stopped}.`
            : `Replayed in this browser: in all ${check.matched} rounds the house hounds made exactly the moves the published plan makes from public facts and ${state.sniffs} sniff answers, made public when the chase ended. They could not have used the Quarry's hidden square.`}
        </p>
      );
    }
  }
}
