// @vitest-environment jsdom
//
// The colour scale's legend (src/engine/scale-legend.ts): one stepped bar, the live HTML legend and
// its SVG twin for the PNG export, drawn from one `ColorScale`. Each block backs a sentence of
// CONFIG-SPEC "Colour scale (`color_scale`)", legend part.
import { describe, it, expect } from "vitest";
import { buildColorScale, type ColorScale } from "../src/engine/color-scale";
import { scaleLegendHtml, scaleLegendSvg, scaleLegendLabels, markScaleLegend } from "../src/engine/scale-legend";
import { timelineTextWidth } from "../src/engine/timeline-text";
import { tokens } from "../src/theme/tokens";
import { COORD_LABEL_DARK } from "../src/engine/crosshair/coord-draw";
import type { ColorScaleSpec } from "../src/spec/types";

const SVG_NS = "http://www.w3.org/2000/svg";
const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const fmt = (v: number, d: number): string =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const plain = (v: number, d: number): string => v.toFixed(d);
const tier = (hue: string, t: number): string => (tokens.scales as Record<string, Record<string, string>>)[hue]![String(t)]!;

const scale = (cfg: ColorScaleSpec, values: number[]): ColorScale => buildColorScale(cfg, values);
type ScaleFormatterT = (v: number, d: number) => string;

const htmlLabels = (el: HTMLElement): string[] =>
  [...el.querySelectorAll<HTMLElement>("[data-scale-label]")].map((n) => n.textContent ?? "");
const svgLabels = (g: SVGGElement): string[] => [...g.querySelectorAll("text")].map((n) => n.textContent ?? "");

/** Each segment's [x, y, width, height, fill], live (from its inline style) and in the export. */
const px = (s: string): number => Number.parseFloat(s);
function htmlSegments(el: HTMLElement): number[][] {
  return [...el.querySelectorAll<HTMLElement>("[data-scale-swatch]")].map((s) =>
    [px(s.style.left), px(s.style.top), px(s.style.width), px(s.style.height)]);
}
function svgSegments(g: SVGGElement): number[][] {
  return [...g.querySelectorAll("rect[data-scale-swatch]")].map((r) =>
    ["x", "y", "width", "height"].map((a) => Number(r.getAttribute(a))));
}
const htmlFills = (el: HTMLElement): string[] =>
  [...el.querySelectorAll<HTMLElement>("[data-scale-swatch]")].map((s) => s.style.background);
const svgFills = (g: SVGGElement): string[] => [...g.querySelectorAll("rect[data-scale-swatch]")].map((r) => r.getAttribute("fill")!);
/** jsdom reports an inline background as rgb(); compare in that form. */
const rgb = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** The export's bar labels as [left, right] spans, from x, anchor and the measured width. */
function spans(g: SVGGElement, skip: string[] = []): Array<[number, number]> {
  return [...g.querySelectorAll("text")].filter((t) => !skip.includes(t.textContent ?? "")).map((t): [number, number] => {
    const x = Number(t.getAttribute("x"));
    const w = timelineTextWidth(t.textContent ?? "", 13, 500);
    const a = t.getAttribute("text-anchor");
    const left = a === "end" ? x - w : a === "middle" ? x - w / 2 : x;
    return [left, left + w];
  }).sort((p, q) => p[0] - q[0]);
}
const textW13 = (s: string): number => timelineTextWidth(s, 13, 500);
const apart = (s: Array<[number, number]>, gap = 8): boolean =>
  s.every(([, r], i) => i === s.length - 1 || r + gap <= s[i + 1]![0] + 1e-9);

