// @vitest-environment jsdom
//
// Title selectors that filter the drawn rows by a column (`title_selectors.<key>.column`, option
// `all: true`). Selecting option `id` keeps the rows whose `column` cell is exactly `id` plus the rows
// whose cell is blank (empty or missing); an `all` option keeps every row; several filtering
// selectors combine with AND. A continuous x-axis spans every row and the value axis every selection
// (test/selector-filter-union.test.ts), so they do not move between options; a categorical axis
// follows the filtered rows. Colours are assigned over the
// full series list, so a series keeps its colour across options. The PNG export draws the selection
// it is given. A selector without `column` leaves the rows alone.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { filterRowsBySelections, resolveSelections } from "../src/spec/title";
import { validateChart, validateChartData } from "../src/spec/validate";
import { resolveColor, tblColorScale } from "../src/engine/palette";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const BASE = tblColorScale(3).map((c) => c.toLowerCase());
const YEARS = ["2020", "2021", "2022"];

/** Overall has a blank sector (shown under every option); A is sector a (values ~100); B is
 *  sector b (values ~1). Listed Overall, A, B, so palette positions are 0, 1, 2. */
const ROWS: TidyRow[] = [
  ...YEARS.map((time, i) => ({ time, series: "Overall", sector: "", value: String(50 + i) })),
  ...YEARS.map((time, i) => ({ time, series: "A", sector: "a", value: String(100 + i) })),
  ...YEARS.map((time, i) => ({ time, series: "B", sector: "b", value: String(1 + i) })),
];

const SECTOR = {
  column: "sector",
  options: [
    { id: "all", label: "all industries", all: true },
    { id: "a", label: "Sector A" },
    { id: "b", label: "Sector B" },
  ],
};

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "Hires in {sector}",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    title_selectors: { sector: SECTOR },
    ...extra,
  }) as unknown as ChartSpec;

const linePaths = (svg: Element): Element[] => [...svg.querySelectorAll('g[aria-label="line"] path[data-series]')];
const strokeOf = (p: Element): string =>
  (p.getAttribute("stroke") ?? p.closest('g[aria-label="line"]')?.getAttribute("stroke") ?? "").toLowerCase();
const strokes = (svg: Element): Map<string, string> =>
  new Map(linePaths(svg).map((p) => [p.getAttribute("data-series")!, strokeOf(p)]));
const drawn = (svg: Element): string[] => [...strokes(svg).keys()].sort();
const yDomain = (svg: SVGSVGElement): number[] => [...((svg as any).scale("y").domain as number[])];
const xDomain = (svg: SVGSVGElement): number[] =>
  [...((svg as any).scale("x").domain as Array<number | Date>)].map((v) => +v);
const legendSeries = (items: Array<{ series: string }> | null): string[] => (items ?? []).map((r) => r.series);

describe("filterRowsBySelections", () => {
  const spec = line();
  const rows: TidyRow[] = [
    { series: "Overall", sector: "" },
    { series: "A", sector: "a" },
    { series: "B", sector: "b" },
  ];

  it("filter keeps tagged + blank: selection b keeps Overall and B", () => {
    expect(filterRowsBySelections(spec, rows, { sector: "b" }).map((r) => r.series)).toEqual(["Overall", "B"]);
  });

  it("a missing cell is blank; a whitespace-only cell is not", () => {
    const r: TidyRow[] = [{ series: "Missing" }, { series: "Space", sector: " " }, { series: "B", sector: "b" }];
    expect(filterRowsBySelections(spec, r, { sector: "b" }).map((x) => x.series)).toEqual(["Missing", "B"]);
  });

  it("matching is exact: case- and whitespace-sensitive", () => {
    const r: TidyRow[] = [{ series: "U", sector: "B" }, { series: "P", sector: "b " }, { series: "B", sector: "b" }];
    expect(filterRowsBySelections(spec, r, { sector: "b" }).map((x) => x.series)).toEqual(["B"]);
  });

  it("all option keeps every row", () => {
    expect(filterRowsBySelections(spec, rows, { sector: "all" }).map((r) => r.series)).toEqual(["Overall", "A", "B"]);
  });

  it("two selectors AND: a row is kept only if every filtering selector keeps it", () => {
    const two = line({
      title: "{sector} {region}",
      title_selectors: {
        sector: SECTOR,
        region: { column: "region", options: [{ id: "n" }, { id: "s" }] },
      },
    });
    const r: TidyRow[] = [
      { id: "1", sector: "a", region: "n" },
      { id: "2", sector: "a", region: "s" },
      { id: "3", sector: "b", region: "n" },
      { id: "4", sector: "", region: "n" },
      { id: "5", sector: "a", region: "" },
    ];
    expect(filterRowsBySelections(two, r, { sector: "a", region: "n" }).map((x) => x.id)).toEqual(["1", "4", "5"]);
  });

  it("no column ⇒ same array (identity), title_selectors or not", () => {
    const noColumn = line({ title_selectors: { k: { options: [{ id: "x" }, { id: "y" }] } }, title: "t {k}" });
    expect(filterRowsBySelections(noColumn, rows, { k: "x" })).toBe(rows);
    const plain = line({ title_selectors: undefined, title: "t" });
    expect(filterRowsBySelections(plain, rows, {})).toBe(rows);
  });
});

