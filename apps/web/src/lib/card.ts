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

/** A 1200x630 result card as a standalone SVG (inline styles, system fonts), for sharing. */
export function cardSvg(c: CardInput): string {
  const S = 60;
  const ox = W - S * SIZE - 56;
  const oy = (H - S * SIZE) / 2;
  const px = (cell: number) => ox + x(cell) * S + S / 2;
  const py = (cell: number) => oy + y(cell) * S + S / 2;
  const cells = Array.from({ length: CELLS }, (_, i) => i)
    .map(
      (i) =>
        `<rect x="${ox + x(i) * S}" y="${oy + y(i) * S}" width="${S}" height="${S}" fill="${isWall(c.map, i) ? "#1d1f1c" : "#ffffff"}" stroke="#e4e4dc"/>`,
    )
    .join("");
  const stops = c.route.filter((v, i) => i === 0 || v !== c.route[i - 1]);
  const line =
    stops.length > 1
      ? `<polyline points="${stops.map((s) => `${px(s)},${py(s)}`).join(" ")}" fill="none" stroke="#c2167f" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`
      : "";
  const controls = stops
    .slice(1)
    .map(
      (s) =>
        `<circle cx="${px(s)}" cy="${py(s)}" r="15" fill="none" stroke="${c.checked ? "#1b7a3a" : "#c2167f"}" stroke-width="4"/>`,
    )
    .join("");
  const start = stops.length
    ? `<polygon points="${px(stops[0])},${py(stops[0]) - 19} ${px(stops[0]) + 17},${py(stops[0]) + 11} ${px(stops[0]) - 17},${py(stops[0]) + 11}" fill="none" stroke="#c2167f" stroke-width="4"/>`
    : "";
  const hounds = c.hounds
    .map(
      (h, i) =>
        `<circle cx="${px(h)}" cy="${py(h)}" r="20" fill="#1d1f1c"/><text x="${px(h)}" y="${py(h) + 7}" font-size="19" font-weight="800" fill="#fff" text-anchor="middle">${"BOF"[i]}</text>`,
    )
    .join("");
  const [head1, head2] = c.escaped ? ["I escaped", "the hounds."] : ["I survived", `${c.rounds} of ${c.total} rounds.`];
  const color = c.escaped ? "#1b7a3a" : "#b3261e";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, Helvetica, sans-serif">
<rect width="${W}" height="${H}" fill="#fbfbf7"/>
<rect x="0" y="0" width="${W}" height="10" fill="#c2167f"/>
<circle cx="86" cy="92" r="20" fill="none" stroke="#c2167f" stroke-width="6"/><path d="M100 106 L116 122" stroke="#c2167f" stroke-width="6" stroke-linecap="round"/>
<text x="130" y="106" font-size="40" font-weight="800" fill="#1d1f1c">Quarry</text>
<text x="66" y="236" font-size="60" font-weight="800" fill="${color}">${esc(head1)}</text>
<text x="66" y="306" font-size="60" font-weight="800" fill="${color}">${esc(head2)}</text>
<text x="66" y="376" font-size="25" fill="#1d1f1c">My position stayed encrypted on chain,</text>
<text x="66" y="410" font-size="25" fill="#1d1f1c">and the contract proved every step${c.checked ? " ✓" : ""}.</text>
<text x="66" y="486" font-size="30" font-weight="700" fill="#c2167f">Can you hide better?</text>
<text x="66" y="566" font-size="21" fill="#5b615a">Chase #${esc(c.id)} · ${esc(c.chain)} · Zama FHE</text>
<rect x="${ox - 6}" y="${oy - 6}" width="${S * SIZE + 12}" height="${S * SIZE + 12}" fill="none" stroke="#1d1f1c" stroke-width="4"/>
${cells}${line}${start}${controls}${hounds}
</svg>`;
}

/** Turn the card into a PNG and download it. */
export async function downloadCard(c: CardInput): Promise<void> {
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
    canvas.width = W;
    canvas.height = H;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `quarry-chase-${c.id}.png`;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A post for X with the replay link. */
export function shareUrl(c: Pick<CardInput, "escaped" | "rounds" | "total">, replay: string): string {
  const text = c.escaped
    ? `I escaped the hounds in Quarry: ${c.total} rounds hidden on chain with Zama FHE, and every step proven. Can you?`
    : `I survived ${c.rounds} of ${c.total} rounds in Quarry, hidden on chain with Zama FHE. Every step proven. Can you hide better?`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(replay)}`;
}
