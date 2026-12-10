import { useSvgId } from "./Pieces";

const INK = "#2a0f04";

/** Layered game lettering: a dark silhouette with depth, an extruded side, a gradient face, stripes, gloss. */
function Lettering({
  id,
  text,
  x,
  y,
  size,
  depth,
}: {
  id: string;
  text: string;
  x: number;
  y: number;
  size: number;
  depth: number;
}) {
  const face = ["#fffbe0", "#ffe36a", "#ffbe2e", "#ff8a1f"];
  const t = `${id}-t`;
  const back = [];
  for (let i = depth; i >= 0; i -= 2)
    back.push(
      <use
        key={`k${i}`}
        href={`#${t}`}
        transform={`translate(0,${i})`}
        fill={INK}
        stroke={INK}
        strokeWidth={size * 0.12}
        strokeLinejoin="round"
      />,
    );
  for (let i = depth - 1; i >= 1; i--)
    back.push(
      <use
        key={`s${i}`}
        href={`#${t}`}
        transform={`translate(0,${i})`}
        fill={i > depth * 0.55 ? "#8a2406" : "#d9480f"}
      />,
    );
  return (
    <g>
      <defs>
        <text
          id={t}
          x={x}
          y={y}
          fontFamily="'Luckiest Guy', system-ui, sans-serif"
          fontSize={size}
          letterSpacing={8}
          textAnchor="middle"
        >
          {text}
        </text>
        <clipPath id={`${id}-c`}>
          <use href={`#${t}`} />
        </clipPath>
        <linearGradient id={`${id}-f`} x1="0" y1={y - size * 0.8} x2="0" y2={y} gradientUnits="userSpaceOnUse">
          {face.map((c, i) => (
            <stop key={c} offset={i / (face.length - 1)} stopColor={c} />
          ))}
        </linearGradient>
        <pattern id={`${id}-p`} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="6" height="14" fill="#fff" />
        </pattern>
      </defs>
      {back}
      <use href={`#${t}`} fill={`url(#${id}-f)`} stroke={INK} strokeWidth={size * 0.025} strokeLinejoin="round" />
      <g clipPath={`url(#${id}-c)`}>
        <rect x={0} y={y - size} width={1000} height={size * 1.2} fill={`url(#${id}-p)`} opacity={0.13} />
        <rect x={0} y={y - size} width={1000} height={size * 0.5} fill="#fff" opacity={0.32} />
      </g>
    </g>
  );
}

function Crown({ x, y, k, id }: { x: number; y: number; k: number; id: string }) {
  return (
    <g transform={`translate(${x},${y}) scale(${k})`} stroke={INK} strokeWidth={5} strokeLinejoin="round">
      <path d="M-60,30 L-66,-26 L-30,4 L0,-44 L30,4 L66,-26 L60,30 Z" fill={`url(#${id}-gold)`} />
      <rect x={-64} y={26} width={128} height={20} rx={6} fill={`url(#${id}-gold)`} />
      <circle cx={0} cy={-48} r={9} fill="#ff4f6e" />
      <circle cx={-66} cy={-30} r={7} fill="#7fe0ff" />
      <circle cx={66} cy={-30} r={7} fill="#7fe0ff" />
      <circle cx={-30} cy={36} r={5} fill="#ff4f6e" strokeWidth={3} />
      <circle cx={0} cy={36} r={5} fill="#7fe0ff" strokeWidth={3} />
      <circle cx={30} cy={36} r={5} fill="#ff4f6e" strokeWidth={3} />
    </g>
  );
}

function Laurel({ x, y, k, flip }: { x: number; y: number; k: number; flip?: boolean }) {
  return (
    <g
      transform={`translate(${x},${y}) scale(${flip ? -k : k},${k})`}
      stroke={INK}
      strokeWidth={3.5}
      strokeLinejoin="round"
    >
      <path d="M0,0 C-30,-40 -40,-110 -10,-170" fill="none" strokeWidth={7} />
      {Array.from({ length: 7 }, (_, i) => {
        const t = i / 6;
        const px = -30 * Math.sin(t * 2.6) - t * 4;
        const py = -t * 165;
        return (
          <g key={i}>
            <path d={`M${px},${py} c-34,-6 -44,-26 -40,-40 c18,2 34,16 40,40 z`} fill={i % 2 ? "#5fc04a" : "#3f9a3a"} />
            <path
              d={`M${px + 2},${py - 4} c26,-14 30,-34 22,-46 c-14,8 -24,24 -22,46 z`}
              fill={i % 2 ? "#3f9a3a" : "#5fc04a"}
            />
          </g>
        );
      })}
    </g>
  );
}

