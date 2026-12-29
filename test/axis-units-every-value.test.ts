// @vitest-environment jsdom
//
// `axis_units` reaches every value a chart draws: data a thousand times as large, printed in thousands, prints the same
// text as the data itself.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

const ROWS = ["P", "Q"].flatMap((f, k) =>
  ["N", "S", "E"].flatMap((c, i) => ["A", "B", "C"].map((s, j) => ({ c, n: String(i + 1), s, f, v: 12.25 + 7.5 * i + 9 * j + 3 * k, k: i ? "" : "total" }))),
);
const POINT = { x: "S", y: 31.5, label: "At {value}" };
const LINE = { y: 20.5, label: "Line {value}", legend: true };
const CASES: Record<string, { spec: Record<string, unknown>; series?: string[] }> = {
  bar: { spec: { chartType: "bar", annotations: { points: [POINT], yAxis: [LINE] } }, series: ["A"] },
  "bar on its side": { spec: { chartType: "bar", orientation: "horizontal", annotations: { points: [POINT] } }, series: ["A"] },
  stack: { spec: { chartType: "stacked", valueLabels: { show: true }, barStack: { netDisplay: "text" } } },
  "stack on its side": { spec: { chartType: "stacked", orientation: "horizontal", valueLabels: { show: true }, barStack: { netDisplay: "text" } } },
  waterfall: { spec: { chartType: "waterfall", valueLabels: { show: true }, columns: { x: "c", value: "v", kind: "k" } }, series: ["A"] },
  line: { spec: { chartType: "line", annotations: { points: [{ ...POINT, series: "A" }], yAxis: [LINE] } } },
  area: { spec: { chartType: "area", xAxisType: "numeric", columns: { x: "n", value: "v", series: "s" } } },
  scatter: { spec: { chartType: "scatter", xAxisType: "numeric", columns: { x: "n", value: "v", series: "s" } } },
  dotplot: { spec: { chartType: "dotplot" } },
  "dumbbell, gaps": { spec: { chartType: "dumbbell", orientation: "vertical", gap_annotation: true }, series: ["A", "B"] },
  "dumbbell on its side, gaps": { spec: { chartType: "dumbbell", orientation: "horizontal", gap_annotation: true }, series: ["A", "B"] },
  "dumbbell, gaps in a column": { spec: { chartType: "dumbbell", orientation: "horizontal", gap_annotation: { series_a: "A", series_b: "C" } } },
  "dumbbell, gaps in rows": { spec: { chartType: "dumbbell", orientation: "vertical", gap_annotation: { series_a: "A", series_b: "C", format: { decimals: 2, suffix: " units" } } } },
};
const FACETED = ["bar", "waterfall", "line", "dumbbell, gaps", "dumbbell, gaps in rows"];
const chart = (extra: Record<string, unknown>): ChartSpec =>
  ({ title: "t", data: "d.csv", xAxisType: "categorical", thousands_separator: true, value_prefix: "$", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const rowsOf = (by: number, series?: string[]): TidyRow[] =>
  ROWS.filter((r) => !series || series.includes(r.s)).map((r) => ({ ...r, v: String(r.v * by) })) as unknown as TidyRow[];
const times = (o: unknown): unknown =>
  Array.isArray(o) ? o.map(times) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "y" ? (v as number) * 1000 : times(v)])) : o;
const texts = (root: Element): string[] => [...root.querySelectorAll("text")].map((t) => t.textContent ?? "");

describe("axis_units on every value drawn", () => {
  it.each(Object.keys(CASES))("%s", (name) => {
    const { spec, series } = CASES[name]!;
    const one = rowsOf(1, series).filter((r) => (r as any).f === "P");
    const k = rowsOf(1000, series).filter((r) => (r as any).f === "P");
    const plain = chart(spec);
    const inUnits = chart({ ...(times(spec) as Record<string, unknown>), axis_units: "thousand" });
    const at = { document, width: 728, height: 400 };
    const [a, b] = [renderChart(plain, one, at), renderChart(inUnits, k, at)];
    expect(texts(b.svg)).toEqual(texts(a.svg));
    expect(b.legendItems?.map((i) => i.label)).toEqual(a.legendItems?.map((i) => i.label));
    expect(texts(buildExportSvg(inUnits, k))).toEqual(texts(buildExportSvg(plain, one)));
  });

  it.each(FACETED)("a pane's own axis_units: %s", (name) => {
    const { spec, series } = CASES[name]!;
    const { annotations: _, ...rest } = spec;
    const cols = { ...((rest.columns as object) ?? { x: "c", value: "v", series: "s" }), facet: "f" };
    const panes = (pane_formats?: unknown) => ({ ...rest, columns: cols, small_multiples: { mode: "per-pane", columns: 2, ...(pane_formats ? { pane_formats } : {}) } });
    const mixed = [...rowsOf(1000, series).filter((r) => (r as any).f === "P"), ...rowsOf(1, series).filter((r) => (r as any).f === "Q")];
    const at = { document, gridWidth: 728, gridGap: 16, width: 356, height: 320 };
    const a = renderFigure(chart(panes()), rowsOf(1, series), at).panes.map((p) => texts(p.svg!));
    const b = renderFigure(chart(panes({ P: { axis_units: "thousand" } })), mixed, at).panes.map((p) => texts(p.svg!));
    expect(b).toEqual(a);
  });

  it("groups a gap's digits, as the ticks beside it", () => {
    const s = chart({ chartType: "dumbbell", gap_annotation: true, thousands_separator: undefined, axis_units: "thousand", data_units: "million" });
    const rows = [["N", "A", 1], ["N", "B", 19]].map(([c, s2, v]) => ({ c, s: s2, v: String(v) })) as unknown as TidyRow[];
    expect(texts(renderChart(s, rows, { document, width: 728, height: 400 }).svg)).toContain("Δ18,000.0");
  });
});