describe("one stepped bar", () => {
  it("draws one contiguous, equal-width segment per class, in the class fills, lowest first", () => {
    for (const [cfg, values] of [
      [{}, range(1, 51)], [{ classes: 3 }, range(1, 51)], [{ classes: 7 }, range(1, 51)],
      [{ type: "diverging" }, range(-10, 10)], [{ breaks: [0, 10, 20] }, [5]],
    ] as Array<[ColorScaleSpec, number[]]>) {
      const s = scale(cfg, values);
      const html = scaleLegendHtml(s, fmt, {});
      const svg = scaleLegendSvg(s, fmt, {});
      const segs = svgSegments(svg);
      expect(segs).toHaveLength(s.steps.length);
      const [x0, y0, w, h] = segs[0]!;
      expect(w).toBeGreaterThan(0);
      segs.forEach(([x, y, wi, hi], i) => expect([x, y, wi, hi]).toEqual([x0! + i * w!, y0, w, h]));
      // The live twin has the same geometry.
      expect(htmlSegments(html)).toEqual(segs);
      expect(svgFills(svg)).toEqual(s.steps.map((st) => st.fill));
      expect(htmlFills(html)).toEqual(s.steps.map((st) => rgb(st.fill)));
    }
  });

  it("computed breaks: labels at every boundary, the ends included (the values' lowest and highest)", () => {
    const s = scale({}, range(1, 51));
    const want = [fmt(1, 0), ...s.breaks.map((b) => fmt(b, 0)), fmt(51, 0)];
    expect(scaleLegendLabels(s, fmt)).toEqual(want);
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).toEqual(want);
    expect(svgLabels(scaleLegendSvg(s, fmt, {}))).toEqual(want);
  });

  it("each break's label is centred on its boundary; the end labels sit flush with the bar's ends", () => {
    const s = scale({}, range(1, 51));
    const g = scaleLegendSvg(s, fmt, {});
    const segs = svgSegments(g);
    const texts = [...g.querySelectorAll("text")];
    const barEnd = segs[segs.length - 1]![0]! + segs[0]![2]!;
    expect([texts[0]!.getAttribute("x"), texts[0]!.getAttribute("text-anchor")]).toEqual([String(segs[0]![0]), "start"]);
    const last = texts[texts.length - 1]!;
    expect([Number(last.getAttribute("x")), last.getAttribute("text-anchor")]).toEqual([barEnd, "end"]);
    texts.slice(1, -1).forEach((t, i) => {
      expect(t.getAttribute("text-anchor")).toBe("middle");
      expect(Number(t.getAttribute("x"))).toBe(segs[i + 1]![0]);
    });
  });

  it("an explicit list labels its break values only: its outer classes are open", () => {
    const s = scale({ breaks: [0, 10, 20] }, [5, 6]);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$0", "$10", "$20"]);
    const g = scaleLegendSvg(s, fmt, {});
    expect(svgLabels(g)).toEqual(["$0", "$10", "$20"]);
    // Every break label is centred on its boundary.
    const segs = svgSegments(g);
    [...g.querySelectorAll("text")].forEach((t, i) => expect(Number(t.getAttribute("x"))).toBe(segs[i + 1]![0]));
  });

  it("labels through the formatter it is given (affixes and all)", () => {
    const s = scale({ breaks: [1000, 2000] }, [500, 600, 1500, 1600, 2500, 2600]);
    const money = (v: number): string => `$${v.toLocaleString("en-US")}K`;
    expect(scaleLegendLabels(s, money)).toEqual(["$1,000K", "$2,000K"]);
  });

  it("a diverging scale: its ends sit as far either side of the midpoint as the farthest value", () => {
    const s = scale({ type: "diverging", classes: 4, breaks: "equal" }, [-10, -8, -3, -2, 2, 4, 6]);
    expect(s.breaks).toEqual([-5, 0, 5]);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$-10", "$-5", "$0", "$5", "$10"]);
    const odd = scale({ type: "diverging" }, range(-10, 10));
    const fills = svgFills(scaleLegendSvg(odd, fmt, {}));
    expect(fills[2]).toBe(tier("grey", 50));
  });

  it("a one-value scale's one label is drawn at every width, reaching past a narrower one", () => {
    const one = scale({}, [5_212_200_000, 5_212_200_000]);
    for (const maxWidth of [60, 90, 200]) {
      const g = scaleLegendSvg(one, fmt, { maxWidth });
      expect(svgLabels(g)).toEqual(["$5,212,200,000"]);
      expect(Number(g.getAttribute("data-width"))).toBeGreaterThanOrEqual(Math.floor(textW13("$5,212,200,000")));
    }
    expect(Number(scaleLegendSvg(one, fmt, { maxWidth: 60 }).getAttribute("data-width"))).toBeGreaterThan(60);
  });

  it("a one-class scale whose ends coincide has one label, centred on its segment", () => {
    const s = scale({}, [7, 7, 7]);
    expect(s.steps).toHaveLength(1);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$7"]);
    const g = scaleLegendSvg(s, fmt, {});
    const [seg] = svgSegments(g);
    const t = g.querySelector("text")!;
    expect(t.getAttribute("text-anchor")).toBe("middle");
    expect(Number(t.getAttribute("x"))).toBe(seg![0]! + seg![2]! / 2);
    expect(svgFills(g)).toEqual([tier("blue", 400)]);
    expect(scaleLegendLabels(scale({ type: "diverging", midpoint: 3 }, [3, 3]), fmt)).toEqual(["$3"]);
    // A single class holding a spread of values: its two ends.
    expect(scaleLegendLabels(scale({}, [...Array<number>(100).fill(0), ...range(1, 6)]), fmt)).toEqual(["$0", "$6"]);
  });

  it("a break that reads as an end is labelled at the end only (a top class holding one value)", () => {
    const s = scale({}, [1, 2, 3]);
    expect(s.breaks).toEqual([2, 3]);
    const g = scaleLegendSvg(s, plain, {});
    expect(svgLabels(g)).toEqual(["1", "2", "3"]);
    const segs = svgSegments(g);
    const three = [...g.querySelectorAll("text")][2]!;
    expect(Number(three.getAttribute("x"))).toBe(segs[2]![0]! + segs[2]![2]!);
  });
});

