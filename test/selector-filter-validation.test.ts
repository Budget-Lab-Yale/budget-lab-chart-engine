// @vitest-environment jsdom
//
// Validation of a title selector with `column`, beyond test/selector-filter.test.ts: the "every
// selection keeps a drawn row" rule (R12) reads `shape_order` as the render does, and does not run
// when a column it reads is missing (that is reported on its own).
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { validateChart } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const YEARS = ["1", "2", "3"];
/** The scatter markers drawn, tagged by series. */
const dots = (svg: Element): number => svg.querySelectorAll('g[aria-label="dot"] [data-series]').length;

describe("R12 drawn-row rule: shape_order", () => {
  // A's shape is `keep`, B's `drop`; shape_order lists only `keep`, so B's markers are never drawn.
  const ROWS: TidyRow[] = YEARS.flatMap((x, i) => [
    { x, series: "A", shape: "keep", g: "a", value: String(i + 1) },
    { x, series: "B", shape: "drop", g: "b", value: String(i + 2) },
  ]);
  const scatter = (extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      chartType: "scatter",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns: { x: "x", value: "value", series: "series", shape: "shape" },
      shape_order: ["keep"],
      title_selectors: { g: { column: "g", options: [{ id: "all", all: true }, { id: "b" }] } },
      series_groups: [{ label: "G", series: "rest" }],
      ...extra,
    }) as unknown as ChartSpec;

  it("the repro: selection b draws no marker, and validation names it", () => {
    const { svg } = renderChart(scatter(), ROWS, { selections: { g: "b" } });
    expect(dots(svg)).toBe(0);
    expect(dots(renderChart(scatter(), ROWS, { selections: { g: "all" } }).svg)).toBeGreaterThan(0);
    expect(validateChart(scatter(), ROWS).errors.join("\n")).toMatch(
      /title_selectors: the selection g "b" keeps no row the chart draws — .*shape_order, if set, lists its shape/,
    );
  });

  it("a dotplot reads shape_order the same way", () => {
    const rows = ROWS.map((r) => ({ ...r, x: `c${r.x}` }));
    const spec = scatter({ chartType: "dotplot", xAxisType: "categorical", series_groups: undefined });
    expect(dots(renderChart(spec, rows, { selections: { g: "b" } }).svg)).toBe(0);
    expect(validateChart(spec, rows).errors.join("\n")).toMatch(/the selection g "b" keeps no row the chart draws/);
  });

  it("a shape_order listing B's shape validates", () => {
    expect(validateChart(scatter({ shape_order: ["keep", "drop"] }), ROWS).errors).toEqual([]);
  });

  it("no shape_order: a blank shape cell is not drawn either, as the render leaves it out", () => {
    const rows = ROWS.map((r) => (r.series === "B" ? { ...r, shape: "" } : r));
    const spec = scatter({ shape_order: undefined });
    expect(dots(renderChart(spec, rows, { selections: { g: "b" } }).svg)).toBe(0);
    expect(validateChart(spec, rows).errors.join("\n")).toMatch(/the selection g "b" keeps no row the chart draws/);
  });

  it("a listed blank shape counts, as the render draws it", () => {
    const rows = ROWS.map((r) => (r.series === "B" ? { ...r, shape: "" } : r));
    const spec = scatter({ shape_order: ["keep", ""] });
    expect(dots(renderChart(spec, rows, { selections: { g: "b" } }).svg)).toBeGreaterThan(0);
    expect(validateChart(spec, rows).errors).toEqual([]);
  });

  it("shape is the series column: no shape filter beyond the series, so B is drawn", () => {
    const spec = scatter({ columns: { x: "x", value: "value", series: "series", shape: "series" }, shape_order: undefined });
    expect(validateChart(spec, ROWS).errors).toEqual([]);
  });
});

describe("R12 drawn-row rule: skipped when a column it reads is missing", () => {
  const ROWS: TidyRow[] = YEARS.flatMap((time, i) => [
    { time, series: "A", g: "a", value: String(i + 1) },
    { time, series: "B", g: "b", value: String(i + 2) },
  ]);
  const line = (columns: Record<string, string>, extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      chartType: "line",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns,
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
      ...extra,
    }) as unknown as ChartSpec;

  it("a typo'd columns.value reports the missing column, not an empty selection", () => {
    const errors = validateChart(line({ x: "time", value: "valu", series: "series" }), ROWS).errors.join("\n");
    expect(errors).toMatch(/"valu"/);
    expect(errors).not.toMatch(/keeps no row/);
  });

  it("a raw histogram's typo'd x column: the same", () => {
    const spec = {
      chartType: "histogram",
      title: "{g}",
      data: "d.csv",
      xAxisType: "numeric",
      columns: { x: "vlue" },
      title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } },
    } as unknown as ChartSpec;
    const errors = validateChart(spec, ROWS).errors.join("\n");
    expect(errors).toMatch(/"vlue"/);
    expect(errors).not.toMatch(/keeps no row/);
  });

  it("control: with the columns right, an empty selection is still reported", () => {
    const rows = ROWS.map((r) => (r.g === "b" ? { ...r, value: "" } : r));
    expect(validateChart(line({ x: "time", value: "value", series: "series" }), rows).errors.join("\n")).toMatch(
      /the selection g "b" keeps no row the chart draws/,
    );
  });
});
