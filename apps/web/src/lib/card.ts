import { CELLS, SIZE, isWall, x, y, type GameMap } from "@quarry/core";

export interface CardInput {
  map: GameMap;
  id: string;
  escaped: boolean;
  /** Caught by a hound, rather than ended by a timeout. */
  caught: boolean;
  /** Rounds survived. */
  rounds: number;
  total: number;
  /** Den first, then every step: the published route. */
  route: readonly number[];
  hounds: readonly number[];
  /** Every step checked on chain. */
  checked: boolean;
  /** The network, as shown on the card. */
  chain: string;
}

const W = 1200;
const H = 630;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const INK = "#1b2340";
const COURSE = "#ff4f8e";
const DISPLAY = "'Luckiest Guy', 'Arial Black', Impact, sans-serif";
const SANS = "'Arial Rounded MT Bold', 'Helvetica Neue', Arial, sans-serif";
/** Baron, Duchess, Warden: robe and trim, as on the board. */
const ROBES = [
  ["#e2384d", "#ffd23f"],
  ["#7b4fd6", "#f2f2ff"],
  ["#23a37a", "#ffd23f"],
];

// the island: a small copy of the board's isometric grid
const TW = 54; // tile width
const TQ = TW / 4;
const P = 30; // grass round the tiles
const OX = 890;
const OY = 150;
const tx = (c: number) => OX + ((x(c) - y(c)) * TW) / 2;
const ty = (c: number) => OY + (x(c) + y(c)) * TQ;
const pt = (a: number, b: number) => `${a.toFixed(1)},${b.toFixed(1)}`;

function figurine(cx: number, cy: number, i: number): string {
  const [robe, trim] = ROBES[i] ?? ["#555", "#ddd"];
  const hat =
    i === 0
      ? `<path d="M-11 -62 L-11 -74 L-5 -67 L0 -77 L5 -67 L11 -74 L11 -62 Z" fill="#ffd23f" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`
      : i === 1
        ? `<path d="M-9 -61 Q0 -73 9 -61" fill="none" stroke="#e8f4ff" stroke-width="4" stroke-linecap="round"/><circle cx="0" cy="-69" r="3.5" fill="#ff7eb6" stroke="${INK}" stroke-width="2"/>`
        : `<rect x="12" y="-40" width="9" height="12" rx="2" fill="#ffd23f" stroke="${INK}" stroke-width="2.5"/>`;
  return `<g class="hound" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})">
<ellipse cx="0" cy="3" rx="19" ry="7" fill="rgba(20,40,30,0.35)"/>
<ellipse cx="0" cy="0" rx="16" ry="7" fill="${trim}" stroke="${INK}" stroke-width="3"/>
<path d="M-12 -2 Q-13 -26 -6 -34 L6 -34 Q13 -26 12 -2 Z" fill="${robe}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
<path d="M-7 -33 Q0 -28 7 -33" fill="none" stroke="${trim}" stroke-width="3"/>
<ellipse cx="-12" cy="-48" rx="5" ry="10" fill="#8a5a33" stroke="${INK}" stroke-width="2.5"/>
<ellipse cx="12" cy="-48" rx="5" ry="10" fill="#8a5a33" stroke="${INK}" stroke-width="2.5"/>
<circle cx="0" cy="-48" r="13" fill="#c98a52" stroke="${INK}" stroke-width="3"/>
<ellipse cx="0" cy="-43" rx="6" ry="4.5" fill="#f0d3a8"/>
<circle cx="-4.5" cy="-50" r="2" fill="${INK}"/><circle cx="4.5" cy="-50" r="2" fill="${INK}"/>
<ellipse cx="0" cy="-45" rx="2.6" ry="2" fill="${INK}"/>
${hat}
</g>`;
}