describe("labels never collide", () => {
  const wide = (v: number, d: number): string => `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })} thousand`;
  const seven = scale({ classes: 7 }, range(1, 51).map((v) => v * 37_911));

  it("a segment is wide enough for its labels, 40 to 120px; the bar is never wider than maxWidth allows", () => {
    const roomy = svgSegments(scaleLegendSvg(seven, fmt, {}));
    const w = roomy[0]![2]!;
    expect(w).toBeGreaterThanOrEqual(40);
    expect(w).toBeLessThanOrEqual(120);
    // Short labels: every boundary labelled.
    const short = scale({ classes: 7 }, range(1, 51));
    expect(svgLabels(scaleLegendSvg(short, plain, {}))).toHaveLength(8);
    for (const maxWidth of [600, 400, 300, 200]) {
      const g = scaleLegendSvg(seven, fmt, { maxWidth, noData: "No data" });
      const segs = svgSegments(g);
      const nd = g.querySelector("[data-scale-nodata]")!;
      const ndX = Number(/translate\(([\d.]+),/.exec(nd.getAttribute("transform")!)![1]);
      expect(ndX + 12).toBeLessThanOrEqual(maxWidth);
      expect(segs[0]![2]).toBeGreaterThanOrEqual(12);
    }
  });

  it.each([720, 480, 320, 240, 160, 100])("at maxWidth %i, no two labels come within 8px and both ends are always labelled", (maxWidth) => {
    for (const f of [fmt, wide]) {
      const g = scaleLegendSvg(seven, f, { maxWidth });
      expect(apart(spans(g))).toBe(true);
      const labels = svgLabels(g);
      expect(labels[0]).toBe(f(seven.steps[0]!.from, 0));
      expect(labels[labels.length - 1]).toBe(f(seven.steps[6]!.to, 0));
      // One row: every label on the one baseline, and the legend one row tall.
      expect(new Set([...g.querySelectorAll("text")].map((n) => n.getAttribute("y")))).toEqual(new Set(["28"]));
      expect(g.getAttribute("data-height")).toBe("32");
      // Live and export list the same labels at the same width.
      expect(htmlLabels(scaleLegendHtml(seven, f, { maxWidth }))).toEqual(labels);
      expect(scaleLegendLabels(seven, f, { maxWidth })).toEqual(labels);
    }
  });

  it("a narrower legend labels fewer boundaries", () => {
    expect(scaleLegendLabels(seven, wide, { maxWidth: 240 }).length).toBeLessThan(scaleLegendLabels(seven, wide).length);
  });

  it("a diverging scale keeps its midpoint label when it has to drop others", () => {
    const d = scale({ type: "diverging", classes: 6, breaks: "equal" }, [-123_456, 123_456]);
    expect(d.breaks).toContain(0);
    const labels = scaleLegendLabels(d, fmt, { maxWidth: 300 });
    expect(labels.length).toBeLessThan(7);
    expect(labels).toContain(fmt(0, 0));
    expect(apart(spans(scaleLegendSvg(d, fmt, { maxWidth: 300 })))).toBe(true);
  });

  it("end labels too wide for the bar run on past its end rather than over each other", () => {
    const s = scale({}, [7, 7, 8, 8]);
    const wordy = (v: number): string => `${v} thousand dollars per return`;
    const g = scaleLegendSvg(s, wordy, {});
    expect(svgLabels(g)).toEqual(["7 thousand dollars per return", "8 thousand dollars per return"]);
    const sp = spans(g);
    expect(apart(sp)).toBe(true);
    expect(Number(g.getAttribute("data-width"))).toBeGreaterThanOrEqual(Math.floor(sp[1]![1]));
  });

  it.each([
    ["explicit breaks", scale({ breaks: [1e6, 2e6, 3e6, 4e6, 5e6, 6e6] }, [500_000, 6_500_000])],
    ["quantile", seven],
  ])("%s: the whole legend, labels' overhang included, is never wider than maxWidth (unless the ends alone are)", (_name, sc) => {
    for (const maxWidth of [720, 400, 280, 240, 200]) {
      for (const f of [fmt, wide]) {
        const opts = { maxWidth, noData: "No data" };
        const g = scaleLegendSvg(sc, f, opts);
        const sp = spans(g);
        expect(sp[0]![0]).toBeGreaterThanOrEqual(0);
        // The two end labels side by side are the one thing that may reach past maxWidth.
        const ends = sc.explicitBreaks ? 0 : textW13(f(sc.steps[0]!.from, 0)) + 8 + textW13(f(sc.steps[sc.steps.length - 1]!.to, 0));
        const dataW = Number(g.getAttribute("data-width"));
        if (!sc.explicitBreaks && ends <= maxWidth) {
          expect(dataW, `${maxWidth}`).toBeLessThanOrEqual(maxWidth);
          expect(sp[sp.length - 1]![1]).toBeLessThanOrEqual(maxWidth);
        } else if (!sc.explicitBreaks) {
          expect(svgLabels(g).filter((l) => l !== "No data"), `${maxWidth}`).toHaveLength(2);
          expect(dataW).toBe(Math.ceil(Math.max(ends, sp[sp.length - 1]![1])));
        } else if (dataW > maxWidth) {
          // A list's first and last break, the only labels that may reach past maxWidth, alone.
          expect(svgLabels(g).filter((l) => l !== "No data"), `${maxWidth}`).toEqual([f(1e6, 0), f(6e6, 0)]);
        }
        expect(apart(spans(g, ["No data"]))).toBe(true);
        const block = scaleLegendHtml(sc, f, opts).querySelector<HTMLElement>(".tbl-scale-legend-bar")!;
        expect(px(block.style.width)).toBeGreaterThanOrEqual(Number(g.getAttribute("data-width")));
        expect(htmlLabels(scaleLegendHtml(sc, f, opts))).toEqual(svgLabels(g));
      }
    }
  });

  it("explicit breaks at 280px keep their labels where they fit by narrowing the bar", () => {
    const sc = scale({ breaks: [1e6, 2e6, 3e6, 4e6, 5e6, 6e6] }, [500_000, 6_500_000]);
    const labels = svgLabels(scaleLegendSvg(sc, fmt, { maxWidth: 280, noData: "No data" }));
    expect(labels.filter((l) => l !== "No data").length).toBeGreaterThan(0);
  });

  it("no label starts left of the legend's edge", () => {
    const s = scale({ breaks: [1_000_000, 2_000_000] }, [1, 3_000_000]);
    const sp = spans(scaleLegendSvg(s, wide, {}));
    expect(sp[0]![0]).toBeGreaterThanOrEqual(0);
  });
});

describe("interior labels drop as few as possible", () => {
  // Labels of mixed width: every value whose rounding ends in 4 to 6 carries a long suffix.
  const mixed = (v: number, d: number): string => `${fmt(v, d)}${Math.round(Math.abs(v)) % 10 >= 4 && Math.round(Math.abs(v)) % 10 <= 6 ? " thousand" : ""}`;
  const cases: Array<[string, ColorScale, ScaleFormatterT]> = [];
  for (const k of [5, 6, 7]) {
    for (const mult of [37_911, 6_830_000_000, 977, 13]) cases.push([`${k} classes x${mult}`, scale({ classes: k }, range(1, 51).map((v) => v * mult + (v % 3))), mixed]);
    cases.push([`${k} equal`, scale({ classes: k, breaks: "equal" }, [0, 1_234_567, 2_345, 87_654]), mixed]);
    cases.push([`${k} listed`, scale({ breaks: range(1, k - 1).map((i) => i * 1_234_567 + (i % 2) * 5_000) }, [0, k * 1_234_567]), mixed]);
  }
  cases.push(["diverging", scale({ type: "diverging", classes: 6, breaks: "equal" }, [-123_456, 123_456]), fmt]);
  cases.push(["diverging mixed", scale({ type: "diverging", classes: 7 }, range(-60, 60).map((v) => v * 1_111)), mixed]);

  /** The most interior labels any choice could show beside the ones placed first (both ends, and a
   *  diverging midpoint when shown), at the bar the legend drew. */
  function best(g: SVGGElement, sc: ColorScale, f: ScaleFormatterT, maxWidth: number): { shown: number; most: number } {
    const segs = svgSegments(g);
    const shown = svgLabels(g);
    // The ends: the first and last label shown (the bar's ends, or a list's first and last break).
    const lo = shown[0]!;
    const hi = shown[shown.length - 1]!;
    // The legend's precision: read it back from the first label's text.
    const d = [0, 1, 2, 3].find((dd) => [sc.steps[0]!.from, ...sc.breaks].some((v) => f(v, dd) === shown[0])) ?? 0;
    const mid = sc.midpoint != null && sc.breaks.includes(sc.midpoint) ? f(sc.midpoint, d) : null;
    const fixedTexts = new Set([shown[0]!, shown[shown.length - 1]!, ...(mid && shown.includes(mid) ? [mid] : [])]);
    const all = [...g.querySelectorAll("text")].map((t): [string, number, number] => {
      const s = t.textContent ?? "";
      const x = Number(t.getAttribute("x"));
      const w = textW13(s);
      const a = t.getAttribute("text-anchor");
      const l = a === "end" ? x - w : a === "middle" ? x - w / 2 : x;
      return [s, l, l + w];
    });
    const fixedSpans = all.filter(([s]) => fixedTexts.has(s)).map(([, l, r]): [number, number] => [l, r]);
    const cands = sc.breaks.map((b, i) => ({ text: f(b, d), x: segs[i + 1]![0]! }))
      .filter((c) => c.text !== lo && c.text !== hi && !fixedTexts.has(c.text))
      .map((c): [number, number] => [c.x - textW13(c.text) / 2, c.x + textW13(c.text) / 2])
      .filter(([l, r]) => l >= 0 && r <= maxWidth);
    const clear = (a: [number, number], b: [number, number]): boolean => a[1] + 8 <= b[0] + 1e-9 || b[1] + 8 <= a[0] + 1e-9;
    let most = 0;
    for (let m = 0; m < 1 << cands.length; m++) {
      const pick = cands.filter((_, i) => m & (1 << i));
      if (pick.length <= most) continue;
      if (pick.every((a, i) => fixedSpans.every((q) => clear(a, q)) && pick.every((b, j) => j === i || clear(a, b)))) most = pick.length;
    }
    return { shown: shown.filter((s) => !fixedTexts.has(s)).length, most };
  }

  it.each(cases)("%s: at every width, the interior labels shown are the most that fit", (_name, sc, f) => {
    for (const maxWidth of [900, 720, 600, 520, 460, 400, 340, 300, 260]) {
      const g = scaleLegendSvg(sc, f, { maxWidth });
      const { shown, most } = best(g, sc, f, maxWidth);
      expect(shown, `${maxWidth}`).toBe(most);
    }
  });

  it("a wide label that would crowd out two narrow neighbours is the one dropped", () => {
    // Boundaries: 0 (low end), 10, 20, 30, 40, 50 (high end), 80px apart at 400px. 10 is too wide
    // to clear the low end. 20 is wordy enough to reach both 30 and 40, which are short and fit side
    // by side. Left to right would keep 20 and drop both 30 and 40.
    const sc = scale({ classes: 5, breaks: "equal" }, [0, 50]);
    expect(sc.breaks).toEqual([10, 20, 30, 40]);
    const text: Record<number, string> = {
      0: "0", 10: "ten thousand dollars a year", 20: "twenty thousand dollars a year or thereabouts",
      30: "30,000", 40: "40,000", 50: "50,000",
    };
    const words = (v: number): string => text[v] ?? String(v);
    const g = scaleLegendSvg(sc, words, { maxWidth: 400 });
    expect(svgSegments(g)[0]![2]).toBe(80);
    expect(svgLabels(g)).toEqual(["0", "30,000", "40,000", "50,000"]);
    expect(apart(spans(g))).toBe(true);
    expect(htmlLabels(scaleLegendHtml(sc, words, { maxWidth: 400 }))).toEqual(svgLabels(g));
  });
});

describe("an explicit list's first and last breaks are its ends", () => {
  const listed = scale({ breaks: [1e9, 2.5e9, 3e9, 4e9, 5e9, 6e9] }, [5e8, 6.5e9]);

  it.each([720, 400, 300, 250, 200, 120])("at maxWidth %i, the first and last break are always labelled, at their breaks unless they would crowd", (maxWidth) => {
    const g = scaleLegendSvg(listed, fmt, { maxWidth });
    const labels = svgLabels(g);
    expect(labels[0]).toBe(fmt(1e9, 0));
    expect(labels[labels.length - 1]).toBe(fmt(6e9, 0));
    expect(apart(spans(g))).toBe(true);
    const segs = svgSegments(g);
    const texts = [...g.querySelectorAll("text")];
    expect(Number(texts[0]!.getAttribute("x"))).toBe(segs[1]![0]);
    expect(texts[0]!.getAttribute("text-anchor")).toBe("middle");
    // The last at its break, or run on just right of the first where it would crowd it.
    const last = texts[texts.length - 1]!;
    const firstR = spans(g)[0]![1];
    if (last.getAttribute("text-anchor") === "middle") expect(Number(last.getAttribute("x"))).toBe(segs[6]![0]);
    else expect([last.getAttribute("text-anchor"), Number(last.getAttribute("x"))]).toEqual(["start", firstR + 8]);
    if (maxWidth === 120) expect(last.getAttribute("text-anchor")).toBe("start");
    expect(htmlLabels(scaleLegendHtml(listed, fmt, { maxWidth }))).toEqual(labels);
  });

  it("the highest break rests where left to right would have crowded it out", () => {
    // Left to right, 5e9 took the room the highest break needs at 400px.
    expect(scaleLegendLabels(listed, fmt, { maxWidth: 400 })).toContain(fmt(6e9, 0));
    // A wide first break no longer decides the rest: it is placed, then the most others that fit.
    const sc = scale({ breaks: [10, 20, 30, 40] }, [5, 45]);
    const text: Record<number, string> = { 10: "ten thousand dollars a year for every single return filed in the state that year", 20: "20,000", 30: "30,000", 40: "40,000" };
    const words = (v: number): string => text[v] ?? String(v);
    const g = scaleLegendSvg(sc, words, {});
    expect(svgLabels(g)).toEqual([text[10], "40,000"]);
    expect(apart(spans(g))).toBe(true);
  });
});

describe("hover reveals a segment's bounds", () => {
  const pills = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>("[data-scale-reveal]")];
  const shownPills = (el: HTMLElement): HTMLElement[] => pills(el).filter((p) => p.style.display !== "none");
  const shownTexts = (el: HTMLElement): string[] => shownPills(el).map((p) => p.textContent ?? "");
  const restingShown = (el: HTMLElement): string[] =>
    [...el.querySelectorAll<HTMLElement>("[data-scale-label]")].filter((n) => n.style.visibility !== "hidden").map((n) => n.textContent ?? "");
  /** A resting label's live extent as the model measures it (13px, weight 500: no narrower than the
   *  12px it draws at), from its inline left/right and anchor. */
  function labelSpan(el: HTMLElement, width: number): [number, number] {
    const w = textW13(el.textContent ?? "");
    if (el.style.right) return [width - px(el.style.right) - w, width - px(el.style.right)];
    const x = px(el.style.left);
    return el.style.transform ? [x - w / 2, x + w / 2] : [x, x + w];
  }
  const pillSpan = (p: HTMLElement): [number, number] => [px(p.style.left), px(p.style.left) + px(p.style.width)];
  const bounds = (sc: ColorScale, f: ScaleFormatterT, d = 0): string[] => [f(sc.steps[0]!.from, d), ...sc.breaks.map((b) => f(b, d)), f(sc.steps[sc.steps.length - 1]!.to, d)];
  const big = scale({ classes: 6 }, range(1, 51).map((v) => v * 6_830_000_000 + v * 7_919));

  it("at rest no bound is revealed, and the reveal is not a label (screen readers and label lists skip it)", () => {
    const el = scaleLegendHtml(big, fmt, { maxWidth: 400 });
    expect(pills(el).length).toBeGreaterThan(0);
    expect(shownPills(el)).toEqual([]);
    for (const p of pills(el)) {
      expect(p.getAttribute("aria-hidden")).toBe("true");
      expect(p.hasAttribute("data-scale-label")).toBe(false);
      expect(p.style.pointerEvents).toBe("none");
    }
  });

  it("marking class k shows its lower and upper bound, even where the resting legend dropped one", () => {
    for (const maxWidth of [900, 400, 300]) {
      const el = scaleLegendHtml(big, fmt, { maxWidth });
      const b = bounds(big, fmt);
      if (maxWidth === 300) expect(htmlLabels(el).length).toBeLessThan(b.length);
      for (let k = 0; k < big.steps.length; k++) {
        markScaleLegend(el, k);
        expect(shownTexts(el), `${maxWidth} ${k}`).toEqual([b[k], b[k + 1]]);
        // Every pill on one class, the hovered one.
        expect(shownPills(el).every((p) => p.dataset.scaleReveal === String(k))).toBe(true);
      }
      markScaleLegend(el, null);
      expect(shownPills(el)).toEqual([]);
    }
  });

  it("the two bounds never overlap each other and stay inside the legend, both edges, at every width", () => {
    for (const maxWidth of [900, 400, 300, 240, 200, 150, 100]) {
      const el = scaleLegendHtml(big, fmt, { maxWidth, noData: "No data" });
      const width = px(el.querySelector<HTMLElement>(".tbl-scale-legend-bar")!.style.width);
      const drawn = Number(scaleLegendSvg(big, fmt, { maxWidth, noData: "No data" }).getAttribute("data-width"));
      let widest = 0;
      for (let k = 0; k < big.steps.length; k++) {
        markScaleLegend(el, k);
        const [a, b] = shownPills(el).map(pillSpan);
        expect(a![1], `${maxWidth} ${k}`).toBeLessThanOrEqual(b![0]);
        expect(a![0]).toBeGreaterThanOrEqual(0);
        expect(b![1], `${maxWidth} ${k}`).toBeLessThanOrEqual(width + 1e-9);
        widest = Math.max(widest, b![1] - a![0]);
      }
      // The live block is the drawn legend's width, or as wide as the widest pair where that is wider.
      expect(width, `${maxWidth}`).toBe(Math.max(drawn, Math.ceil(widest)));
      if (maxWidth === 150) expect(width).toBeGreaterThan(drawn);
    }
  });

  it("a resting label a revealed bound would overlap hides while the mark lasts; the rest stay; leaving restores", () => {
    for (const maxWidth of [900, 400, 300]) {
      const el = scaleLegendHtml(big, fmt, { maxWidth, noData: "No data" });
      const width = px(el.querySelector<HTMLElement>(".tbl-scale-legend-bar")!.style.width);
      const resting = htmlLabels(el);
      let hidSome = false;
      for (let k = 0; k < big.steps.length; k++) {
        markScaleLegend(el, k);
        const shown = shownPills(el).map(pillSpan);
        for (const n of el.querySelectorAll<HTMLElement>("[data-scale-label]")) {
          if (n.textContent === "No data") { expect(n.style.visibility).toBe(""); continue; }
          const [l, r] = labelSpan(n, width);
          const covered = shown.some(([pl, pr]) => Math.min(pr + 1, r) - Math.max(pl - 1, l) > 0);
          expect(n.style.visibility === "hidden", `${maxWidth} ${k} ${n.textContent}`).toBe(covered);
          if (covered) hidSome = true;
        }
      }
      expect(hidSome).toBe(true);
      markScaleLegend(el, null);
      expect(restingShown(el)).toEqual(resting);
    }
  });

  it("the no-data swatch has no bounds; an explicit list's open outer classes have one bound each", () => {
    const el = scaleLegendHtml(big, fmt, { noData: "No data" });
    markScaleLegend(el, 2);
    markScaleLegend(el, "nodata");
    expect(shownPills(el)).toEqual([]);
    expect(restingShown(el)).toEqual(htmlLabels(el));
    const listed = scale({ breaks: [10, 20, 30] }, [1, 15, 25, 35]);
    const ll = scaleLegendHtml(listed, plain, {});
    const want = [["10"], ["10", "20"], ["20", "30"], ["30"]];
    want.forEach((w, k) => { markScaleLegend(ll, k); expect(shownTexts(ll)).toEqual(w); });
  });

  it("a bound that reads as an end is shown once; a one-value scale reveals its one value", () => {
    const s = scale({}, [1, 2, 3]);
    expect(s.breaks).toEqual([2, 3]);
    const el = scaleLegendHtml(s, plain, {});
    markScaleLegend(el, 2);
    expect(shownTexts(el)).toEqual(["3"]);
    const one = scaleLegendHtml(scale({}, [7, 7, 7]), fmt, {});
    markScaleLegend(one, 0);
    expect(shownTexts(one)).toEqual(["$7"]);
  });

  it("is bold dark text on the resting labels' row, with no pill behind it", () => {
    const el = scaleLegendHtml(big, fmt, {});
    markScaleLegend(el, 1);
    const p = shownPills(el)[0]!;
    expect(p.style.fontWeight).toBe("700");
    expect(p.style.color).toBe(rgb(COORD_LABEL_DARK));
    expect(p.style.background).toBe("");
    expect(p.style.border).toBe("");
    expect(p.style.borderRadius).toBe("");
    const resting = el.querySelector<HTMLElement>("[data-scale-label]")!;
    expect(p.style.top).toBe(resting.style.top);
  });

  it("is screen-only: the SVG twin draws no reveal", () => {
    const g = scaleLegendSvg(big, fmt, { maxWidth: 300 });
    expect(g.querySelector("[data-scale-reveal]")).toBeNull();
    expect(svgLabels(g)).toEqual(scaleLegendLabels(big, fmt, { maxWidth: 300 }));
  });
});

