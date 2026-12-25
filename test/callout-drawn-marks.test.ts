// @vitest-environment jsdom
//
// Callouts against what the chart really draws: the row a dumbbell label needs is measured on the label
// as printed, a label inside a stack keeps off the net dot, and a leader ends at the markers there are.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { computeChartHeight } from "../src/engine/live/chart-body";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { chartOf, labelBox, leaders } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";
import { wrapToWidth } from "../src/engine/axes";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

type Spec = Record<string, unknown>;
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const both = (spec: Spec, rows: TidyRow[], size: { width?: number; height?: number } = {}): Array<[string, Element]> => {
  const s = spec as unknown as ChartSpec;
  const height = size.height ?? computeChartHeight(s, rows);
  return [
    ["live", chartOf(renderChart(s, rows, { document, width: size.width ?? 728, height }).svg)],
    ["export", chartOf(buildExportSvg(s, rows))],
  ];
};
interface Disk { x: number; y: number; r: number }
const disksOf = (chart: Element, selector: string): Disk[] =>
  [...chart.querySelectorAll(selector)].map((c) => {
    const [x, y] = translateOf(c);
    return { x: Number(c.getAttribute("cx") ?? 0) + x, y: Number(c.getAttribute("cy") ?? 0) + y, r: Number(c.getAttribute("r") ?? 0) };
  });
const gapTo = (b: { x0: number; x1: number; y0: number; y1: number }, d: Disk): number =>
  Math.hypot(Math.max(b.x0 - d.x, 0, d.x - b.x1), Math.max(b.y0 - d.y, 0, d.y - b.y1)) - d.r;
const heightOf = (chart: Element): number => Number((chart.closest("svg") ?? chart).getAttribute("height"));

describe("a dumbbell row is as tall as the label printed on it", () => {
  const NAME = "This is a very long series label that wraps onto several lines";
  const dumbbell = (point: Spec, extra: Spec = {}): Spec => ({
    chartType: "dumbbell", title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" },
    annotations: { points: [{ maxWidth: 65, ...point }] }, ...extra,
  });
  const pair = rowsOf(["c", "s", "v"], ["East", "A", 0], ["East", "B", 100]);
  const size = (spec: Spec, rows: TidyRow[]): number => computeChartHeight(spec as unknown as ChartSpec, rows);

  it("{series}: the same height as the name written out, and the label inside the svg", () => {
    const named = { series_labels: { B: NAME } };
    const token = dumbbell({ x: "East", series: "B", label: "{series}" }, named);
    const literal = dumbbell({ x: "East", series: "B", label: NAME }, named);
    expect(size(token, pair)).toBe(size(literal, pair));
    expect(size(token, pair)).toBeGreaterThan(200);
    const drawn = both(token, pair);
    both(literal, pair).forEach(([where, l], i) => expect(heightOf(drawn[i]![1]), where).toBe(heightOf(l)));
    for (const [where, chart] of drawn) {
      const b = labelBox(chart, wrapToWidth(NAME, 65, 11));
      expect(b.y0, where).toBeGreaterThanOrEqual(0);
      expect(b.y1, where).toBeLessThan(heightOf(chart));
    }
  });

  it("{x} takes the category's display name, {value} the formatted value", () => {
    const long = "Households in the East and the North";
    const extra = { x_labels: { East: long } };
    const at = (label: string, point: Spec = {}): number => size(dumbbell({ x: "East", series: "B", label, ...point }, extra), pair);
    expect(at("{x}")).toBe(at(long));
    expect(at("{x}")).toBeGreaterThan(at("x"));
    const fmt = { value_format: { prefix: "about one hundred and also ", suffix: " percent of it all" } };
    expect(at("{value}", fmt)).toBe(at("about one hundred and also 100.00 percent of it all"));
    expect(at("{value}", fmt)).toBeGreaterThan(at("x"));
    // With no `value_format` it reads as the axis' ticks do: "100" is wider than "9", and wraps here.
    expect(at("a {value}", { maxWidth: 22 })).toBe(at("a 100", { maxWidth: 22 }));
    expect(at("a {value}", { maxWidth: 22 })).toBeGreaterThan(at("a 9", { maxWidth: 22 }));
  });
});