describe("renderChart with a filtering selector", () => {
  it("draws only the active option's rows plus the blank-cell rows", () => {
    const { svg } = renderChart(line(), ROWS, { selections: { sector: "b" } });
    expect(drawn(svg)).toEqual(["B", "Overall"]);
  });

  it("absent selections ⇒ the defaults: the first option (here `all`) draws every series", () => {
    expect(drawn(renderChart(line(), ROWS).svg)).toEqual(["A", "B", "Overall"]);
  });

  it("scatter without all: options are only sector codes and the default is the first option", () => {
    const spec = line({
      chartType: "scatter",
      title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } },
    });
    expect(resolveSelections(spec)).toEqual({ sector: "a" });
    const { svg, legendItems } = renderChart(spec, ROWS);
    const series = new Set([...svg.querySelectorAll("[data-series]")].map((e) => e.getAttribute("data-series")));
    expect([...series].sort()).toEqual(["A", "Overall"]);
    expect(legendSeries(legendItems)).toEqual(["Overall", "A"]);
  });

  it("axis fixed across options: the y-domain under a, b and all is the same, and spans every row", () => {
    const svgs = ["a", "b", "all"].map((id) => renderChart(line(), ROWS, { selections: { sector: id } }).svg);
    expect(drawn(svgs[1]!)).toEqual(["B", "Overall"]);
    const domains = svgs.map(yDomain);
    expect(domains[0]).toEqual(domains[2]);
    expect(domains[1]).toEqual(domains[2]);
    // Not the axis Overall + B would get alone (which tops out near 52), so the axis really was forced.
    const alone = yDomain(renderChart(line({ title_selectors: undefined, title: "t" }), ROWS.filter((r) => r.sector !== "a")).svg);
    expect(alone[1]).toBeLessThan(100);
    expect(domains[1]![1]).toBeGreaterThanOrEqual(102);
  });

  it("explicit yAxisPolicy bounds win over the all-rows domain", () => {
    const { svg } = renderChart(line({ yAxisPolicy: { min: 0, max: 10 } }), ROWS, { selections: { sector: "b" } });
    expect(drawn(svg)).toEqual(["B", "Overall"]);
    expect(yDomain(svg)).toEqual([0, 10]);
  });

  it("a continuous x-axis spans every row: B's options keep A's earlier years on the axis", () => {
    const rows: TidyRow[] = [
      ...["2010", "2011", "2012"].map((time, i) => ({ time, series: "A", sector: "a", value: String(i + 1) })),
      ...YEARS.map((time, i) => ({ time, series: "B", sector: "b", value: String(i + 1) })),
    ];
    const spec = line({ title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
    const bSvg = renderChart(spec, rows, { selections: { sector: "b" } }).svg;
    expect(drawn(bSvg)).toEqual(["B"]);
    const b = xDomain(bSvg);
    const a = xDomain(renderChart(spec, rows, { selections: { sector: "a" } }).svg);
    expect(b).toEqual(a);
    expect(b[0]).toBe(2010);
    expect(b[1]).toBe(2022);
  });

  it("a date x-axis spans every row too", () => {
    const rows: TidyRow[] = [
      ...["2010-01-01", "2011-01-01"].map((time, i) => ({ time, series: "A", sector: "a", value: String(i + 1) })),
      ...["2020-01-01", "2021-01-01"].map((time, i) => ({ time, series: "B", sector: "b", value: String(i + 1) })),
    ];
    const spec = line({ xAxisType: "temporal", title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
    const bSvg = renderChart(spec, rows, { selections: { sector: "b" } }).svg;
    expect(drawn(bSvg)).toEqual(["B"]);
    const b = xDomain(bSvg);
    const a = xDomain(renderChart(spec, rows, { selections: { sector: "a" } }).svg);
    expect(b).toEqual(a);
    expect(b[0]).toBe(new Date(2010, 0, 1).getTime());
  });

  it("a categorical x-axis follows the filtered rows", () => {
    const rows: TidyRow[] = [
      { cat: "North", group: "", value: "3" },
      { cat: "East", group: "e", value: "5" },
      { cat: "West", group: "w", value: "40" },
    ];
    const spec = {
      chartType: "bar",
      title: "By {group}",
      data: "d.csv",
      xAxisType: "categorical",
      columns: { x: "cat", value: "value" },
      title_selectors: { group: { column: "group", options: [{ id: "e" }, { id: "w" }] } },
    } as unknown as ChartSpec;
    const e = renderChart(spec, rows, { selections: { group: "e" } }).svg;
    expect([...((e as any).scale("x").domain as string[])]).toEqual(["North", "East"]);
    // The value axis fits every selection: West's 40 (option w) is in the domain under option e.
    expect(yDomain(e)[1]).toBeGreaterThanOrEqual(40);
  });

  it("colour stable across options: B's colour under b equals its colour under all", () => {
    const underB = strokes(renderChart(line(), ROWS, { selections: { sector: "b" } }).svg);
    expect([...underB.keys()].sort()).toEqual(["B", "Overall"]);
    const underAll = strokes(renderChart(line(), ROWS, { selections: { sector: "all" } }).svg);
    expect(underAll.get("B")).toBe(BASE[2]);
    expect(underB.get("B")).toBe(underAll.get("B"));
    expect(underB.get("Overall")).toBe(BASE[0]);
  });

  it("legend shows only visible series under selection b", () => {
    const { legendItems, seriesOrder } = renderChart(line(), ROWS, { selections: { sector: "b" } });
    expect(legendSeries(legendItems)).toEqual(["Overall", "B"]);
    expect(seriesOrder).toEqual(["Overall", "B"]);
  });

  it("series_order still filters and orders; a hidden series keeps its palette position", () => {
    const spec = line({ series_order: ["B", "A", "Overall"] });
    const r = renderChart(spec, ROWS, { selections: { sector: "b" } });
    expect(legendSeries(r.legendItems)).toEqual(["B", "Overall"]);
    // Palette positions follow series_order over every row: B 0, A 1, Overall 2.
    expect(r.colors.get("Overall")!.toLowerCase()).toBe(BASE[2]);
    expect(r.colors.get("B")!.toLowerCase()).toBe(BASE[0]);
  });

  it("series_ramp shades are positioned over the full series list", () => {
    const spec = line({ series_ramp: "blue" });
    const all = renderChart(spec, ROWS, { selections: { sector: "all" } }).colors;
    const a = renderChart(spec, ROWS, { selections: { sector: "a" } }).colors;
    expect([...a.keys()]).toEqual(["Overall", "A"]);
    // A is the middle of three shades; ramped over its own two series it would take the darkest.
    expect(a.get("A")).toBe(all.get("A"));
    expect(a.get("A")).not.toBe(all.get("B"));
    expect(a.get("Overall")).toBe(all.get("Overall"));
  });

  it("the accent applies to the FILTERED series set: one series left takes it, two do not", () => {
    const RED = resolveColor("red")!.toLowerCase();
    const tagged = ROWS.filter((r) => r.sector !== "");
    const spec = line({
      title_selectors: { sector: { column: "sector", options: [{ id: "a", color: "red" }, { id: "b", color: "red" }] } },
    });
    const one = renderChart(spec, tagged, { selections: { sector: "b" }, accentColor: RED });
    expect(strokes(one.svg).get("B")).toBe(RED);
    const two = renderChart(spec, ROWS, { selections: { sector: "b" }, accentColor: RED });
    expect(strokes(two.svg).get("B")).toBe(BASE[2]);
  });

  it("all-tagged rows (AI-tracker style, no blank cells) draw only the active option's rows", () => {
    const tagged = ROWS.filter((r) => r.sector !== "");
    const spec = line({ title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
    expect(drawn(renderChart(spec, tagged, { selections: { sector: "b" } }).svg)).toEqual(["B"]);
    expect(drawn(renderChart(spec, tagged).svg)).toEqual(["A"]);
  });

  it("a raw histogram bins every option at the same edges over the same value axis", () => {
    const rows: TidyRow[] = [
      ...[1, 2, 2, 3, 3, 3].map((v) => ({ x: String(v), g: "a" })),
      ...[8, 9, 9, 10].map((v) => ({ x: String(v), g: "b" })),
    ];
    const spec = {
      chartType: "histogram",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns: { x: "x" },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
    } as unknown as ChartSpec;
    const a = renderChart(spec, rows, { selections: { g: "a" } }).svg;
    const b = renderChart(spec, rows, { selections: { g: "b" } }).svg;
    expect(xDomain(a)).toEqual(xDomain(b));
    expect(xDomain(b)[0]).toBeLessThanOrEqual(1);
    expect(yDomain(a)).toEqual(yDomain(b));
    // Same bins, different counts: a's rows fill the low bins, b's the high ones.
    const filled = (svg: SVGSVGElement): string[] =>
      [...svg.querySelectorAll("rect")].filter((r) => +(r.getAttribute("height") ?? 0) > 0).map((r) => r.getAttribute("x")!);
    expect(filled(a).length).toBeGreaterThan(0);
    expect(filled(a)).not.toEqual(filled(b));
  });
});

describe("renderChart with a filtering selector: other axes and channels", () => {
  it("a pre-binned histogram keeps every option's bins on one x range", () => {
    const rows: TidyRow[] = [
      { x0: "0", x1: "1", value: "3", g: "a" },
      { x0: "1", x1: "2", value: "5", g: "a" },
      { x0: "8", x1: "9", value: "2", g: "b" },
    ];
    const spec = {
      chartType: "histogram",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns: { x0: "x0", x1: "x1", value: "value" },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
    } as unknown as ChartSpec;
    const b = renderChart(spec, rows, { selections: { g: "b" } }).svg;
    expect(b.querySelectorAll("rect[data-series]").length).toBe(1);
    expect(xDomain(b)).toEqual(xDomain(renderChart(spec, rows, { selections: { g: "a" } }).svg));
    expect(xDomain(b)).toEqual([0, 9]);
  });

  it("x_ticks: data puts ticks on every row's x values", () => {
    const rows: TidyRow[] = [
      ...["2010", "2015"].map((time) => ({ time, series: "A", sector: "a", value: "1" })),
      ...["2020", "2022"].map((time) => ({ time, series: "B", sector: "b", value: "2" })),
    ];
    const spec = line({
      x_ticks: "data",
      title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } },
    });
    const ticks = [...renderChart(spec, rows, { selections: { sector: "b" } }).svg.querySelectorAll('[aria-label="x-axis tick label"] text')]
      .map((t) => (t.textContent ?? "").trim());
    expect(ticks).toEqual(["2,010", "2,015", "2,020", "2,022"]);
  });

  it("a separate shape channel keeps each shape's marker across options, in the marks and the shape legend", () => {
    const rows: TidyRow[] = [
      { time: "2020", series: "S", kind: "k1", sector: "a", value: "1" },
      { time: "2021", series: "S", kind: "k2", sector: "b", value: "2" },
    ];
    const spec = line({
      chartType: "scatter",
      columns: { x: "time", value: "value", series: "series", shape: "kind" },
      title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } },
    });
    const both = renderChart(line({ ...spec, title_selectors: undefined, title: "t" }), rows);
    const b = renderChart(spec, rows, { selections: { sector: "b" } });
    const symbolOf = (r: typeof b, shape: string): string | undefined =>
      r.symbolScale!.range[r.symbolScale!.domain.indexOf(shape)];
    expect(b.symbolScale!.domain).toEqual(["k2"]);
    expect(symbolOf(b, "k2")).toBe(symbolOf(both, "k2"));
    expect(symbolOf(both, "k2")).not.toBe(symbolOf(both, "k1"));
    expect(b.shapeLegendItems!.map((s) => [s.shape, s.markerSymbol])).toEqual([
      ["k2", both.shapeLegendItems!.find((s) => s.shape === "k2")!.markerSymbol],
    ]);
  });
});