describe("no-data swatch", () => {
  const s = scale({}, range(1, 51));

  it("is drawn only when asked for", () => {
    expect(scaleLegendHtml(s, fmt, {}).querySelector("[data-scale-nodata]")).toBeNull();
    expect(scaleLegendSvg(s, fmt, {}).querySelector("[data-scale-nodata]")).toBeNull();
    expect(scaleLegendHtml(s, fmt, { noData: "" }).querySelector("[data-scale-nodata]")).toBeNull();
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).not.toContain("No data");
  });

  it("sits on the bar's row, as tall as the bar and top-aligned with it, after a gap, its label beside it", () => {
    const g = scaleLegendSvg(s, fmt, { noData: "No data" });
    const segs = svgSegments(g);
    const [, barY, segW, barH] = segs[0]!;
    const barEnd = segs[segs.length - 1]![0]! + segW!;
    const nd = g.querySelector("[data-scale-nodata]")!;
    const [ndX, ndY] = /translate\(([\d.]+),([\d.]+)\)/.exec(nd.getAttribute("transform")!)!.slice(1).map(Number);
    const rect = nd.querySelector("rect")!;
    // The dashed outline is inset half its stroke: the swatch's box is the rect plus 0.5px each side.
    expect(ndY! + Number(rect.getAttribute("y")) - 0.5).toBe(barY);
    expect(Number(rect.getAttribute("height")) + 1).toBe(barH);
    expect(Number(rect.getAttribute("width")) + 1).toBe(barH);
    expect(ndX).toBeGreaterThan(barEnd);
    const label = [...g.querySelectorAll("text")].find((t) => t.textContent === "No data")!;
    expect(Number(label.getAttribute("x"))).toBeGreaterThan(ndX! + barH!);
    const baseline = Number(label.getAttribute("y"));
    expect(baseline).toBeGreaterThan(barY!);
    expect(baseline).toBeLessThanOrEqual(barY! + barH!);

    // Live: the same box.
    const html = scaleLegendHtml(s, fmt, { noData: "No data" });
    const sw = html.querySelector<HTMLElement>("[data-scale-nodata]")!;
    expect([px(sw.style.left), px(sw.style.top), px(sw.style.width), px(sw.style.height)]).toEqual([ndX, barY, barH, barH]);
  });

  it("is in the scale's no-data style, and its label comes last", () => {
    for (const root of [scaleLegendHtml(s, fmt, { noData: "No data" }), scaleLegendSvg(s, fmt, { noData: "No data" })]) {
      const rect = root.querySelector("[data-scale-nodata] rect")!;
      expect(rect.getAttribute("fill")).toBe(s.noData.fill);
      expect(rect.getAttribute("stroke")).toBe(s.noData.stroke);
      expect(rect.getAttribute("stroke-dasharray")).toBeTruthy();
    }
    const html = htmlLabels(scaleLegendHtml(s, fmt, { noData: "No data" }));
    expect(html[html.length - 1]).toBe("No data");
    expect(svgLabels(scaleLegendSvg(s, fmt, { noData: "No data" }))).toEqual(html);
  });
});

