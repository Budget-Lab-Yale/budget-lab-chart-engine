// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { BAR_LEGEND_OPTION, paintedBarLegend, type LegendItem } from "../src/engine/legend-items";
import { iconFromLegendItem, iconShapes, iconWidth } from "../src/engine/icon";
import { renderLegend } from "../src/engine/legend";
import type { SeriesPaint } from "../src/engine/series-key";
import { resolveHatch } from "../src/engine/hatch";
import { mountChart } from "../src/engine/render-live";

const fillsOf = (root: Element, selector: string): string[] =>
  [...root.querySelectorAll<SVGElement>(selector)].map(e => e.style.fill);
// CSSOM may serialize hex fills as rgb(). Compare known colours in that same
// representation, retaining exact tile count, duplicates and drawing order.
const cssFill = (color: string): string => {
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.style.fill = color;
  return rect.style.fill;
};
const sharedFills = ["#663399", "#0072B2", "#E69F00"].map(cssFill);

const spec = {
  chartType: "bar", title: "Painted keys", data: "d.csv", xAxisType: "categorical",
  columns: { x: "time", value: "value", series: "series", facet: "f" },
  small_multiples: { columns: 2 }, bar_color: "#663399",
} as ChartSpec;
const rows = [
  { time: "A", value: "4", series: "One", f: "L" },
  { time: "A", value: "3", series: "One", f: "R" },
  { time: "A", value: "5", series: "Two", f: "R" },
] as unknown as TidyRow[];

