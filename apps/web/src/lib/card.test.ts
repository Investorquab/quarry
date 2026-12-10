import { describe, expect, it } from "vitest";
import { HEATH } from "@quarry/core";
import { cardSvg, shareUrl } from "./card";

const base = {
  map: HEATH,
  id: "12",
  total: 8,
  route: [15, 14, 14, 13],
  hounds: [27, 28, 36],
  checked: true,
  caught: true,
  chain: "Sepolia",
};

describe("result card", () => {
  it("says what happened and draws the route and hounds", () => {
    const svg = cardSvg({ ...base, escaped: false, rounds: 3 });
    expect(svg).toContain("I survived");
    expect(svg).toContain("3 of 8 rounds");
    expect(svg).toContain("CAUGHT IN ROUND 4");
    expect(svg).toContain("CHASE #12");
    expect(svg.match(/<polyline/g)).toHaveLength(2); // outline and course
    expect(svg.match(/class="hound"/g)).toHaveLength(3);
    expect(svg).not.toContain('class="fox"');
    const won = cardSvg({ ...base, escaped: true, rounds: 8 }, "data:font/woff2;base64,AAAA");
    expect(won).toContain("the hounds!");
    expect(won).toContain('class="fox"');
    expect(won).toContain("@font-face");
  });

  it("escapes text and links the replay in the X post", () => {
    expect(cardSvg({ ...base, id: '<x>"', escaped: true, rounds: 8 })).toContain("&lt;x&gt;&quot;");
    const u = new URL(shareUrl({ escaped: true, rounds: 8, total: 8 }, "https://example.test/chase/12"));
    expect(u.host).toBe("x.com");
    expect(u.searchParams.get("url")).toBe("https://example.test/chase/12");
    expect(u.searchParams.get("text")).toMatch(/escaped/);
  });
});
