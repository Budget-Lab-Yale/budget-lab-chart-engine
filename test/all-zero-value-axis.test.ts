// @vitest-environment jsdom
//
// A value axis with no span ([0, 0]: every value zero) used to paint each bar over the whole plot:
// Plot draws a bar across the frame when the scale's two ends are equal. The engine opens such an axis
// upward by 1, so a zero draws at its true height, none, on the baseline.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { openCollapsedDomain } from "../src/engine/scales";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { translateOf } from "./helpers/geometry";

const opts = { width: 720, height: 400 } as const;
const BASE = { title: "t", data: "d.csv", xAxisType: "categorical" };
const WATERFALL = { ...BASE, chartType: "waterfall", columns: { x: "step", value: "value", kind: "kind" }, valueLabels: { show: true } } as unknown as ChartSpec;
const steps = (v: number, extra: object = {}): TidyRow[] =>
  [["Start", v, "total"], ["Up", v, ""], ["Side", v, "branch"], ["End", "", "total"]].map(([step, value, kind]) => ({ step, value: String(value), kind, ...extra })) as unknown as TidyRow[];
const HIST = { ...BASE, chartType: "histogram", xAxisType: "numeric", columns: { x: "x" }, histogram: { weight: "w", binWidth: 1 } } as unknown as ChartSpec;
const weights = (w: number, extra: object = {}): TidyRow[] =>
  ["1", "2.5", "3.5"].map((x) => ({ x, w: String(w), ...extra })) as unknown as TidyRow[];
const AREA = { ...BASE, chartType: "area", xAxisType: "numeric", columns: { x: "x", value: "v", series: "s" } } as unknown as ChartSpec;
const areaRows = (v: string, p = ""): TidyRow[] =>
  ["1", "2", "3"].flatMap((x) => ["A", "B"].map((s) => ({ x, s, v, p }))) as unknown as TidyRow[];
const area = areaRows("0");
const BAR = { ...BASE, chartType: "bar", columns: { x: "c", value: "v" } } as unknown as ChartSpec;
const zeroBars = ["A", "B"].map((c) => ({ c, v: "0" })) as unknown as TidyRow[];

const heights = (root: Element): number[] =>
  [...root.querySelectorAll('g[aria-label="bar"] rect, g[aria-label="rect"] rect, g.tbl-branch-box rect')].map((r) => Number(r.getAttribute("height")));
/** The value axis' first and last tick, as numbers. */
const axis = (root: Element): [number, number] => {
  const v = ticks(root).map(Number);
  return [Math.min(...v), Math.max(...v)];
};
const ticks = (root: Element): string[] =>
  [...new Set([...root.querySelectorAll("g.tbl-y-tick-label text")].map((t) => t.textContent ?? ""))];

describe("an all-zero value axis paints no rectangle", () => {
  it.each([
    ["waterfall, branch box included", WATERFALL, steps(0), 5],
    ["histogram with every weight 0", HIST, weights(0), 3],
    ["normalized histogram with every weight 0", { ...HIST, histogram: { ...HIST.histogram, normalize: "proportion" } } as ChartSpec, weights(0), 3],
    ["bar (already did)", BAR, zeroBars, 2],
  ] as const)("%s: every rect has no height, live and in the PNG export, on a 0 to 1 axis", (_, spec, rows, n) => {
    const svg = renderChart(spec, rows as TidyRow[], { ...opts, document }).svg;
    expect(heights(svg)).toEqual(Array(n).fill(0));
    expect(ticks(svg)).toEqual(["0.0", "0.2", "0.4", "0.6", "0.8", "1.0"]);
    expect(heights(buildExportSvg(spec, rows as TidyRow[], {}))).toEqual(Array(n).fill(0));
  });

  it("the waterfall's running-total labels sit on the baseline, not mid-frame", () => {
    const svg = renderChart(WATERFALL, steps(0), { ...opts, document }).svg;
    const at = (el: Element): number => translateOf(el)[1];
    const zeroTick = [...svg.querySelectorAll("g.tbl-y-tick-label text")].find((t) => t.textContent === "0.0")!;
    const labels = [...svg.querySelectorAll('g[aria-label="text"] text')].filter((t) => t.textContent === "0");
    expect(labels).toHaveLength(4);
    for (const l of labels) expect(Math.abs(at(l) - at(zeroTick))).toBeLessThan(20);
  });

  it("area: the zero line is the axis' floor, on a 0 to 1 axis", () => {
    expect(axis(renderChart(AREA, area, { ...opts, document }).svg)).toEqual([0, 1]);
  });

  it("a pinned min equal to the pinned max opens too, on every type drawn from a baseline", () => {
    const pin = { yAxisPolicy: { min: 0, max: 0 } };
    for (const [spec, rows] of [[WATERFALL, steps(0)], [HIST, weights(0)], [BAR, zeroBars]] as const) {
      const r = renderChart({ ...spec, ...pin } as ChartSpec, rows, { ...opts, document });
      expect(axis(r.svg), spec.chartType).toEqual([0, 1]);
      expect(heights(r.svg).every((h) => h === 0), spec.chartType).toBe(true);
    }
    // Past 2^53 a step of 1 would not move the end.
    expect(openCollapsedDomain([1e20, 1e20], "bar")![1]).toBeGreaterThan(1e20);
  });

  it("shared panes: an all-zero pane takes the others' axis and does not stretch it to 1", () => {
    for (const [spec, small, zero] of [
      [WATERFALL, steps(0.02, { p: "a" }), steps(0, { p: "b" })],
      [HIST, weights(0.02, { p: "a" }), weights(0, { p: "b" })],
      [AREA, areaRows("0.02", "a"), areaRows("0", "b")],
    ] as const) {
      const fig = { ...spec, columns: { ...spec.columns, facet: "p" }, small_multiples: { columns: 2 } } as ChartSpec;
      const panes = renderFigure(fig, [...small, ...zero], { width: 900, document }).panes;
      expect(panes, spec.chartType).toHaveLength(2);
      expect(axis(panes[0]!.svg!)[1], spec.chartType).toBeLessThan(0.1);
      if (spec !== AREA) expect(Math.max(...heights(panes[0]!.svg!)), spec.chartType).toBeGreaterThan(100);
      expect(heights(panes[1]!.svg!).every((h) => h === 0)).toBe(true);
      const allZero = renderFigure(fig, [...zero, ...zero.map((r) => ({ ...r, p: "c" }) as TidyRow)], { width: 900, document }).panes;
      expect(axis(allZero[0]!.svg!), spec.chartType).toEqual([0, 1]);
      for (const p of allZero) {
        expect(heights(p.svg!).every((h) => h === 0)).toBe(true);
      }
    }
  });

  it("a filtering selector's all-zero option does not stretch the shared axis", () => {
    const spec = { ...WATERFALL, title: "By {g}", title_selectors: { g: { column: "g", default: "b", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] } } } as unknown as ChartSpec;
    const rows = [...steps(0.02, { g: "a" }), ...steps(0, { g: "b" })];
    for (const g of ["a", "b"]) expect(axis(renderChart(spec, rows, { ...opts, document, selections: { g } }).svg)[1], g).toBeLessThan(0.2);
  });

  it("leaves a line of zeros alone: positions, not bars", () => {
    const line = { ...AREA, chartType: "line" } as ChartSpec;
    expect(ticks(renderChart(line, area, { ...opts, document }).svg)).toEqual(["0"]);
  });
});
