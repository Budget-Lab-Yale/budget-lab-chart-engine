// @vitest-environment jsdom
//
// The colour scale's legend (src/engine/scale-legend.ts): the live HTML legend and its SVG twin for
// the PNG export, drawn from one `ColorScale`. Each block backs a sentence of CONFIG-SPEC "Colour
// scale (`color_scale`)", legend part.
import { describe, it, expect } from "vitest";
import { buildColorScale, type ColorScale } from "../src/engine/color-scale";
import { scaleLegendHtml, scaleLegendSvg, scaleLegendLabels } from "../src/engine/scale-legend";
import { timelineTextWidth } from "../src/engine/timeline-text";
import { tokens } from "../src/theme/tokens";
import type { ColorScaleSpec } from "../src/spec/types";

const SVG_NS = "http://www.w3.org/2000/svg";
const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const fmt = (v: number, d: number): string =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const tier = (hue: string, t: number): string => (tokens.scales as Record<string, Record<string, string>>)[hue]![String(t)]!;

const scale = (cfg: ColorScaleSpec, values: number[]): ColorScale => buildColorScale(cfg, values);

/** The label texts the live legend shows, in order. */
function htmlLabels(el: HTMLElement): string[] {
  return [...el.querySelectorAll<HTMLElement>("[data-scale-label]")].map((n) => n.textContent ?? "");
}
/** The label texts the export legend draws, in order. */
function svgLabels(g: SVGGElement): string[] {
  return [...g.querySelectorAll("text")].map((n) => n.textContent ?? "");
}
/** The fills of the class swatches (not the no-data one), in order. */
function swatchFills(root: Element): string[] {
  return [...root.querySelectorAll("[data-scale-swatch] rect")].map((r) => /fill:([^;]+)/.exec(r.getAttribute("style") ?? "")![1]!);
}

describe("stepped legend", () => {
  it("draws one swatch per class, in the class fills, with contiguous range labels", () => {
    const s = scale({}, range(1, 51));
    expect(s.steps).toHaveLength(5);
    const [b0, b1, b2, b3] = s.breaks.map((b) => fmt(b, 0));
    const want = [`Under ${b0}`, `${b0} – ${b1}`, `${b1} – ${b2}`, `${b2} – ${b3}`, `${b3} and over`];
    expect(scaleLegendLabels(s, fmt)).toEqual(want);

    const html = scaleLegendHtml(s, fmt, {});
    expect(html.querySelectorAll("[data-scale-swatch]")).toHaveLength(5);
    expect(swatchFills(html)).toEqual(s.steps.map((st) => st.fill));
    expect(htmlLabels(html)).toEqual(want);

    const svg = scaleLegendSvg(s, fmt, {});
    expect(svg.querySelectorAll("[data-scale-swatch]")).toHaveLength(5);
    expect(swatchFills(svg)).toEqual(s.steps.map((st) => st.fill));
    expect(svgLabels(svg)).toEqual(want);
  });

  it("labels through the formatter it is given (affixes and all)", () => {
    const s = scale({ breaks: [1000, 2000] }, [500, 600, 1500, 1600, 2500, 2600]);
    const money = (v: number): string => `$${v.toLocaleString("en-US")}K`;
    expect(scaleLegendLabels(s, money)).toEqual(["Under $1,000K", "$1,000K – $2,000K", "$2,000K and over"]);
  });

  it("an explicit list keeps every class, even one no value falls in", () => {
    const s = scale({ breaks: [0, 10, 20] }, [5, 6]);
    expect(scaleLegendLabels(s, fmt)).toEqual(["Under $0", "$0 – $10", "$10 – $20", "$20 and over"]);
    expect(scaleLegendHtml(s, fmt, {}).querySelectorAll("[data-scale-swatch]")).toHaveLength(4);
    expect(scaleLegendSvg(s, fmt, {}).querySelectorAll("[data-scale-swatch]")).toHaveLength(4);
  });

  it("equal breaks keep an empty class", () => {
    const s = scale({ breaks: "equal" }, [0, 1, 2, 100]);
    expect(s.steps).toHaveLength(5);
    // The top class holds one value (100), so it is labelled with it.
    expect(scaleLegendLabels(s, fmt)).toEqual(["Under $20", "$20 – $40", "$40 – $60", "$60 – $80", "$100"]);
    expect(swatchFills(scaleLegendSvg(s, fmt, {}))).toEqual(s.steps.map((st) => st.fill));
  });

  it("a diverging scale with an odd count draws the neutral centre class", () => {
    const s = scale({ type: "diverging" }, range(-10, 10));
    expect(s.steps).toHaveLength(5);
    const fills = swatchFills(scaleLegendHtml(s, fmt, {}));
    expect(fills[2]).toBe(tier("grey", 50));
    expect(fills).toEqual(s.steps.map((st) => st.fill));
  });

  it("an even-count diverging scale labels the midpoint as a break", () => {
    const s = scale({ type: "diverging", classes: 4, breaks: "equal" }, [-10, -8, -3, -2, 2, 4, 8, 10]);
    expect(s.breaks).toEqual([-5, 0, 5]);
    const want = ["Under $-5", "$-5 – $0", "$0 – $5", "$5 and over"];
    expect(scaleLegendLabels(s, fmt)).toEqual(want);
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).toEqual(want);
    expect(svgLabels(scaleLegendSvg(s, fmt, {}))).toEqual(want);
  });

  it("a degenerate scale (one class) draws one swatch labelled with its value", () => {
    const s = scale({}, [7, 7, 7]);
    expect(s.steps).toHaveLength(1);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$7"]);
    const html = scaleLegendHtml(s, fmt, {});
    expect(html.querySelectorAll("[data-scale-swatch]")).toHaveLength(1);
    expect(swatchFills(html)).toEqual([tier("blue", 400)]);
    const svg = scaleLegendSvg(s, fmt, {});
    expect(svg.querySelectorAll("[data-scale-swatch]")).toHaveLength(1);
    expect(svgLabels(svg)).toEqual(["$7"]);

    // Diverging, every value at the midpoint: a single neutral class.
    const d = scale({ type: "diverging", midpoint: 3 }, [3, 3]);
    expect(scaleLegendLabels(d, fmt)).toEqual(["$3"]);
    expect(swatchFills(scaleLegendSvg(d, fmt, {}))).toEqual([tier("grey", 50)]);
  });
});

