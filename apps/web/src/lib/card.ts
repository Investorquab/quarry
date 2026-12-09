import { CELLS, SIZE, isWall, x, y, type GameMap } from "@quarry/core";

export interface CardInput {
  map: GameMap;
  id: string;
  escaped: boolean;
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

const GOLD = "#d9b56c";
const INK = "#eee7d8";
const MUTED = "#98a194";
const COURSE = "#ff4f8e";
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "'Helvetica Neue', Arial, sans-serif";
const HOUND_FILL = ["#8a1c2b", "#4e2a84", "#1f5a40"];

/** A 1200x630 result card as a standalone SVG (inline styles, system fonts), for sharing. */
export function cardSvg(c: CardInput): string {
  const S = 60;
  const ox = W - S * SIZE - 64;
  const oy = (H - S * SIZE) / 2;
  const px = (cell: number) => ox + x(cell) * S + S / 2;
  const py = (cell: number) => oy + y(cell) * S + S / 2;
  const cells = Array.from({ length: CELLS }, (_, i) => i)
    .map(
      (i) =>
        `<rect x="${ox + x(i) * S + 1}" y="${oy + y(i) * S + 1}" width="${S - 2}" height="${S - 2}" rx="6" fill="${isWall(c.map, i) ? "#3d4347" : (x(i) + y(i)) % 2 ? "#1a261f" : "#1e2b23"}"/>`,
    )
    .join("");
  const stops = c.route.filter((v, i) => i === 0 || v !== c.route[i - 1]);
  const line =
    stops.length > 1
      ? `<polyline points="${stops.map((s) => `${px(s)},${py(s)}`).join(" ")}" fill="none" stroke="${COURSE}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" filter="url(#glow)"/>`
      : "";
  const controls = stops
    .slice(1)
    .map(
      (s) =>
        `<circle cx="${px(s)}" cy="${py(s)}" r="14" fill="#090c0a" stroke="${c.checked ? "#5fd08f" : COURSE}" stroke-width="4"/>`,
    )
    .join("");
  const start = stops.length
    ? `<polygon points="${px(stops[0])},${py(stops[0]) - 19} ${px(stops[0]) + 17},${py(stops[0]) + 11} ${px(stops[0]) - 17},${py(stops[0]) + 11}" fill="none" stroke="${COURSE}" stroke-width="4"/>`
    : "";
  const hounds = c.hounds
    .map(
      (h, i) =>
        `<circle cx="${px(h)}" cy="${py(h)}" r="21" fill="${HOUND_FILL[i] ?? "#333"}" stroke="${GOLD}" stroke-width="2.5"/><text x="${px(h)}" y="${py(h) + 7}" font-size="19" font-weight="700" fill="${INK}" text-anchor="middle" font-family="${SERIF}">${"BDW"[i]}</text>`,
    )
    .join("");
  const [head1, head2] = c.escaped ? ["I escaped", "the hounds."] : ["I survived", `${c.rounds} of ${c.total} rounds.`];
  const color = c.escaped ? "#5fd08f" : "#ff6f61";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${SANS}">
<defs>
<radialGradient id="bg" cx="0.28" cy="0.3" r="0.95"><stop offset="0" stop-color="#18231c"/><stop offset="1" stop-color="#070a08"/></radialGradient>
<linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3d99b"/><stop offset="1" stop-color="#b8913f"/></linearGradient>
<filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
<rect x="18" y="18" width="${W - 36}" height="${H - 36}" rx="22" fill="none" stroke="url(#gold)" stroke-opacity="0.55" stroke-width="2"/>
<circle cx="86" cy="92" r="18" fill="none" stroke="url(#gold)" stroke-width="5"/><path d="M99 105 L114 120" stroke="url(#gold)" stroke-width="5" stroke-linecap="round"/>
<text x="128" y="104" font-size="34" font-weight="700" letter-spacing="6" fill="url(#gold)" font-family="${SERIF}">QUARRY</text>
<text x="66" y="236" font-size="62" font-weight="700" fill="${color}" font-family="${SERIF}">${esc(head1)}</text>
<text x="66" y="308" font-size="62" font-weight="700" fill="${color}" font-family="${SERIF}">${esc(head2)}</text>
<text x="66" y="378" font-size="25" fill="${INK}">My position stayed encrypted on chain,</text>
<text x="66" y="412" font-size="25" fill="${INK}">and the contract proved every step${c.checked ? " ✓" : ""}.</text>
<text x="66" y="488" font-size="30" font-weight="700" fill="url(#gold)" font-family="${SERIF}">Can you hide better?</text>
<text x="66" y="566" font-size="20" fill="${MUTED}" letter-spacing="1">CHASE #${esc(c.id)} · ${esc(c.chain.toUpperCase())} · ZAMA FHE</text>
<rect x="${ox - 10}" y="${oy - 10}" width="${S * SIZE + 20}" height="${S * SIZE + 20}" rx="16" fill="#0b100d" stroke="url(#gold)" stroke-opacity="0.7" stroke-width="2"/>
${cells}${line}${start}${controls}${hounds}
</svg>`;
}

/** The card as a PNG, drawn at twice its size so it stays sharp on a phone. */
export async function cardPng(c: CardInput): Promise<Blob> {
  const svg = cardSvg(c);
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