describe("renderFigure with a filtering selector", () => {
  const rows: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => ROWS.map((r) => ({ ...r, pane })));
  const spec = line({
    columns: { x: "time", value: "value", series: "series", facet: "pane" },
    small_multiples: { columns: 2 },
  });

  it("renderFigure filters: every pane draws only Overall and B under b; the figure legend matches", () => {
    const fig = renderFigure(spec, rows, { selections: { sector: "b" } });
    for (const p of fig.panes) expect(drawn(p.svg!)).toEqual(["B", "Overall"]);
    expect(legendSeries(fig.legendItems)).toEqual(["Overall", "B"]);
    expect(strokes(fig.panes[0]!.svg!).get("B")).toBe(BASE[2]);
  });

  it("the shared y-domain is the same under every option", () => {
    const pane = (id: string) => renderFigure(spec, rows, { selections: { sector: id } }).panes[0]!.svg!;
    expect(drawn(pane("b"))).toEqual(["B", "Overall"]);
    const d = (id: string) => yDomain(pane(id));
    expect(d("b")).toEqual(d("all"));
    expect(d("b")[1]).toBeGreaterThanOrEqual(102);
  });

  it("per-pane mode: each pane's y-domain is its own over every row", () => {
    const perPane = line({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2, mode: "per-pane" },
    });
    const panes = (id: string) => renderFigure(perPane, rows, { selections: { sector: id } }).panes;
    for (const p of panes("b")) expect(drawn(p.svg!)).toEqual(["B", "Overall"]);
    const d = (id: string) => panes(id).map((p) => yDomain(p.svg!));
    expect(d("b")).toEqual(d("all"));
    expect(d("b")[0]![1]).toBeGreaterThanOrEqual(102);
  });

  it("a pane the selection keeps no row of is not drawn; the axis still spans its rows", () => {
    const uneven: TidyRow[] = [
      ...ROWS.filter((r) => r.series !== "A").map((r): TidyRow => ({ ...r, pane: "P" })),
      ...ROWS.filter((r) => r.series === "A").map((r): TidyRow => ({ ...r, pane: "Q", value: String(+r.value! * 10) })),
    ];
    const b = renderFigure(spec, uneven, { selections: { sector: "b" } });
    expect(b.panes.map((p) => p.value)).toEqual(["P"]);
    const all = renderFigure(spec, uneven, { selections: { sector: "all" } });
    expect(all.panes.map((p) => p.value)).toEqual(["P", "Q"]);
    expect(yDomain(b.panes[0]!.svg!)).toEqual(yDomain(all.panes[0]!.svg!));
    expect(yDomain(b.panes[0]!.svg!)[1]).toBeGreaterThanOrEqual(1020);
  });

  it("a faceted histogram bins every option at the same edges, in both modes", () => {
    const hrows: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => [
      ...[1, 2, 2, 3].map((v) => ({ x: String(v), g: "a", pane })),
      ...[8, 9, 10].map((v) => ({ x: String(v), g: "b", pane })),
    ]);
    for (const mode of ["shared", "per-pane"]) {
      const hspec = {
        chartType: "histogram",
        title: "{g}",
        data: "d.csv",
        xAxisType: "numeric",
        columns: { x: "x", facet: "pane" },
        small_multiples: { columns: 2, mode },
        title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      } as unknown as ChartSpec;
      const a = renderFigure(hspec, hrows, { selections: { g: "a" } }).panes.map((p) => xDomain(p.svg!));
      const b = renderFigure(hspec, hrows, { selections: { g: "b" } }).panes.map((p) => xDomain(p.svg!));
      expect(a, mode).toEqual(b);
      expect(a[0]![0], mode).toBeLessThanOrEqual(1);
      expect(a[0]![1], mode).toBeGreaterThanOrEqual(10);
    }
  });

  it("a faceted pre-binned histogram keeps each pane's x range under every option", () => {
    const prows: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => [
      { x0: "0", x1: "1", value: "3", g: "a", pane },
      { x0: "8", x1: "9", value: "2", g: "b", pane },
    ]);
    for (const mode of ["shared", "per-pane"]) {
      const hspec = {
        chartType: "histogram",
        title: "{g}",
        data: "d.csv",
        xAxisType: "numeric",
        columns: { x0: "x0", x1: "x1", value: "value", facet: "pane" },
        small_multiples: { columns: 2, mode },
        title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      } as unknown as ChartSpec;
      const b = renderFigure(hspec, prows, { selections: { g: "b" } }).panes;
      expect(b[0]!.svg!.querySelectorAll("rect[data-series]").length, mode).toBe(1);
      for (const p of b) expect(xDomain(p.svg!), mode).toEqual([0, 9]);
    }
  });

  it("a figure left with one series takes the accent", () => {
    const RED = resolveColor("red")!.toLowerCase();
    const tagged = rows.filter((r) => r.sector !== "");
    const fig = renderFigure(spec, tagged, { selections: { sector: "b" }, accentColor: RED });
    expect(fig.colors.get("B")!.toLowerCase()).toBe(RED);
    for (const p of fig.panes) expect(strokes(p.svg!).get("B")).toBe(RED);
  });
});

