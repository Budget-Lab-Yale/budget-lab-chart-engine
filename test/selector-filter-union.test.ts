// @vitest-environment jsdom
//
// Ruling R15: under a title selector with `column`, the value axis is the UNION of the axes each
// selection draws on its own (each selection is one combination of the filtering selectors' options,
// `all` included). Chart types that add rows together (a stack's totals, an area's stacked top, a
// waterfall's running path, a histogram's bin counts) are measured per selection, so the axis fits
// every option and does not move between them, without the inflation an all-rows measurement gives
// (rows of two options summed into one stack) or the overflow it misses (a waterfall path that one
// option's rows alone push higher than every row together). Normalized histograms take the union
// too (this replaced R13's per-selection refit). Explicit axis-policy bounds still win.
import { describe, it, expect, afterEach } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import { filterRowsBySelections } from "../src/spec/title";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

afterEach(() => {
  document.body.replaceChildren();
});

const YEARS = ["2020", "2021", "2022"];
const yDomain = (svg: Element): number[] => [...((svg as any).scale("y").domain as number[])];
const union = (ds: number[][]): number[] => [Math.min(...ds.map((d) => d[0]!)), Math.max(...ds.map((d) => d[1]!))];

/** All-tagged rows (no blank cell): `share` stacks to 10 a year, `count` to 20. Every row together
 *  stacks to 30, which no option draws. `scale` multiplies the values (a second pane). */
const unitRows = (scale = 1, pane?: string): TidyRow[] =>
  YEARS.flatMap((time) => [
    { time, series: "Firms", unit: "share", value: String(4 * scale) },
    { time, series: "Workers", unit: "share", value: String(6 * scale) },
    { time, series: "Firms", unit: "count", value: String(8 * scale) },
    { time, series: "Workers", unit: "count", value: String(12 * scale) },
  ]).map((r) => (pane ? { ...r, pane } : r));

const UNIT = { column: "unit", options: [{ id: "share" }, { id: "count" }] };

const stackedSpec = (chartType: "stacked" | "area", extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType,
    title: "By {unit}",
    data: "d.csv",
    xAxisType: chartType === "stacked" ? "categorical" : "numeric",
    columns: { x: "time", value: "value", series: "series" },
    title_selectors: { unit: UNIT },
    ...extra,
  }) as unknown as ChartSpec;

/** Repro 2 (overflow): every row's path peaks at 100, option b's alone at 200. */
const WATERFALL_ROWS: TidyRow[] = [
  { step: "one", tag: "b", value: "100" },
  { step: "two", tag: "a", value: "-100" },
  { step: "three", tag: "b", value: "100" },
];
const waterfallSpec = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "waterfall",
    title: "{tag}",
    data: "d.csv",
    xAxisType: "categorical",
    columns: { x: "step", value: "value" },
    title_selectors: { tag: { column: "tag", options: [{ id: "all", all: true }, { id: "b" }] } },
    ...extra,
  }) as unknown as ChartSpec;

/** Repro 1 for a waterfall (inflation): each option climbs to 70, every row together to 140. */
const WATERFALL_SUM_ROWS: TidyRow[] = [
  { step: "one", tag: "share", value: "30" },
  { step: "two", tag: "share", value: "40" },
  { step: "one", tag: "count", value: "30" },
  { step: "two", tag: "count", value: "40" },
];

/** The rows a selection keeps, drawn with no selector at all: that selection's own axis. */
const without = (spec: ChartSpec): ChartSpec => ({ ...spec, title_selectors: undefined, title: "t" }) as ChartSpec;
const ownDomain = (spec: ChartSpec, rows: TidyRow[], sel: Record<string, string>, opts = {}): number[] =>
  yDomain(renderChart(without(spec), filterRowsBySelections(spec, rows, sel), opts).svg);

