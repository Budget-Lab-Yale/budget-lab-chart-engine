// @vitest-environment jsdom
//
// `series_styles.<key>.bold` (line charts only): a 3px stroke drawn over every non-bold series (a
// series_groups member stays beneath the ungrouped series), a thicker legend swatch live and in the
// PNG export, and a validation error on any other chart type.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { validateSpec } from "../src/spec/validate";
import { TBL } from "../src/engine/theme";
import { iconFromLegendItem, iconShapes } from "../src/engine/icon";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const YEARS = ["2020", "2021", "2022", "2023"];
const rowsOf = (rs: Array<Record<string, string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))) as unknown as TidyRow[];

const ROWS = rowsOf(
  ["A", "B", "C"].flatMap((series, s) => YEARS.map((time, i) => ({ time, series, value: 1 + i + s }))),
);

const line = (extra: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "line",
    title: "t",
    data: "d.csv",
    xAxisType: "numeric",
    columns: { x: "time", value: "value", series: "series" },
    ...extra,
  }) as unknown as ChartSpec;

/** The stroke width a series' line path is drawn at: Plot writes a constant `strokeWidth` on the
 *  mark's `<g>`, so read the path's own attribute and fall back to its line group's. */
function strokeWidthOf(path: Element): string | null {
  return path.getAttribute("stroke-width") ?? path.closest('g[aria-label="line"]')?.getAttribute("stroke-width") ?? null;
}
function dashOf(path: Element): string | null {
  return (
    path.getAttribute("stroke-dasharray") ?? path.closest('g[aria-label="line"]')?.getAttribute("stroke-dasharray") ?? null
  );
}
const linePaths = (svg: Element): Element[] => [...svg.querySelectorAll('g[aria-label="line"] path[data-series]')];
const widthsBySeries = (svg: Element): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const p of linePaths(svg)) (out[p.getAttribute("data-series")!] ??= []).push(strokeWidthOf(p)!);
  return out;
};