describe("buildExportSvg with a filtering selector", () => {
  const exportedLegend = (svg: Element): Array<string | null> =>
    [...svg.querySelectorAll("text")].filter((t) => !t.closest('svg[class*="tblchart"]')).map((t) => t.textContent);

  it("export draws the active selection: B's path, not A's, and a legend of Overall and B", () => {
    const svg = buildExportSvg(line(), ROWS, { selections: { sector: "b" } });
    const chart = svg.querySelector("svg.tblchart")!;
    expect(drawn(chart)).toEqual(["B", "Overall"]);
    const labels = exportedLegend(svg);
    expect(labels).toContain("Overall");
    expect(labels).toContain("B");
    expect(labels).not.toContain("A");
    expect(labels).toContain("Hires in Sector B");
  });

  it("export without selections draws the default option", () => {
    const spec = line({ title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
    expect(drawn(buildExportSvg(spec, ROWS).querySelector("svg.tblchart")!)).toEqual(["A", "Overall"]);
  });

  it("a row-sized chart's export height follows the filtered rows", () => {
    const rows: TidyRow[] = ["One", "Two", "Three", "Four", "Five", "Six"].map((cat, i) => ({
      cat,
      group: i < 2 ? "e" : "w",
      value: String(i + 1),
    }));
    const spec = {
      chartType: "bar",
      orientation: "horizontal",
      title: "By {group}",
      data: "d.csv",
      xAxisType: "categorical",
      columns: { x: "cat", value: "value" },
      title_selectors: { group: { column: "group", options: [{ id: "e" }, { id: "w" }] } },
    } as unknown as ChartSpec;
    const h = (id: string) => +buildExportSvg(spec, rows, { selections: { group: id } }).querySelector("svg.tblchart")!.getAttribute("height")!;
    expect(h("e")).toBeLessThan(h("w"));
  });

  it("export of a figure draws the active selection in every pane", () => {
    const rows: TidyRow[] = (["P", "Q"] as const).flatMap((pane) => ROWS.map((r) => ({ ...r, pane })));
    const spec = line({
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2 },
    });
    const panes = [...buildExportSvg(spec, rows, { selections: { sector: "b" } }).querySelectorAll('svg[class*="tblchart"]')];
    expect(panes.length).toBe(2);
    for (const p of panes) expect(drawn(p)).toEqual(["B", "Overall"]);
  });
});

describe("validation of a filtering selector", () => {
  const errorsOf = (spec: ChartSpec, rows: TidyRow[] = ROWS): string[] => validateChart(spec, rows).errors;

  it("a valid filtering selector passes", () => {
    expect(errorsOf(line())).toEqual([]);
  });

  it("missing column: the column must exist in the data", () => {
    const spec = line({ title_selectors: { sector: { ...SECTOR, column: "sectr" } } });
    expect(errorsOf(spec).join("\n")).toMatch(/title_selectors\.sector\.column "sectr".*no such column/);
  });

  it("an option matching no rows is an error (exact match)", () => {
    const spec = line({
      title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "B" }] } },
    });
    expect(errorsOf(spec).join("\n")).toMatch(/title_selectors\.sector: option "B" matches no row/);
  });

  it("two all options are an error", () => {
    const spec = line({
      title_selectors: { sector: { column: "sector", options: [{ id: "x", all: true }, { id: "y", all: true }, { id: "a" }] } },
    });
    expect(errorsOf(spec).join("\n")).toMatch(/title_selectors\.sector: at most one option may set `all`/);
  });

  it("all without column is an error", () => {
    const spec = line({ title_selectors: { sector: { options: [{ id: "x", all: true }, { id: "a" }] } } });
    expect(errorsOf(spec).join("\n")).toMatch(/title_selectors\.sector\.options\[0\]\.all needs `column`/);
  });

  it("an `all` option needs no matching row", () => {
    expect(errorsOf(line(), ROWS.filter((r) => r.sector !== ""))).toEqual([]);
  });
});

