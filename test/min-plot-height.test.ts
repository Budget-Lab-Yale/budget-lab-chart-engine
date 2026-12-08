// @vitest-environment jsdom
//
// `min_plot_height`: a floor on the PLOT AREA's height (the region inside the axes: SVG height less
// the stamped top and bottom margins), wherever the engine picks the height — the live single
// chart, each pane of a small-multiples figure, and the PNG export. A host's explicit
// `MountOptions.height` is never raised. Absent, or met already, nothing changes, live or export.
import { describe, it, expect, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import { renderChart } from "../src/engine/index";
import { mountChart, computeChartHeight } from "../src/engine/render-live";
import { applyMinPlotHeight } from "../src/engine/pane";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const ser = (el: Element): string => new XMLSerializer().serializeToString(el);
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const heightOf = (svg: SVGSVGElement): number => Number(svg.getAttribute("height"));
/** The plot area's height: the SVG's height less the margins renderPane stamped on it. */
const plotOf = (svg: SVGSVGElement): number =>
  heightOf(svg) - Number(svg.dataset.marginTop) - Number(svg.dataset.marginBottom);
/** The chart SVG an export composed: the nested <svg> elements directly under its root. */
const chartsOf = (root: SVGSVGElement): SVGSVGElement[] =>
  [...root.children].filter((c) => c.tagName.toLowerCase() === "svg") as SVGSVGElement[];

const with_ = (spec: ChartSpec, extra: Record<string, unknown>): ChartSpec =>
  ({ ...spec, ...extra }) as unknown as ChartSpec;

const LINE = {
  chartType: "line",
  title: "T",
  xAxisType: "numeric",
  columns: { x: "x", value: "y" },
  data: "d.csv",
} as unknown as ChartSpec;
const LINE_ROWS = [0, 10, 20, 30].map((x, i) => ({ x: String(x), y: String(i + 1) })) as unknown as TidyRow[];

// The State of Tariffs `etr-by-country` shape: a horizontal stack of two countries.
const HSTACK = {
  chartType: "stacked",
  orientation: "horizontal",
  title: "Effective tariff rate by country",
  xAxisType: "categorical",
  columns: { x: "country", value: "v", series: "kind" },
  data: "d.csv",
} as unknown as ChartSpec;
const HSTACK_ROWS = ["China", "Canada"].flatMap((country, ci) =>
  ["Section 232", "IEEPA", "Other"].map((kind, k) => ({ country, kind, v: String(4 + 3 * ci + 2 * k) })),
) as unknown as TidyRow[];

const FIGURE = with_(LINE, {
  columns: { x: "x", value: "y", facet: "f" },
  small_multiples: { mode: "shared", columns: 2 },
});
const FIGURE_ROWS = ["P", "Q", "R"].flatMap((f) =>
  [0, 10, 20, 30].map((x, i) => ({ x: String(x), y: String(i + 1), f })),
) as unknown as TidyRow[];

beforeEach(() => {
  document.body.innerHTML = "";
});

function mount(spec: ChartSpec, rows: TidyRow[], extra: Record<string, unknown> = {}): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  mountChart(container, { spec, rows, width: 720, ...extra } as never);
  return container;
}
const liveSvg = (container: HTMLElement): SVGSVGElement =>
  container.querySelector<SVGSVGElement>(".figure-canvas svg")!;
const paneSvgs = (container: HTMLElement): SVGSVGElement[] =>
  [...container.querySelectorAll<SVGSVGElement>(".figure-pane svg")].filter((s) => s.dataset.marginTop != null);

describe("applyMinPlotHeight", () => {
  it("raises a height so the plot between the margins reaches the floor, and never lowers one", () => {
    expect(applyMinPlotHeight(400, 18, 28, 500)).toBe(546);
    expect(applyMinPlotHeight(400, 18, 28, 354)).toBe(400);
    expect(applyMinPlotHeight(400, 18, 28, 100)).toBe(400);
    expect(applyMinPlotHeight(400, 18, 28, undefined)).toBe(400);
  });
});

