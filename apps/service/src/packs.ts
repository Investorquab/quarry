import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { getAddress, verifyMessage } from "ethers";

/**
 * Packs: up to four players hide from the same three hounds. Each player plays their own chase on
 * the contract, with every rule and proof of a solo chase; the house moves the hounds to the same
 * squares in all of them each round, once everyone still in has moved. A caught player is out, the
 * rest carry on. Anyone can check the hounds were shared: the HoundsMoved events of a pack's chases
 * show the same squares round by round.
 *
 * Who joined which pack is kept here (and on disk). A player joins with a signed message naming
 * the pack and their chase, so nobody can put someone else's chase in a pack.
 */
export const PACK_MAX = 4;
/** How long a round waits for a player who hasn't moved before the pack goes on without them. */
export const PACK_MOVE_S = 90;

export interface PackPlayer {
  address: string;
  matchId: string;
  joinedAt: number;
  /** Set when they didn't move in time and the pack went on without them. */
  droppedAt?: number;
  droppedRound?: number;
}

export interface Pack {
  id: string;
  host: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Set when it finishes: everyone tied at the top. */
  winners?: string[];
  players: PackPlayer[];
}

export const joinMessage = (packId: string, matchId: string) => `Quarry: join pack ${packId} with chase #${matchId}`;
export const startMessage = (packId: string) => `Quarry: start pack ${packId}`;
export const nameMessage = (name: string) => `Quarry: my name is ${name}`;

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PACK_ID_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/** A fresh pack code: six letters and digits, none that look alike. */
export function newPackId(): string {
  return [...randomBytes(6)].map((x) => ID_CHARS[x % ID_CHARS.length]).join("");
}
const NAME_RE = /^[\p{L}\p{N} _.-]{2,20}$/u;

/** What the store needs from the chain to accept a chase into a pack. */
export interface ChaseCheck {
  quarry: string;
  hounds: string;
  round: number;
  /** The chase hasn't moved yet (round 1, the player's turn). */
  fresh: boolean;
}

interface Saved {
  packs: Pack[];
  names: Record<string, string>;
}

export class PackStore {
  private packs = new Map<string, Pack>();
  private byMatch = new Map<string, string>();
  private names = new Map<string, string>();

