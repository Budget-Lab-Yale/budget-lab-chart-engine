// @vitest-environment jsdom
//
// A spec validation accepts must not come out as an error card. Each case below used to validate, and
// the live card and the PNG export refused to draw it; validation with the data now says so, in the
// card's words.
import { describe, it, expect } from "vitest";
import { validateChart, validateSpec } from "../src/spec/validate";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

HTMLCanvasElement.prototype.getContext = (() => null) as never;

type Obj = Record<string, unknown>;
type Rows = Array<Record<string, string>>;
const asRows = (r: Rows): TidyRow[] => r as unknown as TidyRow[];
const errs = (spec: Obj, rows: Rows): string[] => validateChart(spec, asRows(rows)).errors;
const card = (spec: Obj, rows: Rows): string | null => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  mountChart(el, { spec: spec as unknown as ChartSpec, rows: asRows(rows), width: 720 });
  return el.querySelector(".figure-error")?.textContent ?? null;
};
const png = (spec: Obj, rows: Rows) => () => buildExportSvg(spec as unknown as ChartSpec, asRows(rows));

const NO_PANES = "No panes: facet_field produced no values in scope.";
const LINE: Obj = { chartType: "line", title: "T", xAxisType: "numeric", data: "d.csv", columns: { facet: "region" }, small_multiples: {} };
const lineRows = (region: string): Rows => ["1", "2", "3"].map((time) => ({ time, value: time, region }));
const BAR: Obj = {
  chartType: "bar", orientation: "horizontal", title: "T", xAxisType: "categorical", data: "d.csv",
  columns: { x: "x", facet: "region", section: "sec" },
};
const barRows = (blankIn: string): Rows => ["S1", "S2"].flatMap((sec) =>
  ["A", "B"].map((x, i) => ({ x, sec, value: String(i + 1), region: sec === blankIn ? "" : "R" })));

describe("a figure that yields no panes", () => {
  const cases: Array<[string, Obj, Rows, Rows]> = [
    ["every facet cell is blank", LINE, lineRows(""), lineRows("R")],
    ["on a histogram", { ...LINE, chartType: "histogram", columns: { x: "time", facet: "region" } }, lineRows(""), lineRows("R")],
    ["on horizontal panes, without small_multiples", { ...BAR, columns: { x: "x", facet: "region" } },
      barRows("").slice(0, 2).map((r) => ({ ...r, region: "" })), barRows("").slice(0, 2)],
    ["section_order keeps only rows with a blank facet cell", { ...BAR, section_order: ["S1"] }, barRows("S1"), barRows("S2")],
  ];
  for (const [name, spec, blank, filled] of cases) {
    it(name, () => {
      expect(validateSpec(spec).errors).toEqual([]);
      expect(errs(spec, blank)).toEqual([NO_PANES]);
      expect(card(spec, blank)).toContain(NO_PANES);
      expect(png(spec, blank)).toThrow(NO_PANES);
      // One facet value is a pane: accepted, and drawn.
      expect(errs(spec, filled)).toEqual([]);
      expect(card(spec, filled)).toBeNull();
    });
  }

  it("a facet column the chart does not split on is not a figure", () => {
    const { small_multiples: _sm, ...single } = LINE;
    expect(errs(single, lineRows(""))).toEqual([]);
    expect(card(single, lineRows(""))).toBeNull();
  });
});

const AREA: Obj = {
  chartType: "area", title: "T {k}", xAxisType: "numeric", data: "d.csv", columns: { x: "x" }, series_patterns: { A: "/" },
};
/** Two series over three years, `a` the value of every A cell. */
const areaRows = (a: string, extra: Record<string, string> = {}): Rows =>
  ["1", "2", "3"].flatMap((x) => [{ x, series: "A", value: a, ...extra }, { x, series: "B", value: "2", ...extra }]);
const UNPAINTED =
  'series_patterns: "A" declares a "/" texture, but no mark was painted with it — the chart drew no filled mark for that series';

