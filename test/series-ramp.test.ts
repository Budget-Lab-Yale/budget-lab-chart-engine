// @vitest-environment jsdom
//
// `series_ramp: <hue>`: ordered series take evenly spaced shades of one hue, lightest (tier 100)
// first and darkest (tier 700) last. Up to seven series use tonal tiers only; more get CIELAB
// in-between shades the engine computes. A `series_colors` entry takes no ramp position. Absent,
// nothing changes.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { rampScale, tblColorScale, TBL_COLORS } from "../src/engine/palette";
import { buildColorMap } from "../src/engine/color-map";
import { validateSpec } from "../src/spec/validate";
import { tokens } from "../src/theme/tokens";
import { d3 } from "../src/engine/vendor";
import { TBL } from "../src/engine/theme";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const scale = (hue: string): Record<string, string> => (tokens.scales as Record<string, Record<string, string>>)[hue]!;
const tiers = (hue: string, ts: number[]): string[] => ts.map((t) => scale(hue)[String(t)]!);
const BLUE = tiers("blue", [100, 200, 300, 400, 500, 600, 700]);
const TOKEN_HEXES = new Set(Object.values(TBL_COLORS).map((c) => c.toLowerCase()));

const YEARS = ["2020", "2021", "2022"];
const keys = (n: number): string[] => Array.from({ length: n }, (_, i) => `s${String(i + 1).padStart(2, "0")}`);
const rowsOf = (series: string[], extra: Record<string, string> = {}): TidyRow[] =>
  series.flatMap((s, si) => YEARS.map((time, i) => ({ time, series: s, value: String(si + i + 1), ...extra }))) as unknown as TidyRow[];

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "t",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    ...extra,
  }) as unknown as ChartSpec;

/** Each series' line stroke, read from the drawn paths. */
const strokes = (svg: Element): Map<string, string> => {
  const m = new Map<string, string>();
  for (const p of svg.querySelectorAll('g[aria-label="line"] path[data-series]')) {
    m.set(p.getAttribute("data-series")!, p.getAttribute("stroke")!.toLowerCase());
  }
  return m;
};

const lc = (xs: string[]): string[] => xs.map((x) => x.toLowerCase());

describe("rampScale", () => {
  it("7 shades are tiers 100..700 exactly", () => {
    expect(rampScale("blue", 7)).toEqual(BLUE);
  });

  it("3 shades are tiers 100, 400, 700", () => {
    expect(rampScale("blue", 3)).toEqual(tiers("blue", [100, 400, 700]));
  });

  it("1 shade is tier 400", () => {
    expect(rampScale("blue", 1)).toEqual(tiers("blue", [400]));
  });

  it("2 to 7 shades take tiers at round(i * 6 / (n - 1)), all tokens", () => {
    expect(rampScale("green", 2)).toEqual(tiers("green", [100, 700]));
    expect(rampScale("green", 5)).toEqual(tiers("green", [100, 300, 400, 600, 700]));
    for (let n = 1; n <= 7; n++) {
      for (const c of rampScale("red", n)) expect(TOKEN_HEXES.has(c.toLowerCase()), `n=${n} ${c}`).toBe(true);
    }
  });

  it("12 shades: tier 100 first, tier 700 last, L* strictly decreasing", () => {
    const r = rampScale("blue", 12);
    expect(r.length).toBe(12);
    expect(r[0]).toBe(BLUE[0]);
    expect(r[11]).toBe(BLUE[6]);
    for (let i = 1; i < r.length; i++) expect(d3.lab(r[i]!).l, `shade ${i}`).toBeLessThan(d3.lab(r[i - 1]!).l);
  });

  it("every n from 2 to 20: each shade darker than the one before", () => {
    for (let n = 2; n <= 20; n++) {
      const r = rampScale("rose", n);
      for (let i = 1; i < n; i++) expect(d3.lab(r[i]!).l, `n=${n} shade ${i}`).toBeLessThan(d3.lab(r[i - 1]!).l);
    }
  });

  it("more than 7: a position on a tier is that tier; between tiers it is the CIELAB interpolation (not a token)", () => {
    // n = 13: position p = i / 2, so even i land on tiers and odd i halfway between two.
    const r = rampScale("violet", 13);
    const V = tiers("violet", [100, 200, 300, 400, 500, 600, 700]);
    for (let i = 0; i < 13; i += 2) expect(r[i]).toBe(V[i / 2]);
    const mid = d3.color(d3.interpolateLab(V[0]!, V[1]!)(0.5))!.formatHex().toUpperCase();
    expect(r[1]).toBe(mid);
    expect(TOKEN_HEXES.has(r[1]!.toLowerCase())).toBe(false);
    // n = 8: p = i * 6 / 7, so only the ends are tiers.
    const r8 = rampScale("violet", 8);
    expect(r8[0]).toBe(V[0]);
    expect(r8[7]).toBe(V[6]);
    const p = 6 / 7;
    expect(r8[1]).toBe(d3.color(d3.interpolateLab(V[0]!, V[1]!)(p))!.formatHex().toUpperCase());
  });

  it("aliases resolve to their hue", () => {
    expect(rampScale("purple", 7)).toEqual(rampScale("violet", 7));
    expect(rampScale("brown", 9)).toEqual(rampScale("russet", 9));
  });

  it("throws on an unknown hue or a non-positive n", () => {
    expect(() => rampScale("navy", 3)).toThrow();
    expect(() => rampScale("blue", 0)).toThrow();
  });
});

