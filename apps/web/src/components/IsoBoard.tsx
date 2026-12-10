import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { CELLS, SIZE, isWall, label, x as colOf, y as rowOf, type GameMap } from "@quarry/core";
import { HOUND_KINDS, PieceArt, PieceDefs, useSvgId, type PieceKind } from "./Pieces";
import { houndName } from "./Hound";
import "./board.css";

export interface BoardProps {
  map: GameMap;
  hounds?: readonly number[];
  /** The Quarry's route: den first. Drawn as the pink course line. */
  route?: readonly number[];
  /** Cells the hounds could believe the Quarry is on. */
  possible?: ReadonlySet<number>;
  /** The latest sniff: which hound sniffed, from where. */
  sniff?: { hound: number; cell: number; near?: boolean };
  /** Cells the player may click to move to. */
  targets?: readonly number[];
  /** Where the player is now: the fox (on their own screen only). */
  you?: number;
  /** A planned first step of a dash. */
  planned?: number;
  /** Cells where the Quarry broke cover, published to everyone. */
  covers?: readonly number[];
  onCell?: (c: number) => void;
  /** How much of the route to draw, for the replay (default all). */
  drawn?: number;
  /** Route steps whose proof has been checked: true for all, or the last checked route index. */
  checked?: boolean | number;
  /** The hounds are taking their turn: they sniff about. */
  prowl?: boolean;
  /** The island floats gently (landing and intro). */
  sway?: boolean;
  /** The word over the fox (default YOU). */
  youLabel?: string;
  /** "short" trims the cliff under the island, for screens where the board must be big. */
  island?: "full" | "short";
  className?: string;
}

