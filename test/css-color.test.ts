// @vitest-environment jsdom
//
// The CSS Color 4 functions d3 does not read: their sRGB values, and that every rule that reads a colour treats one as
// it does the hex it converts to, live and in the PNG.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { inkOver } from "../src/engine/callout-ink";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { flattenOverWhite } from "../src/engine/annotation-legend";
import { renderChart } from "../src/engine/index";
import { labelColor, paints, parseCssColor } from "../src/engine/palette";
import { luminance } from "../src/engine/treemap-labels";
import { colorRefError, isColorRef, withoutComments } from "../src/spec/color-ref";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

const hexOf = (v: string): string | null => {
  const c = parseCssColor(v);
  return c && `#${[c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
};

describe("CSS Color 4 functions as sRGB", () => {
  it("the specification's example colours", () => {
    for (const [v, hex] of [
      ["lab(29.2345% 39.3825 20.0664)", "#7d2329"], ["lch(29.2345% 44.2 27)", "#7d2329"], ["oklab(40.101% 0.1147 0.0453)", "#7d2329"], ["oklch(40.101% 0.12332 21.555)", "#7d2329"],
      ["lab(52.2345% 40.1645 59.9971)", "#c65d07"], ["lab(60.2345 -5.3654 58.956)", "#9d9318"], ["lab(62.2345% -34.9638 47.7721)", "#68a639"], ["lab(67.5345% -8.6911 -41.6019)", "#62acef"],
      ["hwb(150 20% 10%)", "#33e68c"], ["hwb(45 40% 80%)", "#555555"],
    ] as const) {
      // Within one step of the printed hex, which is rounded.
      const [c, want] = [parseCssColor(v)!, parseCssColor(hex)!];
      for (const k of ["r", "g", "b"] as const) expect(Math.abs(c[k] - want[k]), `${v} ${k}`).toBeLessThan(1);
    }
  });

  it("green, in every form and space", () => {
    for (const v of [
      "hwb(120 0% 49.8039%)", "lab(46.2775% -47.5621 48.5837)", "lch(46.2775% 67.9892 134.3912)", "oklab(51.975% -0.1403 0.10768)", "oklch(51.975% 0.17686 142.495)",
      "color(srgb 0 0.50196 0)", "color(srgb-linear 0 0.21586 0)", "color(display-p3 0.21604 0.49418 0.13151)", "color(a98-rgb 0.281363 0.498012 0.116746)",
      "color(prophoto-rgb 0.230479 0.395789 0.129968)", "color(rec2020 0.235202 0.431704 0.085432)",
      "color(xyz 0.07719 0.15438 0.02573)", "color(xyz-d65 0.07719 0.15438 0.02573)", "color(xyz-d50 0.08314 0.15475 0.02096)",
    ]) {
      const c = parseCssColor(v)!;
      [c.r - 0, c.g - 128, c.b - 0].forEach((d) => expect(Math.abs(d), `${v}: ${c.r}, ${c.g}, ${c.b}`).toBeLessThan(1));
    }
  });

  it("percentages, angle units, none, case, spacing, comments and alpha", () => {
    const base = parseCssColor("oklch(0.4 0.1 20)")!;
    for (const v of ["oklch(40% 25% 20deg)", "OKLCH( .4 1e-1 20 )", "oklch(40%.1 20)", "oklch(.4/**/.1/* a */20)", "oklch(0.4 0.1 380)", "oklch(0.4 0.1 -340deg)", "oklch(0.4 0.1 22.22222222grad)", "oklch(0.4 0.1 0.3490658504rad)", "oklch(0.4 0.1 0.05555555556turn)"]) {
      const c = parseCssColor(v)!;
      for (const k of ["r", "g", "b", "opacity"] as const) expect(c[k], `${v} ${k}`).toBeCloseTo(base[k], 4);
    }
    expect(parseCssColor("lab(50% 100% -100%)")).toEqual(parseCssColor("lab(50 125 -125)"));
    expect(parseCssColor("lch(50% 100% 20)")).toEqual(parseCssColor("lch(50 150 20)"));
    expect(parseCssColor("lab(50 none none)")).toEqual(parseCssColor("lab(50 0 0)"));
    expect(["/ 50%", "/.5", "/ none", "/ 3", "/ -1", ""].map((a) => parseCssColor(`oklch(0.4 0.1 20 ${a})`)!.opacity)).toEqual([0.5, 0.5, 0, 1, 0, 1]);
  });

  it("rgb() and hsl() with none, a unit, or fractional, mixed or percentage channels", () => {
    for (const [v, r, g, b, a] of [
      ["rgb(none 114 178)", 0, 114, 178, 1], ["rgb(0.5 114.25 178.75)", 0.5, 114.25, 178.75, 1], ["rgb(0.5, 114.25, 178.75)", 0.5, 114.25, 178.75, 1], ["rgba(12.5, 20, 30, 40%)", 12.5, 20, 30, 0.4],
      ["rgb(20% 51 40%)", 51, 51, 102, 1], ["rgb(10 20 30 / none)", 10, 20, 30, 0], ["RGB(10/**/20/**/30)", 10, 20, 30, 1], ["rgb(300.5 -20 30)", 255, 0, 30, 1], ["rgb(300, -20, 30)", 255, 0, 30, 1], ["hsl(120, 130%, 60%)", 51, 255, 51, 1], ["hsl(120 130 60)", 20.4, 255, 20.4, 1], ["hsl(none 120% 30%)", 168.3, 0, 0, 1],
      ["hsl(120deg 100% 25%)", 0, 127.5, 0, 1], ["hsl(120deg, 100%, 25%)", 0, 127.5, 0, 1], ["hsla(133.3333333333grad, 100%, 25%, 0.5)", 0, 127.5, 0, 0.5], ["hsl(2.0943951024rad 100 25)", 0, 127.5, 0, 1],
      ["hsl(0.3333333333turn 100% 25% / 50%)", 0, 127.5, 0, 0.5], ["hsl(none 100% 50%)", 255, 0, 0, 1], ["hsl(120 none 50%)", 127.5, 127.5, 127.5, 1],
    ] as const) {
      const c = parseCssColor(v)!;
      expect(c, v).not.toBeNull();
      [c.r - r, c.g - g, c.b - b, c.opacity - a].forEach((d) => expect(Math.abs(d), `${v}: ${JSON.stringify(c)}`).toBeLessThan(1e-4));
    }
    for (const v of ["rgb(none, 1, 2)", "rgb(10%, 20, 30)", "rgb(1, 2)", "rgb(1, 2, 3, 4, 5)", "rgb(1, 2, 3 / 0.5)", "rgb(1 2 3deg)", "rgb(1 2, 3)", "hsl(120deg, 100, 25)", "hsl(120% 100% 25%)", "hsl(1px 1% 1%)", "laba(50 0 0)", "hwba(0 0% 0%)"]) expect(parseCssColor(v), v).toBeNull();
  });

  it("a number and its unit are one token, digits and hyphens in it included", () => {
    for (const v of ["hwb(120deg20% 30%)", "hsl(120deg100% 25%)", "hsla(120deg100% 25% / 0.5)", "hsl(120deg-5 100% 25%)", "oklch(0.4 0.1e 20)", "oklch(0.4 0.1 20deg_)", "oklch(0.4 0.1--5 20)", "lch(50 30 1turn2)"]) expect(parseCssColor(v), v).toBeNull();
    // A percentage ends at its sign, and a number at the next one's.
    expect(parseCssColor("hwb(120deg 20%30%)")).toEqual(parseCssColor("hwb(120 20% 30%)"));
    expect(parseCssColor("lab(50 10-5)")).toEqual(parseCssColor("lab(50 10 -5)"));
  });

  it("comments that are not closed take time in step with their length", () => {
    expect(withoutComments("a/* b */c/**/d/*/e*/f/* g")).toBe("a c d f/* g");
    const long = `rgb(${"/*x".repeat(200_000)}`;
    const from = performance.now();
    for (const read of [parseCssColor, paints, isColorRef]) read(`${long})`);
    // Some 40 s for each of them with a regex.
    expect(performance.now() - from).toBeLessThan(2000);
  });

  it("a saturation or lightness past 100% is held to it only where Chromium holds it", () => {
    const [cut, held] = [[255, 102, 0], [204, 102, 0]];
    for (const [want, list] of [
      [held, ["hsl(30 200% 40%)", "hsla( 30 200%\t40% )", " hsl(30 200% 40%) ", "hsl(30DEG 200% 40%)", "hsl(-330 200% 40%)", "hsl(30 200% 40%/1)", "hsl(30, 2e2%, 40%)", "HSL(+30, 200%, 40%)"]],
      [cut, ["hsl(30 200 40)", "hsl(30 200% 40)", "hsl(30 200 40%)", "HSL(30 200% 40%)", "hsl(+30 200% 40%)", "hsl(3e1 200% 40%)", "hsl(30 200%40%)", "hsl(30/**/200% 40%)", "hsl(30 200% 40% / 1 )", "hsl(30 200% 40% / 100%)"]],
    ] as const) {
      for (const v of list) {
        const c = parseCssColor(v)!;
        expect([c.r, c.g, c.b].map(Math.round), v).toEqual(want);
      }
    }
    // hwb, lab and lch read a bare number as they read the percentage.
    for (const f of ["hwb(40 130# 20#)", "hwb(40 20# 130#)", "lab(130# 20 30)"]) expect(parseCssColor(f.replaceAll("#", "")), f).toEqual(parseCssColor(f.replaceAll("#", "%")));
  });

  it("only CSS white space separates: any other drops the colour, in the reader, in paints and in validation", () => {
    for (const sp of ["\u00a0", "\u3000", "\u2003", "\u2028", "\ufeff", "\v"]) {
      for (const f of ["hwb(~120 20% 30%)", "hwb(120~20% 30%)", "hwb(120 20% 30%~)", "~hwb(120 20% 30%)", "rgb(1,~2, 3)", "rgb(1.5,~2, 3)", "rgb(1~2 3)", "hsl(30deg~50% 40%)", "color(srgb~1 0 0)", "~#0072b2", "tomato~", "color-mix(in srgb,~red, blue)"]) {
        const v = f.replace("~", sp);
        expect([parseCssColor(v), isColorRef(v), colorRefError("c", v) === null], JSON.stringify(v)).toEqual([null, false, false]);
      }
      // Alpha 0, but the browser never reads it.
      for (const f of ["hwb(0 0% 0% / 0~)", "rgb(1 2 3~/ 0)", "~transparent", "#0072b200~"]) expect(paints(f.replace("~", sp)), JSON.stringify(f)).toBe(true);
      expect(parseCssColor(`lab(50 20 /*${sp}*/ 30)`)).toEqual(parseCssColor("lab(50 20 30)"));
      // Plot reads no function with a line separator in it.
      if (sp === "\u2028") continue;
      expect(isColorRef(`rgb(1 2 3 /*${sp}*/)`)).toBe(true);
      expect(isColorRef(`url("a${sp}b")`)).toBe(true);
    }
    for (const v of ["hwb(\t120\n20%\r30%\f)", " tomato\n"]) expect(parseCssColor(v)).not.toBeNull();
    // A custom property's name and a url may hold one, however deep; what stands around them may not.
    const name = "var(--x\u00a0, rgb(1 2 3))";
    for (const [v, valid, painted] of [
      [`rgb(from ${name} r g b)`, true, true], [`rgb(from ${name} r g b / 0)`, true, false], ["rgb(from var(--x\u00a0, red) r g b / 0)", true, false], [`color-mix(in srgb, ${name}, red 0%)`, true, true],
      ["color-mix(in srgb, transparent, rgb(from var(--x\u00a0, red) r g b / 0))", true, false], [name, true, true], ['url("a)\u00a0(b")', true, true], ["var(--x, url('\u00a0)'))", true, true],
      [`rgb(from\u00a0${name} r g b / 0)`, false, true], [`rgb(from ${name}\u00a0r g b / 0)`, false, true], [`color-mix(in srgb,\u00a0${name}, red)`, false, true], [`${name}\u00a0`, false, true],
    ] as const) expect([isColorRef(v), paints(v)], v).toEqual([valid, painted]);
    // A Kelvin sign is not a k.
    expect([parseCssColor("blac\u212a"), isColorRef("blac\u212a")]).toEqual([null, false]);
  });

  it("numbers past what CSS holds are cut to it, and no channel is ever infinite or NaN", () => {
    // As Chromium 149 paints them.
    for (const [v, ...rgb] of [
      ["hsl(1e999 100% 70%)", 255, 102, 102], ["hsl(-1e999, 100%, 70%)", 255, 102, 102], ["hsl(3.4e38 100% 70%)", 255, 122, 102], ["hsl(1000000030 200% 40%)", 204, 0, 170],
      ["hsl(30 1e999% 40%)", 255, 102, 0], ["hsl(30, 1e999%, 40%)", 204, 102, 0], ["rgb(1e999 20 30)", 255, 20, 30], ["rgb(-1e999, 20, 30)", 0, 20, 30],
      ["hwb(120 1e999% 1e999%)", 128, 128, 128], ["lab(50 1e999 30)", 255, 0, 255], ["lch(50 30 1e999)", 166, 98, 120], ["oklab(0.5 1e999 0.1)", 255, 255, 255], ["oklab(0.5 1e13 0.1)", 255, 0, 0],
      ["oklch(0.5 0.1 1e30)", 147, 73, 80], ["color(srgb 1e999 0.2 0.3)", 255, 51, 77], ["color(rec2020 0.2 1e999 0.3)", 255, 255, 255], ["color(xyz -1e999 0.2 0.3)", 0, 255, 0],
    ] as const) {
      const c = parseCssColor(v)!;
      expect([c.r, c.g, c.b].map(Math.round), v).toEqual(rgb);
    }
    expect([parseCssColor("rgba(20, 30, 40, 1e999)")!.opacity, parseCssColor("rgb(20 30 40 / -1e999%)")!.opacity]).toEqual([1, 0]);
    const nums = ["1e999", "-1e999", "3.4e38", "1e13", "0", "50"];
    for (const x of nums) for (const y of nums) for (const z of nums) for (const f of ["rgb(", "hsl(", "hwb(", "lab(", "lch(", "oklab(", "oklch(", "color(display-p3 ", "color(prophoto-rgb ", "color(xyz-d50 "]) {
      const v = `${f}${x} ${y} ${z})`;
      const c = parseCssColor(v)!;
      expect(Object.values(c).every((n) => Number.isFinite(n) && n >= 0 && n <= 255), v).toBe(true);
    }
    for (const v of ["transparent", "#0072b200", "rgba(1, 2, 3, 0)", "hsla(1, 2%, 3%, 0)"]) expect(Object.values(parseCssColor(v)!).every(Number.isFinite), v).toBe(true);
  });

  it("a colour sRGB does not have is cut at its range, channel by channel", () => {
    expect(parseCssColor("color(display-p3 0 1 0)")).toMatchObject({ r: 0, g: 255, b: 0 });
    expect(parseCssColor("color(srgb 1.5 -0.2 0.5)")).toMatchObject({ r: 255, g: 0, b: 127.5 });
    // Lightness and chroma stay in their own ranges first.
    expect(parseCssColor("oklch(140% -1 20)")).toEqual(parseCssColor("oklch(1 0 20)"));
  });

  it("what no formula gives is still not read, nor is what a browser drops", () => {
    for (const v of [
      "var(--x)", "url(#p)", "color-mix(in oklch, red, blue)", "calc(1)", "currentColor", "rgb(from red r g b)", "oklch(from red l c h)", "oklch(calc(0.2 + 0.2) 0.1 20)", "oklch(var(--l) 0.1 20)", "none",
      "oklch(0.4 0.1)", "oklch(0.4 0.1 20 0.5)", "oklch(0.4, 0.1, 20)", "oklch(0.4 0.1 20%)", "oklch(40deg 0.1 20)", "oklch(0.4 0.1 20 /)", "oklch(0.4 0.1 20 / 1 / 1)", "oklch()", "hwb(200, 20%, 30%)",
      "color(srgb 1 0)", "color(1 0 0)", "color(--mine 1 0 0)", "color(constructor 1 0 0)", "color(srgb 1 0 0deg)", "lab(foo)",
    ]) expect(parseCssColor(v), v).toBeNull();
  });
});

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown>): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const inks = (svg: Element, text: string): Array<string | null> =>
  [...svg.querySelectorAll("text")].filter((t) => t.textContent!.includes(text)).map((t) => t.closest("[fill]")!.getAttribute("fill"));

const STACK = rowsOf("c,v,s", ["A,9,S", "B,8,S"]);
const DARK = "oklch(30% 0.1 260)";
const PALE = "oklch(85% 0.12 90)";
const [WHITE, HEADING] = ["#FFFFFF", "#1A1A2E"];
/** Each rule that reads a colour: a chart whose colour is `c`, the text it inks, and the ink. */
const CASES: Array<[string, string, (c: string) => ChartSpec, TidyRow[], string?, string?]> = [
  ["a stack's segment label", DARK, (c) => spec("stacked", { series_colors: { S: c }, valueLabels: { show: true }, barStack: { netDisplay: "none" } }), STACK, "9", WHITE],
  ["a stack's segment label on a pale fill", PALE, (c) => spec("stacked", { series_colors: { S: c }, valueLabels: { show: true }, barStack: { netDisplay: "none" } }), STACK, "9", HEADING],
  ["a waterfall's level, in a darker shade", PALE, (c) => spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, waterfall: { colors: { total: "navy", increase: c } }, valueLabels: { show: true } }), rowsOf("c,v,k", ["Start,5,total", "Up,31,", "Down,-10,", "End,26,total"]), "36", labelColor(hexOf(PALE)!)],
  ["a callout over a bar", DARK, (c) => spec("bar", { columns: { x: "c", value: "v" }, bar_color: c, yAxisPolicy: { min: 0, max: 10 }, annotations: { points: [{ x: "A", y: 5, label: "Hi", dy: 0 }] } }), rowsOf("c,v", ["A,10"]), "Hi", WHITE],
  ["a segment label on an hsl() with a unit", "hsl(0.6turn 60% 25%)", (c) => spec("stacked", { series_colors: { S: c }, valueLabels: { show: true }, barStack: { netDisplay: "none" } }), STACK, "9", WHITE],
  ["a segment label on an rgb() with none", "rgb(none 40.5 90)", (c) => spec("stacked", { series_colors: { S: c }, valueLabels: { show: true }, barStack: { netDisplay: "none" } }), STACK, "9", WHITE],
  ["a treemap's label", DARK, (c) => spec("treemap", { columns: { x: "c", value: "v", series: "s" }, series_colors: { S: c } }), rowsOf("c,v,s", ["Alpha,9,S", "Beta,5,S", "Gamma,4,T"]), "Alpha", WHITE],
  ["a band's legend swatch", "oklch(60% 0.15 30 / 50%)", (c) => spec("line", { xAxisType: "numeric", annotations: { bands: [{ start: "1", end: "2", label: "Band", color: c, legend: true }] } }), rowsOf("c,v,s", ["0,1,S", "1,2,S", "3,3,S"])],
];

describe("each rule that reads a colour treats a CSS function as its hex", () => {
  it.each(CASES)("%s", (_name, css, make, rows, text, ink) => {
    // The same colour, its alpha kept, in a form that was always read.
    const c = parseCssColor(css)!;
    const rgb = [c.r, c.g, c.b].map(Math.round);
    const known = c.opacity < 1 ? `rgba(${rgb.join(", ")}, ${c.opacity})` : hexOf(css)!;
    const draw = (color: string): Array<[Element, unknown]> => {
      const live = renderChart(make(color), rows, { document, width: 728, height: 400 });
      return [[live.svg, live.legendItems], [buildExportSvg(make(color), rows), null]];
    };
    const [a, b] = [draw(css), draw(known)];
    // Marks keep the colour as written; everything worked out from it is the same.
    const plain = (x: unknown): string => (typeof x === "string" ? x : JSON.stringify(x) ?? "").replaceAll(css, known);
    a.forEach(([svg, legend], i) => {
      expect(plain(svg.outerHTML)).toBe(b[i]![0].outerHTML);
      expect(plain(legend)).toBe(plain(b[i]![1]));
      if (text) {
        expect(inks(svg, text).length).toBeGreaterThan(0);
        for (const got of inks(svg, text)) expect(got).toBe(ink);
      }
    });
  });

  it("luminance, swatches, shades and marks that paint nothing", () => {
    expect(luminance(DARK)!).toBeCloseTo(luminance(hexOf(DARK)!)!, 3);
    expect(flattenOverWhite(DARK, 0.2)).toBe(flattenOverWhite(hexOf(DARK)!, 0.2));
    expect(flattenOverWhite("oklch(30% 0.1 260 / 0)", 0.2)).toBe("#ffffff");
    expect(labelColor(PALE)).toBe(labelColor(hexOf(PALE)!));
    // Dark enough already, as it looks over white, or painting nothing: as written.
    for (const c of [DARK, "oklch(30% 0.1 260 / 90%)", "oklch(85% 0.12 90 / 0)"]) expect(labelColor(c)).toBe(c);
    // Not opaque and too light: the shade of the colour it makes over white.
    expect(labelColor("oklch(85% 0.12 90 / 50%)")).toBe(labelColor(flattenOverWhite("oklch(85% 0.12 90 / 50%)", 1)));
    for (const f of ["hwb(0 0% 0%", "lab(50 0 0", "lch(50 0 0", "oklab(0.5 0 0", "oklch(0.5 0 0", "color(srgb 0 0 0"]) {
      expect([paints(`${f} / 0)`), parseCssColor(`${f} / 0)`)!.opacity, paints(`${f})`)]).toEqual([false, 0, true]);
    }
  });

  it("validate warns of a callout's own colour over a CSS fill", () => {
    const s = spec("bar", { columns: { x: "c", value: "v" }, bar_color: DARK, yAxisPolicy: { min: 0, max: 10 }, annotations: { points: [{ x: "A", y: 5, label: "Hi", dy: 0, color: "navy" }] } });
    expect(calloutInkWarnings(s, rowsOf("c,v", ["A,10"])).filter((w) => w.includes("lightness difference"))).toHaveLength(1);
  });

  it("a fill that cannot be read takes the heading colour, as it did", () => {
    expect(inkOver(["var(--x)"]).ink).toBe(HEADING);
    for (const i of [0, 3, 6]) {
      const [name, , make, rows, text] = CASES[i]!;
      const svg = renderChart(make("var(--x)"), rows, { document, width: 728, height: 400 }).svg;
      for (const got of inks(svg, text!)) expect(got, name).toBe(HEADING);
    }
  });
});