function Paw({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g transform={`translate(${x},${y}) rotate(${r})`} fill={INK}>
      <ellipse cx={0} cy={6} rx={9} ry={7.5} />
      <circle cx={-9} cy={-4} r={3.6} />
      <circle cx={-3} cy={-10} r={3.6} />
      <circle cx={4} cy={-10} r={3.6} />
      <circle cx={10} cy={-4} r={3.6} />
    </g>
  );
}

function Sparkle({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <path
      className="logo-spark"
      d={`M${x},${y - s} Q${x + s * 0.18},${y - s * 0.18} ${x + s},${y} Q${x + s * 0.18},${y + s * 0.18} ${x},${y + s} Q${x - s * 0.18},${y + s * 0.18} ${x - s},${y} Q${x - s * 0.18},${y - s * 0.18} ${x},${y - s} Z`}
      fill="#fff"
    />
  );
}

/**
 * QUARRY, the Royal Hunt: game lettering with a crown, laurels and the fox's tail sweeping under the word.
 * "mark" is the compact version for the header.
 */
export function GameLogo({ variant = "full", className }: { variant?: "full" | "mark"; className?: string }) {
  const id = useSvgId();
  const full = variant === "full";
  const tail = "M232,368 C300,470 640,500 840,400 C880,380 905,352 925,318";
  return (
    <svg
      className={`game-logo ${variant} ${className ?? ""}`}
      viewBox={full ? "0 0 1000 560" : "150 30 820 450"}
      role="img"
      aria-label="Quarry: the Royal Hunt"
    >
      <defs>
        <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3a8" />
          <stop offset=".5" stopColor="#ffcf3f" />
          <stop offset="1" stopColor="#e08a12" />
        </linearGradient>
        <radialGradient id={`${id}-rays`} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#fff3a8" stopOpacity=".7" />
          <stop offset="1" stopColor="#fff3a8" stopOpacity="0" />
        </radialGradient>
      </defs>
      {full && (
        <>
          <g className="logo-rays">
            {Array.from({ length: 24 }, (_, i) => {
              const a = (i / 24) * Math.PI * 2;
              const b = a + 0.07;
              return (
                <path
                  key={i}
                  d={`M500,300 L${500 + Math.cos(a) * 520},${300 + Math.sin(a) * 300} L${500 + Math.cos(b) * 520},${300 + Math.sin(b) * 300} Z`}
                />
              );
            })}
          </g>
          <ellipse className="logo-glow" cx={500} cy={300} rx={420} ry={230} fill={`url(#${id}-rays)`} />
          <Laurel x={150} y={420} k={1.15} />
          <Laurel x={850} y={420} k={1.15} flip />
        </>
      )}
      <path d={tail} fill="none" stroke={INK} strokeWidth={58} strokeLinecap="round" />
      <path d={tail} fill="none" stroke="#ff8a1f" strokeWidth={44} strokeLinecap="round" />
      <path
        d="M250,385 C320,470 640,490 830,404"
        fill="none"
        stroke="#ffb35a"
        strokeWidth={12}
        strokeLinecap="round"
        opacity={0.8}
      />
      <path d="M880,372 C895,360 910,340 925,318" fill="none" stroke="#fff6e8" strokeWidth={44} strokeLinecap="round" />
      <Lettering id={id} text="QUARRY" x={500} y={340} size={205} depth={22} />
      <Crown x={500} y={96} k={0.85} id={id} />
      {full && (
        <>
          <g stroke={INK} strokeWidth={5} strokeLinejoin="round">
            <path d="M260,466 L320,466 L320,526 L260,526 L280,496 Z" fill="#8a1a12" />
            <path d="M740,466 L680,466 L680,526 L740,526 L720,496 Z" fill="#8a1a12" />
            <path d="M310,452 Q500,438 690,452 L690,512 Q500,498 310,512 Z" fill="#e0433c" />
          </g>
          <text
            x={500}
            y={493}
            textAnchor="middle"
            fontFamily="'Luckiest Guy', system-ui, sans-serif"
            fontSize={40}
            letterSpacing={2}
            fill="#fff6dc"
            stroke={INK}
            strokeWidth={6}
            paintOrder="stroke"
          >
            THE ROYAL HUNT
          </text>
          <Sparkle x={205} y={140} s={16} />
          <Sparkle x={812} y={170} s={12} />
          <Sparkle x={880} y={110} s={8} />
          <Paw x={955} y={270} r={30} />
          <Paw x={935} y={225} r={20} />
          <Paw x={965} y={185} r={35} />
        </>
      )}
    </svg>
  );
}