const W = 100; // tile width; a tile is W wide and W/2 tall on screen
const Q = W / 4;
const D = 14; // tile thickness
const PAD = W * 0.75; // grass border round the tiles
const CLIFF = W * 0.9;
const K = 0.6; // figurine scale on the board
const K_PHONE = 0.76; // a phone draws the board small, so its pieces stand a little taller
const PHONE = "(max-width: 760px)";
const onPhoneChange = (cb: () => void) => {
  const m = matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
export const usePhone = () =>
  useSyncExternalStore(
    onPhoneChange,
    () => matchMedia(PHONE).matches,
    () => false,
  );

const px = (c: number) => ((colOf(c) - rowOf(c)) * W) / 2;
const py = (c: number) => (colOf(c) + rowOf(c)) * Q;

/** Decorative terrain: thicket, gorse or open heath, fixed per cell. It does not affect play. */
export function terrain(c: number): "g" | "y" | "w" {
  const h = (c * 2654435761) >>> 0;
  const k = (h >>> 7) % 10;
  return k < 2 ? "g" : k < 3 ? "y" : "w";
}
export const rnd = (c: number, k = 0) => {
  const v = Math.sin(c * 12.9898 + k * 78.233 + 1.7) * 43758.5453;
  return v - Math.floor(v);
};

function diamond(x: number, y: number, w: number, inset = 0): string {
  const a = w / 2 - inset;
  const b = w / 4 - inset / 2;
  return `M${x},${y - b} L${x + a},${y} L${x},${y + b} L${x - a},${y} Z`;
}

function Block({ x, y, w, cls }: { x: number; y: number; w: number; cls: string }) {
  const a = w / 2;
  const b = w / 4;
  return (
    <g className={`tile ${cls}`}>
      <path className="l" d={`M${x - a},${y} L${x},${y + b} L${x},${y + b + D} L${x - a},${y + D} Z`} />
      <path className="r" d={`M${x + a},${y} L${x},${y + b} L${x},${y + b + D} L${x + a},${y + D} Z`} />
      <path className="top" d={diamond(x, y, w)} />
    </g>
  );
}

export function Boulder({ x, y, r, moss = true }: { x: number; y: number; r: number; moss?: boolean }) {
  return (
    <g className="boulder">
      <ellipse className="shade" cx={x} cy={y + 1} rx={r * 1.05} ry={r * 0.32} />
      <path
        className="b1"
        d={`M${x - r},${y} C${x - r * 1.05},${y - r * 0.9} ${x - r * 0.4},${y - r * 1.25} ${x + r * 0.15},${y - r * 1.15} C${x + r * 0.8},${y - r * 1.05} ${x + r * 1.05},${y - r * 0.5} ${x + r},${y} Z`}
      />
      <path
        className="b2"
        d={`M${x + r * 0.2},${y} C${x + r * 0.6},${y - r * 0.3} ${x + r * 0.9},${y - r * 0.3} ${x + r},${y} Z`}
      />
      <path
        className="b0"
        d={`M${x - r * 0.75},${y - r * 0.35} C${x - r * 0.7},${y - r * 0.95} ${x - r * 0.1},${y - r * 1.1} ${x + r * 0.3},${y - r * 0.95}`}
        strokeWidth={r * 0.22}
      />
      {moss && (
        <path
          className="moss"
          d={`M${x - r * 0.5},${y - r * 1.05} q${r * 0.3},-${r * 0.22} ${r * 0.7},-${r * 0.12} q-${r * 0.1},${r * 0.2} -${r * 0.7},${r * 0.12} z`}
        />
      )}
    </g>
  );
}

export function Tree({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g className="tree">
      <ellipse className="shade" cx={x} cy={y + 2} rx={s * 0.9} ry={s * 0.3} />
      <path
        className="trunk"
        d={`M${x - s * 0.1},${y} L${x - s * 0.08},${y - s * 0.6} L${x + s * 0.08},${y - s * 0.6} L${x + s * 0.1},${y} Z`}
      />
      <circle className="c1" cx={x - s * 0.42} cy={y - s * 0.82} r={s * 0.5} />
      <circle className="c1" cx={x + s * 0.42} cy={y - s * 0.8} r={s * 0.48} />
      <circle className="c2" cx={x} cy={y - s * 1.2} r={s * 0.62} />
      <circle className="c3" cx={x - s * 0.18} cy={y - s * 1.4} r={s * 0.28} />
    </g>
  );
}

export function Gorse({ x, y, s, seed }: { x: number; y: number; s: number; seed: number }) {
  return (
    <g className="gorse">
      <ellipse className="shade" cx={x} cy={y + 1} rx={s * 0.9} ry={s * 0.28} />
      <path
        className="bush"
        d={`M${x - s * 0.8},${y} C${x - s * 0.9},${y - s * 0.7} ${x - s * 0.2},${y - s * 0.95} ${x},${y - s * 0.75} C${x + s * 0.3},${y - s * 1} ${x + s * 0.95},${y - s * 0.6} ${x + s * 0.8},${y} Z`}
      />
      {Array.from({ length: 6 }, (_, i) => (
        <circle
          key={i}
          className={i % 2 ? "f1" : "f2"}
          cx={x + (rnd(seed * 7 + i, 1) - 0.5) * s * 1.3}
          cy={y - s * 0.25 - rnd(seed * 5 + i, 2) * s * 0.55}
          r={s * 0.14}
        />
      ))}
    </g>
  );
}

export function Flag({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g className={`flag fl${n}`} transform={`translate(${x},${y}) scale(${W / 90})`}>
      <ellipse className="shade" cx={0} cy={2} rx={12} ry={5} />
      <g className="lamp-glow">
        <circle cx={0} cy={-40} r={34} />
      </g>
      <rect className="pole" x={-4} y={-96} width={8} height={98} rx={3} />
      <circle className="knob" cx={0} cy={-100} r={7} />
      <g className="cloth">
        <path d="M4,-90 L52,-84 L42,-70 L54,-56 L4,-60 Z" />
        <path className="sheen" d="M4,-90 L52,-84 L48,-78 L4,-82 Z" />
      </g>
      <rect className="lamp" x={-7} y={-48} width={14} height={16} rx={3} />
    </g>
  );
}

/** A piece that glides and hops to (x, y) (the Web Animations API, so painting order can change freely). */
export function Mover({
  x: X,
  y: Y,
  children,
  className,
}: {
  x: number;
  y: number;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<SVGGElement>(null);
  const last = useRef({ x: X, y: Y });
  useLayoutEffect(() => {
    const { x: fx, y: fy } = last.current;
    last.current = { x: X, y: Y };
    const el = ref.current;
    if ((fx === X && fy === Y) || !el?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { transform: `translate(${fx}px, ${fy}px)` },
        { transform: `translate(${(fx + X) / 2}px, ${(fy + Y) / 2 - 34}px)`, offset: 0.5 },
        { transform: `translate(${X}px, ${Y}px)` },
      ],
      { duration: 460, easing: "cubic-bezier(.3,.7,.4,1)" },
    );
  }, [X, Y]);
  return (
    <g ref={ref} className={className} style={{ transform: `translate(${X}px, ${Y}px)` }}>
      {children}
    </g>
  );
}

/** The heath as a floating board-game island: the one board every screen uses. */
export function IsoBoard(p: BoardProps) {
  const { map } = p;
  const id = useSvgId();
  const k = usePhone() ? K_PHONE : K;
  const tl = { x: px(0), y: py(0) };
  const tr = { x: px(SIZE - 1), y: py(SIZE - 1) };
  const bl = { x: px(CELLS - SIZE), y: py(CELLS - SIZE) };
  const br = { x: px(CELLS - 1), y: py(CELLS - 1) };
  const N = { x: tl.x, y: tl.y - Q - PAD / 2 };
  const E = { x: tr.x + W / 2 + PAD, y: tr.y };
  const S = { x: br.x, y: br.y + Q + PAD / 2 };
  const Wp = { x: bl.x - W / 2 - PAD, y: bl.y };
  const lip = D * 1.6;

  // everything that never changes: the island, the tiles and what grows on them
  const scene = useMemo(() => {
    const ground: ReactNode[] = [];
    const standing: { y: number; el: ReactNode }[] = [];
    for (let sum = 0; sum <= 2 * (SIZE - 1); sum++)
      for (let row = 0; row < SIZE; row++) {
        const col = sum - row;
        if (col < 0 || col >= SIZE) continue;
        const c = row * SIZE + col;
        const x = px(c);
        const y = py(c);
        if (isWall(map, c)) {
          ground.push(<Block key={c} x={x} y={y} w={W * 0.94} cls="t-wall" />);
          standing.push({
            y,
            el: (
              <g key={`b${c}`}>
                <Boulder x={x + W * 0.02} y={y - W * 0.08} r={W * 0.15} moss={false} />
                <Boulder x={x - W * 0.12} y={y + W * 0.04} r={W * 0.24} />
                <Boulder x={x + W * 0.16} y={y + W * 0.06} r={W * 0.17} />
              </g>
            ),
          });
          continue;
        }
        const t = terrain(c);
        const alt = t === "w" && (row + col) % 2 ? " alt" : "";
        ground.push(
          <g key={c}>
            <Block x={x} y={y} w={W * 0.94} cls={`t-${t}${alt}`} />
            <path className="sheen" d={diamond(x, y, W * 0.94)} fill={`url(#${id}-sheen)`} />
            <path className="bevel" d={diamond(x, y, W * 0.94, W * 0.1)} />
            {t === "w" && rnd(c, 4) < 0.6 && (
              <path
                className={`tuft t-${t}`}
                d={`M${x - 8},${y + 3} q2,-9 4,0 q2,-11 4,0 M${x + 10},${y - 4} q2,-8 4,0`}
              />
            )}
            {t === "w" && rnd(c, 6) < 0.25 && (
              <g className="posy">
                <circle cx={x - 14} cy={y + 6} r={2.6} />
                <circle cx={x - 9} cy={y + 9} r={2.2} />
              </g>
            )}
          </g>,
        );
        if (t === "g")
          standing.push({
            y,
            el: <Tree key={`t${c}`} x={x + (rnd(c, 3) - 0.5) * W * 0.2} y={y + W * 0.04} s={W * 0.3} />,
          });
        if (t === "y") standing.push({ y, el: <Gorse key={`g${c}`} x={x} y={y + W * 0.05} s={W * 0.32} seed={c} /> });
      }
    standing.sort((a, b) => a.y - b.y);
    return { ground, standing: standing.map((s) => s.el) };
  }, [map, id]);

  const scallops = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const f = (i + 0.5) / 14;
        return [
          { x: Wp.x + (S.x - Wp.x) * f, y: Wp.y + (S.y - Wp.y) * f + lip },
          { x: S.x + (E.x - S.x) * f, y: S.y + (E.y - S.y) * f + lip },
        ];
      }).flat(),
    // the island's shape is fixed
    [],
  );

  const route = p.drawn === undefined ? p.route : p.route?.slice(0, p.drawn + 1);
  const stops = (route ?? []).flatMap((c, i) => (i === 0 || c !== route![i - 1] ? [{ c, at: i }] : []));
  const isChecked = (at: number) => (typeof p.checked === "number" ? at <= p.checked : !!p.checked);

  const pieces: { key: string; cell: number; kind: PieceKind; cls: string; title: string }[] = [];
  p.hounds?.forEach((c, i) =>
    pieces.push({
      key: `h${i}`,
      cell: c,
      kind: HOUND_KINDS[i],
      cls: `hound h${i}${p.sniff?.hound === i ? " sniffing" : ""}`,
      title: `${houndName(i, true)} at ${label(c)}`,
    }),
  );
  if (p.you !== undefined)
    pieces.push({ key: "you", cell: p.you, kind: "fox", cls: "you", title: `You at ${label(p.you)}` });
  // paint back to front, so a piece nearer the viewer stands in front
  const order = [...pieces].sort((a, b) => py(a.cell) - py(b.cell) || px(a.cell) - px(b.cell));

  const sniffR = map.sniffRadius + 0.5;
  const wx = S.x + (E.x - S.x) * 0.55;
  const wy = S.y + (E.y - S.y) * 0.55;
  const short = p.island === "short";
  const vb = short ? "-500 -175 1000 610" : "-500 -175 1000 830";

  const who = [
    p.you !== undefined ? `you at ${label(p.you)}` : "",
    ...(p.hounds ?? []).map((c, i) => `${houndName(i)} at ${label(c)}`),
  ].filter(Boolean);

  return (
    <svg
      className={`isoboard${p.sway ? " sway" : ""}${p.prowl ? " prowl" : ""}${short ? " short" : ""} ${p.className ?? ""}`}
      viewBox={vb}
      role="img"
      aria-label={`The heath${who.length ? ": " + who.join(", ") : ""}`}
    >
      <defs>
        <PieceDefs id={id} />
        <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".38" />
          <stop offset=".55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".12" />
        </linearGradient>
        <linearGradient id={`${id}-cliffL`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="cl-a" />
          <stop offset="1" className="cl-b" />
        </linearGradient>
        <linearGradient id={`${id}-cliffR`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="cr-a" />
          <stop offset="1" className="cr-b" />
        </linearGradient>
        <linearGradient id={`${id}-ao`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".35" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${id}-mist`}>
          <stop offset="0" className="mist-a" />
          <stop offset="1" className="mist-b" />
        </radialGradient>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0" stopColor="#ffe9a0" stopOpacity=".9" />
          <stop offset="1" stopColor="#ffb84a" stopOpacity="0" />
        </radialGradient>
        <pattern id={`${id}-scent`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="12" height="12" className="scent-a" />
          <rect width="5" height="12" className="scent-b" />
        </pattern>
        <clipPath id={`${id}-slab`}>
          <path d={`M${N.x},${N.y} L${E.x},${E.y} L${S.x},${S.y} L${Wp.x},${Wp.y} Z`} />
        </clipPath>
      </defs>

      <g className="island">
        {/* the cliff under the island */}
        <g className="cliff">
          <path
            fill={`url(#${id}-cliffL)`}
            d={`M${Wp.x},${Wp.y} L${S.x},${S.y} L${S.x},${S.y + CLIFF} L${S.x - W * 1.2},${S.y + CLIFF + W * 0.9} L${Wp.x + W * 0.9},${Wp.y + CLIFF * 1.1} L${Wp.x},${Wp.y + CLIFF * 0.6} Z`}
          />
          <path
            fill={`url(#${id}-cliffR)`}
            d={`M${S.x},${S.y} L${E.x},${E.y} L${E.x},${E.y + CLIFF * 0.6} L${E.x - W * 0.9},${E.y + CLIFF * 1.15} L${S.x + W * 0.6},${S.y + CLIFF * 1.4} L${S.x},${S.y + CLIFF} Z`}
          />
          <path
            className="cliff-tip"
            d={`M${S.x},${S.y + CLIFF} L${S.x + W * 0.6},${S.y + CLIFF * 1.4} L${S.x - W * 0.3},${S.y + CLIFF * 2.3} L${S.x - W * 1.2},${S.y + CLIFF + W * 0.9} Z`}
          />
          {[1, 2, 3].map((i) => (
            <path
              key={i}
              className="strata"
              strokeDasharray={`${18 + i * 6} 10`}
              d={`M${Wp.x + 6},${Wp.y + CLIFF * 0.15 * i + 4} L${S.x},${S.y + CLIFF * 0.25 * i} L${E.x - 6},${E.y + CLIFF * 0.15 * i + 4}`}
            />
          ))}
          {/* rocks set in the cliff, and roots hanging from the turf */}
          {[0.18, 0.4, 0.7].map((f, i) => (
            <path
              key={`rk${i}`}
              className="cliff-rock"
              d={`M${Wp.x + (S.x - Wp.x) * f},${Wp.y + (S.y - Wp.y) * f + 40 + i * 6} l22,-8 l16,10 l-6,16 l-26,2 z`}
            />
          ))}
          {[0.12, 0.3, 0.52, 0.8].map((f, i) => {
            const rx = Wp.x + (S.x - Wp.x) * f;
            const ry = Wp.y + (S.y - Wp.y) * f + lip + 4;
            return (
              <path
                key={`rt${i}`}
                className="root"
                d={`M${rx},${ry} q-6,${16 + i * 4} 2,${30 + i * 6} q4,8 -2,${14 + i * 2}`}
              />
            );
          })}
          {[0.25, 0.85].map((f, i) => {
            const rx = S.x + (E.x - S.x) * f;
            const ry = S.y + (E.y - S.y) * f + lip + 4;
            return (
              <path key={`rr${i}`} className="root" d={`M${rx},${ry} q6,${18 + i * 6} -2,${32 + i * 4} q-4,8 2,14`} />
            );
          })}
          <path
            className="ao"
            fill={`url(#${id}-ao)`}
            d={`M${Wp.x},${Wp.y + lip} L${S.x},${S.y + lip} L${E.x},${E.y + lip} L${E.x},${E.y + lip + 40} L${S.x},${S.y + lip + 40} L${Wp.x},${Wp.y + lip + 40} Z`}
          />
        </g>

        {/* a waterfall off the east face */}
        <g className="falls">
          <path
            className="water"
            d={`M${wx - 16},${wy - 4} L${wx + 20},${wy - 22} L${wx + 26},${wy + CLIFF * 2} L${wx - 12},${wy + CLIFF * 2} Z`}
          />
          {[0, 1, 2, 3, 4].map((i) => (
            <path
              key={i}
              className="stream"
              style={{ animationDelay: `${-i * 0.23}s` }}
              d={`M${wx - 8 + i * 7},${wy - 6 - i * 3} L${wx - 6 + i * 7},${wy + CLIFF * 2}`}
            />
          ))}
          <ellipse className="splash" cx={wx + 6} cy={wy + CLIFF * 2} rx={42} ry={12} />
        </g>
        {!short && (
          <g className="mist">
            <ellipse cx={S.x - 90} cy={S.y + CLIFF * 2.05} rx={210} ry={60} fill={`url(#${id}-mist)`} />
            <ellipse cx={S.x + 120} cy={S.y + CLIFF * 1.85} rx={190} ry={50} fill={`url(#${id}-mist)`} />
          </g>
        )}

        {/* the turf slab and its scalloped edge */}
        <g className="slab">
          <path className="lip" d={`M${Wp.x},${Wp.y} L${S.x},${S.y} L${S.x},${S.y + lip} L${Wp.x},${Wp.y + lip} Z`} />
          <path className="lip" d={`M${S.x},${S.y} L${E.x},${E.y} L${E.x},${E.y + lip} L${S.x},${S.y + lip} Z`} />
          <path className="turf" d={`M${N.x},${N.y} L${E.x},${E.y} L${S.x},${S.y} L${Wp.x},${Wp.y} Z`} />
          {scallops.map((s, i) => (
            <ellipse key={i} className="scallop" cx={s.x} cy={s.y} rx={W * 0.2} ry={W * 0.08} />
          ))}
        </g>

        <Flag x={N.x} y={N.y + W * 0.2} n={0} />
        <Flag x={E.x - W * 0.35} y={E.y} n={1} />
        <Flag x={Wp.x + W * 0.35} y={Wp.y} n={2} />

        <g className="tiles">{scene.ground}</g>

        {/* what the game shows on the ground */}
        <g className="marks" clipPath={`url(#${id}-slab)`}>
          {p.possible &&
            [...p.possible].map((c) => (
              <path key={`p${c}`} className="scent" d={diamond(px(c), py(c), W * 0.94, 5)} fill={`url(#${id}-scent)`} />
            ))}
          {p.sniff && (
            <polygon
              key={`sn${p.sniff.hound}-${p.sniff.cell}`}
              className={`sniff ${p.sniff.near === undefined ? "" : p.sniff.near ? "near" : "far"}`}
              points={[
                [px(p.sniff.cell) + sniffR * (W / 2), py(p.sniff.cell) - sniffR * Q],
                [px(p.sniff.cell) + sniffR * (W / 2), py(p.sniff.cell) + sniffR * Q],
                [px(p.sniff.cell) - sniffR * (W / 2), py(p.sniff.cell) + sniffR * Q],
                [px(p.sniff.cell) - sniffR * (W / 2), py(p.sniff.cell) - sniffR * Q],
              ]
                .map((pt) => pt.join(","))
                .join(" ")}
            />
          )}
          {p.covers?.map((c, i) => (
            <g key={`c${i}`} className="cover">
              <path d={diamond(px(c), py(c), W * 0.94, 6)} />
            </g>
          ))}
          {p.targets?.map((c) => (
            <path key={`t${c}`} className="target" d={diamond(px(c), py(c), W * 0.94, 5)} />
          ))}
          {stops.length > 1 && (
            <g className="course">
              <polyline className="under" points={stops.map(({ c }) => `${px(c)},${py(c)}`).join(" ")} />
              <polyline className="over" points={stops.map(({ c }) => `${px(c)},${py(c)}`).join(" ")} />
            </g>
          )}
          {stops.map(({ c, at }, i) =>
            i === 0 ? (
              <g key="den" className="den">
                <ellipse cx={px(c)} cy={py(c)} rx={22} ry={11} />
                <path d={`M${px(c) - 10},${py(c) + 2} q10,-16 20,0 z`} />
              </g>
            ) : (
              <g
                key={`s${i}`}
                className={`control${isChecked(at) ? " checked" : ""}${i === stops.length - 1 ? " last" : ""}`}
              >
                <ellipse cx={px(c)} cy={py(c)} rx={15} ry={8} />
                <text x={px(c)} y={py(c) + 4}>
                  {i}
                </text>
              </g>
            ),
          )}
          {p.planned !== undefined && (
            <ellipse className="planned" cx={px(p.planned)} cy={py(p.planned)} rx={26} ry={13} />
          )}
        </g>

        <g className="standing">{scene.standing}</g>

        <g className="pieces">
          {order.map((pc) => (
            <Mover key={pc.key} x={px(pc.cell)} y={py(pc.cell)} className={`piece ${pc.cls}`}>
              <title>{pc.title}</title>
              <g className="bob" style={{ animationDelay: `${-rnd(pc.cell, 9) * 3}s` }}>
                <g transform={`scale(${k})`}>
                  <PieceArt kind={pc.kind} id={id} />
                </g>
                {pc.key === "you" && (
                  <g className="you-tag" transform={`translate(0,${-220 * k})`}>
                    <rect
                      x={-(10 + (p.youLabel ?? "YOU").length * 7.5)}
                      y={-15}
                      width={20 + (p.youLabel ?? "YOU").length * 15}
                      height={26}
                      rx={9}
                    />
                    <text y={5}>{p.youLabel ?? "YOU"}</text>
                  </g>
                )}
              </g>
            </Mover>
          ))}
        </g>

        <Flag x={S.x} y={S.y - W * 0.15} n={3} />

        {/* click and keyboard targets, above the trees so nothing hides them */}
        {p.targets?.map((c) => (
          <path
            key={`hit${c}`}
            className="hit"
            d={diamond(px(c), py(c), W * 0.94)}
            role="button"
            tabIndex={0}
            aria-label={`Move to ${label(c)}`}
            onClick={() => p.onCell?.(c)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                p.onCell?.(c);
              }
            }}
          />
        ))}
      </g>

      <g className="fireflies" aria-hidden="true">
        {Array.from({ length: 16 }, (_, i) => (
          <circle
            key={i}
            cx={-460 + rnd(i, 11) * 920}
            cy={-120 + rnd(i, 12) * 560}
            r={10}
            fill={`url(#${id}-glow)`}
            style={{ animationDelay: `${-rnd(i, 13) * 6}s`, animationDuration: `${4 + rnd(i, 14) * 4}s` }}
          />
        ))}
      </g>
    </svg>
  );
}
