import { useMemo } from "react";
import { CELLS, SIZE, isWall, x, y, type GameMap } from "@quarry/core";
import { HoundEmblem } from "./Hound";

const S = 60;
const VIEW = S * SIZE;

const cx = (c: number) => x(c) * S + S / 2;
const cy = (c: number) => y(c) * S + S / 2;

/** Decorative terrain: thicket, open ground or runnable forest, fixed per cell. It does not affect play. */
export function terrain(c: number): "g" | "y" | "w" {
  const h = (c * 2654435761) >>> 0;
  const k = (h >>> 7) % 10;
  return k < 2 ? "g" : k < 3 ? "y" : "w";
}

export interface BoardProps {
  map: GameMap;
  hounds?: readonly number[];
  /** The Quarry's route: den first. Drawn as the magenta course line. */
  route?: readonly number[];
  /** Cells the hounds could believe the Quarry is on. */
  possible?: ReadonlySet<number>;
  /** The latest sniff: which hound sniffed, from where. */
  sniff?: { hound: number; cell: number; near?: boolean };
  /** Cells the player may click to move to. */
  targets?: readonly number[];
  /** Where the player is now: marked "YOU" (on their own screen only). */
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
}

export function Board(p: BoardProps) {
  const { map } = p;
  const cells = useMemo(() => Array.from({ length: CELLS }, (_, c) => c), []);
  const route = p.drawn === undefined ? p.route : p.route?.slice(0, p.drawn + 1);
  // collapse holds: a control circle per distinct stop, remembering the route index it was reached at
  const stops = (route ?? []).flatMap((c, i) => (i === 0 || c !== route![i - 1] ? [{ c, at: i }] : []));
  const isChecked = (at: number) => (typeof p.checked === "number" ? at <= p.checked : !!p.checked);
  const r = map.sniffRadius + 0.5;

  return (
    <svg className="board-svg" viewBox={`-2 -2 ${VIEW + 4} ${VIEW + 4}`} role="img" aria-label="The map">
      <defs>
        <pattern id="scent" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="10" height="10" fill="var(--scent)" fillOpacity="0.1" />
          <line x1="0" y1="0" x2="0" y2="10" stroke="var(--scent)" strokeWidth="3" strokeOpacity="0.35" />
        </pattern>
        <clipPath id="board-clip">
          <rect width={VIEW} height={VIEW} />
        </clipPath>
      </defs>
      <g clipPath="url(#board-clip)">
        {cells.map((c) => (
          <rect
            key={c}
            x={x(c) * S}
            y={y(c) * S}
            width={S}
            height={S}
            className={isWall(map, c) ? "t-wall" : `t-${terrain(c)}`}
          />
        ))}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <path
            key={i}
            className="contour"
            d={`M${-20 + i * 55} 0 C ${60 + i * 50} 120, ${-40 + i * 52} 300, ${40 + i * 48} ${VIEW}`}
          />
        ))}
        {cells.map((c) => (
          <rect key={`g${c}`} x={x(c) * S} y={y(c) * S} width={S} height={S} className="gridline" />
        ))}
        {p.possible &&
          [...p.possible].map((c) => (
            <rect key={`p${c}`} x={x(c) * S + 3} y={y(c) * S + 3} width={S - 6} height={S - 6} fill="url(#scent)" />
          ))}
        {p.sniff && (
          <polygon
            key={`sniff-${p.sniff.hound}-${p.sniff.cell}`}
            className={`sniff ${p.sniff.near === undefined ? "" : p.sniff.near ? "near" : "far"}`}
            points={[
              [cx(p.sniff.cell), cy(p.sniff.cell) - r * S],
              [cx(p.sniff.cell) + r * S, cy(p.sniff.cell)],
              [cx(p.sniff.cell), cy(p.sniff.cell) + r * S],
              [cx(p.sniff.cell) - r * S, cy(p.sniff.cell)],
            ]
              .map((pt) => pt.join(","))
              .join(" ")}
          />
        )}
        {p.covers?.map((c, i) => (
          <g key={`c${i}`} className="cover">
            <rect x={x(c) * S + 4} y={y(c) * S + 4} width={S - 8} height={S - 8} />
          </g>
        ))}
        {stops.length > 1 && (
          <polyline className="course" points={stops.map(({ c }) => `${cx(c)},${cy(c)}`).join(" ")} />
        )}
        {stops.map(({ c, at }, i) =>
          i === 0 ? (
            <polygon
              key="start"
              className="start"
              points={`${cx(c)},${cy(c) - 17} ${cx(c) + 15},${cy(c) + 10} ${cx(c) - 15},${cy(c) + 10}`}
            />
          ) : (
            <g key={`s${i}`} className={`control ${isChecked(at) ? "checked" : ""}`}>
              <circle cx={cx(c)} cy={cy(c)} r={14} />
              {i === stops.length - 1 && <circle cx={cx(c)} cy={cy(c)} r={9} />}
              <text x={cx(c) + 15} y={cy(c) - 13}>
                {i}
              </text>
              {isChecked(at) && <path className="tick" d={`M${cx(c) - 6} ${cy(c)} l4 4 l8 -9`} />}
            </g>
          ),
        )}
        {p.targets?.map((c) => (
          <rect
            key={`t${c}`}
            className="target"
            x={x(c) * S + 6}
            y={y(c) * S + 6}
            width={S - 12}
            height={S - 12}
            onClick={() => p.onCell?.(c)}
          />
        ))}
        {p.planned !== undefined && <circle className="planned" cx={cx(p.planned)} cy={cy(p.planned)} r={10} />}
        {p.you !== undefined && (
          <g className="you" style={{ transform: `translate(${cx(p.you)}px, ${cy(p.you)}px)` }}>
            <circle className="you-ring" r={22} />
            <circle r={16} />
            <text y={5}>YOU</text>
          </g>
        )}
        {p.hounds?.map((c, i) => (
          <g key={`h${i}`} className={`hound h${i}`} style={{ transform: `translate(${cx(c)}px, ${cy(c)}px)` }}>
            <g className="hound-body">
              <circle r={18} />
              <HoundEmblem i={i} />
            </g>
          </g>
        ))}
      </g>
      <rect x={0} y={0} width={VIEW} height={VIEW} className="frame" />
    </svg>
  );
}