describe("CONFIG-SPEC Axes: min_plot_height floors the plot area of a live chart", () => {
  it("a line at the 400px default with min_plot_height 500 gets a plot area of 500", () => {
    const control = liveSvg(mount(LINE, LINE_ROWS));
    expect(heightOf(control)).toBe(400);
    expect(plotOf(control)).toBeLessThan(500);
    const svg = liveSvg(mount(with_(LINE, { min_plot_height: 500 }), LINE_ROWS));
    expect(plotOf(svg)).toBe(500);
    expect(heightOf(svg)).toBe(500 + Number(svg.dataset.marginTop) + Number(svg.dataset.marginBottom));
  });

  it("a floor the default height already meets changes nothing: byte-identical to no floor", () => {
    const absent = ser(liveSvg(mount(LINE, LINE_ROWS)));
    document.body.innerHTML = "";
    const met = ser(liveSvg(mount(with_(LINE, { min_plot_height: 100 }), LINE_ROWS)));
    expect(met).toBe(absent);
  });

  it("a two-row horizontal stack (etr-by-country) with min_plot_height 320 gets a plot area of 320", () => {
    const control = liveSvg(mount(HSTACK, HSTACK_ROWS));
    expect(plotOf(control)).toBeLessThan(320);
    const spec = with_(HSTACK, { min_plot_height: 320 });
    const svg = liveSvg(mount(spec, HSTACK_ROWS));
    expect(plotOf(svg)).toBe(320);
    // The row-sized height model carries the floor, so the live mount's height already holds it.
    expect(computeChartHeight(spec, HSTACK_ROWS)).toBe(heightOf(svg));
    expect(horizontalBarChartHeight(spec, HSTACK_ROWS)).toBe(heightOf(svg));
  });

  it("a row-sized chart whose rows already need more than the floor is unchanged", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ country: `Country ${i + 1}`, kind: "IEEPA", v: String(5 + (i % 4)) }));
    const absent = ser(liveSvg(mount(HSTACK, rows as unknown as TidyRow[])));
    document.body.innerHTML = "";
    const met = ser(liveSvg(mount(with_(HSTACK, { min_plot_height: 100 }), rows as unknown as TidyRow[])));
    expect(met).toBe(absent);
  });

  it("every row-sized shape takes the floor: bar, grouped bar, dumbbell, sectioned stack", () => {
    const bar = { ...HSTACK, chartType: "bar", columns: { x: "country", value: "v" } };
    const barRows = HSTACK_ROWS.filter((r) => r.kind === "IEEPA");
    const sectioned = { ...HSTACK, columns: { x: "country", value: "v", series: "kind", section: "region" } };
    const sectionedRows = HSTACK_ROWS.map((r) => ({ ...r, region: r.country === "China" ? "Asia" : "Americas" }));
    const dumbbell = {
      chartType: "dumbbell", title: "T", xAxisType: "categorical",
      columns: { x: "country", value: "v", series: "kind" }, data: "d.csv",
    };
    const dumbbellRows = HSTACK_ROWS.filter((r) => r.kind !== "Other");
    const cases: Array<[string, unknown, unknown]> = [
      ["bar", bar, barRows],
      ["grouped bar", { ...bar, columns: HSTACK.columns }, HSTACK_ROWS],
      ["dumbbell", dumbbell, dumbbellRows],
      ["sectioned stack", sectioned, sectionedRows],
    ];
    for (const [name, spec, rows] of cases) {
      document.body.innerHTML = "";
      const control = liveSvg(mount(spec as ChartSpec, rows as TidyRow[]));
      expect(plotOf(control), name).toBeLessThan(330);
      document.body.innerHTML = "";
      const svg = liveSvg(mount(with_(spec as ChartSpec, { min_plot_height: 330 }), rows as TidyRow[]));
      expect(plotOf(svg), name).toBe(330);
      expect(plotOf(chartsOf(buildExportSvg(with_(spec as ChartSpec, { min_plot_height: 330 }), rows as TidyRow[]))[0]!), name).toBe(330);
    }
  });
});