describe("buildColorMap ramp option", () => {
  it("positions follow the series list, lightest first", () => {
    const m = buildColorMap(keys(7), undefined, undefined, { ramp: "blue" });
    expect(keys(7).map((s) => m.get(s))).toEqual(BLUE);
  });

  it("a series_colors entry takes no position", () => {
    const m = buildColorMap(["all", ...keys(3)], { all: "black" }, undefined, { ramp: "blue" });
    expect(m.get("all")).toBe(TBL_COLORS.black);
    expect(keys(3).map((s) => m.get(s))).toEqual(tiers("blue", [100, 400, 700]));
  });

  it("paletteOrder decides the positions and the count", () => {
    // A pane holding only s03 of a 3-series figure: s03 keeps the figure's darkest shade, not tier 400.
    const m = buildColorMap(["s03"], undefined, keys(3), { ramp: "blue" });
    expect(m.get("s03")).toBe(scale("blue")["700"]);
  });

  it("absent: the house palette, unchanged", () => {
    expect(buildColorMap(keys(7), undefined, undefined, {})).toEqual(buildColorMap(keys(7)));
    expect([...buildColorMap(keys(7)).values()]).toEqual(tblColorScale(7));
  });
});

describe("series_ramp on a chart", () => {
  it("a 7-series line chart with series_order paints light to dark in series_order", () => {
    const order = keys(7).reverse();
    const { svg, colors, legendItems } = renderChart(line({ series_ramp: "blue", series_order: order }), rowsOf(keys(7)));
    const drawn = strokes(svg);
    expect(order.map((s) => drawn.get(s))).toEqual(lc(BLUE));
    expect(order.map((s) => colors.get(s))).toEqual(BLUE);
    expect(legendItems!.map((r) => r.color)).toEqual(BLUE);
  });

  it("without series_order the ramp follows the data order", () => {
    const data = ["c", "a", "b"];
    const { colors } = renderChart(line({ series_ramp: "green" }), rowsOf(data));
    expect(data.map((s) => colors.get(s))).toEqual(tiers("green", [100, 400, 700]));
  });

  it("series_colors override: Overall black, the other 7 series take the 7 tiers", () => {
    const names = ["Overall", ...keys(7)];
    const { svg, colors } = renderChart(
      line({ series_ramp: "blue", series_colors: { Overall: "black" } }),
      rowsOf(names),
    );
    expect(colors.get("Overall")).toBe(TBL_COLORS.black);
    expect(keys(7).map((s) => colors.get(s))).toEqual(BLUE);
    expect(strokes(svg).get("Overall")).toBe(TBL_COLORS.black!.toLowerCase());
  });

  it("12 series: ends are tiers 100 and 700, the shades between are computed", () => {
    const { colors } = renderChart(line({ series_ramp: "amber" }), rowsOf(keys(12)));
    expect(keys(12).map((s) => colors.get(s))).toEqual(rampScale("amber", 12));
    expect(colors.get("s01")).toBe(scale("amber")["100"]);
    expect(colors.get("s12")).toBe(scale("amber")["700"]);
  });

  it("a single series is tier 400", () => {
    const { colors, svg } = renderChart(line({ series_ramp: "blue" }), rowsOf(["only"]));
    expect(colors.get("only")).toBe(scale("blue")["400"]);
    expect(strokes(svg).get("only")).toBe(scale("blue")["400"]!.toLowerCase());
  });

  it("an alias paints its hue", () => {
    const { colors } = renderChart(line({ series_ramp: "pink" }), rowsOf(keys(3)));
    expect(keys(3).map((s) => colors.get(s))).toEqual(tiers("rose", [100, 400, 700]));
  });

  it("absent: the house palette (unchanged)", () => {
    const { colors } = renderChart(line(), rowsOf(keys(3)));
    expect(keys(3).map((s) => colors.get(s))).toEqual(tblColorScale(3));
  });

  it("PNG export paints the ramp too", () => {
    const drawn = strokes(buildExportSvg(line({ series_ramp: "blue" }), rowsOf(keys(7))));
    expect(keys(7).map((s) => drawn.get(s))).toEqual(lc(BLUE));
  });

  for (const chartType of ["bar", "stacked"]) {
    it(`a ${chartType} chart honours it, marks and legend`, () => {
      const spec = { ...line({ series_ramp: "red" }), chartType, xAxisType: "categorical" } as unknown as ChartSpec;
      const { colors, svg, legendItems } = renderChart(spec, rowsOf(keys(3)));
      const want = tiers("red", [100, 400, 700]);
      expect(keys(3).map((s) => colors.get(s))).toEqual(want);
      expect(legendItems!.map((r) => r.color)).toEqual(want);
      const fills = new Set([...svg.querySelectorAll("rect[fill]")].map((r) => r.getAttribute("fill")!.toLowerCase()));
      for (const c of lc(want)) expect(fills.has(c), c).toBe(true);
    });
  }

  for (const chartType of ["scatter", "area", "dotplot"]) {
    it(`a ${chartType} chart honours it`, () => {
      const xAxisType = chartType === "dotplot" ? "categorical" : "numeric";
      const spec = { ...line({ series_ramp: "green" }), chartType, xAxisType } as unknown as ChartSpec;
      const { colors } = renderChart(spec, rowsOf(keys(3)));
      expect(keys(3).map((s) => colors.get(s))).toEqual(tiers("green", [100, 400, 700]));
    });
  }

  it("small multiples: a series has the same shade in every pane, the figure legend and the export", () => {
    const series = keys(3);
    // Pane "b" lacks s01, so ramping each pane's own series would give s03 a different shade.
    const figRows = [...rowsOf(series, { region: "a" }), ...rowsOf(series.slice(1), { region: "b" })];
    const spec = line({
      series_ramp: "blue",
      columns: { x: "time", value: "value", series: "series", facet: "region" },
      small_multiples: { columns: 2 },
    });
    const fig = renderFigure(spec, figRows);
    expect(fig.panes.length).toBe(2);
    const want = tiers("blue", [100, 400, 700]).map((c) => c.toLowerCase());
    for (const pane of fig.panes) {
      const drawn = strokes(pane.svg!);
      expect(drawn.get("s02")).toBe(want[1]);
      expect(drawn.get("s03")).toBe(want[2]);
    }
    expect(fig.legendItems!.map((r) => r.color!.toLowerCase())).toEqual(want);
    const exported = buildExportSvg(spec, figRows);
    const s03 = [...exported.querySelectorAll('g[aria-label="line"] path[data-series="s03"]')];
    expect(s03.length).toBe(2);
    for (const p of s03) expect(p.getAttribute("stroke")!.toLowerCase()).toBe(want[2]);
  });

  it("a timeline honours it", () => {
    const tlRows = keys(3).map((s, i) => ({ date: String(2000 + i), title: `e${i}`, kind: s })) as unknown as TidyRow[];
    const spec = {
      chartType: "timeline", title: "t", xAxisType: "temporal", data: "d.csv",
      columns: { x: "date", label: "title", series: "kind" }, series_ramp: "violet",
    } as unknown as ChartSpec;
    expect(validateSpec(spec).errors).toEqual([]);
    const { colors, svg } = renderChart(spec, tlRows, { width: 900 });
    expect(keys(3).map((s) => colors.get(s))).toEqual(tiers("violet", [100, 400, 700]));
    expect(svg.outerHTML.toLowerCase()).toContain(scale("violet")["700"]!.toLowerCase());
  });
});