describe("bold series (series_styles.<key>.bold)", () => {
  it("TBL.strokeWidth.bold is 3", () => {
    expect(TBL.strokeWidth.bold).toBe(3);
  });

  it("bold line strokes 3px; the others stay 2", () => {
    const { svg } = renderChart(line({ series_styles: { B: { bold: true } } }), ROWS);
    expect(widthsBySeries(svg)).toEqual({ A: ["2"], B: ["3"], C: ["2"] });
  });

  it("bold drawn last: B's path follows A's and C's in document order", () => {
    const { svg, colors } = renderChart(line({ series_styles: { B: { bold: true } } }), ROWS);
    const order = linePaths(svg).map((p) => p.getAttribute("data-series"));
    expect(order).toEqual(["A", "C", "B"]);
    // The tag matches the path actually drawn (stroke colour), not just its position.
    for (const p of linePaths(svg)) {
      expect(p.getAttribute("stroke")?.toLowerCase()).toBe(colors.get(p.getAttribute("data-series")!)?.toLowerCase());
    }
  });

  it("the exception: a bold series_groups member stays beneath a non-bold ungrouped series, live and in the export", () => {
    const spec = line({ series_styles: { B: { bold: true } }, series_groups: [{ label: "G", series: ["B", "C"] }] });
    const order = (svg: Element) => linePaths(svg).map((p) => p.getAttribute("data-series"));
    // Members first (non-bold C, then bold B), then the ungrouped A.
    expect(order(renderChart(spec, ROWS).svg)).toEqual(["C", "B", "A"]);
    expect(order(buildExportSvg(spec, ROWS))).toEqual(["C", "B", "A"]);
    expect(widthsBySeries(renderChart(spec, ROWS).svg).B).toEqual(["3"]);
  });

  it("bold + dashed: 3px AND the dash array; the bold dashed line still paints above non-bold solid", () => {
    const { svg } = renderChart(line({ series_styles: { B: { bold: true, dashed: true }, C: { dashed: true } } }), ROWS);
    const paths = linePaths(svg);
    const b = paths.find((p) => p.getAttribute("data-series") === "B")!;
    expect(strokeWidthOf(b)).toBe("3");
    expect(dashOf(b)).toBe(TBL.dashArray);
    expect(paths.map((p) => p.getAttribute("data-series"))).toEqual(["C", "A", "B"]);
  });

  it("a bold series' projected runs are bold too, and still drawn after the non-bold series", () => {
    const rows = rowsOf(
      ["A", "B"].flatMap((series, s) =>
        YEARS.map((time, i) => ({ time, series, value: 1 + i + s, proj: i >= 2 ? "1" : "0" })),
      ),
    );
    const { svg } = renderChart(line({ series_styles: { A: { bold: true } }, projected_field: "proj" }), rows);
    const paths = linePaths(svg);
    const order = paths.map((p) => p.getAttribute("data-series"));
    expect(order.lastIndexOf("B")).toBeLessThan(order.indexOf("A"));
    for (const p of paths) {
      expect(strokeWidthOf(p)).toBe(p.getAttribute("data-series") === "A" ? "3" : "2");
    }
    // The projected run of A is dashed, the actual run solid.
    const aDashes = paths.filter((p) => p.getAttribute("data-series") === "A").map(dashOf);
    expect(aDashes).toContain(TBL.dashArray);
    expect(aDashes).toContain(null);
  });

  it("points follow the same tiers, and each dot keeps its series tag", () => {
    const { svg } = renderChart(line({ series_styles: { A: { bold: true } }, points: true }), ROWS);
    const dots = [...svg.querySelectorAll('g[aria-label="dot"] path')].map((d) => d.getAttribute("data-series"));
    expect(dots).toEqual([...YEARS.map(() => "B"), ...YEARS.map(() => "C"), ...YEARS.map(() => "A")]);
  });

  it("legend row for B carries bold: true; non-bold rows have no bold key at all", () => {
    const { legendItems, seriesKeyRows } = renderChart(line({ series_styles: { B: { bold: true } } }), ROWS);
    const row = (s: string) => legendItems!.find((r) => r.series === s)!;
    expect(row("B").bold).toBe(true);
    expect("bold" in row("A")).toBe(false);
    expect("bold" in row("C")).toBe(false);
    expect(seriesKeyRows.find((r) => r.series === "B")!.bold).toBe(true);
  });

  it("the icon for a bold row draws a thicker line than a plain one", () => {
    const weight = (bold: boolean) => {
      const [s] = iconShapes(iconFromLegendItem({ color: "#000000", markerShape: "line", ...(bold ? { bold } : {}) }));
      return s!.kind === "line" ? s!.strokeWidth : NaN;
    };
    expect(weight(true)).toBeGreaterThan(weight(false));
  });

  it("live legend: B's swatch line is thicker than A's", async () => {
    const { mountChart } = await import("../src/engine/render-live");
    document.body.innerHTML = "";
    const host = document.createElement("div");
    document.body.appendChild(host);
    mountChart(host, { spec: line({ series_styles: { B: { bold: true } } }), rows: ROWS, width: 720 });
    const swatchWidth = (s: string) =>
      Number(host.querySelector(`.tbl-legend-item[data-series="${s}"] .tbl-legend-swatch line`)?.getAttribute("stroke-width"));
    expect(swatchWidth("B")).toBeGreaterThan(swatchWidth("A"));
    document.body.innerHTML = "";
  });

  it("PNG export: B's legend swatch is thicker than A's, and B's line is 3px", () => {
    const svg = buildExportSvg(line({ series_styles: { B: { bold: true } } }), ROWS);
    const icons = [...svg.querySelectorAll("g.tbl-icon")].filter((g) => !g.closest("svg.tblchart"));
    expect(icons.length).toBe(3);
    // Legend rows are A, B, C in series order.
    const weights = icons.map((g) => Number(g.querySelector("line")?.getAttribute("stroke-width")));
    expect(weights[1]).toBeGreaterThan(weights[0]!);
    expect(weights[0]).toBe(weights[2]);
    expect(widthsBySeries(svg)).toEqual({ A: ["2"], B: ["3"], C: ["2"] });
  });

  it("bold in small multiples: every pane draws B at 3px, last", () => {
    const rows = rowsOf(
      ["ne", "s"].flatMap((region) =>
        ["A", "B", "C"].flatMap((series, s) => YEARS.map((time, i) => ({ region, time, series, value: 1 + i + s }))),
      ),
    );
    const spec = line({
      columns: { x: "time", value: "value", series: "series", facet: "region" },
      small_multiples: { columns: 2 },
      series_styles: { B: { bold: true } },
    });
    const fig = renderFigure(spec, rows);
    expect(fig.panes.length).toBe(2);
    for (const pane of fig.panes) {
      expect(widthsBySeries(pane.svg!)).toEqual({ A: ["2"], B: ["3"], C: ["2"] });
      expect(linePaths(pane.svg!).map((p) => p.getAttribute("data-series"))).toEqual(["A", "C", "B"]);
    }
    expect(fig.legendItems!.find((r) => r.series === "B")!.bold).toBe(true);
    // And the figure's PNG export.
    expect(widthsBySeries(buildExportSvg(spec, rows))).toEqual({ A: ["2", "2"], B: ["3", "3"], C: ["2", "2"] });
  });

  it("no bold style: the series draw in their old order at 2px", () => {
    const { svg, legendItems } = renderChart(line({ series_styles: { B: { bold: false } } }), ROWS);
    expect(linePaths(svg).map((p) => p.getAttribute("data-series"))).toEqual(["A", "B", "C"]);
    expect(widthsBySeries(svg)).toEqual({ A: ["2"], B: ["2"], C: ["2"] });
    expect(legendItems!.some((r) => "bold" in r)).toBe(false);
  });
});