describe("R15: a single chart's value axis is the union of the per-selection axes", () => {
  const cases: Array<{ name: string; spec: ChartSpec; rows: TidyRow[]; ids: string[]; key: string }> = [
    { name: "stacked", spec: stackedSpec("stacked"), rows: unitRows(), ids: ["share", "count"], key: "unit" },
    { name: "horizontal stacked", spec: stackedSpec("stacked", { orientation: "horizontal" }), rows: unitRows(), ids: ["share", "count"], key: "unit" },
    { name: "area", spec: stackedSpec("area"), rows: unitRows(), ids: ["share", "count"], key: "unit" },
    {
      name: "waterfall (inflation)",
      spec: waterfallSpec({ title_selectors: { tag: { column: "tag", options: [{ id: "share" }, { id: "count" }] } } }),
      rows: WATERFALL_SUM_ROWS,
      ids: ["share", "count"],
      key: "tag",
    },
    { name: "waterfall (overflow)", spec: waterfallSpec(), rows: WATERFALL_ROWS, ids: ["all", "b"], key: "tag" },
  ];
  for (const c of cases) {
    it(`${c.name}: the axis under every option is the union, live and in the export`, () => {
      const expected = union(c.ids.map((id) => ownDomain(c.spec, c.rows, { [c.key]: id })));
      // The axis must be a value axis: a horizontal chart's is x.
      const axis = (svg: Element): number[] =>
        c.spec.orientation === "horizontal" ? [...((svg as any).scale("x").domain as number[])] : yDomain(svg);
      const own = (id: string): number[] =>
        c.spec.orientation === "horizontal"
          ? axis(renderChart(without(c.spec), filterRowsBySelections(c.spec, c.rows, { [c.key]: id })).svg)
          : ownDomain(c.spec, c.rows, { [c.key]: id });
      const want = c.spec.orientation === "horizontal" ? union(c.ids.map(own)) : expected;
      for (const id of c.ids) {
        const sel = { [c.key]: id };
        expect(axis(renderChart(c.spec, c.rows, { selections: sel }).svg), `${id} render`).toEqual(want);
        const ex = buildExportSvg(c.spec, c.rows, { selections: sel }).querySelector("svg.tblchart")!;
        expect(axis(ex), `${id} export`).toEqual(want);
        const host = document.createElement("div");
        document.body.append(host);
        mountChart(host, { spec: c.spec, rows: c.rows, width: 900, selections: sel });
        expect(axis(host.querySelector(".figure-canvas svg")!), `${id} live`).toEqual(want);
        // Fits: the option's own axis lies inside it.
        const o = own(id);
        expect(want[0]).toBeLessThanOrEqual(o[0]!);
        expect(want[1]).toBeGreaterThanOrEqual(o[1]!);
      }
    });
  }

  it("stacked: not the all-rows sum (30), which no option draws", () => {
    const d = yDomain(renderChart(stackedSpec("stacked"), unitRows(), { selections: { unit: "share" } }).svg);
    expect(d[1]).toBeGreaterThanOrEqual(20);
    expect(d[1]).toBeLessThan(30);
  });

  it("waterfall overflow: option b's path reaches 200 inside the frame, live and in the export", () => {
    const sel = { tag: "b" };
    const svg = renderChart(waterfallSpec(), WATERFALL_ROWS, { selections: sel }).svg;
    expect(yDomain(svg)[1]).toBeGreaterThanOrEqual(200);
    const ex = buildExportSvg(waterfallSpec(), WATERFALL_ROWS, { selections: sel }).querySelector("svg.tblchart")!;
    for (const s of [svg, ex]) {
      const ys = [...s.querySelectorAll("rect")].map((r) => Number(r.getAttribute("y") ?? 0));
      expect(ys.length).toBeGreaterThan(0);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    }
  });

  it("explicit yAxisPolicy bounds still win", () => {
    const spec = stackedSpec("stacked", { yAxisPolicy: { min: 0, max: 50 } });
    for (const unit of ["share", "count"]) {
      expect(yDomain(renderChart(spec, unitRows(), { selections: { unit } }).svg)).toEqual([0, 50]);
    }
  });

  it("two filtering selectors: the union runs over every combination", () => {
    const rows: TidyRow[] = YEARS.flatMap((time) => [
      { time, series: "S", g: "a", h: "x", value: "10" },
      { time, series: "T", g: "a", h: "x", value: "10" },
      { time, series: "S", g: "b", h: "y", value: "50" },
      { time, series: "S", g: "a", h: "y", value: "1" },
      { time, series: "S", g: "b", h: "x", value: "1" },
    ]);
    const spec = stackedSpec("stacked", {
      title: "{g} {h}",
      title_selectors: {
        g: { column: "g", options: [{ id: "a" }, { id: "b" }] },
        h: { column: "h", options: [{ id: "x" }, { id: "y" }] },
      },
    });
    const combos = [{ g: "a", h: "x" }, { g: "a", h: "y" }, { g: "b", h: "x" }, { g: "b", h: "y" }];
    const want = union(combos.map((sel) => ownDomain(spec, rows, sel)));
    for (const sel of combos) expect(yDomain(renderChart(spec, rows, { selections: sel }).svg)).toEqual(want);
    // (b, y) alone reaches 50; every row stacked reaches 72.
    expect(want[1]).toBeLessThan(72);
    expect(want[1]).toBeGreaterThanOrEqual(50);
  });
});