describe("live segments are focusable and named", () => {
  it("each segment is a focusable img named by its range and count", () => {
    const s = scale({ breaks: [10, 50] }, [1, 2, 2, 3, 40, 41, 99]);
    const segs = [...scaleLegendHtml(s, plain, {}).querySelectorAll<HTMLElement>("[data-scale-swatch]")];
    expect(segs.map((e) => e.getAttribute("aria-label"))).toEqual(["Under 10: 4 states", "10 to 50: 2 states", "50 and over: 1 state"]);
    for (const e of segs) {
      expect(e.tabIndex).toBe(0);
      expect(e.getAttribute("role")).toBe("img");
    }
    expect(segs.map((e) => e.dataset.class)).toEqual(["0", "1", "2"]);
  });

  it("computed breaks name a class from its lower bound to its upper", () => {
    const s = scale({ breaks: "equal", classes: 3 }, [0, 10, 25, 30, 50, 60]);
    const names = [...scaleLegendHtml(s, plain, { noData: "No data", noDataCount: 2 }).querySelectorAll("[role=img]")]
      .map((e) => e.getAttribute("aria-label"));
    expect(names).toEqual(["0 to 20: 2 states", "20 to 40: 2 states", "40 to 60: 2 states", "No data: 2 states"]);
    // A class holding one value is named by it.
    const one = scale({ breaks: "equal", classes: 3 }, [0, 10, 60]);
    expect(scaleLegendHtml(one, plain, {}).querySelector("[data-class='2']")!.getAttribute("aria-label")).toBe("60: 1 state");
    // With a list of breaks a one-value class keeps its range (CONFIG-SPEC scopes the rule above to
    // quantile and equal breaks).
    const listed = scale({ breaks: [0, 10, 20] }, [5]);
    expect(listed.steps[1]).toMatchObject({ min: 5, max: 5 });
    expect(scaleLegendHtml(listed, plain, {}).querySelector("[data-class='1']")!.getAttribute("aria-label")).toBe("0 to 10: 1 state");
  });

  it("markScaleLegend rings one item and clears the rest", () => {
    const s = scale({}, range(1, 51));
    const el = scaleLegendHtml(s, fmt, { noData: "No data" });
    const marked = (): string[] => [...el.querySelectorAll<HTMLElement>(".is-marked")].map((e) => e.dataset.class ?? "nodata");
    markScaleLegend(el, 2);
    expect(marked()).toEqual(["2"]);
    expect(el.querySelector<HTMLElement>("[data-class='2']")!.style.boxShadow).toContain("2px");
    markScaleLegend(el, "nodata");
    expect(marked()).toEqual(["nodata"]);
    markScaleLegend(el, null);
    expect(marked()).toEqual([]);
    expect(el.querySelector<HTMLElement>("[data-class='2']")!.style.boxShadow).toBe("");
  });
});