describe("a label inside a stack keeps off the net dot", () => {
  const stack = (orientation: string, y: number, extra: Spec = {}): Spec => ({
    chartType: "stacked", orientation, title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" },
    yAxisPolicy: { min: -20, max: 100 }, annotations: { points: [{ x: "A", y, label: "Peak" }] }, ...extra,
  });
  const inkOf = (chart: Element): string | null => {
    const t = [...chart.querySelectorAll("text")].find((e) => e.textContent === "Peak")!;
    return t.closest("[fill]")!.getAttribute("fill");
  };
  for (const [name, spec, rows] of [
    ["horizontal, the dot under the bar's end", stack("horizontal", 98), rowsOf(["c", "s", "v"], ["A", "Up", 100], ["A", "Down", -2])],
    ["horizontal, the dot further in", stack("horizontal", 90), rowsOf(["c", "s", "v"], ["A", "Up", 100], ["A", "Down", -10])],
    ["vertical", stack("vertical", 98), rowsOf(["c", "s", "v"], ["A", "Up", 100], ["A", "Down", -2])],
  ] as Array<[string, Spec, TidyRow[]]>) it(name, () => {
    for (const [where, chart] of both(spec, rows, { width: 640, height: 340 })) {
      const dots = disksOf(chart, ".tbl-net-marker circle");
      expect(dots, where).toHaveLength(1);
      const b = labelBox(chart, "Peak");
      expect(gapTo(b, dots[0]!), where).toBeGreaterThan(0);
      // Still inside its bar, white on it.
      const up = [...chart.querySelectorAll('g[aria-label="bar"] rect')].map((r) => { const [x, y] = translateOf(r); return { x: Number(r.getAttribute("x")) + x, y: Number(r.getAttribute("y")) + y, w: Number(r.getAttribute("width")), h: Number(r.getAttribute("height")) }; });
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      expect(up.some((r) => cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h), where).toBe(true);
      expect(inkOf(chart)?.toLowerCase(), where).toMatch(/^#f+$/);
    }
  });
});

describe("a leader ends at the markers the chart draws", () => {
  const atEnd = (chart: Element, d: { x: number; y: number }): number => {
    const [l] = leaders(chart);
    return Math.hypot(l!.x1 - d.x, l!.y1 - d.y);
  };
  it("a row `shape_order` leaves out has no marker: the leader reaches its point, on a small dot", () => {
    const rows = rowsOf(["x", "v", "k"], [0, 0, "keep"], [10, 10, "keep"], [5, 5, "drop"]);
    for (const chartType of ["scatter", "dotplot"]) {
      const xAxisType = chartType === "scatter" ? "numeric" : "categorical";
      const spec = { chartType, title: "t", xAxisType, columns: { x: "x", value: "v", shape: "k" }, shape_order: ["keep"], annotations: { points: [{ x: "5", y: 5, label: "Dropped", dy: 30, connector: true }] } };
      for (const [where, chart] of both(spec, rows)) {
        expect(chart.querySelectorAll('g[aria-label="dot"] path'), `${chartType} ${where}`).toHaveLength(2);
        const dots = disksOf(chart, 'g[aria-label="callout point"] circle');
        expect(dots, `${chartType} ${where}`).toHaveLength(1);
        expect(atEnd(chart, dots[0]!), `${chartType} ${where}`).toBeLessThan(0.8);
      }
    }
  });

  it("a line point with a gap each side has its own dot: no second marker, the leader stops clear of it", () => {
    const rows = rowsOf(["x", "s", "v"], [0, "A", 2], [1, "A", ""], [2, "A", 5], [3, "A", ""], [4, "A", 3]);
    for (const [style, r] of [["bold", 4.5], ["plain", 3]] as Array<[string, number]>) {
      const spec = { chartType: "line", title: "t", xAxisType: "numeric", columns: { x: "x", series: "s", value: "v" }, ...(style === "bold" ? { series_styles: { A: { bold: true } } } : {}), annotations: { points: [{ x: "2", y: 5, label: "Alone", dx: 40, dy: 30, connector: true }] } };
      for (const [where, chart] of both(spec, rows)) {
        const lone = disksOf(chart, ".tbl-lone-point circle");
        expect(lone, `${style} ${where}`).toHaveLength(3);
        expect(chart.querySelectorAll('g[aria-label="callout marker"] circle'), `${style} ${where}`).toHaveLength(0);
        const at = lone.reduce((m, d) => (atEnd(chart, d) < atEnd(chart, m) ? d : m));
        expect(at.r, style).toBe(r);
        expect(Math.abs(atEnd(chart, at) - 6.6), `${style} ${where}`).toBeLessThan(0.8);
      }
    }
  });

  it("nor has a series `series_order` leaves out", () => {
    const rows = rowsOf(["x", "s", "v"], [0, "A", 0], [10, "A", 10], [0, "B", 5], [5, "B", 9], [10, "B", 5]);
    for (const extra of [{ chartType: "scatter" }, { chartType: "line", points: true }]) {
      const spec = { ...extra, title: "t", xAxisType: "numeric", columns: { x: "x", series: "s", value: "v" }, series_order: ["A"], annotations: { points: [{ x: "5", y: 9, label: "Gone", dy: 30, connector: true }] } };
      for (const [where, chart] of both(spec, rows)) {
        const dots = disksOf(chart, 'g[aria-label="callout point"] circle');
        expect(dots, `${extra.chartType} ${where}`).toHaveLength(1);
        expect(atEnd(chart, dots[0]!), `${extra.chartType} ${where}`).toBeLessThan(0.8);
      }
    }
  });

  it("net dots only in the blocks that draw them", () => {
    // The horizontal panes' narrow fallback: P2 has no negative, so `netDisplay: auto` draws it no dot.
    const rows = rowsOf(["c", "g", "s", "v"], ["A", "P1", "Up", 100], ["A", "P1", "Down", -40], ["B", "P2", "Up", 60], ["B", "P2", "Down", 30]);
    const point = (x: string, y: number): Spec => ({ x, y, label: `At ${x}`, dx: 40, dy: 22, connector: true });
    const spec = { chartType: "stacked", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v", section: "g" }, annotations: { points: [point("A", 60), point("B", 90)] } };
    const chart = chartOf(renderChart(spec as unknown as ChartSpec, rows, { document, width: 640, height: 300, stackPaneOf: (s: string) => s } as never).svg);
    const net = disksOf(chart, ".tbl-net-marker circle");
    expect(net).toHaveLength(1);
    const ls = leaders(chart).sort((a, b) => a.y1 - b.y1);
    expect(ls).toHaveLength(2);
    // A's stops 2px clear of its net dot. B's runs to its point, the bar's end.
    expect(Math.hypot(ls[0]!.x1 - net[0]!.x, ls[0]!.y1 - net[0]!.y)).toBeGreaterThan(net[0]!.r + 1.5);
    const bars = [...chart.querySelectorAll('g[aria-label="bar"] rect')].map((r) => Number(r.getAttribute("x")) + Number(r.getAttribute("width")) + translateOf(r)[0]);
    expect(Math.min(...bars.map((x) => Math.abs(x - ls[1]!.x1)))).toBeLessThan(0.8);
  });

  it("a lone point of a `column` overlay is a dot too", () => {
    const rows = rowsOf(["x", "v", "o"], [0, 2, 5], [1, 3, ""], [2, 2, 8], [3, 3, ""], [4, 2, 5]);
    const spec = { chartType: "line", title: "t", xAxisType: "numeric", columns: { x: "x", value: "v" }, overlays: [{ column: "o", label: "O" }], annotations: { points: [{ x: "2", y: 8, label: "Overlay", dx: 40, dy: 30, connector: true }] } };
    for (const [where, chart] of both(spec, rows)) {
      expect(chart.querySelectorAll('g[aria-label="callout point"] circle'), where).toHaveLength(0);
      const dot = disksOf(chart, "circle").reduce((m, d) => (atEnd(chart, d) < atEnd(chart, m) ? d : m));
      expect(atEnd(chart, dot), where).toBeGreaterThan(dot.r + 1.5);
      expect(atEnd(chart, dot), where).toBeLessThan(dot.r + 4);
    }
  });
});