  constructor(
    private file?: string,
    private now: () => number = Date.now,
  ) {
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
      for (const p of saved.packs ?? []) this.index(p);
      for (const [a, n] of Object.entries(saved.names ?? {})) this.names.set(a.toLowerCase(), n);
    } catch {
      // no file yet, or unreadable: start empty
    }
  }

  private index(p: Pack) {
    this.packs.set(p.id, p);
    for (const pl of p.players) this.byMatch.set(pl.matchId, p.id);
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const data: Saved = { packs: [...this.packs.values()], names: Object.fromEntries(this.names) };
      writeFileSync(this.file + ".tmp", JSON.stringify(data));
      renameSync(this.file + ".tmp", this.file);
    } catch (e) {
      console.error(`[packs] could not save ${this.file}: ${(e as Error).message}`);
    }
  }

  get(id: string): Pack | undefined {
    return this.packs.get(id.toUpperCase());
  }

  packOf(matchId: string): Pack | undefined {
    const id = this.byMatch.get(matchId);
    return id ? this.packs.get(id) : undefined;
  }

  /** Packs still being played (started, not finished). */
  running(): Pack[] {
    return [...this.packs.values()].filter((p) => p.startedAt && !p.finishedAt);
  }

  all(): Pack[] {
    return [...this.packs.values()];
  }

  /** A player's pack record: finished packs they played in, and how many they won. */
  recordOf(address: string): { played: number; won: number } {
    const a = address.toLowerCase();
    const done = this.all().filter((p) => p.finishedAt && p.players.some((pl) => pl.address.toLowerCase() === a));
    return { played: done.length, won: done.filter((p) => p.winners?.includes(a)).length };
  }

  /**
   * Add a player's fresh chase to a pack. With `create`, the pack is new: its host picked the id
   * (newPackId) and signed it. The signature proves the chase's own player asked; `check` is the
   * chase as the contract has it.
   */
  join(packId: string, matchId: string, signature: string, check: ChaseCheck, house: string, create = false): Pack {
    packId = packId.toUpperCase();
    if (!PACK_ID_RE.test(packId)) throw new Error("bad pack code");
    if (!/^\d{1,12}$/.test(matchId)) throw new Error("bad chase number");
    if (this.byMatch.has(matchId)) throw new Error("that chase is already in a pack");
    if (check.hounds.toLowerCase() !== house.toLowerCase()) throw new Error("packs hunt with the house hounds");
    if (!check.fresh) throw new Error("that chase has already started");
    const pack = this.get(packId);
    if (create && pack) throw new Error("that pack code is taken, try again");
    if (!create && !pack) throw new Error("no such pack");
    if (pack?.startedAt) throw new Error("that pack has already started");
    if (pack && pack.players.length >= PACK_MAX) throw new Error("that pack is full");
    const id = packId;
    const signer = recover(joinMessage(id, matchId), signature);
    if (!signer || signer.toLowerCase() !== check.quarry.toLowerCase())
      throw new Error("not signed by the chase's player");
    if (pack?.players.some((p) => p.address.toLowerCase() === signer.toLowerCase()))
      throw new Error("you are already in this pack");
    const player: PackPlayer = { address: getAddress(signer), matchId, joinedAt: this.now() };
    const p: Pack = pack ?? { id, host: player.address, createdAt: this.now(), players: [] };
    p.players.push(player);
    this.index(p);
    this.save();
    return p;
  }

  /** Let the hounds loose: the host signs. Starts with whoever has joined (at least two). */
  start(packId: string, signature: string): Pack {
    const p = this.get(packId);
    if (!p) throw new Error("no such pack");
    if (p.startedAt) return p;
    const signer = recover(startMessage(p.id), signature);
    if (!signer || signer.toLowerCase() !== p.host.toLowerCase()) throw new Error("only the pack's host can start it");
    if (p.players.length < 2) throw new Error("a pack needs at least two players");
    p.startedAt = this.now();
    this.save();
    return p;
  }

  drop(p: Pack, matchId: string, round: number) {
    const pl = p.players.find((x) => x.matchId === matchId);
    if (!pl || pl.droppedAt) return;
    pl.droppedAt = this.now();
    pl.droppedRound = round;
    this.save();
  }

  finish(p: Pack, winners: string[] = []) {
    if (p.finishedAt) return;
    p.finishedAt = this.now();
    p.winners = winners.map((a) => a.toLowerCase());
    this.save();
  }

  setName(name: string, signature: string): { address: string; name: string } {
    const clean = name.trim().replace(/\s+/g, " ");
    if (!NAME_RE.test(clean)) throw new Error("a name is 2 to 20 letters, digits, spaces, dots, dashes or underscores");
    const signer = recover(nameMessage(clean), signature);
    if (!signer) throw new Error("bad signature");
    const taken = [...this.names].find(
      ([a, n]) => n.toLowerCase() === clean.toLowerCase() && a !== signer.toLowerCase(),
    );
    if (taken) throw new Error("that name is taken");
    this.names.set(signer.toLowerCase(), clean);
    this.save();
    return { address: getAddress(signer), name: clean };
  }

  nameOf(address: string): string | undefined {
    return this.names.get(address.toLowerCase());
  }

  namesOf(addresses: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const a of addresses) {
      const n = this.nameOf(a);
      if (n) out[a.toLowerCase()] = n;
    }
    return out;
  }
}

function recover(message: string, signature: string): string | undefined {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return undefined;
  try {
    return verifyMessage(message, signature);
  } catch {
    return undefined;
  }
}

/** A player's standing in a finished (or running) pack, best first. */
export interface PackStanding {
  address: string;
  matchId: string;
  /** escaped: survived every round; caught in `round`; out: left (didn't move in time); playing. */
  result: "escaped" | "caught" | "out" | "playing";
  round: number;
}

/**
 * Rank a pack: whoever escaped beats everyone; among the caught, lasting longer is better; a player
 * who left ranks last. The winners are everyone tied at the top once nobody is still playing.
 */
export function standings(rows: PackStanding[]): { order: PackStanding[]; winners: string[] } {
  const score = (r: PackStanding) =>
    r.result === "escaped" ? 1000 : r.result === "playing" ? 500 + r.round : r.result === "caught" ? r.round : -1;
  const order = [...rows].sort((a, b) => score(b) - score(a));
  if (rows.some((r) => r.result === "playing") || order.length === 0) return { order, winners: [] };
  const top = score(order[0]);
  return { order, winners: top < 0 ? [] : order.filter((r) => score(r) === top).map((r) => r.address) };
}
