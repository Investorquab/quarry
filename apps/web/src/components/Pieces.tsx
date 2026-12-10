import { useId } from "react";

/** The figurines: the fox (you) and the Royal Hunt's three hounds. */
export type PieceKind = "fox" | "baron" | "duchess" | "warden";
/** Hound i (0-2, the order of HOUNDS in core) as a figurine. */
export const HOUND_KINDS: readonly PieceKind[] = ["baron", "duchess", "warden"];

const C: Record<PieceKind, { body: string; dark: string; head: string; headDark: string; ear: string }> = {
  fox: { body: "#e8467c", dark: "#a8204e", head: "#ff8a2a", headDark: "#c95a10", ear: "#c95a10" },
  baron: { body: "#d6283f", dark: "#8a1022", head: "#c98a52", headDark: "#8a5a2e", ear: "#6a3a1a" },
  duchess: { body: "#7b45d9", dark: "#46208f", head: "#f0dcb8", headDark: "#b89a70", ear: "#a07850" },
  warden: { body: "#22a06e", dark: "#0f5e3e", head: "#9a704a", headDark: "#5e4026", ear: "#3e2614" },
};
const KINDS = Object.keys(C) as PieceKind[];
const INK = "#24120a";

function lighten(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) =>
    Math.round(v + (255 - v) * k)
      .toString(16)
      .padStart(2, "0");
  return `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

/** A clean id prefix for gradients (React's ids contain colons). */
export function useSvgId(): string {
  return "q" + useId().replace(/[^a-zA-Z0-9]/g, "");
}

/** Gradients every figurine uses. Put once inside an <svg>'s <defs>, with the same id the pieces get. */
export function PieceDefs({ id }: { id: string }) {
  return (
    <>
      {KINDS.map((k) => {
        const c = C[k];
        return (
          <g key={k}>
            <linearGradient id={`${id}-${k}-b`} x1="0" x2="1">
              <stop offset="0" stopColor={c.dark} />
              <stop offset=".35" stopColor={c.body} />
              <stop offset=".55" stopColor={lighten(c.body, 0.35)} />
              <stop offset="1" stopColor={c.dark} />
            </linearGradient>
            <radialGradient id={`${id}-${k}-h`} cx=".38" cy=".32" r=".75">
              <stop offset="0" stopColor={lighten(c.head, 0.45)} />
              <stop offset=".5" stopColor={c.head} />
              <stop offset="1" stopColor={c.headDark} />
            </radialGradient>
          </g>
        );
      })}
      <linearGradient id={`${id}-gold`} x1="0" x2="1">
        <stop offset="0" stopColor="#a8650a" />
        <stop offset=".45" stopColor="#ffe27a" />
        <stop offset="1" stopColor="#b8720e" />
      </linearGradient>
      <radialGradient id={`${id}-lamp`}>
        <stop offset="0" stopColor="#ffe28a" stopOpacity=".95" />
        <stop offset="1" stopColor="#ffb84a" stopOpacity="0" />
      </radialGradient>
    </>
  );
}

/** One figurine, standing with the middle of its base at (0, 0). About 170 units tall. */
export function PieceArt({ kind, id }: { kind: PieceKind; id: string }) {
  const c = C[kind];
  const b = `url(#${id}-${kind}-b)`;
  const h = `url(#${id}-${kind}-h)`;
  const gold = `url(#${id}-gold)`;
  const hy = -108;
  const sw = 3.2;
  const fox = kind === "fox";
  return (
    <g stroke={INK} strokeWidth={sw} strokeLinejoin="round">
      <ellipse className="pc-shadow" cx={0} cy={4} rx={48} ry={14} fill="rgba(0,0,0,.32)" stroke="none" />
      {fox && (
        <>
          <path d="M30,-10 C62,-14 70,-48 52,-70 C58,-48 48,-30 26,-26 Z" fill={h} />
          <path d="M52,-70 C60,-60 60,-50 56,-44 C54,-54 50,-62 44,-64 Z" fill="#fff6e8" strokeWidth={2.4} />
        </>
      )}
      <path d="M-40,-16 L-40,-2 A40,12 0 0 0 40,-2 L40,-16 Z" fill={b} />
      <ellipse cx={0} cy={-16} rx={40} ry={12} fill={lighten(c.body, 0.15)} />
      <path d="M-40,-8 A40,12 0 0 0 40,-8" fill="none" stroke={gold} strokeWidth={5} />
      <path d="M-31,-18 C-29,-44 -15,-60 -14,-82 L14,-82 C15,-60 29,-44 31,-18 A31,9 0 0 1 -31,-18 Z" fill={b} />
      <path d="M-6,-24 C-4,-44 -6,-62 -6,-78" stroke="#fff" strokeWidth={5} strokeLinecap="round" opacity={0.35} />
      {!fox && (
        <>
          <path d="M-24,-34 L24,-34" stroke={gold} strokeWidth={6} strokeLinecap="round" />
          <circle cx={0} cy={-50} r={7} fill={gold} strokeWidth={2.4} />
        </>
      )}
      <ellipse cx={0} cy={-84} rx={24} ry={7.5} fill={gold} />
      {fox ? (
        <>
          <path
            d={`M-20,${hy - 6} L-24,${hy - 40} L-4,${hy - 20} Z M20,${hy - 6} L24,${hy - 40} L4,${hy - 20} Z`}
            fill={h}
          />
          <path
            d={`M-18,${hy - 14} L-21,${hy - 32} L-10,${hy - 20} Z M18,${hy - 14} L21,${hy - 32} L10,${hy - 20} Z`}
            fill="#3a2418"
            stroke="none"
          />
        </>
      ) : (
        <path
          className="pc-ears"
          d={`M-22,${hy - 10} C-40,${hy - 8} -42,${hy + 22} -32,${hy + 34} C-24,${hy + 26} -20,${hy + 10} -16,${hy - 2} Z M22,${hy - 10} C40,${hy - 8} 42,${hy + 22} 32,${hy + 34} C24,${hy + 26} 20,${hy + 10} 16,${hy - 2} Z`}
          fill={c.ear}
        />
      )}
      <circle cx={0} cy={hy} r={25} fill={h} />
      {fox ? (
        <path
          d={`M-18,${hy + 3} C-12,${hy + 6} -6,${hy + 7} 0,${hy + 7} C6,${hy + 7} 12,${hy + 6} 18,${hy + 3} C16,${hy + 17} 9,${hy + 24} 0,${hy + 24} C-9,${hy + 24} -16,${hy + 17} -18,${hy + 3} Z`}
          fill="#fff6e8"
          strokeWidth={2}
        />
      ) : (
        <ellipse cx={0} cy={hy + 12} rx={12} ry={9} fill={lighten(c.head, 0.4)} strokeWidth={2} />
      )}
      <g className="pc-eyes" stroke="none">
        <ellipse cx={-9} cy={hy - 3} rx={3.6} ry={4.6} fill={INK} />
        <ellipse cx={9} cy={hy - 3} rx={3.6} ry={4.6} fill={INK} />
        <circle cx={-8} cy={hy - 5} r={1.4} fill="#fff" />
        <circle cx={10} cy={hy - 5} r={1.4} fill="#fff" />
      </g>
      <ellipse cx={0} cy={hy + 9} rx={4.6} ry={3.4} fill={INK} stroke="none" />
      {!fox && (
        <path d={`M-15,${hy - 12} L-5,${hy - 9} M15,${hy - 12} L5,${hy - 9}`} strokeWidth={3} strokeLinecap="round" />
      )}
      {kind === "baron" && (
        <g strokeWidth={2.8}>
          <path
            d={`M-20,${hy - 20} L-22,${hy - 44} L-11,${hy - 32} L0,${hy - 50} L11,${hy - 32} L22,${hy - 44} L20,${hy - 20} Z`}
            fill={gold}
          />
          <circle cx={0} cy={hy - 52} r={4.4} fill="#ff4f6e" />
          <circle cx={-22} cy={hy - 46} r={3.4} fill="#7fe0ff" />
          <circle cx={22} cy={hy - 46} r={3.4} fill="#7fe0ff" />
        </g>
      )}
      {kind === "duchess" && (
        <g strokeWidth={2.8}>
          <path
            d={`M-21,${hy - 14} C-14,${hy - 32} 14,${hy - 32} 21,${hy - 14}`}
            fill="none"
            stroke={gold}
            strokeWidth={7}
          />
          <path d={`M-21,${hy - 14} C-14,${hy - 32} 14,${hy - 32} 21,${hy - 14}`} fill="none" />
          <path d={`M0,${hy - 48} L9,${hy - 36} L0,${hy - 24} L-9,${hy - 36} Z`} fill="#e0c4ff" />
          <path d={`M0,${hy - 48} L9,${hy - 36} L0,${hy - 36} Z`} fill="#fff" stroke="none" opacity={0.6} />
        </g>
      )}
      {kind === "warden" && (
        <g strokeWidth={2.8}>
          <circle className="pc-lamp" cx={0} cy={hy - 42} r={30} fill={`url(#${id}-lamp)`} stroke="none" />
          <path d={`M0,${hy - 66} L0,${hy - 58}`} />
          <rect x={-11} y={hy - 58} width={22} height={7} rx={2} fill={gold} />
          <rect x={-9} y={hy - 51} width={18} height={20} rx={3} fill="#ffe27a" />
          <rect x={-11} y={hy - 31} width={22} height={7} rx={2} fill={gold} />
        </g>
      )}
    </g>
  );
}

/** A figurine on its own, for cards, legends and avatars. */
export function PieceIcon({ kind, size = 40, className }: { kind: PieceKind; size?: number; className?: string }) {
  const id = useSvgId();
  return (
    <svg
      className={`piece-icon ${className ?? ""}`}
      width={size}
      height={size}
      viewBox="-62 -172 124 184"
      aria-hidden="true"
    >
      <defs>
        <PieceDefs id={id} />
      </defs>
      <PieceArt kind={kind} id={id} />
    </svg>
  );
}