describe("painted bar legend", () => {
  it("includes the override from the first pane in the shared key and export", () => {
    const fig = renderFigure(spec, rows, { document, width: 728, height: 400 });
    const key = fig.legendItems!.find(i => i.series === "One")!;
    expect(JSON.stringify(key).toLowerCase()).toContain("#663399");
    const svg = buildExportSvg(spec, rows);
    const keys = [...svg.querySelectorAll(".tbl-icon")];
    expect(keys.map(k => k.outerHTML).join("").toLowerCase()).toContain("#663399");
  });

  for (const mode of ["shared", "per-pane"] as const) {
    for (const legendPosition of ["top", "right"] as const) {
      it(`${mode}, ${legendPosition}: page and export draw the same actual fill tiles`, () => {
        const s = { ...spec, small_multiples: { columns: 2, mode }, legendPosition } as ChartSpec;
        const fig = renderFigure(s, rows, { document, width: 728, height: 400 });
        const host = document.createElement("div");
        mountChart(host, { spec: s, rows, width: 900 });
        const fills = fillsOf(host, ".tbl-legend-swatch rect");
        expect(fills).toEqual(sharedFills);
        const exported = buildExportSvg(s, rows);
        expect(fillsOf(exported, ".tbl-icon rect")).toEqual(fills);
        const one = fig.legendItems!.filter(i => i.series === "One");
        expect(one).toHaveLength(BAR_LEGEND_OPTION === "A" ? 1 : 2);
      });
    }
  }

  it("mountChart carries the shared multi-paint key to the live page", () => {
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec, rows, width: 900 });
    expect(fillsOf(host, ".tbl-legend-swatch rect")).toEqual(sharedFills);
    host.remove();
  });

  it("a real right-side legend and its export both retain all paints", () => {
    const s: ChartSpec = {
      chartType: "bar", title: "Right key", data: "d.csv", xAxisType: "categorical",
      columns: { x: "time", value: "value", series: "series" },
      series_groups: [{ label: "One", series: ["One"] }],
      bar_color: "#663399", category_colors: { B: "#123456" }, legendPosition: "right",
    };
    const r = [
      { time: "A", series: "One", value: "4" }, { time: "B", series: "One", value: "6" },
    ] as unknown as TidyRow[];
    const host = document.createElement("div");
    document.body.append(host);
    mountChart(host, { spec: s, rows: r, width: 900 });
    expect(host.querySelector(".figure-body--legend-right")).not.toBeNull();
    const expected = ["#663399", "#123456"].map(cssFill);
    expect(fillsOf(host, ".tbl-legend-swatch rect")).toEqual(expected);
    expect(fillsOf(buildExportSvg(s, r), ".tbl-icon rect")).toEqual(expected);
    host.remove();
  });

  it("ignored overrides leave an ordinary grouped chart and export byte-identical", () => {
    const { small_multiples: _panes, bar_color: _bar, ...rest } = spec;
    const control = { ...rest, columns: { x: "time", value: "value", series: "series" } } as ChartSpec;
    const withIgnored = { ...control, bar_color: "none", category_colors: { A: "#663399" } };
    const groupedRows = rows.slice(1);
    expect(buildExportSvg(withIgnored, groupedRows).outerHTML).toBe(buildExportSvg(control, groupedRows).outerHTML);
    const a = document.createElement("div"), b = document.createElement("div");
    mountChart(a, { spec: control, rows: groupedRows, width: 900 });
    mountChart(b, { spec: withIgnored, rows: groupedRows, width: 900 });
    expect(b.innerHTML).toBe(a.innerHTML);
  });

  it("a none pane never contributes the series colour in its place", () => {
    const fig = renderFigure({ ...spec, bar_color: "none" }, rows, { document, width: 728, height: 400 });
    const one = fig.legendItems!.filter(i => i.series === "One");
    const fills = one.flatMap(i => iconShapes(iconFromLegendItem(i))).filter(p => p.kind === "rect").map(p => p.fill);
    expect(fills[0]).toBe("none");
  });

  it("currentColor is resolved to chart text ink, never legend text ink", () => {
    const fig = renderFigure({ ...spec, bar_color: "currentColor" }, rows, { document, width: 728, height: 400 });
    const one = fig.legendItems!.filter(i => i.series === "One");
    const fills = one.flatMap(i => iconShapes(iconFromLegendItem(i))).filter(p => p.kind === "rect").map(p => p.fill.toUpperCase());
    expect(fills[0]).toBe("#4A4A4A");
    expect(fills).not.toContain("CURRENTCOLOR");
  });

  it("does not create a series legend for a lone category-coloured series", () => {
    const s: ChartSpec = { chartType: "bar", title: "t", data: "d.csv", xAxisType: "categorical",
      category_colors: { A: "#663399" }, legend: true };
    expect(renderChart(s, rows.slice(0, 1), { document, width: 728 }).legendItems).toBeNull();
  });

  it("keys an explicit currentColor category with the chart's ink", () => {
    const s: ChartSpec = { chartType: "bar", title: "t", data: "d.csv", xAxisType: "categorical",
      category_colors: { A: "currentColor" }, category_legend: true };
    const key = renderChart(s, rows.slice(0, 1), { document, width: 728 }).legendItems!;
    expect(key).toHaveLength(1);
    expect(key[0]!.color!.toUpperCase()).toBe("#4A4A4A");
  });

  it("orders paints by x_order, not by the input row order", () => {
    const s: ChartSpec = { chartType: "bar", title: "t", data: "d.csv", xAxisType: "categorical",
      x_order: ["B", "A"], category_colors: { A: "#663399", B: "#123456" },
      series_groups: [{ label: "One", series: ["One"] }] };
    const r = [{ time: "A", series: "One", value: "4" }, { time: "B", series: "One", value: "6" }] as unknown as TidyRow[];
    const key = renderChart(s, r, { document, width: 728 }).legendItems!;
    expect(key.flatMap(i => iconShapes(iconFromLegendItem(i))).filter(p => p.kind === "rect").map(p => p.fill))
      .toEqual(["#123456", "#663399"]);
  });

  it("uniform highlight dimming remains the original grey key", () => {
    const s = { ...spec, bar_color: undefined, highlightSeries: ["Two"] };
    const fig = renderFigure(s, rows, { document, width: 728, height: 400 });
    const one = fig.legendItems!.find(i => i.series === "One")!;
    expect(one.paints).toBeUndefined();
    expect(one.color!.toUpperCase()).toBe("#BBBBBB");
  });
});

