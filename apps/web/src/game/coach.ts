import { HEATH, HOUNDS, manhattan } from "@quarry/core";
import { NO_SNIFF, Outcome, Phase, type MatchHistory, type MatchState } from "@quarry/client";

/** What the coach says: one plain headline and a sentence or two on what to do. */
export interface CoachLine {
  title: string;
  body: string;
  /** act: the player's turn; wait: the chain is working; good/bad: the chase is over. */
  tone: "act" | "wait" | "good" | "bad";
}

export interface CoachInput {
  m: MatchState;
  history?: MatchHistory;
  /** The player's cell now (known to them only). */
  at?: number;
  /** Squares the hounds think the player could be on. */
  possible?: number;
  dashing: boolean;
  /** Dashes the player has left (secret: only they know it). */
  dashesLeft?: number;
  planned?: number;
  /** A friend plays the hounds, not the house bots. */
  friend?: boolean;
}

const names = HOUNDS.map((h) => `The ${h.name}`);

/** The newest round the hounds have moved in, with its sniff if any. */
function lastSniff(h: MatchHistory | undefined) {
  const r = h?.rounds.filter((x) => x.houndsAfter).at(-1);
  if (!r || r.sniffer === undefined || r.sniffer === NO_SNIFF || !r.houndsAfter) return undefined;
  return { round: r.round, hound: r.sniffer, cell: r.houndsAfter[r.sniffer] };
}

export function coach({ m, history, at, possible, dashing, dashesLeft, planned, friend }: CoachInput): CoachLine {
  const rounds = HEATH.rounds;
  if (m.phase === Phase.Ended) {
    switch (m.outcome) {
      case Outcome.Escaped:
        return {
          tone: "good",
          title: "You escaped!",
          body: `${rounds} rounds and no hound ever landed on you. Your whole route is now public, and the contract checks every step was legal.`,
        };
      case Outcome.Caught:
        return {
          tone: "bad",
          title: `Caught in round ${m.round}.`,
          body: "A hound landed on your square. Now your whole route is made public, and the contract checks you never cheated.",
        };
      case Outcome.QuarryTimedOut:
        return { tone: "bad", title: "Out of time.", body: "You didn't move before the turn timer ran out." };
      default:
        return { tone: "good", title: "The hounds gave up.", body: "They didn't move in time, so the chase ended." };
    }
  }

  if (m.phase === Phase.HoundTurn) {
    return {
      tone: "wait",
      title: friend ? "Your friend is moving the hounds" : "The hounds are on the move",
      body: friend
        ? "Your move is locked in, encrypted. Your friend can't see you: they're guessing, and may make one hound sniff."
        : "Your move is locked in, encrypted. The hounds now move without seeing you, and one of them may sniff.",
    };
  }
  if (m.phase === Phase.Settling) {
    return {
      tone: "wait",
      title: "Did a hound land on you?",
      body: "Only that yes-or-no answer is decrypted, with a proof the contract checks. Nobody learns your square.",
    };
  }

  // the player's turn
  if (dashing) {
    return planned === undefined
      ? { tone: "act", title: "Dash: pick your first square.", body: "A dash moves you two squares in one turn." }
      : { tone: "act", title: "Dash: now pick your second square.", body: "Or press Cancel dash to change your mind." };
  }

  const prev = history?.rounds[m.round - 2];
  if (m.round === 1) {
    return {
      tone: "act",
      title: "Your move. Get away from the hounds.",
      body: "You're the fox with the YOU tag, and only you can see it. Tap a glowing square to step there, or Hold to stay. If a hound lands on your square, you're caught.",
    };
  }
  if (m.round === rounds) {
    return { tone: "act", title: "Last round!", body: "Survive this one and you escape." };
  }
  // the cover cell may not be public yet: the player can move before last round's result lands
  if (prev?.cover !== undefined || HEATH.coverRounds.includes(m.round - 1)) {
    return {
      tone: "act",
      title: "Your cover broke: everyone sees where you were.",
      body:
        (dashesLeft ?? 0) > 0
          ? `The square you ended last round on is public. Get away from it: a secret Dash moves you two squares (${dashesLeft} left).`
          : "The square you ended last round on is public. Get away from it.",
    };
  }
  if (HEATH.coverRounds.includes(m.round)) {
    return {
      tone: "act",
      title: "Careful: your cover breaks this round.",
      body: "At the end of this round your square is shown to everyone, once. Be far from the hounds.",
    };
  }
  const sniff = lastSniff(history);
  if (sniff && sniff.round === m.round - 1 && at !== undefined) {
    const near = manhattan(at, sniff.cell) <= HEATH.sniffRadius;
    return near
      ? {
          tone: "act",
          title: `${names[sniff.hound]} smelled you!`,
          body: "You're inside the dashed sniff zone, within two squares of that hound. The hounds now know you're close. Move away.",
        }
      : {
          tone: "act",
          title: `${names[sniff.hound]} sniffed and smelled nothing.`,
          body: "You're outside the dashed sniff zone, so now the hounds know you're not in it. Keep away from them.",
        };
  }
  return {
    tone: "act",
    title: "Your move.",
    body:
      possible !== undefined
        ? `The pink squares are everywhere the hounds think you could be (${possible}). Stay where they least expect you.`
        : "Stay away from the hounds.",
  };
}
