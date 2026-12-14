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
import type { ColorScaleSpec } from "../src/spec/types";

const SVG_NS = "http://www.w3.org/2000/svg";
const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const fmt = (v: number, d: number): string =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const plain = (v: number, d: number): string => v.toFixed(d);
const tier = (hue: string, t: number): string => (tokens.scales as Record<string, Record<string, string>>)[hue]![String(t)]!;

const scale = (cfg: ColorScaleSpec, values: number[]): ColorScale => buildColorScale(cfg, values);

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

/** The export's bar labels as [left, right, baseline] spans, from x, anchor and the measured width,
 *  row by row and left to right on each. */
function spans(g: SVGGElement, skip: string[] = []): Array<[number, number, number]> {
  return [...g.querySelectorAll("text")].filter((t) => !skip.includes(t.textContent ?? "")).map((t): [number, number, number] => {
    const x = Number(t.getAttribute("x"));
    const w = timelineTextWidth(t.textContent ?? "", 13, 500);
    const a = t.getAttribute("text-anchor");
    const left = a === "end" ? x - w : a === "middle" ? x - w / 2 : x;
    return [left, left + w, Number(t.getAttribute("y"))];
  }).sort((p, q) => p[2] - q[2] || p[0] - q[0]);
}
const textW13 = (s: string): number => timelineTextWidth(s, 13, 500);
/** No two labels on one row (one baseline) come within `gap` of each other. */
const apart = (s: Array<[number, number, number?]>, gap = 8): boolean =>
  s.every(([, r, y], i) => i === s.length - 1 || s[i + 1]![2] !== y || r + gap <= s[i + 1]![0] + 1e-9);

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

  it.each([720, 480, 320, 240, 160])("at maxWidth %i, no two labels come within 8px; the ends stay while they fit", (maxWidth) => {
    for (const f of [fmt, wide]) {
      const g = scaleLegendSvg(seven, f, { maxWidth });
      expect(apart(spans(g))).toBe(true);
      const labels = svgLabels(g);
      expect(labels[0]).toBe(f(seven.steps[0]!.from, 0));
      const hi = f(seven.steps[6]!.to, 0);
      const endsFit = textW13(labels[0]!) + 8 + textW13(hi) <= maxWidth;
      if (endsFit) expect(labels[labels.length - 1]).toBe(hi);
      // On one row, high end left out only when the two ends do not fit side by side. (On two,
      // the high end is on the second row here, so the low end does not crowd it out.)
      else if (g.getAttribute("data-height") === "32") expect(labels).not.toContain(hi);
      else expect(labels[labels.length - 1]).toBe(hi);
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
    // At 300px two rows label all seven; at 200px even two rows leave some out.
    expect(scaleLegendLabels(d, fmt, { maxWidth: 300 })).toHaveLength(7);
    const labels = scaleLegendLabels(d, fmt, { maxWidth: 200 });
    expect(labels.length).toBeLessThan(7);
    expect(labels).toContain(fmt(0, 0));
    expect(apart(spans(scaleLegendSvg(d, fmt, { maxWidth: 200 })))).toBe(true);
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
  ])("%s: the whole legend, labels' overhang included, is never wider than maxWidth", (_name, sc) => {
    for (const maxWidth of [720, 400, 280, 240, 200]) {
      for (const f of [fmt, wide]) {
        const opts = { maxWidth, noData: "No data" };
        const g = scaleLegendSvg(sc, f, opts);
        expect(Number(g.getAttribute("data-width")), `${maxWidth}`).toBeLessThanOrEqual(maxWidth);
        const sp = spans(g);
        expect(sp[0]![0]).toBeGreaterThanOrEqual(0);
        expect(sp[sp.length - 1]![1]).toBeLessThanOrEqual(maxWidth);
        expect(apart(spans(g, ["No data"]))).toBe(true);
        const block = scaleLegendHtml(sc, f, opts).querySelector<HTMLElement>(".tbl-scale-legend-bar")!;
        expect(px(block.style.width)).toBeLessThanOrEqual(maxWidth);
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

describe("labels stagger onto two rows before any is left out", () => {
  // Boundary labels as wide as a Data Book's dollar totals ("$341,640,000,000"): on one row they
  // collide at every width, since a segment is at most 120px.
  const big = scale({ classes: 5 }, range(1, 51).map((v) => v * 6_830_000_000));
  const all = (): string[] => [fmt(big.steps[0]!.from, 0), ...big.breaks.map((b) => fmt(b, 0)), fmt(big.steps[4]!.to, 0)];
  /** Each export label's text, baseline and [left, right]. */
  const rows = (g: SVGGElement): Array<{ text: string; y: number; l: number; r: number }> =>
    [...g.querySelectorAll("text")].filter((t) => t.textContent !== "No data").map((t) => {
      const [l, r] = spans({ querySelectorAll: () => [t] } as unknown as SVGGElement)[0]!;
      return { text: t.textContent ?? "", y: Number(t.getAttribute("y")), l, r };
    });

  it.each([1000, 720, 560])("at maxWidth %i every boundary keeps its label, alternate ones on a second row", (maxWidth) => {
    const opts = { maxWidth, noData: "No data" };
    const g = scaleLegendSvg(big, fmt, opts);
    const r = rows(g);
    expect(r.map((q) => q.text)).toEqual(all());
    // First row at the one-row baseline (28), the second one 16px below it, alternating.
    expect(r.map((q) => q.y)).toEqual([28, 44, 28, 44, 28, 44]);
    // Labels on one row stay 8px apart; the whole legend stays inside maxWidth.
    for (const y of [28, 44]) {
      const row = r.filter((q) => q.y === y).map((q): [number, number] => [q.l, q.r]);
      expect(apart(row)).toBe(true);
    }
    expect(Math.min(...r.map((q) => q.l))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...r.map((q) => q.r))).toBeLessThanOrEqual(maxWidth);
    expect(Number(g.getAttribute("data-width"))).toBeLessThanOrEqual(maxWidth);
    // One line taller.
    expect(g.getAttribute("data-height")).toBe("48");
    // Each label still sits at its boundary: ends flush with the bar's ends, breaks centred.
    const segs = svgSegments(g);
    const texts = [...g.querySelectorAll("text")].filter((t) => t.textContent !== "No data");
    texts.forEach((t, i) => {
      const at = i === texts.length - 1 ? segs[i - 1]![0]! + segs[0]![2]! : segs[Math.min(i, segs.length - 1)]![0]!;
      expect(Number(t.getAttribute("x"))).toBe(at);
    });
    // The live twin: the same labels, the second row 16px lower, the block as tall as the export.
    const html = scaleLegendHtml(big, fmt, opts);
    const live = [...html.querySelectorAll<HTMLElement>("[data-scale-label]")].filter((n) => n.textContent !== "No data");
    expect(live.map((n) => n.textContent)).toEqual(all());
    expect(live.map((n) => px(n.style.top))).toEqual([18, 34, 18, 34, 18, 34]);
    expect(px(html.querySelector<HTMLElement>(".tbl-scale-legend-bar")!.style.height)).toBe(48);
    expect(htmlSegments(html)).toEqual(segs);
    expect(scaleLegendLabels(big, fmt, { maxWidth })).toEqual(all());
  });

  it("labels that fit on one row stay on one row, 32px tall", () => {
    for (const maxWidth of [undefined, 720, 400]) {
      const g = scaleLegendSvg(scale({ classes: 7 }, range(1, 51)), plain, maxWidth ? { maxWidth } : {});
      expect(new Set(rows(g).map((q) => q.y))).toEqual(new Set([28]));
      expect(g.getAttribute("data-height")).toBe("32");
    }
  });

  it("two rows only when they label more boundaries than one: a lone end too wide for the legend stays out on one row", () => {
    // One class from 0 to 6: on two rows its high end, flush with the bar's end, would reach left
    // of the legend (the bar is at most 120px), as on one row it reaches past maxWidth.
    const s = scale({}, [...Array<number>(100).fill(0), ...range(1, 6)]);
    expect(s.steps).toHaveLength(1);
    const wordy = (v: number): string => `${v} thousand dollars per return`;
    const g = scaleLegendSvg(s, wordy, { maxWidth: 200 });
    expect(svgLabels(g)).toEqual(["0 thousand dollars per return"]);
    expect(g.getAttribute("data-height")).toBe("32");
    // With room for the high end on a second row (not beside the low one), two rows show both.
    const roomy = scaleLegendSvg(s, wordy, { maxWidth: 250 });
    expect(svgLabels(roomy)).toEqual(["0 thousand dollars per return", "6 thousand dollars per return"]);
    expect(roomy.getAttribute("data-height")).toBe("48");
  });

  it("where two rows still collide, the drop rule applies on each row; the low end always shown", () => {
    for (const maxWidth of [400, 300]) {
      const g = scaleLegendSvg(big, fmt, { maxWidth });
      const r = rows(g);
      expect(r.length).toBeLessThan(6);
      // At 400px one row labels only the two ends; two rows label more.
      if (maxWidth === 400) expect(r.length).toBeGreaterThan(2);
      expect(r[0]!.text).toBe(all()[0]);
      for (const y of [28, 44]) expect(apart(r.filter((q) => q.y === y).map((q): [number, number] => [q.l, q.r]))).toBe(true);
      expect(Math.max(...r.map((q) => q.r))).toBeLessThanOrEqual(maxWidth);
      expect(htmlLabels(scaleLegendHtml(big, fmt, { maxWidth }))).toEqual(r.map((q) => q.text));
    }
  });

  it("rows go by labelled boundary, not by shown label: a label left out does not shift the rest", () => {
    // Computed breaks: seven classes, boundaries 0 (the low end) to 7 (the high end) carry labels;
    // the second, fourth, sixth and eighth go on row two whether or not the ones between are shown.
    const seven = scale({ classes: 7 }, range(1, 51).map((v) => v * 6_830_000_000));
    const bounds = [seven.steps[0]!.from, ...seven.breaks, seven.steps[6]!.to].map((v) => fmt(v, 0));
    expect(bounds).toHaveLength(8);
    let differs = 0;
    for (const maxWidth of [600, 500, 400, 250]) {
      const r = rows(scaleLegendSvg(seven, fmt, { maxWidth }));
      expect(r.length, `${maxWidth}`).toBeLessThan(8);
      r.forEach((q, i) => {
        expect(q.y, `${maxWidth} ${q.text}`).toBe(bounds.indexOf(q.text) % 2 ? 44 : 28);
        // Counting shown labels instead would put this one on the other row.
        if ((i % 2 ? 44 : 28) !== q.y) differs++;
      });
    }
    expect(differs).toBeGreaterThan(0);
    // An explicit list labels its breaks only: its first break is the first labelled boundary, on row one.
    const explicit = scale({ breaks: [1e11, 2e11, 3e11, 4e11] }, range(1, 51).map((v) => v * 1e10));
    const g = scaleLegendSvg(explicit, fmt, { maxWidth: 720 });
    expect(g.getAttribute("data-height")).toBe("48");
    expect(rows(g).map((q) => [q.text, q.y])).toEqual([
      ["$100,000,000,000", 28], ["$200,000,000,000", 44], ["$300,000,000,000", 28], ["$400,000,000,000", 44],
    ]);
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
    ["single neutral", scale({ type: "diverging" }, [])],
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