function fox(cx: number, cy: number): string {
  return `<g class="fox" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})">
<ellipse cx="0" cy="3" rx="19" ry="7" fill="rgba(20,40,30,0.35)"/>
<path d="M10 -6 Q30 -10 26 -30 Q20 -18 8 -16 Z" fill="#ff8a2a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
<ellipse cx="0" cy="0" rx="16" ry="7" fill="#ffd23f" stroke="${INK}" stroke-width="3"/>
<path d="M-12 -2 Q-13 -26 -6 -34 L6 -34 Q13 -26 12 -2 Z" fill="#e2387a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
<path d="M-13 -52 L-9 -70 L-2 -58 Z M13 -52 L9 -70 L2 -58 Z" fill="#ff8a2a" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
<circle cx="0" cy="-48" r="13" fill="#ff8a2a" stroke="${INK}" stroke-width="3"/>
<path d="M-8 -44 Q0 -34 8 -44 Q0 -40 -8 -44 Z" fill="#fff4e0"/>
<circle cx="-4.5" cy="-50" r="2" fill="${INK}"/><circle cx="4.5" cy="-50" r="2" fill="${INK}"/>
<circle cx="0" cy="-41" r="2" fill="${INK}"/>
</g>`;
}

function island(c: CardInput): string {
  const top = [OX, OY - P / 2];
  const right = [OX + (SIZE * TW) / 2 + P, OY + SIZE * TQ];
  const bottom = [OX, OY + 2 * SIZE * TQ + P / 2];
  const left = [OX - (SIZE * TW) / 2 - P, OY + SIZE * TQ];
  const T = 16;
  const tip = [OX + 6, bottom[1] + 150];
  const cliff =
    `<polygon points="${pt(left[0], left[1] + T)} ${pt(bottom[0], bottom[1] + T)} ${pt(tip[0], tip[1])}" fill="url(#cliffL)" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
    `<polygon points="${pt(bottom[0], bottom[1] + T)} ${pt(right[0], right[1] + T)} ${pt(tip[0], tip[1])}" fill="url(#cliffR)" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="M${pt(left[0] + 40, left[1] + 44)} L${pt(bottom[0], bottom[1] + 58)} L${pt(right[0] - 40, right[1] + 44)}" fill="none" stroke="rgba(0,0,0,0.18)" stroke-width="3" stroke-dasharray="10 8"/>` +
    `<rect x="${right[0] - 64}" y="${right[1] + 20}" width="12" height="120" rx="6" fill="#7fd0ff" stroke="${INK}" stroke-width="3"/>` +
    `<ellipse cx="${right[0] - 58}" cy="${right[1] + 142}" rx="26" ry="7" fill="#d6f0ff" opacity="0.9"/>`;
  const slab =
    `<polygon points="${pt(left[0], left[1])} ${pt(bottom[0], bottom[1])} ${pt(bottom[0], bottom[1] + T)} ${pt(left[0], left[1] + T)}" fill="#3f8a2c" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
    `<polygon points="${pt(bottom[0], bottom[1])} ${pt(right[0], right[1])} ${pt(right[0], right[1] + T)} ${pt(bottom[0], bottom[1] + T)}" fill="#357a25" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>` +
    `<polygon points="${pt(top[0], top[1])} ${pt(right[0], right[1])} ${pt(bottom[0], bottom[1])} ${pt(left[0], left[1])}" fill="#5cb83e" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
  const tiles = Array.from({ length: CELLS }, (_, i) => i)
    .sort((a, b) => x(a) + y(a) - (x(b) + y(b)))
    .map((i) => {
      const a = tx(i);
      const b = ty(i);
      const wall = isWall(c.map, i);
      const fill = wall ? "#c9bc98" : (x(i) + y(i)) % 2 ? "#8fd85c" : "#7ccb4b";
      let s = `<polygon points="${pt(a, b + 1)} ${pt(a + TW / 2 - 1, b + TQ)} ${pt(a, b + 2 * TQ - 1)} ${pt(a - TW / 2 + 1, b + TQ)}" fill="${fill}" stroke="#2f6b22" stroke-width="1.5"/>`;
      if (wall)
        s += `<g transform="translate(${a.toFixed(1)} ${(b + TQ).toFixed(1)})"><path d="M-17 4 Q-18 -10 -6 -13 Q2 -20 11 -12 Q19 -8 17 4 Z" fill="#b4b8c4" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/><path d="M-8 -9 Q0 -14 7 -9" fill="none" stroke="#e4e7ee" stroke-width="3" stroke-linecap="round"/></g>`;
      return s;
    })
    .join("");
  const cx = (cell: number) => tx(cell);
  const cy = (cell: number) => ty(cell) + TQ;
  const stops = c.route.filter((v, i) => i === 0 || v !== c.route[i - 1]);
  const pts = stops.map((s) => pt(cx(s), cy(s))).join(" ");
  const line =
    stops.length > 1
      ? `<polyline points="${pts}" fill="none" stroke="${INK}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round"/><polyline points="${pts}" fill="none" stroke="${COURSE}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`
      : "";
  const den = stops.length
    ? `<ellipse cx="${cx(stops[0]).toFixed(1)}" cy="${cy(stops[0]).toFixed(1)}" rx="13" ry="7" fill="#4a2a18" stroke="${INK}" stroke-width="3"/>`
    : "";
  const controls = stops
    .slice(1)
    .map(
      (s) =>
        `<ellipse cx="${cx(s).toFixed(1)}" cy="${cy(s).toFixed(1)}" rx="8" ry="4.5" fill="${c.checked ? "#5fe08f" : COURSE}" stroke="${INK}" stroke-width="2.5"/>`,
    )
    .join("");
  const pieces: [number, string][] = c.hounds.map((h, i) => [cy(h), figurine(cx(h), cy(h), i)]);
  if (c.escaped && stops.length) {
    const end = stops[stops.length - 1];
    pieces.push([cy(end), fox(cx(end), cy(end))]);
  }
  pieces.sort((a, b) => a[0] - b[0]);
  return `${cliff}${slab}${tiles}${line}${den}${controls}${pieces.map((p) => p[1]).join("")}`;
}

