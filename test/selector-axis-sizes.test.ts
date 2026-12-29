// @vitest-environment jsdom
//
// A selector's value axis is kept for every size where nothing on it is measured in px, and per size where something is
// (PaneResult.axisInPx). Counted through the probe renders, as test/selector-filter-union-cache.test.ts does.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/engine/pane", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/engine/pane")>();
  return { ...mod, renderPane: vi.fn(mod.renderPane) };
});

import { renderPane } from "../src/engine/pane";
import { renderChart, renderFigure } from "../src/engine/index";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const probes = (): number => vi.mocked(renderPane).mock.calls.filter((c) => c[3] === "probe").length;
const OPTIONS = ["a", "b", "c", "d"];
const spec = (extra: Record<string, unknown>): ChartSpec =>
  ({
    chartType: "bar",
    title: "{g}",
    data: "d.csv",
    xAxisType: "categorical",
    columns: { x: "x", value: "value" },
    title_selectors: { g: { column: "g", options: OPTIONS.map((id) => ({ id })) } },
    ...extra,
  }) as unknown as ChartSpec;
const rowsOf = (values: string[]): TidyRow[] =>
  OPTIONS.flatMap((g) => ["P", "Q"].flatMap((pane) => values.map((value, i) => ({ g, pane, x: `x${i}`, value, s: "S", kind: i ? "" : "total" })))) as unknown as TidyRow[];
/** The probes of a render that measured nothing, and of `call`. */
const counted = (call: () => unknown): number => {
  vi.mocked(renderPane).mockClear();
  call();
  return probes();
};

beforeEach(() => {
  vi.mocked(renderPane).mockClear();
});

const CALLOUT = { annotations: { points: [{ x: "x0", y: 23.7, label: "one line" }] } };
const STACK = { chartType: "stacked", columns: { x: "x", value: "value", series: "s" } };
const FALL = { chartType: "waterfall", columns: { x: "x", value: "value", kind: "kind" }, valueLabels: { show: true } };
const BINS = { chartType: "histogram", xAxisType: "numeric", columns: { x: "value" }, histogram: { binWidth: 5, domain: [0, 30] } };
const one = (s: ChartSpec): TidyRow[] => rowsOf(s.chartType === "waterfall" ? ["5", "-9"] : ["23.7", "9"]).filter((r) => (r as any).pane === "P");

describe("a chart's axis under a filtering selector", () => {
  it.each([
    ["plain bars", {}, false],
    ["a plain stack", STACK, false],
    ["a stack on its side that prints no totals", { ...STACK, orientation: "horizontal", barStack: { netDisplay: "none" } }, false],
    ["bars with a marker keyed in the legend alone", { annotations: { xAxis: [{ x: "x1", label: "Keyed", legend: true }] } }, false],
    ["bars with a marker's label", { annotations: { xAxis: [{ x: "x1", label: "In the plot" }] } }, true],
    ["bins with a band keyed in the legend alone", { ...BINS, annotations: { bands: [{ start: "4", end: "9", label: "Keyed", legend: true }] } }, false],
    ["bins with a band's label", { ...BINS, annotations: { bands: [{ start: "4", end: "9", label: "In the plot" }] } }, true],
    ["a waterfall without labels", { ...FALL, valueLabels: { show: false } }, false],
    ["bars with a callout", CALLOUT, true],
    ["a stack on its side with totals", { ...STACK, orientation: "horizontal", barStack: { netDisplay: "text" } }, true],
    ["a stack with totals of two lines", { ...STACK, barStack: { netDisplay: "text" }, value_suffix: "\nbillion" }, true],
    ["a waterfall whose level stands under its bar", FALL, true],
  ])("%s: measured again at a new size: %#", (_name, extra, inPx) => {
    const s = spec(extra as Record<string, unknown>);
    const rows = one(s);
    const at = (width: number, height: number, g: string): number => counted(() => renderChart(s, rows, { width, height, selections: { g } }));
    // Tall: whatever is printed has its room already, and is still there to make room for.
    const first = at(600, 900, "a");
    const again = at(600, 900, "b");
    expect(first - again).toBeGreaterThanOrEqual(OPTIONS.length);
    const smaller = at(400, 200, "b");
    if (inPx) expect(smaller - again).toBeGreaterThanOrEqual(OPTIONS.length);
    else expect(smaller).toBe(again);
    // Another option, and a size drawn before, measure nothing.
    expect(at(400, 200, "c")).toBe(again);
    expect(at(600, 900, "d")).toBe(again);
  });

  it("keeps a few sizes, so that a resize does not fill memory", () => {
    const s = spec(CALLOUT);
    const rows = one(s);
    const at = (width: number): number => counted(() => renderChart(s, rows, { width, height: 300 }));
    const first = at(600);
    const again = at(600);
    for (let w = 300; w < 320; w++) at(w);
    expect(at(319)).toBe(again);
    expect(at(600)).toBe(first);
  });
});

describe("a figure's axis under a filtering selector", () => {
  it.each(["shared", "per-pane"] as const)("%s: measured again at a new size only where a callout is", (mode) => {
    for (const [extra, inPx] of [[{}, false], [CALLOUT, true]] as const) {
      const s = spec({ ...extra, columns: { x: "x", value: "value", facet: "pane" }, small_multiples: { columns: 2, mode } });
      const rows = rowsOf(["23.7", "9"]);
      const at = (gridWidth: number, height: number, g: string): number => counted(() => renderFigure(s, rows, { width: gridWidth / 2, gridWidth, gridGap: 16, height, selections: { g } }));
      const first = at(728, 900, "a");
      const again = at(728, 900, "b");
      expect(first - again).toBe(2 * OPTIONS.length);
      expect(at(500, 200, "b") - again).toBe(inPx ? 2 * OPTIONS.length : 0);
      expect(at(500, 200, "c")).toBe(again);
    }
  });
});
