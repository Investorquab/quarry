import { memo } from "react";

const rnd = (i: number, k = 0) => {
  const v = Math.sin(i * 12.9898 + k * 78.233 + 1.7) * 43758.5453;
  return v - Math.floor(v);
};

function hills(y: number, amp: number, seed: number, step = 60): string {
  let d = `M0,900 L0,${y}`;
  for (let x = 0; x <= 1440 + step; x += step) {
    const h = y - amp * (0.5 + 0.5 * Math.sin(x / 210 + seed) * Math.cos(x / 97 + seed * 2));
    d += ` Q${x - step / 2},${h - amp * 0.25} ${x},${h}`;
  }
  return d + " L1440,900 Z";
}

function Cloud({ x, y, s, slow }: { x: number; y: number; s: number; slow?: boolean }) {
  return (
    <g className={`cloud${slow ? " slow" : ""}`} style={{ animationDelay: `${-rnd(x, 1) * 120}s` }}>
      <g transform={`translate(${x},${y}) scale(${s})`}>
        <ellipse cx={0} cy={18} rx={78} ry={16} className="cloud-shade" />
        <circle cx={-40} cy={0} r={26} />
        <circle cx={-6} cy={-16} r={36} />
        <circle cx={34} cy={-4} r={28} />
        <rect x={-66} y={-2} width={124} height={24} rx={12} />
      </g>
    </g>
  );
}

function Castle({ x, y }: { x: number; y: number }) {
  return (
    <g className="castle" transform={`translate(${x},${y})`}>
      <rect x={-60} y={-70} width={120} height={70} />
      <rect x={-80} y={-110} width={36} height={110} />
      <rect x={44} y={-100} width={36} height={100} />
      <rect x={-18} y={-140} width={36} height={80} />
      <path d="M-84,-110 L-62,-140 L-40,-110 Z M40,-100 L62,-130 L84,-100 Z M-22,-140 L0,-176 L22,-140 Z" />
      <path className="pennant" d="M0,-176 L0,-196 L22,-190 L0,-184" />
      <rect className="window" x={-68} y={-86} width={10} height={14} rx={5} />
      <rect className="window" x={56} y={-76} width={10} height={14} rx={5} />
      <rect className="window" x={-5} y={-116} width={10} height={14} rx={5} />
    </g>
  );
}

/** The sky and hills behind every screen: a bright day, or a moonlit night with fireflies. */
export const World = memo(function World() {
  return (
    <div className="world" aria-hidden="true">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="w-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="sky-a" />
            <stop offset=".62" className="sky-b" />
            <stop offset="1" className="sky-c" />
          </linearGradient>
          <radialGradient id="w-sun">
            <stop offset="0" className="sun-a" />
            <stop offset=".3" className="sun-b" />
            <stop offset="1" className="sun-c" />
          </radialGradient>
          <radialGradient id="w-fly">
            <stop offset="0" stopColor="#fff3a0" />
            <stop offset=".35" stopColor="#ffd86b" stopOpacity=".7" />
            <stop offset="1" stopColor="#ffd86b" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="1440" height="900" fill="url(#w-sky)" />
        <g className="day-only">
          <g className="sunrays">
            {Array.from({ length: 16 }, (_, i) => {
              const a = (i / 16) * Math.PI * 2;
              const b = a + 0.09;
              return (
                <path
                  key={i}
                  d={`M1240,110 L${1240 + Math.cos(a) * 900},${110 + Math.sin(a) * 900} L${1240 + Math.cos(b) * 900},${110 + Math.sin(b) * 900} Z`}
                />
              );
            })}
          </g>
          <circle cx={1240} cy={110} r={260} fill="url(#w-sun)" />
          <circle cx={1240} cy={110} r={56} className="sun" />
          <Cloud x={160} y={170} s={1.1} />
          <Cloud x={560} y={90} s={0.7} slow />
          <Cloud x={980} y={240} s={0.85} />
          <Cloud x={1330} y={330} s={0.6} slow />
          <Cloud x={330} y={380} s={0.55} slow />
        </g>
        <g className="night-only">
          {Array.from({ length: 140 }, (_, i) => (
            <circle
              key={i}
              className={i % 7 === 0 ? "star twinkle" : "star"}
              cx={rnd(i, 1) * 1440}
              cy={rnd(i, 2) * 620}
              r={rnd(i, 3) < 0.85 ? 1.2 : 2.2}
              style={{ animationDelay: `${-rnd(i, 4) * 4}s` }}
            />
          ))}
          <circle cx={1220} cy={130} r={170} fill="url(#w-sun)" />
          <circle cx={1220} cy={130} r={52} className="moon" />
          <circle cx={1204} cy={118} r={10} className="crater" />
          <circle cx={1236} cy={146} r={7} className="crater" />
          <circle cx={1226} cy={108} r={4} className="crater" />
        </g>
        <path className="hill-far" d={hills(640, 70, 0.7, 80)} />
        <Castle x={1350} y={668} />
        <path className="hill-mid" d={hills(735, 55, 2.4)} />
        <path className="hill-near" d={hills(815, 38, 4.4)} />
        <g className="night-only">
          {Array.from({ length: 22 }, (_, i) => (
            <circle
              key={i}
              className="fly"
              cx={rnd(i, 7) * 1440}
              cy={380 + rnd(i, 8) * 480}
              r={9}
              fill="url(#w-fly)"
              style={{ animationDelay: `${-rnd(i, 9) * 7}s`, animationDuration: `${5 + rnd(i, 10) * 5}s` }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
});