/**
 * A 1200x630 result card as a standalone SVG, for sharing. `font` is Luckiest Guy as a data URL: an
 * SVG drawn as an image can't fetch the page's fonts, so the card carries its own.
 */
export function cardSvg(c: CardInput, font?: string): string {
  const [head1, head2] = c.escaped ? ["I escaped", "the hounds!"] : ["I survived", `${c.rounds} of ${c.total} rounds`];
  const tag = c.escaped
    ? ["ESCAPED", "#2fbf71"]
    : c.caught
      ? [`CAUGHT IN ROUND ${c.rounds + 1}`, "#e2384d"]
      : ["THE CLOCK RAN OUT", "#7b4fd6"];
  const tagW = 34 + tag[0].length * 15;
  const title = (t: string, ty: number, size: number, fill: string) =>
    `<text x="64" y="${ty}" font-family="${DISPLAY}" font-size="${size}" fill="${fill}" stroke="${INK}" stroke-width="12" stroke-linejoin="round" paint-order="stroke">${esc(t)}</text>`;
  const clouds = [
    [130, 560, 1.1],
    [520, 70, 0.8],
    [1090, 92, 0.9],
  ]
    .map(
      ([cx, cy, k]) =>
        `<g transform="translate(${cx} ${cy}) scale(${k})" fill="#fff"><ellipse cx="0" cy="0" rx="70" ry="22"/><circle cx="-24" cy="-14" r="26"/><circle cx="16" cy="-22" r="32"/></g>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${SANS}">
<defs>
${font ? `<style>@font-face{font-family:'Luckiest Guy';src:url(${font}) format('woff2');}</style>` : ""}
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3fa2f5"/><stop offset="0.7" stop-color="#8fd2ff"/><stop offset="1" stop-color="#c8ecff"/></linearGradient>
<radialGradient id="sun" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff6c8"/><stop offset="0.35" stop-color="#ffe27a" stop-opacity="0.8"/><stop offset="1" stop-color="#ffe27a" stop-opacity="0"/></radialGradient>
<linearGradient id="plank" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb43a"/><stop offset="1" stop-color="#ff7a1a"/></linearGradient>
<linearGradient id="cliffL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a5a33"/><stop offset="1" stop-color="#5b3a22"/></linearGradient>
<linearGradient id="cliffR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6e4628"/><stop offset="1" stop-color="#432a17"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<circle cx="1110" cy="40" r="190" fill="url(#sun)"/>
${clouds}
<path d="M0 520 Q200 470 420 510 T820 500 T1200 490 L1200 630 L0 630 Z" fill="#8fd65e"/>
<path d="M0 575 Q260 540 520 570 T1200 560 L1200 630 L0 630 Z" fill="#6cc04a"/>
<ellipse cx="${OX}" cy="560" rx="230" ry="26" fill="rgba(255,255,255,0.55)"/>
${island(c)}
<g transform="translate(64 50)">
<path d="M2 26 L2 8 L13 18 L22 0 L31 18 L42 8 L42 26 Z" fill="#ffd23f" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
</g>
<text x="112" y="104" font-family="${DISPLAY}" font-size="58" fill="url(#plank)" stroke="${INK}" stroke-width="10" stroke-linejoin="round" paint-order="stroke">QUARRY</text>
<rect x="64" y="140" width="${tagW}" height="40" rx="20" fill="${tag[1]}" stroke="${INK}" stroke-width="4"/>
<text x="${64 + tagW / 2}" y="169" text-anchor="middle" font-family="${DISPLAY}" font-size="22" letter-spacing="1.5" fill="#fff" stroke="${INK}" stroke-width="5" paint-order="stroke">${esc(tag[0])}</text>
${title(head1, 262, 70, "#fff")}
${title(head2, 340, 70, c.escaped ? "#ffd23f" : "#fff")}
<rect x="64" y="372" width="520" height="92" rx="20" fill="#2a3152" stroke="${INK}" stroke-width="4"/>
<text x="88" y="410" font-size="23" font-weight="700" fill="#fff">My square stayed encrypted on chain,</text>
<text x="88" y="442" font-size="23" font-weight="700" fill="#fff">and the contract proved every step${c.checked ? " ✓" : ""}.</text>
<rect x="64" y="488" width="380" height="66" rx="20" fill="#b44f0c" stroke="${INK}" stroke-width="4"/>
<rect x="64" y="482" width="380" height="64" rx="20" fill="url(#plank)" stroke="${INK}" stroke-width="4"/>
<text x="254" y="527" text-anchor="middle" font-family="${DISPLAY}" font-size="30" fill="#fff" stroke="${INK}" stroke-width="7" stroke-linejoin="round" paint-order="stroke">Can you hide better?</text>
<text x="${W - 36}" y="${H - 24}" text-anchor="end" font-family="${DISPLAY}" font-size="20" letter-spacing="1.5" fill="#fff" stroke="${INK}" stroke-width="5" paint-order="stroke">CHASE #${esc(c.id)} · ${esc(c.chain.toUpperCase())} · ZAMA FHE</text>
</svg>`;
}

/** The card as a PNG, drawn at twice its size so it stays sharp on a phone. */
export async function cardPng(c: CardInput): Promise<Blob> {
  const font = (await import("@fontsource/luckiest-guy/files/luckiest-guy-latin-400-normal.woff2?inline")).default;
  const svg = cardSvg(c, font);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error("Couldn't draw the card."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = W * 2;
    canvas.height = H * 2;
    canvas.getContext("2d")!.drawImage(img, 0, 0, W * 2, H * 2);
    return await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't draw the card."))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Save or share the card. A phone gets its share sheet (save to photos, send to an app); elsewhere the
 * PNG downloads. Returns "shared", "downloaded", or "cancelled" when the player closed the sheet.
 */
export async function saveCard(c: CardInput, blob?: Blob): Promise<"shared" | "downloaded" | "cancelled"> {
  const png = blob ?? (await cardPng(c));
  const name = `quarry-chase-${c.id}.png`;
  const file = new File([png], name, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: "My Quarry chase" });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
      // a refused share falls through to a plain download
    }
  }
  const url = URL.createObjectURL(png);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "downloaded";
}

/** A post for X with the replay link. */
export function shareUrl(c: Pick<CardInput, "escaped" | "rounds" | "total">, replay: string): string {
  const text = c.escaped
    ? `I escaped the hounds in Quarry: ${c.total} rounds hidden on chain with Zama FHE, and every step proven. Can you?`
    : `I survived ${c.rounds} of ${c.total} rounds in Quarry, hidden on chain with Zama FHE. Every step proven. Can you hide better?`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(replay)}`;
}