describe("HTML and SVG twins", () => {
  const cases: Array<[string, ColorScale]> = [
    ["quantile", scale({}, range(1, 51))],
    ["few values", scale({}, [1, 2, 3])],
    ["explicit", scale({ breaks: [0, 10, 20] }, [5])],
    ["diverging odd", scale({ type: "diverging" }, range(-10, 10))],
    ["diverging even", scale({ type: "diverging", classes: 6 }, range(-10, 10))],
    ["single neutral", scale({ type: "diverging" }, [0])],
  ];

  it.each(cases)("%s: both list the same labels and the same segments", (_name, sc) => {
    for (const opts of [{}, { noData: "No data" }, { maxWidth: 200 }]) {
      const html = scaleLegendHtml(sc, fmt, opts);
      const svg = scaleLegendSvg(sc, fmt, opts);
      expect(htmlLabels(html).length).toBeGreaterThan(0);
      expect(svgLabels(svg)).toEqual(htmlLabels(html));
      expect(htmlLabels(html)).toEqual([...scaleLegendLabels(sc, fmt, opts), ...("noData" in opts ? ["No data"] : [])]);
      expect(htmlSegments(html)).toEqual(svgSegments(svg));
      expect(svgSegments(svg)).toHaveLength(sc.steps.length);
    }
  });

  it.each(cases)("%s: the SVG twin is SVG all the way down (HTML in an SVG does not rasterise)", (_name, sc) => {
    const g = scaleLegendSvg(sc, fmt, { noData: "No data" });
    expect(g.namespaceURI).toBe(SVG_NS);
    expect(g.tagName).toBe("g");
    for (const el of g.querySelectorAll("*")) expect(el.namespaceURI).toBe(SVG_NS);
  });

  it("the SVG twin sets its text in the export legend's type: 13px, weight 500, body ink", () => {
    const t = scaleLegendSvg(scale({}, range(1, 51)), fmt, {}).querySelector("text")!;
    expect(t.getAttribute("font-size")).toBe("13");
    expect(t.getAttribute("font-weight")).toBe("500");
    expect(t.getAttribute("fill")).toBe(tokens.structural.text_body);
  });

  it("labels are text, never markup", () => {
    const evil = (): string => "<b>x</b>";
    const sc = scale({ breaks: [1, 2] }, [0, 0.5]);
    const html = scaleLegendHtml(sc, evil, { noData: "<i>none</i>" });
    expect(html.querySelector("b, i")).toBeNull();
    expect(htmlLabels(html)[0]).toBe("<b>x</b>");
  });

  it("the SVG twin reports its size: one row 32px tall, as wide as its bar, swatch and labels", () => {
    const sc = scale({}, range(1, 51));
    const g = scaleLegendSvg(sc, fmt, { noData: "No data" });
    expect(g.getAttribute("data-height")).toBe("32");
    const label = [...g.querySelectorAll("text")].find((t) => t.textContent === "No data")!;
    expect(Number(g.getAttribute("data-width"))).toBeGreaterThanOrEqual(
      Math.floor(Number(label.getAttribute("x")) + timelineTextWidth("No data", 13, 500)));
  });
});

