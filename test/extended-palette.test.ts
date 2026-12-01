// @vitest-environment jsdom
//
// `palette: extended`: slots 1-14 stay the house palette; slots 15+ are engine-computed hues aimed at
// the house lightness and chroma (golden-angle steps in CIE LCh, clipped into sRGB), each at least ΔE76 10 from every
// earlier slot, instead of cycling the light tier again. Absent, nothing changes.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { tblColorScale, extendedHue, TBL_COLORS } from "../src/engine/palette";
import { buildColorMap } from "../src/engine/color-map";
import { validateSpec } from "../src/spec/validate";
import { tokens } from "../src/theme/tokens";
import { d3 } from "../src/engine/vendor";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const BASE = tokens.categorical.map((c) => c.base);
const LIGHT = tokens.categorical.map((c) => c.light);
const YEARS = ["2020", "2021", "2022"];
const keys = (n: number): string[] => Array.from({ length: n }, (_, i) => `s${String(i + 1).padStart(2, "0")}`);
const rowsOf = (series: string[], extra: Record<string, string> = {}): TidyRow[] =>
  series.flatMap((s, si) => YEARS.map((time, i) => ({ time, series: s, value: String(si + i), ...extra }))) as unknown as TidyRow[];

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "t",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    ...extra,
  }) as unknown as ChartSpec;

const deltaE76 = (a: string, b: string): number => {
  const x = d3.lab(a);
  const y = d3.lab(b);
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
};

/** Each series' line stroke, read from the drawn paths. */
const strokes = (svg: Element): Map<string, string> => {
  const m = new Map<string, string>();
  for (const p of svg.querySelectorAll('g[aria-label="line"] path[data-series]')) {
    m.set(p.getAttribute("data-series")!, p.getAttribute("stroke")!.toLowerCase());
  }
  return m;
};

