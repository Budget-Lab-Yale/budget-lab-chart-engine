// @vitest-environment jsdom
//
// A `column` value with no neighbour to join to draws as a dot a reader can see (print-port item B6):
// the size of a line chart's point marker, never thinner than 1.5x the line's own stroke.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { OVERLAY_DOT_CLASS } from "../src/engine/marks/overlay";
import { MARK_LINE_POINT_R, MARK_LINE_POINT_PANE_R } from "../src/engine/theme";
import { validateChart } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ROWS = [
  ["1", "1", "3"], ["2", "2", "4"], ["3", "3", ""], ["4", "4", "6"], ["5", "5", ""], ["6", "6", "7"], ["7", "7", "7.5"],
].map(([x, y, c]) => ({ x, y, c, s: "A", p: "P" })) as unknown as TidyRow[];
const spec = (o: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType: "scatter", xAxisType: "numeric", title: "t", data: "d.csv", columns: { x: "x", value: "y", series: "s" }, overlays: [{ column: "c", ...o }], ...extra }) as unknown as ChartSpec;
const OPTS = { width: 720, height: 400, document };
const dots = (svg: Element) => [...svg.querySelectorAll(`.${OVERLAY_DOT_CLASS} circle`)];
const at = (svg: unknown, axis: string, v: number): number => (svg as { scale: (n: string) => { apply: (v: number) => number } }).scale(axis).apply(v);

describe("lone point of a column overlay (B6)", () => {
  it("draws one dot, at the lone value only, the size of a line chart's point marker", () => {
    const { svg } = renderChart(spec(), ROWS, OPTS);
    const ds = dots(svg);
    expect(ds).toHaveLength(1);
    expect(+ds[0]!.getAttribute("r")!).toBe(MARK_LINE_POINT_R);
    expect(+ds[0]!.getAttribute("cx")!).toBeCloseTo(at(svg, "x", 4), 3);
    expect(+ds[0]!.getAttribute("cy")!).toBeCloseTo(at(svg, "y", 6), 3);
  });

  it("grows with a heavy line, and uses the pane size in a pane", () => {
    expect(+dots(renderChart(spec({ strokeWidth: 4 }), ROWS, OPTS).svg)[0]!.getAttribute("r")!).toBe(6);
    const fig = renderFigure(spec({}, { columns: { x: "x", value: "y", series: "s", facet: "p" }, small_multiples: { columns: 1 } }), ROWS, OPTS);
    expect(+dots(fig.panes[0]!.svg!)[0]!.getAttribute("r")!).toBe(MARK_LINE_POINT_PANE_R);
  });

  it("carries its line's series and legend keys, and lets the pointer through", () => {
    const { svg } = renderChart(spec({ label: "Target", legend: true }), ROWS, OPTS);
    const d = dots(svg)[0]!;
    const line = svg.querySelector(".tbl-overlay-line path")!;
    expect(d.getAttribute("data-series")).toBe("A");
    expect(d.getAttribute("data-annotation")).toBe(line.getAttribute("data-annotation"));
    expect(d.getAttribute("data-annotation")).toBeTruthy();
    expect(d.closest('[pointer-events="none"]')).not.toBeNull();
  });

  it("is in the PNG export, and its label clears it", () => {
    expect(dots(buildExportSvg(spec(), ROWS))).toHaveLength(1);
    const { svg } = renderChart(spec({ label: "Lone", labelPosition: "middle" }), ROWS, OPTS);
    const t = svg.querySelector("g.tbl-overlay-label text")!;
    const y = (s: string | null): number => Number(/translate\([-\d.]+[ ,]+([-\d.]+)/.exec(s ?? "")?.[1] ?? 0);
    const centre = y(t.getAttribute("transform")) + y(t.closest("g.tbl-overlay-label")!.getAttribute("transform"));
    expect(+dots(svg)[0]!.getAttribute("cy")! - MARK_LINE_POINT_R - (centre + 5.5)).toBeGreaterThanOrEqual(1);
  });

  const withC = (c: string[], s?: string[]): TidyRow[] =>
    c.map((v, i) => ({ x: `${i + 1}`, y: `${i + 1}`, c: v, s: s?.[i] ?? "A", p: "P" })) as unknown as TidyRow[];

  it("draws one at the end of the line, with a blank on its one side only", () => {
    for (const [c, x] of [[["5", "5", "5", "5", "", "5"], 6], [["5", "", "5", "5", "5", "5"], 1]] as const) {
      const { svg } = renderChart(spec(), withC([...c]), OPTS);
      expect(dots(svg)).toHaveLength(1);
      expect(+dots(svg)[0]!.getAttribute("cx")!).toBeCloseTo(at(svg, "x", x), 3);
    }
  });

  it("draws nothing for a line with one value in range: no dot, no label, no wider axis", () => {
    const top = (svg: unknown): number => (svg as { scale: (n: string) => { domain: number[] } }).scale("y").domain[1]!;
    const s = spec({ label: "Only" });
    expect(validateChart(s).valid).toBe(true);
    const drawn = (svg: Element): number[] => [dots(svg).length, svg.querySelectorAll("g.tbl-overlay-label text").length];
    const none = renderChart(s, withC(["", "", "50", "", "", ""]), OPTS).svg;
    expect(drawn(none)).toEqual([0, 0]);
    expect(top(none)).toBeLessThan(50);
    // Two such values are a line with two lone points.
    const two = renderChart(s, withC(["", "50", "", "50", "", ""]), OPTS).svg;
    expect(drawn(two)).toEqual([2, 1]);
    expect(top(two)).toBeGreaterThanOrEqual(50);
    // The same count is per series, and after `domain` has cropped the line.
    const bySeries = renderChart(s, withC(["5", "", "5", "", "5", ""], ["A", "A", "A", "B", "B", "B"]), OPTS).svg;
    expect(dots(bySeries).map((d) => d.getAttribute("data-series"))).toEqual(["A", "A"]);
    const cropped = renderChart(spec({ label: "Only", domain: [1, 3] }), withC(["", "50", "", "50", "", ""]), OPTS).svg;
    expect(drawn(cropped)).toEqual([0, 0]);
  });

  it("draws none where the line has no lone point, or the point is off the pinned axis", () => {
    const whole = ROWS.map((r) => ({ ...r, c: (r as Record<string, string>).y })) as TidyRow[];
    expect(dots(renderChart(spec(), whole, OPTS).svg)).toHaveLength(0);
    expect(dots(renderChart(spec({}, { yAxisPolicy: { min: 0, max: 5 } }), ROWS, OPTS).svg)).toHaveLength(0);
  });
});
