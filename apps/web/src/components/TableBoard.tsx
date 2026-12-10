import { useMemo, type ReactNode } from "react";
import { CELLS, SIZE, isWall, label, x as colOf, y as rowOf } from "@quarry/core";
import { HOUND_KINDS, PieceArt, PieceDefs, useSvgId } from "./Pieces";
import { houndName } from "./Hound";
import { Boulder, Flag, Gorse, Mover, Tree, rnd, terrain, usePhone, type BoardProps } from "./IsoBoard";
import "./board.css";

/*
 * The play view of the heath: the same island, seen from the south and tilted back, like a board on
 * a table. Rows run across the screen, so the board fills the width of a phone, and north is up, so
 * the arrows on the move pad point where the fox goes.
 */

const CW = 100; // a square's width in the front row
const RH = 76; // a row's depth in the front row
const T = 0.14; // how much narrower the back row is than the front (a gentle perspective)
const LIP = 24; // the turf's front edge
const PADU = 0.32; // grass round the squares, in squares

const sAt = (v: number) => 1 - T + (T * v) / SIZE;
const Y = (v: number) => RH * ((1 - T) * v + (T * v * v) / (2 * SIZE));
/** A point on the board: u across (0 to 8, west to east), v down (0 to 8, north to south). */
const P = (u: number, v: number): [number, number] => [(u - SIZE / 2) * CW * sAt(v), Y(v)];
const cx = (c: number) => P(colOf(c) + 0.5, rowOf(c) + 0.5)[0];
const cy = (c: number) => P(colOf(c) + 0.5, rowOf(c) + 0.5)[1];
const scaleAt = (c: number) => sAt(rowOf(c) + 0.5);

const fmt = (pts: [number, number][]) => pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" ");

/** A square's top, inset a little so the gaps between squares show. */
function quad(c: number, inset = 0): string {
  const u = colOf(c);
  const v = rowOf(c);
  const i = inset / CW;
  return `M${fmt([P(u + i, v + i), P(u + 1 - i, v + i), P(u + 1 - i, v + 1 - i), P(u + i, v + 1 - i)]).replace(/ /g, " L")} Z`;
}

/** A shape drawn in board space (straight there, gently curved on screen), as an SVG path. */
function boardPath(pts: [number, number][], steps = 6): string {
  const out: [number, number][] = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    for (let k = 0; k < steps; k++) out.push(P(a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps));
  });
  return `M${fmt(out).replace(/ /g, " L")} Z`;
}