describe("CONFIG-SPEC Axes: min_plot_height floors each small-multiples pane", () => {
  it("every pane's plot area reaches the floor, live", () => {
    const control = paneSvgs(mount(FIGURE, FIGURE_ROWS));
    expect(control).toHaveLength(3);
    for (const p of control) expect(plotOf(p)).toBeLessThan(300);
    const panes = paneSvgs(mount(with_(FIGURE, { min_plot_height: 300 }), FIGURE_ROWS));
    expect(panes).toHaveLength(3);
    for (const p of panes) expect(plotOf(p)).toBe(300);
  });

  it("per-pane vertical bars with rotated labels: every pane's plot area reaches the floor, live and export", () => {
    const spec = {
      chartType: "bar", title: "T", xAxisType: "categorical",
      columns: { x: "cat", value: "v", facet: "f" }, small_multiples: { mode: "per-pane", columns: 2 }, data: "d.csv",
    } as unknown as ChartSpec;
    const cats = ["A long category name", "Another long category", "A third long one", "Fourth", "Fifth one here", "Sixth"];
    const rows = ["P", "Q"].flatMap((f, fi) => cats.map((cat, i) => ({ cat, f, v: String(1 + i + fi) }))) as unknown as TidyRow[];
    const floored = with_(spec, { min_plot_height: 360 });
    const live = paneSvgs(mount(floored, rows));
    expect(live).toHaveLength(2);
    for (const p of live) expect(plotOf(p)).toBe(360);
    const png = chartsOf(buildExportSvg(floored, rows));
    expect(png).toHaveLength(2);
    for (const p of png) expect(plotOf(p)).toBe(360);
  });

  it("a floor every pane already meets changes nothing, live", () => {
    const absent = paneSvgs(mount(FIGURE, FIGURE_ROWS)).map(ser);
    document.body.innerHTML = "";
    const met = paneSvgs(mount(with_(FIGURE, { min_plot_height: 50 }), FIGURE_ROWS)).map(ser);
    expect(met).toEqual(absent);
  });
});

describe("CONFIG-SPEC Customisation height: an explicit MountOptions.height wins over min_plot_height", () => {
  it("height 300 with min_plot_height 500 draws a 300px chart", () => {
    const svg = liveSvg(mount(with_(LINE, { min_plot_height: 500 }), LINE_ROWS, { height: 300 }));
    expect(heightOf(svg)).toBe(300);
    expect(plotOf(svg)).toBeLessThan(500);
  });

  it("a horizontal stack at an explicit height keeps it too", () => {
    const svg = liveSvg(mount(with_(HSTACK, { min_plot_height: 320 }), HSTACK_ROWS, { height: 150 }));
    expect(heightOf(svg)).toBe(150);
  });

  it("renderChart at an explicit height (no height model) is not raised", () => {
    const svg = renderChart(with_(LINE, { min_plot_height: 500 }), LINE_ROWS, { width: 720, height: 300, document }).svg;
    expect(heightOf(svg)).toBe(300);
  });
});