describe("bold series validation", () => {
  it("accepts bold on a line chart, alone or with dashed", () => {
    expect(validateSpec(line({ series_styles: { B: { bold: true } } })).errors).toEqual([]);
    expect(validateSpec(line({ series_styles: { B: { bold: true, dashed: true } } })).errors).toEqual([]);
  });

  it("accepts bold on a small-multiples line chart", () => {
    const spec = line({
      columns: { x: "time", value: "value", series: "series", facet: "region" },
      small_multiples: { columns: 2 },
      series_styles: { B: { bold: true } },
    });
    expect(validateSpec(spec).errors).toEqual([]);
  });

  for (const chartType of ["bar", "scatter", "area", "stacked", "dotplot", "dumbbell", "waterfall", "histogram"]) {
    it(`rejects bold on chartType ${chartType}, naming series_styles and the chart type`, () => {
      const spec = { ...line({ series_styles: { B: { bold: true } } }), chartType } as unknown as ChartSpec;
      const res = validateSpec(spec);
      expect(res.valid).toBe(false);
      const err = res.errors.find((e) => e.includes("bold"));
      expect(err).toBeDefined();
      expect(err).toContain("series_styles");
      expect(err).toContain(`"${chartType}"`);
    });
  }

  for (const chartType of ["timeline", "treemap"]) {
    it(`rejects bold on chartType ${chartType} (which rejects series_styles outright)`, () => {
      const spec = { ...line({ series_styles: { B: { bold: true } } }), chartType, xAxisType: "temporal" } as unknown as ChartSpec;
      const res = validateSpec(spec);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("series_styles"))).toBe(true);
    });
  }

  it("bold: false is not an error off a line chart (it asks for nothing)", () => {
    const spec = { ...line({ series_styles: { B: { bold: false } } }), chartType: "bar", xAxisType: "categorical" } as unknown as ChartSpec;
    expect(validateSpec(spec).errors.filter((e) => e.includes("bold"))).toEqual([]);
  });

  it("bold must be a boolean", () => {
    const res = validateSpec(line({ series_styles: { B: { bold: "yes" } } }));
    expect(res.valid).toBe(false);
  });
});