describe("R15: histograms take the union too", () => {
  const histSpec = (normalize?: string, extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      chartType: "histogram",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns: { x: "x" },
      histogram: { bins: 2, domain: [0, 10], ...(normalize ? { normalize } : {}) },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      ...extra,
    }) as unknown as ChartSpec;

  // Count: each option holds 3 in the first bin; every row together holds 6.
  const COUNT_ROWS: TidyRow[] = [
    ...["1", "1", "1"].map((x) => ({ x, g: "a" })),
    ...["1", "1", "1", "9"].map((x) => ({ x, g: "b" })),
  ];
  // Proportion: a's one row is 1 of a; b's two rows split 0.5 / 0.5.
  const PROP_ROWS: TidyRow[] = [{ x: "1", g: "a" }, { x: "1", g: "b" }, { x: "9", g: "b" }];

  const check = (
    spec: ChartSpec,
    rows: TidyRow[],
    peak: number,
    under: number,
    figure?: "shared" | "per-pane",
  ): void => {
    const domains = (id: string): number[][] => {
      const sel = { g: id };
      if (figure) {
        const fig = renderFigure(spec, rows, { selections: sel }).panes.map((p) => yDomain(p.svg!));
        const ex = [...buildExportSvg(spec, rows, { selections: sel }).querySelectorAll('svg[class*="tblchart"]')].map(yDomain);
        return [...fig, ...ex];
      }
      const host = document.createElement("div");
      document.body.append(host);
      mountChart(host, { spec, rows, width: 900, selections: sel });
      return [
        yDomain(renderChart(spec, rows, { selections: sel }).svg),
        yDomain(buildExportSvg(spec, rows, { selections: sel }).querySelector("svg.tblchart")!),
        yDomain(host.querySelector(".figure-canvas svg")!),
      ];
    };
    const a = domains("a");
    const b = domains("b");
    for (const d of [...a, ...b]) {
      expect(d).toEqual(a[0]);
      expect(d[1]).toBeGreaterThanOrEqual(peak - 1e-9);
      expect(d[1]).toBeLessThan(under);
    }
  };

  it("count: fits each option's 3 and is not every row's 6", () => check(histSpec(), COUNT_ROWS, 3, 6));
  it("proportion: fixed across options and fits a's 1 (b alone peaks at 0.5)", () =>
    check(histSpec("proportion"), PROP_ROWS, 1, 1.5));
  it("density: fixed across options and fits a's 0.2", () => check(histSpec("density"), PROP_ROWS, 0.2, 0.3));

  for (const mode of ["shared", "per-pane"] as const) {
    const fig = (normalize?: string) =>
      histSpec(normalize, { columns: { x: "x", facet: "pane" }, small_multiples: { columns: 2, mode } });
    const panes = (rows: TidyRow[]) => (["P", "Q"] as const).flatMap((pane) => rows.map((r) => ({ ...r, pane })));
    it(`${mode} figure, count: every pane fits each option's 3, not 6, live render and export`, () =>
      check(fig(), panes(COUNT_ROWS), 3, 6, mode));
    it(`${mode} figure, proportion: every pane fixed across options, fits 1`, () =>
      check(fig("proportion"), panes(PROP_ROWS), 1, 1.5, mode));
  }
});