export function TableBoard(p: BoardProps) {
  const { map } = p;
  const id = useSvgId();
  const k = (usePhone() ? 0.74 : 0.62) * 1;

  const turf: [number, number][] = [
    [-PADU, -PADU],
    [SIZE + PADU, -PADU],
    [SIZE + PADU, SIZE + PADU],
    [-PADU, SIZE + PADU],
  ];
  const [fl, fy] = P(-PADU, SIZE + PADU);
  const [fr] = P(SIZE + PADU, SIZE + PADU);
  const [bl, by] = P(-PADU, -PADU);
  const [br] = P(SIZE + PADU, -PADU);

  // what never changes: the squares and what grows on them
  const scene = useMemo(() => {
    const ground: ReactNode[] = [];
    const standing: { y: number; el: ReactNode }[] = [];
    for (let c = 0; c < CELLS; c++) {
      const x = cx(c);
      const y = cy(c);
      const s = scaleAt(c);
      const t = isWall(map, c) ? "wall" : terrain(c);
      const alt = t === "w" && (colOf(c) + rowOf(c)) % 2 ? " alt" : "";
      const [x0, yb] = P(colOf(c) + 0.03, rowOf(c) + 0.97);
      const [x1] = P(colOf(c) + 0.97, rowOf(c) + 0.97);
      ground.push(
        <g key={c} className={`tile t-${t}${alt}`}>
          <path className="l" d={`M${x0},${yb} L${x1},${yb} L${x1},${yb + 9 * s} L${x0},${yb + 9 * s} Z`} />
          <path className="top" d={quad(c, 3)} />
          <path className="sheen" d={quad(c, 3)} fill={`url(#${id}-sheen)`} />
          {t === "w" && rnd(c, 4) < 0.5 && (
            <path
              className={`tuft t-${t}`}
              d={`M${x - 22 * s},${y + 8 * s} q2,-9 4,0 q2,-11 4,0 M${x + 14 * s},${y - 10 * s} q2,-8 4,0`}
            />
          )}
        </g>,
      );
      if (t === "wall")
        standing.push({
          y,
          el: (
            <g key={`b${c}`}>
              <Boulder x={x - 14 * s} y={y + 8 * s} r={24 * s} />
              <Boulder x={x + 16 * s} y={y + 10 * s} r={18 * s} />
              <Boulder x={x + 2 * s} y={y - 8 * s} r={15 * s} moss={false} />
            </g>
          ),
        });
      if (t === "g")
        standing.push({ y, el: <Tree key={`t${c}`} x={x + (rnd(c, 3) - 0.5) * 16} y={y + 12 * s} s={30 * s} /> });
      if (t === "y") standing.push({ y, el: <Gorse key={`g${c}`} x={x} y={y + 10 * s} s={30 * s} seed={c} /> });
    }
    standing.sort((a, b) => a.y - b.y);
    return { ground, standing: standing.map((s) => s.el) };
  }, [map, id]);

  const route = p.drawn === undefined ? p.route : p.route?.slice(0, p.drawn + 1);
  const stops = (route ?? []).flatMap((c, i) => (i === 0 || c !== route![i - 1] ? [{ c, at: i }] : []));
  const isChecked = (at: number) => (typeof p.checked === "number" ? at <= p.checked : !!p.checked);

  const pieces: {
    key: string;
    cell: number;
    kind: "fox" | (typeof HOUND_KINDS)[number];
    cls: string;
    title: string;
  }[] = [];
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
  const order = [...pieces].sort((a, b) => cy(a.cell) - cy(b.cell) || cx(a.cell) - cx(b.cell));

  const R = map.sniffRadius + 0.5;
  const who = [
    p.you !== undefined ? `you at ${label(p.you)}` : "",
    ...(p.hounds ?? []).map((c, i) => `${houndName(i)} at ${label(c)}`),
  ].filter(Boolean);
  const bottom = fy + LIP + 70;

  return (
    <svg
      className={`isoboard table${p.prowl ? " prowl" : ""} ${p.className ?? ""}`}
      viewBox={`${fl - 14} ${by - 128} ${fr - fl + 28} ${bottom - by + 128}`}
      role="img"
      aria-label={`The heath${who.length ? ": " + who.join(", ") : ""}`}
    >
      <defs>
        <PieceDefs id={id} />
        <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".32" />
          <stop offset=".6" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".1" />
        </linearGradient>
        <linearGradient id={`${id}-cliff`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="cl-a" />
          <stop offset="1" className="cl-b" />
        </linearGradient>
        <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" />
          <stop offset=".55" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}-cliffmask`}>
          <rect x={fl - 20} y={fy} width={fr - fl + 40} height={bottom - fy} fill={`url(#${id}-fade)`} />
        </mask>
        <radialGradient id={`${id}-glow`}>
          <stop offset="0" stopColor="#ffe9a0" stopOpacity=".9" />
          <stop offset="1" stopColor="#ffb84a" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}-slab`}>
          <path d={boardPath(turf)} />
        </clipPath>
      </defs>

      {/* the cliff falls away under the front edge */}
      <g className="cliff" mask={`url(#${id}-cliffmask)`}>
        <path
          fill={`url(#${id}-cliff)`}
          d={`M${fl + 6},${fy + LIP} L${fr - 6},${fy + LIP} L${fr - 70},${fy + LIP + 60} L${(fl + fr) / 2 + 60},${fy + LIP + 120} L${(fl + fr) / 2 - 90},${fy + LIP + 110} L${fl + 60},${fy + LIP + 64} Z`}
        />
        {[1, 2].map((i) => (
          <path
            key={i}
            className="strata"
            strokeDasharray={`${20 + i * 8} 12`}
            d={`M${fl + 30 + i * 30},${fy + LIP + i * 20} L${fr - 30 - i * 30},${fy + LIP + i * 20}`}
          />
        ))}
        <g className="falls">
          <path
            className="water"
            d={`M${fr - 120},${fy + LIP - 2} L${fr - 90},${fy + LIP - 2} L${fr - 88},${bottom} L${fr - 124},${bottom} Z`}
          />
          {[0, 1, 2, 3].map((i) => (
            <path
              key={i}
              className="stream"
              style={{ animationDelay: `${-i * 0.23}s` }}
              d={`M${fr - 116 + i * 7},${fy + LIP} L${fr - 116 + i * 7},${bottom}`}
            />
          ))}
        </g>
      </g>

      {/* the turf, its front edge and the scalloped grass along it */}
      <g className="slab">
        <path className="lip" d={`M${fl},${fy} L${fr},${fy} L${fr},${fy + LIP} L${fl},${fy + LIP} Z`} />
        <path className="turf" d={boardPath(turf)} />
        {Array.from({ length: 16 }, (_, i) => (
          <ellipse
            key={i}
            className="scallop"
            cx={fl + ((fr - fl) * (i + 0.5)) / 16}
            cy={fy + LIP}
            rx={(fr - fl) / 30}
            ry={9}
          />
        ))}
      </g>

      <Flag x={bl + 18} y={by + 6} n={0} />
      <Flag x={br - 18} y={by + 6} n={1} />

      <g className="tiles">{scene.ground}</g>

      {/* the squares' names, on the front edge and down the west side */}
      <g className="coords" aria-hidden="true">
        {Array.from({ length: SIZE }, (_, i) => {
          const [x] = P(i + 0.5, SIZE + PADU);
          return (
            <text key={`c${i}`} x={x} y={fy + LIP - 5}>
              {String.fromCharCode(65 + i)}
            </text>
          );
        })}
        {Array.from({ length: SIZE }, (_, i) => {
          const [x, y] = P(-PADU / 2, i + 0.5);
          return (
            <text key={`r${i}`} x={x} y={y + 7}>
              {i + 1}
            </text>
          );
        })}
      </g>

      {/* what the game shows on the ground */}
      <g className="marks" clipPath={`url(#${id}-slab)`}>
        {p.possible && [...p.possible].map((c) => <path key={`p${c}`} className="scent" d={quad(c, 6)} />)}
        {p.sniff && (
          <path
            key={`sn${p.sniff.hound}-${p.sniff.cell}`}
            className={`sniff ${p.sniff.near === undefined ? "" : p.sniff.near ? "near" : "far"}`}
            d={boardPath([
              [colOf(p.sniff.cell) + 0.5 + R, rowOf(p.sniff.cell) + 0.5],
              [colOf(p.sniff.cell) + 0.5, rowOf(p.sniff.cell) + 0.5 + R],
              [colOf(p.sniff.cell) + 0.5 - R, rowOf(p.sniff.cell) + 0.5],
              [colOf(p.sniff.cell) + 0.5, rowOf(p.sniff.cell) + 0.5 - R],
            ])}
          />
        )}
        {p.covers?.map((c, i) => (
          <g key={`c${i}`} className="cover">
            <path d={quad(c, 7)} />
          </g>
        ))}
        {p.targets?.map((c) => (
          <path key={`t${c}`} className="target" d={quad(c, 6)} />
        ))}
        {stops.length > 1 && (
          <g className="course">
            <polyline className="under" points={stops.map(({ c }) => `${cx(c)},${cy(c)}`).join(" ")} />
            <polyline className="over" points={stops.map(({ c }) => `${cx(c)},${cy(c)}`).join(" ")} />
          </g>
        )}
        {stops.map(({ c, at }, i) =>
          i === 0 ? (
            <g key="den" className="den">
              <ellipse cx={cx(c)} cy={cy(c)} rx={24 * scaleAt(c)} ry={14 * scaleAt(c)} />
              <path d={`M${cx(c) - 11},${cy(c) + 2} q11,-18 22,0 z`} />
            </g>
          ) : (
            <g
              key={`s${i}`}
              className={`control${isChecked(at) ? " checked" : ""}${i === stops.length - 1 ? " last" : ""}`}
            >
              <ellipse cx={cx(c)} cy={cy(c)} rx={17} ry={11} />
              <text x={cx(c)} y={cy(c) + 5}>
                {i}
              </text>
            </g>
          ),
        )}
        {p.planned !== undefined && (
          <ellipse className="planned" cx={cx(p.planned)} cy={cy(p.planned)} rx={32} ry={20} />
        )}
      </g>

      <g className="standing">{scene.standing}</g>

      <g className="pieces">
        {order.map((pc) => {
          const s = k * scaleAt(pc.cell);
          return (
            <Mover key={pc.key} x={cx(pc.cell)} y={cy(pc.cell) + 14 * scaleAt(pc.cell)} className={`piece ${pc.cls}`}>
              <title>{pc.title}</title>
              {pc.key === "you" && <ellipse className="you-ring" cx={0} cy={0} rx={40 * s} ry={22 * s} />}
              <g className="bob" style={{ animationDelay: `${-rnd(pc.cell, 9) * 3}s` }}>
                <g transform={`scale(${s})`}>
                  <PieceArt kind={pc.kind} id={id} />
                </g>
                {pc.key === "you" && (
                  <g className="you-tag" transform={`translate(0,${-206 * s})`}>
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
          );
        })}
      </g>

      {/* click and keyboard targets, above the trees and pieces so nothing hides them */}
      {p.targets?.map((c) => (
        <path
          key={`hit${c}`}
          className="hit"
          d={quad(c)}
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

      <g className="fireflies" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <circle
            key={i}
            cx={fl + rnd(i, 11) * (fr - fl)}
            cy={by - 40 + rnd(i, 12) * (fy - by)}
            r={10}
            fill={`url(#${id}-glow)`}
            style={{ animationDelay: `${-rnd(i, 13) * 6}s`, animationDuration: `${4 + rnd(i, 14) * 4}s` }}
          />
        ))}
      </g>
    </svg>
  );
}