describe("label precision", () => {
  it("adds decimals until neighbouring labels differ", () => {
    const s = scale({ breaks: [1.234, 1.236] }, [1, 1.1, 1.2345, 1.2355, 2, 3]);
    const want = ["1.23", "1.24"];
    expect(scaleLegendLabels(s, plain)).toEqual(want);
    expect(scaleLegendLabels(s, plain, { decimals: 1 })).toEqual(want);
    expect(htmlLabels(scaleLegendHtml(s, plain, {}))).toEqual(want);
    expect(svgLabels(scaleLegendSvg(s, plain, {}))).toEqual(want);
  });

  it("keeps the base precision when it already tells labels apart", () => {
    const s = scale({ breaks: [10, 20] }, [1, 2, 11, 12, 21, 22]);
    expect(scaleLegendLabels(s, plain, { decimals: 1 })).toEqual(["10.0", "20.0"]);
  });

  it("adds at most three decimals", () => {
    const s = scale({ breaks: [1.00001, 1.00002] }, [0, 0.5, 1.000011, 1.000012, 2, 3]);
    expect(scaleLegendLabels(s, plain)).toEqual(["1.000", "1.000"]);
    expect(scaleLegendLabels(s, plain, { decimals: 2 })).toEqual(["1.00001", "1.00002"]);
  });

  it("applies to the end labels too", () => {
    expect(scaleLegendLabels(scale({}, [0.1, 0.2, 0.3, 0.4]), plain)).toEqual(["0.1", "0.2", "0.3", "0.4"]);
  });
});
