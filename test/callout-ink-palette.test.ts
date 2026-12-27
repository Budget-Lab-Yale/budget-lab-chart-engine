// The ink of a callout over every palette colour, checked against a fixture the print port tests too.
// After a deliberate palette or rule change: WRITE_INK_FIXTURE=1 npx vitest run test/callout-ink-palette.test.ts
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { READS_AT, calloutInk, inkOver, seenLightness } from "../src/engine/callout-ink";
import { rampScale } from "../src/engine/palette";
import { tokens } from "../src/theme/tokens";

const FILE = new URL("./fixtures/callout-ink-palette.json", import.meta.url);
const [WHITE, HEADING, BLACK] = ["#FFFFFF", "#1A1A2E", "#000000"] as const;
/** How far (in lightness) a fill must stay from the point where its ink changes. The palette's own
 *  colours, and the shades `series_ramp` works out for 8 series or more, which sit all along the scale. */
const FLOOR = { palette: 1, computed: 0.3 };

const hexes = (o: unknown): string[] =>
  typeof o === "string" ? (/^#[0-9A-F]{6}$/i.test(o) ? [o.toUpperCase()] : []) : o && typeof o === "object" ? Object.values(o).flatMap(hexes) : [];
const { categorical, scales, brand } = tokens;
const own = [...new Set(hexes({ categorical, scales, brand }))];
const computed = [...new Set(Object.keys(scales).flatMap((hue) => Array.from({ length: 14 }, (_, n) => rampScale(hue, n + 1)).flat()))].filter((c) => !own.includes(c));

const L = (c: string): number => seenLightness(c)!;
const to4 = (v: number): number => Number(v.toFixed(4));
/** Where white and the heading colour differ equally from a fill. */
const FLIP = (L(WHITE) + L(HEADING)) / 2;
const scores = (fills: string[]) => {
  const low = (ink: string): number => to4(Math.min(...fills.map((f) => Math.abs(L(f) - L(ink)))));
  return { white: low(WHITE), heading: low(HEADING), black: low(BLACK) };
};
const single = (fill: string) => ({ fill, lightness: to4(L(fill)), ...scores([fill]), ink: inkOver([fill]).ink, margin: to4(Math.abs(L(fill) - FLIP)) });
const several = (fills: string[]) => {
  const { ink, halo, score } = calloutInk(fills);
  return { fills, ...scores(fills), ink, score: to4(score), halo, warns: score < READS_AT };
};
const bases = categorical.map((c) => c.base.toUpperCase());
const built = {
  measure: "score = lowest |L(ink) - L(fill)| over the fills; L = 100 * sqrt(Y); Y = sRGB relative luminance (IEC 61966-2-1)",
  readsAt: READS_AT,
  flipsAt: to4(FLIP),
  palette: own.map(single),
  computed: computed.map(single),
  overCard: own.concat(computed).map((f) => several([f, WHITE])),
  pairs: bases.flatMap((a, i) => bases.slice(i + 1).map((b) => several([a, b]))),
};
const text = (): string => {
  const list = (rows: unknown[]): string => `[\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]`;
  return `{\n${Object.entries(built).map(([k, v]) => `  ${JSON.stringify(k)}: ${Array.isArray(v) ? list(v) : JSON.stringify(v)}`).join(",\n")}\n}\n`;
};
if (process.env.WRITE_INK_FIXTURE) writeFileSync(FILE, text());
const fixture = JSON.parse(readFileSync(FILE, "utf8")) as typeof built;

describe("the ink over the palette", () => {
  it("is what the fixture says, for every palette colour", () => {
    expect(own.length + computed.length).toBe(487);
    expect(fixture).toEqual(built);
  });

  it("the fixture's inks follow from its own scores", () => {
    for (const r of [...fixture.palette, ...fixture.computed]) {
      expect(r.ink, r.fill).toBe(r.white >= r.heading ? WHITE : HEADING);
      expect(Math.max(r.white, r.heading), r.fill).toBeGreaterThan(fixture.readsAt);
    }
    for (const r of [...fixture.overCard, ...fixture.pairs]) {
      const best = Math.max(r.white, r.heading);
      const ink = best < fixture.readsAt && r.black > best ? BLACK : r.white >= r.heading ? WHITE : HEADING;
      expect(r.ink, r.fills.join()).toBe(ink);
      expect(r.warns, r.fills.join()).toBe(r.score < fixture.readsAt);
      expect(r.halo, r.fills.join()).toBe(r.warns && ink !== WHITE);
    }
  });

  it("no palette colour is near the point where its ink changes", () => {
    for (const [rows, floor] of [[built.palette, FLOOR.palette], [built.computed, FLOOR.computed]] as const) {
      expect(rows.filter((r) => r.margin < floor).map((r) => `${r.fill} ${r.margin}`)).toEqual([]);
    }
  });
});