describe("a textured area series with no values", () => {
  it("in the chart, in one pane", () => {
    expect(errs(AREA, areaRows(""))).toEqual([UNPAINTED]);
    expect(card(AREA, areaRows(""))).toContain(UNPAINTED);
    expect(png(AREA, areaRows(""))).toThrow(UNPAINTED);
    const panes = { ...AREA, columns: { x: "x", facet: "p" }, small_multiples: {} };
    const rows = [...areaRows("1", { p: "P1" }), ...areaRows("", { p: "P2" })];
    expect(errs(panes, rows)).toEqual([UNPAINTED]);
    expect(card(panes, rows)).toContain(UNPAINTED);
  });

  it("under one option of a title selector, or of a menu whose opening view draws", () => {
    const rows = [...areaRows("1", { k: "m" }), ...areaRows("", { k: "n" })];
    const selector = { ...AREA, title_selectors: { k: { column: "k", options: [{ id: "m" }, { id: "n" }] } } };
    // The opening view draws every option to measure one value axis over them, so it fails too.
    expect(card(selector, rows)).toContain(UNPAINTED);
    expect(errs(selector, rows)).toEqual([UNPAINTED]);
    const second = { ...selector, title_selectors: { k: { column: "k", default: "n", options: [{ id: "m" }, { id: "n" }] } } };
    expect(card(second, rows)).toContain(UNPAINTED);
    const menu = (first: string): Obj => ({
      ...AREA, controls: [{ kind: "menu", id: "k", label: "K", column: "k", default: first, options: [{ id: "m", label: "M" }, { id: "n", label: "N" }] }],
    });
    expect(card(menu("m"), rows)).toBeNull();
    expect(card(menu("n"), rows)).toContain(UNPAINTED);
    expect(errs(menu("m"), rows)).toEqual([UNPAINTED]);
  });

  it("is accepted wherever it draws: one value, left out by series_order, or on a filled bar", () => {
    const one = areaRows("").map((r, i) => (i === 0 ? { ...r, value: "4" } : r));
    const cases: Array<[Obj, Rows]> = [
      [AREA, one],
      [AREA, areaRows("0")],
      [{ ...AREA, series_order: ["B"] }, areaRows("")],
      [{ ...AREA, chartType: "bar", xAxisType: "categorical" }, areaRows("")],
      [{ ...AREA, chartType: "stacked", xAxisType: "categorical" }, areaRows("")],
      [{ ...AREA, series_patterns: { B: "/" } }, areaRows("")],
    ];
    for (const [spec, rows] of cases) {
      expect(errs(spec, rows)).toEqual([]);
      expect(card(spec, rows)).toBeNull();
      expect(png(spec, rows)).not.toThrow();
    }
  });
});

describe("a menu option that leaves nothing to draw", () => {
  it("no row in the sections drawn, or no pane", () => {
    const controls = (first: string) => [{ kind: "menu", id: "k", label: "K", column: "k", default: first, options: [{ id: "m", label: "M" }, { id: "n", label: "N" }] }];
    const { facet: _f, ...columns } = { ...(BAR.columns as Obj) };
    const sections = (first: string): Obj => ({ ...BAR, columns, section_order: ["S1"], controls: controls(first) });
    const rows = barRows("").map((r) => ({ ...r, k: r.sec === "S1" ? "m" : "n" }));
    expect(card(sections("m"), rows)).toBeNull();
    expect(card(sections("n"), rows)).toContain("No data.");
    expect(errs(sections("m"), rows)).toEqual(["No data."]);

    const figure = (first: string): Obj => ({ ...LINE, controls: controls(first) });
    const panes = [...lineRows("R").map((r) => ({ ...r, k: "m" })), ...lineRows("").map((r) => ({ ...r, k: "n" }))];
    expect(card(figure("m"), panes)).toBeNull();
    expect(card(figure("n"), panes)).toContain(NO_PANES);
    expect(errs(figure("m"), panes)).toEqual([NO_PANES]);
  });
});

describe("a histogram cut into more bins than a chart can draw", () => {
  const HIST: Obj = { chartType: "histogram", title: "T", xAxisType: "numeric", data: "d.csv", columns: { x: "x" } };
  const xs = (...v: string[]): Rows => v.map((x) => ({ x }));
  it("a width far below the data's range", () => {
    const spec = { ...HIST, histogram: { binWidth: 1e-9 } };
    expect(errs(spec, xs("1", "2", "3"))).toEqual(["histogram.binWidth 1e-9 cuts the x range into 2.0e+9 bins, more than a chart can draw"]);
    expect(errs({ ...HIST, histogram: { bins: 1e9 } }, xs("1", "2"))).toEqual(["histogram.bins is 1000000000, more than a chart can draw"]);
    expect(errs({ ...HIST, xAxisType: "temporal", histogram: { binWidth: 1e-7 } }, xs("2020-01-01", "2021-01-01"))).toEqual([
      "histogram.binWidth 1e-7 cuts the x range into 3.7e+9 bins, more than a chart can draw",
    ]);
  });
  it("ordinary widths, and a calendar one, are accepted", () => {
    expect(errs({ ...HIST, histogram: { binWidth: 0.001 } }, xs("1", "2"))).toEqual([]);
    expect(errs({ ...HIST, xAxisType: "temporal", histogram: { binWidth: "month" } }, xs("2020-01-01", "2021-01-01"))).toEqual([]);
    expect(errs({ ...HIST, xAxisType: "temporal", histogram: { binWidth: 7 } }, xs("2020-01-01", "2021-01-01"))).toEqual([]);
  });
});