describe("CONFIG-SPEC Axes: min_plot_height in the PNG export", () => {
  it("a floor taller than the frame's plot grows the plot and the image past 750", () => {
    const control = buildExportSvg(LINE, LINE_ROWS);
    expect(heightOf(control)).toBe(750);
    expect(plotOf(chartsOf(control)[0]!)).toBeLessThan(800);
    const root = buildExportSvg(with_(LINE, { min_plot_height: 800 }), LINE_ROWS);
    const chart = chartsOf(root)[0]!;
    expect(plotOf(chart)).toBe(800);
    expect(heightOf(root)).toBeGreaterThan(750);
    // The image grows by exactly what the plot grew: the chrome around it keeps its size.
    expect(heightOf(root) - heightOf(control)).toBe(heightOf(chart) - heightOf(chartsOf(control)[0]!));
  });

  it("a floor below the frame's plot leaves the export byte-identical", () => {
    const absent = sha(ser(buildExportSvg(LINE, LINE_ROWS)));
    expect(sha(ser(buildExportSvg(with_(LINE, { min_plot_height: 100 }), LINE_ROWS)))).toBe(absent);
  });

  it("a two-row horizontal stack's export plot reaches the floor, and an unbinding floor changes nothing", () => {
    const chart = chartsOf(buildExportSvg(with_(HSTACK, { min_plot_height: 320 }), HSTACK_ROWS))[0]!;
    expect(plotOf(chart)).toBe(320);
    const absent = sha(ser(buildExportSvg(HSTACK, HSTACK_ROWS)));
    expect(sha(ser(buildExportSvg(with_(HSTACK, { min_plot_height: 20 }), HSTACK_ROWS)))).toBe(absent);
  });

  it("a row-sized chart fitted under a frame (fitRows) still keeps the floor, past the frame", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ country: `Country ${i + 1}`, kind: "IEEPA", v: String(5 + (i % 4)) }));
    const frame = { width: 1000, height: 500, fitRows: true } as const;
    const spec = with_(HSTACK, { min_plot_height: 900 });
    const root = buildExportSvg(spec, rows as unknown as TidyRow[], { frame });
    expect(plotOf(chartsOf(root)[0]!)).toBe(900);
    expect(heightOf(root)).toBeGreaterThan(900);
  });

  it("each figure pane's export plot reaches the floor, and an unbinding floor changes nothing", () => {
    const panes = chartsOf(buildExportSvg(with_(FIGURE, { min_plot_height: 300 }), FIGURE_ROWS));
    expect(panes).toHaveLength(3);
    for (const p of panes) expect(plotOf(p)).toBe(300);
    const absent = sha(ser(buildExportSvg(FIGURE, FIGURE_ROWS)));
    expect(sha(ser(buildExportSvg(with_(FIGURE, { min_plot_height: 50 }), FIGURE_ROWS)))).toBe(absent);
  });

  it("panes filling a frame (fillPanes) still keep the floor, and the image grows past the frame", () => {
    const frame = { width: 1000, height: 500, fillPanes: true } as const;
    const root = buildExportSvg(with_(FIGURE, { min_plot_height: 300 }), FIGURE_ROWS, { frame });
    const panes = chartsOf(root);
    expect(panes).toHaveLength(3);
    for (const p of panes) expect(plotOf(p)).toBe(300);
    expect(heightOf(root)).toBeGreaterThan(500);
  });
});

describe("CONFIG-SPEC Axes: min_plot_height validation", () => {
  it("is accepted as a positive integer", () => {
    expect(validateSpec(with_(LINE, { min_plot_height: 1 }))).toEqual({ valid: true, errors: [] });
    expect(validateSpec(with_(HSTACK, { min_plot_height: 320 }))).toEqual({ valid: true, errors: [] });
  });

  it("rejects 0, a fraction and a string", () => {
    for (const v of [0, 1.5, "300"]) expect(validateSpec(with_(LINE, { min_plot_height: v })).valid).toBe(false);
  });

  it("is an error on a timeline and on a treemap, which size to their content", () => {
    const tl = validateSpec({ chartType: "timeline", title: "T", xAxisType: "temporal", data: "d.csv", min_plot_height: 300 });
    expect(tl.errors.join("\n")).toMatch(/min_plot_height is not supported on chartType "timeline"/);
    const tm = validateSpec({ chartType: "treemap", title: "T", xAxisType: "categorical", data: "d.csv", min_plot_height: 300 });
    expect(tm.errors.join("\n")).toMatch(/min_plot_height is not supported on chartType "treemap"/);
  });
});