const base: LegendItem = { series: "One", label: "One", color: "#123456", dashed: false, markerShape: "rect" };
const painted = (colors: string[]): Map<string, SeriesPaint>[] => [new Map([["One", {
  own: new Map(), category: new Map(), bars: colors.map((color, position) => ({ color, position })),
}]])];

describe.each(["A", "B"] as const)("painted legend option %s", option => {
  it("does not alter an already truthful key or its live markup", () => {
    const result = paintedBarLegend([base], painted(["#123456", "#123456"]), option);
    expect(result).toEqual([base]);
    expect(result[0]).toBe(base);
    const before = document.createElement("div"), after = document.createElement("div");
    renderLegend(before, [base]); renderLegend(after, result);
    expect(after.innerHTML).toBe(before.innerHTML);
  });
  it("deduplicates paints in appearance order and keeps alpha and none", () => {
    const result = paintedBarLegend([base], painted(["#663399", "rgba(0,0,255,0.3)", "none", "#663399"]), option);
    const fills = result.flatMap(i => iconShapes(iconFromLegendItem(i))).filter(p => p.kind === "rect").map(p => p.fill);
    expect(fills).toEqual(["#663399", "rgba(0,0,255,0.3)", "none"]);
    if (option === "A") expect(iconWidth(iconFromLegendItem(result[0]!))).toBe(42);
    else expect(result.map(i => i.label)).toEqual(["One (#663399)", "One (rgba(0,0,255,0.3))", "One (none)"]);
  });
  it("does not invent a sample colour when the palette exceeds the limit", () => {
    const colors = ["#100000", "#200000", "#300000", "#400000", "#500000", "#600000", "#700000", "#800000", "#900000"];
    const result = paintedBarLegend([base], painted(colors.slice(0, option === "A" ? 5 : 9)), option);
    expect(result).toHaveLength(1);
    expect(result[0]!.label).toBe("One (varied fills)");
    expect(iconShapes(iconFromLegendItem(result[0]!))).toEqual([]);
  });
  it("keeps each tile's painted texture", () => {
    const panes = painted(["#663399", "#123456"]);
    const bars = panes[0]!.get("One")!.bars!;
    bars.forEach(b => { b.hatch = resolveHatch("/", b.color); });
    const result = paintedBarLegend([base], panes, option);
    const primitives = result.flatMap(i => iconShapes(iconFromLegendItem(i)));
    expect(primitives.filter(p => p.kind === "polygon").length).toBeGreaterThan(1);
    expect(primitives.filter(p => p.kind === "rect").map(p => p.fill)).toEqual(["#663399", "#123456"]);
  });
  it("shows an outline on an empty tile only when the bar has one", () => {
    const panes = painted(["none"]);
    panes[0]!.get("One")!.bars![0]!.stroke = "#123456";
    const result = paintedBarLegend([base], panes, option);
    expect(iconShapes(iconFromLegendItem(result[0]!))).toEqual([
      { kind: "rect", x: 0.5, y: 0.5, width: 13, height: 13, rx: 0, fill: "none", stroke: "#123456", strokeWidth: 1 },
    ]);
  });
  it("only whole-series rows can hover or pin", () => {
    const result = paintedBarLegend([base], painted(["#663399", "#123456"]), option);
    const host = document.createElement("div");
    const handle = renderLegend(host, result)!;
    handle.toggle("One");
    expect(handle.pinnedSeries()).toEqual(option === "A" ? ["One"] : []);
    expect(host.querySelectorAll("button.tbl-legend-item")).toHaveLength(option === "A" ? 1 : 0);
  });
});