describe("continuous legend", () => {
  /** The bar's gradient: its stops as [offset, colour], and the rect that paints with it. */
  function gradientOf(root: Element): { stops: Array<[number, string]>; id: string; bar: Element } {
    const grad = root.querySelector("linearGradient")!;
    expect(grad).not.toBeNull();
    const id = grad.getAttribute("id")!;
    const bar = root.querySelector(`rect[fill="url(#${id})"]`)!;
    expect(bar).not.toBeNull();
    const stops = [...grad.querySelectorAll("stop")].map((st): [number, string] =>
      [Number(st.getAttribute("offset")), st.getAttribute("stop-color")!]);
    return { stops, id, bar };
  }

  it("a sequential bar is 200 x 10 with end labels, its stops sampled from the scale", () => {
    const s = scale({ classes: "continuous" }, [0, 60]);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$0", "$60"]);
    for (const root of [scaleLegendHtml(s, fmt, {}), scaleLegendSvg(s, fmt, {})]) {
      const { stops, bar } = gradientOf(root);
      expect(bar.getAttribute("width")).toBe("200");
      expect(bar.getAttribute("height")).toBe("10");
      // More stops than the two anchors, each the scale's own colour at its offset, so the bar runs
      // through the tonal tiers rather than a straight sRGB blend from the lightest to the darkest.
      expect(stops.length).toBeGreaterThanOrEqual(9);
      for (const [off, c] of stops) expect(c).toBe(s.color(off * 60)!.fill);
      for (const t of [100, 200, 300, 400, 500, 600, 700]) expect(stops.map(([, c]) => c)).toContain(tier("blue", t));
      expect(stops[0]![0]).toBe(0);
      expect(stops[stops.length - 1]![0]).toBe(1);
    }
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).toEqual(["$0", "$60"]);
    expect(svgLabels(scaleLegendSvg(s, fmt, {}))).toEqual(["$0", "$60"]);
  });

  it("a diverging bar has three labels: both ends and the midpoint, the neutral at its centre", () => {
    const s = scale({ type: "diverging", classes: "continuous", midpoint: 1 }, [-3, 2]);
    expect(s.domain).toEqual([-3, 5]);
    const want = ["$-3", "$1", "$5"];
    expect(scaleLegendLabels(s, fmt)).toEqual(want);
    const html = scaleLegendHtml(s, fmt, {});
    const svg = scaleLegendSvg(s, fmt, {});
    expect(htmlLabels(html)).toEqual(want);
    expect(svgLabels(svg)).toEqual(want);
    for (const root of [html, svg]) {
      const { stops } = gradientOf(root);
      const centre = stops.find(([off]) => off === 0.5);
      expect(centre?.[1]).toBe(tier("grey", 50));
      for (const [off, c] of stops) expect(c).toBe(s.color(-3 + off * 8)!.fill);
    }
    // The SVG places the midpoint label at the bar's centre.
    const mid = [...svg.querySelectorAll("text")].find((t) => t.textContent === "$1")!;
    expect(mid.getAttribute("x")).toBe("100");
    expect(mid.getAttribute("text-anchor")).toBe("middle");
  });

  it("a degenerate bar (all values equal) has one label", () => {
    const s = scale({ classes: "continuous" }, [4, 4]);
    expect(scaleLegendLabels(s, fmt)).toEqual(["$4"]);
    expect(svgLabels(scaleLegendSvg(s, fmt, {}))).toEqual(["$4"]);
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).toEqual(["$4"]);
    const d = scale({ type: "diverging", classes: "continuous" }, [0, 0]);
    expect(scaleLegendLabels(d, fmt)).toEqual(["$0"]);
  });

  it("names the gradient by its stops, so two different bars on one page cannot share an id", () => {
    const a = scaleLegendSvg(scale({ classes: "continuous" }, [0, 1]), fmt, {});
    const a2 = scaleLegendSvg(scale({ classes: "continuous" }, [5, 9]), fmt, {});
    const b = scaleLegendSvg(scale({ classes: "continuous", hue: "green" }, [0, 1]), fmt, {});
    const id = (g: Element): string => g.querySelector("linearGradient")!.getAttribute("id")!;
    expect(id(a)).toBe(id(a2));
    expect(id(a)).not.toBe(id(b));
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

  it("is a dashed swatch in the scale's no-data style, labelled last", () => {
    const c = scale({ classes: "continuous" }, [0, 1]);
    for (const sc of [s, c]) {
      for (const root of [scaleLegendHtml(sc, fmt, { noData: "No data" }), scaleLegendSvg(sc, fmt, { noData: "No data" })]) {
        const rect = root.querySelector("[data-scale-nodata] rect")!;
        expect(rect.getAttribute("fill")).toBe(sc.noData.fill);
        expect(rect.getAttribute("stroke")).toBe(sc.noData.stroke);
        expect(rect.getAttribute("stroke-dasharray")).toBeTruthy();
      }
      const html = htmlLabels(scaleLegendHtml(sc, fmt, { noData: "No data" }));
      const svg = svgLabels(scaleLegendSvg(sc, fmt, { noData: "No data" }));
      expect(html[html.length - 1]).toBe("No data");
      expect(svg).toEqual(html);
    }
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
    ["continuous", scale({ classes: "continuous" }, [1, 9])],
    ["continuous diverging", scale({ type: "diverging", classes: "continuous" }, [-2, 9])],
  ];

  it.each(cases)("%s: both list the same labels", (_name, sc) => {
    for (const opts of [{}, { noData: "No data" }]) {
      const html = htmlLabels(scaleLegendHtml(sc, fmt, opts));
      expect(html.length).toBeGreaterThan(0);
      expect(svgLabels(scaleLegendSvg(sc, fmt, opts))).toEqual(html);
      expect(html).toEqual([...scaleLegendLabels(sc, fmt), ...(opts.noData ? ["No data"] : [])]);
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
    expect(htmlLabels(html)[0]).toBe("Under <b>x</b>");
  });

  it("the SVG twin reports its size, and wraps its items to a maxWidth", () => {
    const sc = scale({}, range(1, 51));
    const one = scaleLegendSvg(sc, fmt, {});
    expect(Number(one.getAttribute("data-height"))).toBe(20);
    expect(Number(one.getAttribute("data-width"))).toBeGreaterThan(200);
    const wrapped = scaleLegendSvg(sc, fmt, { maxWidth: 150 });
    expect(Number(wrapped.getAttribute("data-width"))).toBeLessThanOrEqual(150);
    expect(Number(wrapped.getAttribute("data-height"))).toBeGreaterThan(20);
    const ys = new Set([...wrapped.querySelectorAll("text")].map((t) => t.getAttribute("y")));
    expect(ys.size).toBeGreaterThan(1);
  });

  it("live items are static, not buttons", () => {
    for (const sc of [scale({}, range(1, 51)), scale({ classes: "continuous" }, [0, 1])]) {
      const items = [...scaleLegendHtml(sc, fmt, { noData: "No data" }).querySelectorAll(".tbl-legend-item")];
      expect(items.length).toBeGreaterThan(0);
      for (const el of items) {
        expect(el.classList.contains("is-static")).toBe(true);
        expect(el.tagName).toBe("SPAN");
      }
    }
  });

  it("two identical live bars get their own gradient ids; the export keeps the content hash", () => {
    const sc = scale({ classes: "continuous" }, [0, 1]);
    const a = scaleLegendHtml(sc, fmt, {});
    const b = scaleLegendHtml(sc, fmt, {});
    const id = (el: Element): string => el.querySelector("linearGradient")!.getAttribute("id")!;
    expect(id(a)).not.toBe(id(b));
    expect(a.querySelector(`rect[fill="url(#${id(a)})"]`)).not.toBeNull();
    expect(id(scaleLegendSvg(sc, fmt, {}))).toBe(id(scaleLegendSvg(sc, fmt, {})));
  });
});

describe("class extents", () => {
  const plain = (v: number, d: number): string => v.toFixed(d);

  it("a class whose values are all equal is labelled with that value", () => {
    const s = scale({}, [1, 2, 3]);
    expect(s.steps.map((st) => [st.min, st.max])).toEqual([[1, 1], [2, 2], [3, 3]]);
    expect(scaleLegendLabels(s, plain)).toEqual(["1", "2", "3"]);
    expect(htmlLabels(scaleLegendHtml(s, plain, {}))).toEqual(["1", "2", "3"]);
    expect(svgLabels(scaleLegendSvg(s, plain, {}))).toEqual(["1", "2", "3"]);
  });

  it("a single class with a spread of values is labelled with its range", () => {
    const s = scale({}, [...Array<number>(100).fill(0), ...range(1, 6)]);
    expect(s.steps).toHaveLength(1);
    expect(s.steps[0]).toMatchObject({ min: 0, max: 6 });
    expect(scaleLegendLabels(s, fmt)).toEqual(["$0 – $6"]);
  });

  it("an empty class has no extent and keeps its range label", () => {
    const s = scale({ breaks: [0, 10, 20] }, [5, 6, 25]);
    expect(s.steps.map((st) => [st.min, st.max])).toEqual([[undefined, undefined], [5, 6], [undefined, undefined], [25, 25]]);
    // An explicit list: the one-value top class still reads as its range.
    expect(scaleLegendLabels(s, fmt)).toEqual(["Under $0", "$0 – $10", "$10 – $20", "$20 and over"]);
    // Computed breaks: a one-value class reads as its value.
    const q = scale({ breaks: "equal" }, [0, 1, 2, 100]);
    expect(q.explicitBreaks).toBe(false);
    expect(scaleLegendLabels(q, fmt)[4]).toBe("$100");
  });

  it("an explicit list keeps every range label, even for a class holding one value", () => {
    const s = scale({ breaks: [0, 10, 20] }, [5]);
    expect(s.explicitBreaks).toBe(true);
    expect(s.steps[1]).toMatchObject({ min: 5, max: 5 });
    const want = ["Under $0", "$0 – $10", "$10 – $20", "$20 and over"];
    expect(scaleLegendLabels(s, fmt)).toEqual(want);
    expect(htmlLabels(scaleLegendHtml(s, fmt, {}))).toEqual(want);
    expect(svgLabels(scaleLegendSvg(s, fmt, {}))).toEqual(want);
    // Diverging with a list follows the same rule.
    const d = scale({ type: "diverging", breaks: [-5, 5] }, [-8, 0, 7]);
    expect(scaleLegendLabels(d, fmt)).toEqual(["Under $-5", "$-5 – $5", "$5 and over"]);
  });

  it("every value falls in the class whose extent holds it", () => {
    const values = [3, 8, 8, 13, 21, 34, 55, 89, 144, 233, -4, 0];
    for (const cfg of [{}, { breaks: "equal" as const }, { type: "diverging" as const, classes: 4 as const }, { type: "diverging" as const }]) {
      const s = scale(cfg, values);
      for (const v of values) {
        const st = s.steps.find((x) => x.fill === s.color(v)!.fill)!;
        expect(st.min).toBeLessThanOrEqual(v);
        expect(st.max).toBeGreaterThanOrEqual(v);
      }
    }
  });
});

describe("label precision", () => {
  const plain = (v: number, d: number): string => v.toFixed(d);

  it("adds decimals until neighbouring labels differ", () => {
    const s = scale({ breaks: [1.234, 1.236] }, [1, 1.1, 1.2345, 1.2355, 2, 3]);
    const want = ["Under 1.23", "1.23 – 1.24", "1.24 and over"];
    expect(scaleLegendLabels(s, plain)).toEqual(want);
    expect(scaleLegendLabels(s, plain, { decimals: 1 })).toEqual(want);
    expect(htmlLabels(scaleLegendHtml(s, plain, {}))).toEqual(want);
    expect(svgLabels(scaleLegendSvg(s, plain, {}))).toEqual(want);
  });

  it("keeps the base precision when it already tells labels apart", () => {
    const s = scale({ breaks: [10, 20] }, [1, 2, 11, 12, 21, 22]);
    expect(scaleLegendLabels(s, plain, { decimals: 1 })).toEqual(["Under 10.0", "10.0 – 20.0", "20.0 and over"]);
  });

  it("adds at most three decimals", () => {
    const s = scale({ breaks: [1.00001, 1.00002] }, [0, 0.5, 1.000011, 1.000012, 2, 3]);
    expect(scaleLegendLabels(s, plain)).toEqual(["Under 1.000", "1.000 – 1.000", "1.000 and over"]);
    expect(scaleLegendLabels(s, plain, { decimals: 2 })[0]).toBe("Under 1.00001");
  });

  it("applies to continuous end labels", () => {
    const s = scale({ classes: "continuous" }, [0.1, 0.4]);
    expect(scaleLegendLabels(s, plain)).toEqual(["0.1", "0.4"]);
  });
});

describe("continuous labels never overlap", () => {
  /** The SVG twin's labels as [left, right] spans, from x, anchor and the measured width. */
  function spans(g: SVGGElement): Array<[number, number]> {
    return [...g.querySelectorAll("text")].map((t) => {
      const x = Number(t.getAttribute("x"));
      const w = timelineTextWidth(t.textContent ?? "", 13, 500);
      const a = t.getAttribute("text-anchor");
      const left = a === "end" ? x - w : a === "middle" ? x - w / 2 : x;
      return [left, left + w];
    });
  }
  const disjoint = (s: Array<[number, number]>): boolean =>
    s.every(([, r], i) => i === s.length - 1 || r <= s[i + 1]![0]);

  it("drops a midpoint label too long to sit between the ends", () => {
    const sc = scale({ type: "diverging", classes: "continuous" }, [-10, 10]);
    const long = (v: number): string => (v === 0 ? "no change from the current-law baseline" : String(v));
    expect(scaleLegendLabels(sc, long)).toEqual(["-10", "10"]);
    expect(htmlLabels(scaleLegendHtml(sc, long, {}))).toEqual(["-10", "10"]);
    const g = scaleLegendSvg(sc, long, {});
    expect(svgLabels(g)).toEqual(["-10", "10"]);
    expect(disjoint(spans(g))).toBe(true);
    // A short midpoint stays.
    expect(scaleLegendLabels(sc, (v) => String(v))).toEqual(["-10", "0", "10"]);
  });

  it("runs long end labels past the bar rather than over each other", () => {
    const sc = scale({ type: "diverging", classes: "continuous" }, [-10, 10]);
    const wordy = (v: number): string => `${v} thousand dollars per return`;
    expect(scaleLegendLabels(sc, wordy)).toEqual(["-10 thousand dollars per return", "10 thousand dollars per return"]);
    const g = scaleLegendSvg(sc, wordy, {});
    const s = spans(g);
    expect(s).toHaveLength(2);
    expect(disjoint(s)).toBe(true);
    expect(s[0]![0]).toBe(0);
    expect(Number(g.getAttribute("data-width"))).toBeGreaterThanOrEqual(Math.floor(s[1]![1]));
    // The live twin places them at the same points.
    const html = scaleLegendHtml(sc, wordy, {});
    const [lo, hi] = [...html.querySelectorAll<HTMLElement>("[data-scale-label]")];
    expect(lo!.style.left).toBe("0px");
    expect(Number.parseFloat(hi!.style.left)).toBeCloseTo(s[1]![0], 6);
  });

  it("keeps short end labels flush with the bar's ends", () => {
    const g = scaleLegendSvg(scale({ classes: "continuous" }, [0, 9]), fmt, {});
    const [lo, hi] = [...g.querySelectorAll("text")];
    expect([lo!.getAttribute("x"), lo!.getAttribute("text-anchor")]).toEqual(["0", "start"]);
    expect([hi!.getAttribute("x"), hi!.getAttribute("text-anchor")]).toEqual(["200", "end"]);
    expect(g.getAttribute("data-width")).toBe("200");
  });
});
