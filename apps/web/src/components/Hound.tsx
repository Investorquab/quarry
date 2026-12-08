import { HOUNDS } from "@quarry/core";

/** The Royal Hunt: each hound's emblem, drawn around (0, 0) to sit inside an 18-unit token. */
export const HOUND_EMBLEMS = ["crown", "tiara", "lantern"] as const;

/** "the Baron", or "The Baron" at the start of a sentence. */
export function houndName(i: number, capital = false): string {
  return `${capital ? "The" : "the"} ${HOUNDS[i].name}`;
}

export function HoundEmblem({ i }: { i: number }) {
  switch (HOUND_EMBLEMS[i]) {
    case "crown":
      return (
        <g className="emblem" transform="scale(1.3)">
          <path d="M-10 6 L-10 -5 L-5 0 L0 -9 L5 0 L10 -5 L10 6 Z" />
          <rect x={-10} y={7} width={20} height={3} rx={1} />
        </g>
      );
    case "tiara":
      return (
        <g className="emblem" transform="scale(1.3)">
          <path className="band" d="M-11 7 Q0 -1 11 7" />
          <path d="M-7 2 L-6 -3 L-4 1 Z M7 2 L6 -3 L4 1 Z" />
          <path d="M0 -10 L4 -4 L0 2 L-4 -4 Z" />
          <circle cx={-6} cy={-4.5} r={1.8} />
          <circle cx={6} cy={-4.5} r={1.8} />
        </g>
      );
    default:
      return (
        <g className="emblem" transform="scale(1.3)">
          <circle className="band" cx={0} cy={-10} r={2.4} />
          <rect x={-6} y={-7.5} width={12} height={3} rx={1} />
          <rect className="glow" x={-4.5} y={-4.5} width={9} height={9} rx={2} />
          <rect x={-6} y={4.5} width={12} height={3} rx={1} />
        </g>
      );
  }
}

/** A hound's token on its own, for legends and cards. */
export function HoundBadge({ i, size = 26 }: { i: number; size?: number }) {
  return (
    <svg className={`hound-badge h${i}`} width={size} height={size} viewBox="-20 -20 40 40" aria-hidden="true">
      <circle r={19} />
      <HoundEmblem i={i} />
    </svg>
  );
}