describe("tblColorScale / extendedHue", () => {
  it("default unchanged: slots 1-7 base, 8-14 light, 15-20 repeat the light tier", () => {
    expect(tblColorScale(20)).toEqual([...BASE, ...LIGHT, ...LIGHT.slice(0, 6)]);
    expect(tblColorScale(20, {})).toEqual(tblColorScale(20));
    expect(tblColorScale(20, { extended: false })).toEqual(tblColorScale(20));
  });

  it("extended: the first 14 slots are unchanged", () => {
    expect(tblColorScale(20, { extended: true }).slice(0, 14)).toEqual(tblColorScale(14));
    expect(tblColorScale(9, { extended: true })).toEqual(tblColorScale(9));
  });

  it("extended: slots 15+ are extendedHue(0..)", () => {
    expect(tblColorScale(20, { extended: true }).slice(14)).toEqual([0, 1, 2, 3, 4, 5].map(extendedHue));
  });

  it("extended: 30 slots are distinct, each computed slot at least ΔE76 10 from every other slot", () => {
    const scale = tblColorScale(30, { extended: true });
    expect(new Set(scale.map((c) => c.toLowerCase())).size).toBe(30);
    for (let i = 14; i < scale.length; i++) {
      for (let j = 0; j < scale.length; j++) {
        if (i === j) continue;
        expect(deltaE76(scale[i]!, scale[j]!), `slot ${i + 1} vs slot ${j + 1}`).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it("extended: through slot 33 every computed slot is ΔE76 >= 10 from all 32 others; slot 34 is not", () => {
    const scale = tblColorScale(34, { extended: true });
    const minDe = (i: number, upTo: number): number =>
      Math.min(...scale.slice(0, upTo).filter((_, j) => j !== i).map((c) => deltaE76(scale[i]!, c)));
    for (let i = 14; i < 33; i++) expect(minDe(i, 33), `slot ${i + 1}`).toBeGreaterThanOrEqual(10);
    expect(minDe(33, 34)).toBeLessThan(10);
  });

  it("extended: no computed hue is a palette token's colour", () => {
    const tokenHexes = new Set(Object.values(TBL_COLORS).map((c) => c.toLowerCase()));
    for (const c of tblColorScale(40, { extended: true }).slice(14)) expect(tokenHexes.has(c.toLowerCase())).toBe(false);
  });

  it("extended: in-gamut hues hit the house L*/chroma; the five sRGB-clipped blue-greens are paler and lighter", () => {
    const L = d3.mean(BASE, (c: string) => d3.lch(c).l)!;
    const C = d3.mean(BASE, (c: string) => d3.lch(c).c)!;
    const CLIPPED = new Set([16, 18, 22, 26, 29]);
    const scale = tblColorScale(33, { extended: true });
    for (let slot = 15; slot <= 33; slot++) {
      const hex = scale[slot - 1]!;
      const lch = d3.lch(hex);
      // Unclipped, the colour is what the target asked for: re-aiming at its own hue round-trips.
      const target = d3.lch(L, C, lch.h);
      const inGamut = [target.rgb().r, target.rgb().g, target.rgb().b].every((v) => v >= -0.5 && v <= 255.5);
      expect(inGamut, `slot ${slot} ${hex}`).toBe(!CLIPPED.has(slot));
      if (CLIPPED.has(slot)) {
        expect(lch.c, `slot ${slot} chroma`).toBeLessThan(C - 5);
        expect(lch.l, `slot ${slot} L*`).toBeGreaterThan(L);
        expect(lch.h, `slot ${slot} hue (blue-green)`).toBeGreaterThan(150);
        expect(lch.h, `slot ${slot} hue (blue-green)`).toBeLessThan(250);
      } else {
        expect(Math.abs(lch.l - L), `slot ${slot} L*`).toBeLessThan(0.5);
        expect(Math.abs(lch.c - C), `slot ${slot} chroma`).toBeLessThan(0.5);
      }
    }
  });

  it("extended: slots 15-33 are pinned (a change here recolours published figures)", () => {
    expect(tblColorScale(33, { extended: true }).slice(14)).toEqual([
      "#c25747", "#008f6c", "#8d770f", "#008bb9", "#c84c77", "#4f78d3", "#b3632e", "#008f8c", "#b357a7",
      "#708014", "#c75159", "#008e59", "#816cca", "#9d7018", "#008daa", "#c44e8a", "#4c872a", "#127ed4",
      "#a45eb6",
    ]);
  });

  it("extended: deterministic, and extendedHue(0) is pinned", () => {
    expect(tblColorScale(40, { extended: true })).toEqual(tblColorScale(40, { extended: true }));
    expect(extendedHue(0)).toBe("#c25747");
    // A longer scale extends a shorter one; it never reshuffles it.
    expect(tblColorScale(40, { extended: true }).slice(0, 25)).toEqual(tblColorScale(25, { extended: true }));
  });

  it("extended: hexes stay distinct through slot 900, past the point where ΔE 10 runs out", () => {
    const scale = tblColorScale(900, { extended: true });
    expect(new Set(scale.map((c) => c.toLowerCase())).size).toBe(900);
    for (const c of scale) expect(c).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it("extended: a scale far longer than the hue circle holds still terminates", () => {
    expect(tblColorScale(2000, { extended: true }).length).toBe(2000);
  });
});

describe("buildColorMap palette option", () => {
  const names = keys(16);
  it("absent: the 15th series takes the 8th series' colour", () => {
    const m = buildColorMap(names, undefined, undefined);
    expect(m.get("s15")).toBe(m.get("s08"));
    expect(buildColorMap(names, undefined, undefined, {})).toEqual(m);
  });

  it("extended: the 15th and 16th series take extendedHue(0) and (1)", () => {
    const m = buildColorMap(names, undefined, undefined, { palette: "extended" });
    expect(m.get("s15")).toBe(extendedHue(0));
    expect(m.get("s16")).toBe(extendedHue(1));
    expect(m.get("s01")).toBe(BASE[0]);
  });

  it("extended + paletteOrder: the slot is the series' position in paletteOrder", () => {
    const m = buildColorMap(["s16"], undefined, names, { palette: "extended" });
    expect(m.get("s16")).toBe(extendedHue(1));
  });
});

describe("palette: extended on a chart", () => {
  const names = keys(20);
  const rows = rowsOf(names);

  it("a 20-series line chart paints series 15-20 with extendedHue(0..5)", () => {
    const { svg, colors } = renderChart(line({ palette: "extended" }), rows);
    const drawn = strokes(svg);
    for (let j = 0; j < 6; j++) {
      const s = names[14 + j]!;
      expect(colors.get(s)).toBe(extendedHue(j));
      expect(drawn.get(s)).toBe(extendedHue(j).toLowerCase());
    }
    expect(drawn.get("s01")).toBe(BASE[0]!.toLowerCase());
    expect(drawn.get("s08")).toBe(LIGHT[0]!.toLowerCase());
  });

  it("without palette, series 15 is drawn in series 8's colour (unchanged)", () => {
    const drawn = strokes(renderChart(line(), rows).svg);
    expect(drawn.get("s15")).toBe(drawn.get("s08"));
    expect(drawn.get("s15")).toBe(LIGHT[0]!.toLowerCase());
  });

  it("legend rows carry the extended colours", () => {
    const { legendItems } = renderChart(line({ palette: "extended" }), rows);
    expect(legendItems!.find((r) => r.series === "s15")!.color).toBe(extendedHue(0));
  });

  it("PNG export paints the extended colours too", () => {
    const drawn = strokes(buildExportSvg(line({ palette: "extended" }), rows));
    expect(drawn.get("s15")).toBe(extendedHue(0).toLowerCase());
    expect(drawn.get("s20")).toBe(extendedHue(5).toLowerCase());
  });

  it("series_colors still wins over an extended slot", () => {
    const { svg, colors } = renderChart(line({ palette: "extended", series_colors: { s15: "violet-700" } }), rows);
    expect(colors.get("s15")).toBe(tokens.scales.violet["700"]);
    expect(strokes(svg).get("s15")).toBe(tokens.scales.violet["700"].toLowerCase());
    // The override takes no slot from anyone else: s16 keeps its own.
    expect(colors.get("s16")).toBe(extendedHue(1));
  });

  it("a bar chart with 16 series honours it", () => {
    const spec = { ...line({ palette: "extended" }), chartType: "bar", xAxisType: "categorical" } as unknown as ChartSpec;
    const { colors } = renderChart(spec, rowsOf(keys(16)));
    expect(colors.get("s16")).toBe(extendedHue(1));
  });

  for (const chartType of ["scatter", "area", "stacked", "dotplot"]) {
    it(`a ${chartType} chart with 16 series honours it`, () => {
      const xAxisType = chartType === "scatter" || chartType === "area" ? "numeric" : "categorical";
      const spec = { ...line({ palette: "extended" }), chartType, xAxisType } as unknown as ChartSpec;
      const { colors } = renderChart(spec, rowsOf(keys(16)));
      expect(colors.get("s15")).toBe(extendedHue(0));
      const { colors: plain } = renderChart({ ...spec, palette: undefined } as ChartSpec, rowsOf(keys(16)));
      expect(plain.get("s15")).toBe(LIGHT[0]);
    });
  }

  it("small multiples: series 16 is the same colour in every pane, the figure legend and the export", () => {
    const series = keys(16);
    // Pane "b" lacks s01, so a position-in-pane assignment would shift s16 a slot.
    const figRows = [
      ...rowsOf(series, { region: "a" }),
      ...rowsOf(series.slice(1), { region: "b" }),
    ];
    const spec = line({
      palette: "extended",
      columns: { x: "time", value: "value", series: "series", facet: "region" },
      small_multiples: { columns: 2 },
    });
    const fig = renderFigure(spec, figRows);
    expect(fig.panes.length).toBe(2);
    const want = extendedHue(1).toLowerCase();
    for (const pane of fig.panes) expect(strokes(pane.svg!).get("s16")).toBe(want);
    expect(fig.legendItems!.find((r) => r.series === "s16")!.color!.toLowerCase()).toBe(want);
    expect(fig.colors.get("s16")!.toLowerCase()).toBe(want);
    const exported = buildExportSvg(spec, figRows);
    const s16 = [...exported.querySelectorAll('g[aria-label="line"] path[data-series="s16"]')];
    expect(s16.length).toBe(2);
    for (const p of s16) expect(p.getAttribute("stroke")!.toLowerCase()).toBe(want);
  });

  it("a timeline with 16 series honours it", () => {
    const tlRows = keys(16).map((s, i) => ({ date: String(2000 + i), title: `e${i}`, kind: s })) as unknown as TidyRow[];
    const spec = {
      chartType: "timeline", title: "t", xAxisType: "temporal", data: "d.csv",
      columns: { x: "date", label: "title", series: "kind" }, palette: "extended",
    } as unknown as ChartSpec;
    expect(validateSpec(spec).errors).toEqual([]);
    const { colors, svg } = renderChart(spec, tlRows, { width: 900 });
    expect(colors.get("s15")).toBe(extendedHue(0));
    expect(svg.outerHTML.toLowerCase()).toContain(extendedHue(0).toLowerCase());
    const { colors: plain } = renderChart({ ...spec, palette: undefined } as ChartSpec, tlRows, { width: 900 });
    expect(plain.get("s15")).toBe(LIGHT[0]);
  });

  it("a treemap with 16 groups honours it, filling a computed group's tiles flat", () => {
    const groups = keys(16);
    const tmRows = groups.flatMap((g, i) => [
      { category: `${g}-a`, amount: String(100 - i), group: g },
      { category: `${g}-b`, amount: String(50 - i), group: g },
    ]) as unknown as TidyRow[];
    const spec = {
      chartType: "treemap", title: "t", xAxisType: "categorical", data: "d.csv",
      columns: { x: "category", value: "amount", series: "group" }, palette: "extended",
    } as unknown as ChartSpec;
    expect(validateSpec(spec).errors).toEqual([]);
    const { colors, svg } = renderChart(spec, tmRows, { width: 920 });
    expect(colors.get("s16")).toBe(extendedHue(1));
    const fills = [...svg.querySelectorAll("g[role=img]")]
      .filter((g) => (g.getAttribute("aria-label") ?? "").includes("s16-"))
      .map((g) => g.querySelector("rect")!.getAttribute("fill")!.toLowerCase());
    expect(fills).toEqual([extendedHue(1).toLowerCase(), extendedHue(1).toLowerCase()]);
    const flat = renderChart({ ...spec, treemap: { shading: "none" } } as unknown as ChartSpec, tmRows, { width: 920 });
    const flatFills = [...flat.svg.querySelectorAll("g[role=img]")]
      .filter((g) => (g.getAttribute("aria-label") ?? "").includes("s16-"))
      .map((g) => g.querySelector("rect")!.getAttribute("fill")!.toLowerCase());
    expect(flatFills).toEqual([extendedHue(1).toLowerCase(), extendedHue(1).toLowerCase()]);
    // A house-palette group still shades within its band, so the flat fill above is the computed hue's doing.
    const blue = [...svg.querySelectorAll("g[role=img]")]
      .filter((g) => (g.getAttribute("aria-label") ?? "").includes("s01-"))
      .map((g) => g.querySelector("rect")!.getAttribute("fill")!.toLowerCase());
    expect(new Set(blue).size).toBe(2);
  });
});

describe("palette validation", () => {
  it("accepts palette: extended", () => {
    expect(validateSpec(line({ palette: "extended" })).errors).toEqual([]);
  });

  for (const bad of ["Extended", "default", "", 1, true]) {
    it(`rejects palette: ${JSON.stringify(bad)}`, () => {
      const res = validateSpec(line({ palette: bad }));
      expect(res.valid).toBe(false);
      expect(res.errors.join("\n")).toContain("palette");
    });
  }
});