describe("series_ramp: stacked segment labels", () => {
  // Distinct values so each label names its series: s01 10s, s02 20s, s03 30s.
  const rows = ["A", "B"].flatMap((cat, ci) =>
    keys(3).map((s, si) => ({ cat, series: s, value: String((si + 1) * 10 + ci) })),
  ) as unknown as TidyRow[];
  const spec = {
    chartType: "stacked", title: "t", data: "d.csv", xAxisType: "categorical",
    columns: { x: "cat", value: "value", series: "series" },
    valueLabels: { show: true },
  } as unknown as ChartSpec;
  /** Label text → its fill (Plot hoists a constant fill onto the group). */
  const labelFills = (svg: Element): Map<string, string> => {
    const m = new Map<string, string>();
    for (const g of svg.querySelectorAll("g.tbl-segment-label")) {
      for (const t of g.querySelectorAll("text")) {
        m.set(t.textContent!, (t.getAttribute("fill") ?? g.getAttribute("fill"))!.toLowerCase());
      }
    }
    return m;
  };
  const heading = TBL.color.heading.toLowerCase();

  it("light shades get heading-colour text, darker ones white, live and in the PNG export", () => {
    const ramped = { ...spec, series_ramp: "blue" } as ChartSpec;
    for (const svg of [renderChart(ramped, rows).svg, buildExportSvg(ramped, rows)]) {
      const fills = labelFills(svg);
      expect(fills.get("10")).toBe(heading); // s01: tier 100
      expect(fills.get("20")).not.toBe(heading); // s02: tier 400
      expect(fills.get("30")).not.toBe(heading); // s03: tier 700
      expect(fills.get("30")).toMatch(/^(#fff|#ffffff|white)$/);
    }
    // One bar, value 100 + i for series i, so each label names its series.
    const oneBar = (n: number): TidyRow[] =>
      keys(n).map((s, i) => ({ cat: "A", series: s, value: String(100 + i) })) as unknown as TidyRow[];
    // Seven series: tiers 100 and 200 dark text, tier 300 on white.
    const f7 = labelFills(renderChart({ ...ramped, series_ramp: "green" } as ChartSpec, oneBar(7), { height: 900 }).svg);
    expect([f7.get("100"), f7.get("101"), f7.get("102")]).toEqual([heading, heading, "#ffffff"]);
    // Thirteen: the computed shades up to tier 200 are dark text; the one between 200 and 300 is white.
    const f13 = labelFills(renderChart({ ...ramped, series_ramp: "green" } as ChartSpec, oneBar(13), { height: 1600 }).svg);
    expect([f13.get("101"), f13.get("102"), f13.get("103")]).toEqual([heading, heading, "#ffffff"]);
  });

  it("without series_ramp each label follows its own segment: navy on amber, white on blue; both inks on a hatch count", () => {
    const colored = { ...spec, series_colors: { s01: "amber", s02: "blue", s03: "rose" } } as unknown as ChartSpec;
    const inks = (s: ChartSpec): (string | undefined)[][] =>
      [renderChart(s, rows).svg, buildExportSvg(s, rows)].map((svg) => ["10", "20", "30"].map((k) => labelFills(svg).get(k)));
    for (const got of inks(colored)) expect(got).toEqual([heading, "#ffffff", "#ffffff"]);
    // Hatched, the darker band is under the text too: navy on blue-200, but white once it is hatched.
    const light = { ...spec, series_colors: { s01: "blue", s02: "blue-200", s03: "blue" } } as unknown as ChartSpec;
    for (const got of inks(light)) expect(got[1]).toBe(heading);
    for (const got of inks({ ...light, series_patterns: { s02: "/" } } as unknown as ChartSpec)) expect(got[1]).toBe("#ffffff");
  });

  it("a barStack.mono stack of few series, all of them dark shades, has white labels", () => {
    const mono = { ...spec, barStack: { mono: { base: "blue" } } } as unknown as ChartSpec;
    for (const svg of [renderChart(mono, rows).svg, buildExportSvg(mono, rows)]) {
      expect(["10", "20", "30"].map((k) => labelFills(svg).get(k))).toEqual(["#ffffff", "#ffffff", "#ffffff"]);
    }
  });
});

describe("series_ramp with section_order", () => {
  it("a series found only in a left-out section keeps its ramp position, so the drawn series stop short of 700", () => {
    const rows = [
      ...keys(4).map((s, i) => ({ sec: "Keep", bar: "A", series: s, value: String(10 + i) })),
      { sec: "Drop", bar: "B", series: "s05", value: "5" },
    ] as unknown as TidyRow[];
    const spec = {
      chartType: "stacked", orientation: "horizontal", title: "t", data: "d.csv", xAxisType: "categorical",
      columns: { x: "bar", value: "value", series: "series", section: "sec" },
      section_order: ["Keep"], series_ramp: "blue",
    } as unknown as ChartSpec;
    const { colors, legendItems } = renderChart(spec, rows);
    expect(keys(4).map((s) => colors.get(s))).toEqual(tiers("blue", [100, 300, 400, 600]));
    expect(legendItems!.map((r) => r.series)).toEqual(keys(4));
  });
});

describe("series_ramp validation", () => {
  for (const hue of ["blue", "amber", "violet", "green", "red", "rose", "russet", "purple", "pink", "yellow", "brown"]) {
    it(`accepts ${hue}`, () => {
      expect(validateSpec(line({ series_ramp: hue })).errors).toEqual([]);
    });
  }

  for (const bad of ["navy", "Blue", "blue-400", "#0072B2", "", 1]) {
    it(`rejects ${JSON.stringify(bad)}`, () => {
      const res = validateSpec(line({ series_ramp: bad }));
      expect(res.valid).toBe(false);
      expect(res.errors.join("\n")).toContain("series_ramp");
    });
  }

  it("rejects series_ramp with palette: extended", () => {
    const res = validateSpec(line({ series_ramp: "blue", palette: "extended" }));
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/series_ramp.*palette: extended/);
  });

  it("rejects series_ramp with barStack.mono", () => {
    const spec = { ...line({ series_ramp: "blue", barStack: { mono: { base: "blue" } } }), chartType: "stacked", xAxisType: "categorical" };
    const res = validateSpec(spec);
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/series_ramp.*barStack\.mono/);
  });

  it("rejects series_ramp on a treemap", () => {
    const spec = {
      chartType: "treemap", title: "t", xAxisType: "categorical", data: "d.csv",
      columns: { x: "category", value: "amount", series: "group" }, series_ramp: "blue",
    };
    const res = validateSpec(spec);
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toContain(`series_ramp is not supported on chartType "treemap"`);
  });
});