describe("Download data under a filtering selector", () => {
  it("the CSV holds every row, whatever the selection", async () => {
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: line(), rows: ROWS, width: 720, selections: { sector: "b" } });
    const blobs: Blob[] = [];
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = ((b: Blob) => { blobs.push(b); return "blob:x"; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    try {
      host.querySelector<HTMLButtonElement>('.figure-download-btn[aria-label="Download data (CSV)"]')!.click();
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    }
    expect(blobs).toHaveLength(1);
    const lines = (await blobs[0]!.text()).trim().split(/\r?\n/);
    expect(lines).toHaveLength(ROWS.length + 1);
    expect(lines.some((l) => l.includes(",A,"))).toBe(true);
    document.body.innerHTML = "";
  });
});

describe("fix round 1", () => {
  it("R14: a column only later rows carry exists (missing key = blank)", () => {
    const rows = [
      { x: "1", value: "1", series: "Overall" },
      { x: "1", value: "2", series: "A", g: "a" },
      { x: "1", value: "3", series: "B", g: "b" },
    ] as unknown as TidyRow[];
    const spec = line({
      columns: { x: "x", value: "value", series: "series" },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      title: "t {g}",
    });
    expect(validateChart(spec, rows).errors).toEqual([]);
    expect(drawn(renderChart(spec, rows, { selections: { g: "b" } }).svg)).toEqual(["B", "Overall"]);
  });

  describe("a normalized histogram's value axis fits the selection (R15: the union over selections, replacing R13)", () => {
    const raw: TidyRow[] = [{ x: "1", g: "a" }, { x: "9", g: "b" }];
    const pre: TidyRow[] = [
      { x0: "0", x1: "5", value: "3", g: "a" },
      { x0: "5", x1: "10", value: "3", g: "b" },
    ];
    const cases = [
      { name: "raw", rows: raw, columns: { x: "x" }, histogram: { bins: 2, domain: [0, 10] } },
      { name: "pre-binned", rows: pre, columns: { x0: "x0", x1: "x1", value: "value" }, histogram: {} },
    ];
    // One option's rows land in one bin: proportion 1, density 1 / bin width 5 = 0.2.
    const peak = { proportion: 1, density: 0.2 } as const;
    const histSpec = (c: (typeof cases)[number], normalize: "proportion" | "density", extra: Record<string, unknown> = {}) =>
      ({
        chartType: "histogram",
        title: "{g}",
        data: "d.csv",
        xAxisType: "numeric",
        columns: c.columns,
        histogram: { ...c.histogram, normalize },
        title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
        ...extra,
      }) as unknown as ChartSpec;
    for (const c of cases) {
      for (const normalize of ["proportion", "density"] as const) {
        it(`${c.name} ${normalize}: standalone and in the export`, () => {
          const spec = histSpec(c, normalize);
          const a = renderChart(spec, c.rows, { selections: { g: "a" } }).svg;
          expect(yDomain(a)[1]).toBeGreaterThanOrEqual(peak[normalize] - 1e-9);
          expect(xDomain(a)).toEqual([0, 10]);
          const ex = buildExportSvg(spec, c.rows, { selections: { g: "a" } }).querySelector("svg.tblchart") as SVGSVGElement;
          expect(yDomain(ex)[1]).toBeGreaterThanOrEqual(peak[normalize] - 1e-9);
        });
        for (const mode of ["shared", "per-pane"]) {
          it(`${c.name} ${normalize}: small multiples, ${mode}`, () => {
            const rows = (["P", "Q"] as const).flatMap((pane) => c.rows.map((r) => ({ ...r, pane })));
            const spec = histSpec(c, normalize, {
              columns: { ...c.columns, facet: "pane" },
              small_multiples: { columns: 2, mode },
            });
            const panes = renderFigure(spec, rows, { selections: { g: "a" } }).panes;
            for (const p of panes) {
              expect(yDomain(p.svg!)[1]).toBeGreaterThanOrEqual(peak[normalize] - 1e-9);
              expect(xDomain(p.svg!)).toEqual([0, 10]);
            }
          });
        }
      }
    }

    it("an unnormalized histogram keeps the all-rows value axis (normalize: none)", () => {
      const spec = histSpec(cases[0]!, "none" as never);
      expect(yDomain(renderChart(spec, raw, { selections: { g: "a" } }).svg)).toEqual(
        yDomain(renderChart(spec, raw, { selections: { g: "b" } }).svg),
      );
    });
  });

  describe("R12: every selection must keep a drawn row", () => {
    const two = (extra: Record<string, unknown> = {}) =>
      line({
        title: "{sector} {region}",
        title_selectors: {
          sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] },
          region: { column: "region", options: [{ id: "n" }, { id: "s" }] },
        },
        ...extra,
      });
    const crossed: TidyRow[] = [
      ...YEARS.map((time) => ({ time, series: "A", sector: "a", region: "s", value: "1" })),
      ...YEARS.map((time) => ({ time, series: "B", sector: "b", region: "n", value: "2" })),
    ];

    it("two selectors whose default (a, n) keeps nothing: the render would throw, validation rejects it", () => {
      expect(() => renderChart(two(), crossed)).toThrow();
      expect(validateChart(two(), crossed).errors.join("\n")).toMatch(
        /title_selectors: the selection sector "a", region "n" keeps no row the chart draws/,
      );
    });

    it("an option whose rows series_order leaves out is rejected", () => {
      const spec = line({ series_order: ["A", "Overall"], title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
      const tagged = ROWS.filter((r) => r.sector !== "");
      expect(validateChart(spec, tagged).errors.join("\n")).toMatch(/the selection sector "b" keeps no row the chart draws/);
    });

    it("an option whose rows have only blank values is rejected", () => {
      const spec = line({ title_selectors: { sector: { column: "sector", options: [{ id: "a" }, { id: "b" }] } } });
      const rows = ROWS.filter((r) => r.sector !== "").map((r) => (r.sector === "b" ? { ...r, value: "" } : r));
      expect(validateChart(spec, rows).errors.join("\n")).toMatch(/the selection sector "b" keeps no row the chart draws/);
    });

    it("blank-cell rows that are drawn keep every selection valid", () => {
      expect(validateChart(two(), [...crossed, ...ROWS.filter((r) => r.series === "Overall")]).errors).toEqual([]);
    });

    it("a figure must keep a drawn pane under every selection", () => {
      const spec = two({
        columns: { x: "time", value: "value", series: "series", facet: "pane" },
        small_multiples: { columns: 2, pane_order: ["P"] },
      });
      // (a, s) has rows only in pane Q, which pane_order leaves out.
      const rows: TidyRow[] = [
        ...crossed.map((r) => ({ ...r, pane: r.series === "A" ? "Q" : "P" })),
        ...YEARS.map((time) => ({ time, series: "C", sector: "", region: "", value: "3", pane: "Q" })),
      ];
      expect(validateChart(spec, rows).errors.join("\n")).toMatch(
        /the selection sector "a", region "n" keeps no row the figure draws in a pane/,
      );
    });

    it("more than 10,000 combinations is a validation error, not a skipped check", () => {
      const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}` }));
      const spec = line({
        title: "{p} {q}",
        title_selectors: { p: { column: "p", options: opts(101) }, q: { column: "q", options: opts(100) } },
      });
      const rows: TidyRow[] = Array.from({ length: 101 }, (_, i) => ({ time: "2020", series: "S", value: "1", p: `v${i}`, q: `v${i % 100}` }));
      expect(validateChart(spec, rows).errors.join("\n")).toMatch(/combine into 10100 selections, more than the 10000/);
    });
  });
});

describe("fix round 2: section_order in the drawn-row rule (R12)", () => {
  const SECTIONED_ROWS: TidyRow[] = [
    { cat: "x", sec: "s2", g: "", value: "1" },
    { cat: "y", sec: "s1", g: "a", value: "2" },
    { cat: "z", sec: "s2", g: "b", value: "3" },
  ];
  const sectioned = (extra: Record<string, unknown> = {}) =>
    ({
      chartType: "bar",
      orientation: "horizontal",
      title: "By {g}",
      data: "d.csv",
      xAxisType: "categorical",
      columns: { x: "cat", value: "value", section: "sec" },
      section_order: ["s1"],
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      ...extra,
    }) as unknown as ChartSpec;

  it("an option kept only by rows of a section section_order leaves out is rejected (the render would throw)", () => {
    expect(() => renderChart(sectioned(), SECTIONED_ROWS, { selections: { g: "b" } })).toThrow();
    expect(validateChart(sectioned(), SECTIONED_ROWS).errors.join("\n")).toMatch(
      /title_selectors: the selection g "b" keeps no row the chart draws/,
    );
  });

  it("the same rows with the blank row in a listed section validate and render under every option", () => {
    const rows = SECTIONED_ROWS.map((r) => (r.cat === "x" ? { ...r, sec: "s1" } : r));
    expect(validateChart(sectioned(), rows).errors).toEqual([]);
    for (const g of ["a", "b"]) expect(() => renderChart(sectioned(), rows, { selections: { g } })).not.toThrow();
  });

  it("no section_order: every section is drawn, so the selection is valid", () => {
    expect(validateChart(sectioned({ section_order: undefined }), SECTIONED_ROWS).errors).toEqual([]);
  });

  it("small multiples: every pane left with only excluded-section rows is rejected by the data rules", () => {
    // validateSpec refuses columns.section beside a facet (a sectioned axis is horizontal, and a
    // horizontal chart takes no facet), so this reaches the data layer directly.
    const spec = sectioned({
      columns: { x: "cat", value: "value", section: "sec", facet: "pane" },
      small_multiples: { columns: 2 },
    });
    const rows = (["P", "Q"] as const).flatMap((pane) => SECTIONED_ROWS.map((r) => ({ ...r, pane })));
    expect(validateChartData(spec, rows).errors.join("\n")).toMatch(
      /title_selectors: the selection g "b" keeps no row the figure draws in a pane/,
    );
  });
});