describe("R15: small multiples", () => {
  // Pane P stacks to 10 (share) / 20 (count); pane Q to 20 / 40. Every row of Q stacks to 60.
  const rows = [...unitRows(1, "P"), ...unitRows(2, "Q")];
  const fig = (chartType: "stacked" | "area", mode: "shared" | "per-pane"): ChartSpec =>
    stackedSpec(chartType, {
      columns: { x: "time", value: "value", series: "series", facet: "pane" },
      small_multiples: { columns: 2, mode },
    });
  const paneOwn = (spec: ChartSpec, pane: string, unit: string): number[] =>
    ownDomain(
      { ...spec, small_multiples: undefined, columns: { x: "time", value: "value", series: "series" } } as ChartSpec,
      rows.filter((r) => r.pane === pane),
      { unit },
    );

  for (const chartType of ["stacked", "area"] as const) {
    for (const mode of ["shared", "per-pane"] as const) {
      it(`${chartType}, ${mode}: each pane's axis is the union over the options, live and in the export`, () => {
        const spec = fig(chartType, mode);
        const perPane = (pane: string) => union(["share", "count"].map((u) => paneOwn(spec, pane, u)));
        const want = mode === "shared" ? [union([perPane("P"), perPane("Q")]), union([perPane("P"), perPane("Q")])] : [perPane("P"), perPane("Q")];
        expect(want[1]![1]).toBeLessThan(60);
        for (const unit of ["share", "count"]) {
          const sel = { unit };
          const rendered = renderFigure(spec, rows, { selections: sel }).panes.map((p) => yDomain(p.svg!));
          expect(rendered, `${unit} render`).toEqual(want);
          const exported = [...buildExportSvg(spec, rows, { selections: sel }).querySelectorAll('svg[class*="tblchart"]')].map(yDomain);
          expect(exported, `${unit} export`).toEqual(want);
          const host = document.createElement("div");
          document.body.append(host);
          mountChart(host, { spec, rows, width: 900, selections: sel });
          const live = [...host.querySelectorAll<SVGSVGElement>(".figure-pane svg")].map(yDomain);
          expect(live, `${unit} live`).toEqual(want);
        }
      });
    }
  }

  for (const mode of ["shared", "per-pane"] as const) {
    it(`waterfall overflow, ${mode}: option b's 200 is inside every pane's axis, render and export`, () => {
      const wrows = (["P", "Q"] as const).flatMap((pane) => WATERFALL_ROWS.map((r) => ({ ...r, pane })));
      const spec = waterfallSpec({ columns: { x: "step", value: "value", facet: "pane" }, small_multiples: { columns: 2, mode } });
      const sel = { tag: "b" };
      const panes = renderFigure(spec, wrows, { selections: sel }).panes.map((p) => p.svg!);
      const exported = [...buildExportSvg(spec, wrows, { selections: sel }).querySelectorAll('svg[class*="tblchart"]')];
      expect(exported.length).toBe(2);
      for (const s of [...panes, ...exported]) {
        expect(yDomain(s)[1]).toBeGreaterThanOrEqual(200);
        const ys = [...s.querySelectorAll("rect")].map((r) => Number(r.getAttribute("y") ?? 0));
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
      }
    });
  }
});
