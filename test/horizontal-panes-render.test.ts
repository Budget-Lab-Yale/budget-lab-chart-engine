// @vitest-environment jsdom
//
// Horizontal panes (1.22.0), the static render (renderFigure): one row of panes, a shared category-label
// column in the leftmost pane only, ONE row order for the whole figure, one shared value axis, and the
// height of one pane's rows. The validation layer is test/horizontal-panes-validate.test.ts.
//
// Row alignment is the core target (the A38 defect: values beside the wrong label because a pane drew
// its rows in its own data order). The oracle reads ABSOLUTE geometry: the rendered rows through the
// hover layer's own reader (crosshair/dom-geometry.ts readCategoryBandsH, which adds the fy group
// translations), each rect named by the value it draws, against the absolute y of the labels in the
// leftmost pane. A rect's local `y` is never compared with a label's `y`.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { renderFigure, renderChart } from "../src/engine/index";
import type { FigureRenderResult, FigurePane } from "../src/engine/index";
import { horizontalBarChartHeight, horizontalPanesHeight, figurePaneHeight } from "../src/engine/figure";
import {
  sharedPaneRowOrder,
  sharedPaneSeries,
  horizontalPanesGutter,
  HPANE_GAP,
  HPANE_TITLE_FONT_PX,
} from "../src/engine/horizontal-panes";
import { readCategoryBandsH } from "../src/engine/crosshair/dom-geometry";
import { computeChartHeight, mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { INNER_W } from "../src/embed/figure-chrome";
import { SHARED_LABELLESS_MARGIN_LEFT } from "../src/engine/theme";
import { resolveColor } from "../src/engine/palette";
import { validateChart } from "../src/spec/validate";
import { parseCsv } from "../src/data/load";
import { translateOf } from "./helpers/geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});
beforeEach(() => {
  document.body.innerHTML = "";
});

type Row = Record<string, string>;
const rowsOf = (rows: Row[]): TidyRow[] => rows as unknown as TidyRow[];

const CATS = ["Alpha", "Beta", "Gamma", "Delta"];

/** State of Tariffs' consumer-prices shape: panes = substitution, each pane coloured by it. */
const BY_FACET: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "substitution", value: "value" },
  series_colors: { presub: "blue", postsub: "amber" },
  small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
} as ChartSpec;

/** Every (pane, category) value distinct, so a rect's length names its row. */
const BY_FACET_VALUES: Record<string, number[]> = { presub: [1.1, 2.2, 3.3, 4.4], postsub: [1.6, 2.7, 3.8, 4.9] };
function byFacetRows({ reversePane2 = false } = {}): TidyRow[] {
  const pane = (substitution: string): Row[] =>
    CATS.map((category, i) => ({ category, substitution, value: String(BY_FACET_VALUES[substitution]![i]) }));
  const second = pane("postsub");
  return rowsOf([...pane("presub"), ...(reversePane2 ? second.reverse() : second)]);
}

/** Facet != series: panes = substitution, colour = scenario (grouped bars within each pane). */
const GROUPED: ChartSpec = {
  chartType: "bar",
  orientation: "horizontal",
  title: "Consumer prices by scenario",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
  small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
} as ChartSpec;

const SCENARIOS = ["Low", "High"];
/** value = pane base + category index + scenario offset: all 16 distinct. */
const groupedValue = (pane: string, ci: number, si: number): number => (pane === "presub" ? 1 : 1.5) + ci + si * 0.25;
function groupedRows({ reversePane2 = false, blank }: { reversePane2?: boolean; blank?: [string, string] } = {}): TidyRow[] {
  const pane = (substitution: string): Row[] =>
    CATS.flatMap((category, ci) =>
      SCENARIOS.map((scenario, si) => ({
        category,
        substitution,
        scenario,
        value:
          substitution === "postsub" && blank && blank[0] === category && blank[1] === scenario
            ? ""
            : String(groupedValue(substitution, ci, si)),
      })),
    );
  const second = pane("postsub");
  return rowsOf([...pane("presub"), ...(reversePane2 ? second.reverse() : second)]);
}

// The State of Tariffs archived consumer-prices spec (facet = series, `mode: shared, columns: 2`).
const SOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "sot-consumer-prices-2026072409");
const SOT_SPEC = JSON.parse(readFileSync(join(SOT_DIR, "spec.json"), "utf8")) as ChartSpec;
const SOT_ROWS = parseCsv(readFileSync(join(SOT_DIR, "data.csv"), "utf8")) as TidyRow[];

const svgOf = (p: FigurePane): SVGSVGElement => p.svg as SVGSVGElement;
const marginLeftOf = (p: FigurePane): number => Number(svgOf(p).dataset.marginLeft);
const plotWidthOf = (p: FigurePane): number =>
  Number(svgOf(p).getAttribute("width")) - marginLeftOf(p) - Number(svgOf(p).dataset.marginRight);
const xDomainOf = (p: FigurePane): unknown => (svgOf(p) as unknown as { scale(n: string): { domain: unknown } }).scale("x").domain;

/** The value a horizontal bar rect draws (bars grow from 0 to a positive value), off the pane's own x scale. */
function rectValue(svg: SVGSVGElement, rect: SVGRectElement): number {
  const sc = (svg as unknown as { scale(n: string): { domain: [number, number]; range: [number, number] } }).scale("x");
  const px = Number(rect.getAttribute("x")) + Number(rect.getAttribute("width"));
  const [d0, d1] = sc.domain;
  const [r0, r1] = sc.range;
  return d0 + ((px - r0) / (r1 - r0)) * (d1 - d0);
}

/** The absolute y-centre of a rect: its `y` and height under every ancestor translate. */
function rectCentreY(rect: Element): number {
  return translateOf(rect)[1] + Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")) / 2;
}

/** Leftmost pane's category labels: text → absolute y. A label is placed by its own translate (its
 *  `y` is a baseline offset in em) at its row's centre. */
function labelYs(svg: SVGSVGElement): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of svg.querySelectorAll("g.tbl-cat-label text")) out.set(t.textContent ?? "", translateOf(t)[1]);
  return out;
}

/** Name a rect by the value it draws: the (category, series) whose data value it matches. */
function nameRect(svg: SVGSVGElement, rect: SVGRectElement, values: Map<string, number>): string {
  const v = rectValue(svg, rect);
  let best = "";
  let bestD = Infinity;
  for (const [k, want] of values) {
    const d = Math.abs(want - v);
    if (d < bestD) [best, bestD] = [k, d];
  }
  expect(bestD).toBeLessThan(0.01);
  return best;
}

/** Every bar a pane paints, named, with its absolute centre (the oracle's rows). The rows come from the
 *  hover layer's reader; a zero-width rect (Plot's for a blank value cell) paints nothing and is left out. */
function namedRects(p: FigurePane, values: Map<string, number>): Array<{ name: string; y: number }> {
  const svg = svgOf(p);
  const { bands } = readCategoryBandsH(svg, { isFaceted: svg.querySelector('g[aria-label="bar"] > g') != null });
  return bands.flatMap((b) =>
    b.rects
      .filter((r) => Number(r.getAttribute("width")) > 0)
      .map((r) => ({ name: nameRect(svg, r, values), y: rectCentreY(r) })),
  );
}

/** The labels' category nearest each absolute y. */
function nearestLabel(labels: Map<string, number>, y: number): string {
  let best = "";
  let bestD = Infinity;
  for (const [c, ly] of labels) if (Math.abs(ly - y) < bestD) [best, bestD] = [c, Math.abs(ly - y)];
  return best;
}

const byFacetValues = (pane: string): Map<string, number> =>
  new Map(CATS.map((c, i) => [c, BY_FACET_VALUES[pane]![i]!] as const));
const groupedValues = (pane: string): Map<string, number> =>
  new Map(CATS.flatMap((c, ci) => SCENARIOS.map((s, si) => [`${c}|${s}`, groupedValue(pane, ci, si)] as const)));

const render = (spec: ChartSpec, rows: TidyRow[], width = 720): FigureRenderResult =>
  renderFigure(spec, rows, { width, document });

describe("CONFIG-SPEC Horizontal panes: one label column, equal plots 20px apart, one value axis", () => {
  for (const [name, spec, rows] of [
    ["facet = series", BY_FACET, byFacetRows()],
    ["facet != series", GROUPED, groupedRows()],
  ] as const) {
    it(`${name}: one row, labels in the leftmost pane only, a 20px gap, one value axis`, () => {
      expect(validateChart(spec, rows).errors).toEqual([]);
      const fig = render(spec, rows);
      expect(fig.panes.map((p) => p.value)).toEqual(["presub", "postsub"]);
      expect(fig.columns).toBe(2);
      expect(fig.rows).toBe(1);
      const [p0, p1] = fig.panes as [FigurePane, FigurePane];
      // Category labels only in col 0.
      expect([...labelYs(svgOf(p0)).keys()]).toEqual(CATS);
      expect(svgOf(p1).querySelectorAll("g.tbl-cat-label text").length).toBe(0);
      // The label column is the shared gutter; the other pane keeps only the label-less margin.
      const gutter = horizontalPanesGutter(spec, sharedPaneRowOrder(spec, rows));
      expect(marginLeftOf(p0)).toBe(gutter);
      expect(marginLeftOf(p1)).toBe(SHARED_LABELLESS_MARGIN_LEFT);
      // Pane 2's plot starts the label gutter + a pane's width + the 20px gap from the figure's left edge.
      const widths = fig.columnWidths as number[];
      expect(HPANE_GAP).toBe(20);
      expect(widths[0]! + HPANE_GAP + marginLeftOf(p1)).toBeCloseTo(gutter + widths[1]! + HPANE_GAP, 6);
      expect(widths[0]! + widths[1]! + HPANE_GAP).toBeCloseTo(720, 6);
      // Equal plot widths, one value-axis domain (the union).
      expect(plotWidthOf(p1)).toBeCloseTo(plotWidthOf(p0), 6);
      expect(xDomainOf(p1)).toEqual(xDomainOf(p0));
      // Each pane draws its own value-axis ticks (the only numeric text a pane draws here).
      const ticks = (p: FigurePane): string[] =>
        [...svgOf(p).querySelectorAll("text")].map((t) => t.textContent ?? "").filter((s) => /^-?[\d.]+$/.test(s));
      expect(ticks(p0).length).toBeGreaterThan(1);
      expect(ticks(p1)).toEqual(ticks(p0));
      // Pane titles sit at the pane's plot edge: the gutter in col 0, the plot's own left margin else.
      expect(p0.titleDx).toBe(gutter);
      expect(p1.titleDx).toBe(marginLeftOf(p1));
      expect(p0.title).toBe("Pre-substitution");
      expect(p1.title).toBe("Post-substitution");
      // One row order, carried on every pane.
      expect(p0.rowOrder).toEqual(CATS);
      expect(p1.rowOrder).toEqual(CATS);
      expect(HPANE_TITLE_FONT_PX).toBe(13);
    });
  }

  it("the label column is as wide as a single chart of the leftmost pane's rows makes it", () => {
    for (const [spec, rows] of [
      [BY_FACET, byFacetRows()],
      [GROUPED, groupedRows()],
      [SOT_SPEC, SOT_ROWS],
    ] as const) {
      const fig = render(spec, rows);
      const { facet, ...cols } = spec.columns as Record<string, string>;
      const first = fig.panes[0]!.value;
      const single = renderChart(
        { ...spec, columns: cols, small_multiples: undefined } as ChartSpec,
        rows.filter((r) => r[facet!] === first),
        { width: 720, document },
      );
      expect(marginLeftOf(fig.panes[0]!)).toBe(Number(single.svg.dataset.marginLeft));
    }
  });

  it("the shared value axis is the union of the panes' own", () => {
    // Pane 2 alone would stop well short of pane 1's 40.
    const rows = rowsOf([
      ...CATS.map((category, i) => ({ category, substitution: "presub", value: String(10 * (i + 1)) })),
      ...CATS.map((category, i) => ({ category, substitution: "postsub", value: String(i + 1) })),
    ]);
    const fig = render(BY_FACET, rows);
    const [d0, d1] = xDomainOf(fig.panes[1]!) as [number, number];
    expect(d0).toBe(0);
    expect(d1).toBeGreaterThanOrEqual(40);
    expect(xDomainOf(fig.panes[0]!)).toEqual([d0, d1]);
  });
});

describe("CONFIG-SPEC Horizontal panes: one row order; pane rows align when data order differs per pane", () => {
  it("facet = series: every absolute row centre in pane 2 holds the category col 0 labels there", () => {
    const fig = render(BY_FACET, byFacetRows({ reversePane2: true }));
    const labels = labelYs(svgOf(fig.panes[0]!));
    for (const [i, pane] of (["presub", "postsub"] as const).entries()) {
      const rects = namedRects(fig.panes[i]!, byFacetValues(pane));
      expect(rects.map((r) => r.name).sort()).toEqual([...CATS].sort());
      for (const r of rects) {
        expect(Math.abs(r.y - (labels.get(r.name) as number))).toBeLessThanOrEqual(0.5);
        expect(nearestLabel(labels, r.y)).toBe(r.name);
      }
    }
  });

  it("facet != series: every bar sits on its own label's row, and each scenario in the same sub-row slot", () => {
    const fig = render(GROUPED, groupedRows({ reversePane2: true }));
    const labels = labelYs(svgOf(fig.panes[0]!));
    const [a, b] = [namedRects(fig.panes[0]!, groupedValues("presub")), namedRects(fig.panes[1]!, groupedValues("postsub"))];
    expect(a.length).toBe(8);
    expect(b.length).toBe(8);
    for (const r of [...a, ...b]) expect(nearestLabel(labels, r.y)).toBe(r.name.split("|")[0]);
    const posA = new Map(a.map((r) => [r.name, r.y]));
    for (const r of b) expect(Math.abs(r.y - (posA.get(r.name) as number))).toBeLessThanOrEqual(0.5);
    // Low sits above High in every row of both panes (the series order, not pane 2's data order).
    for (const c of CATS) {
      const yb = new Map(b.map((r) => [r.name, r.y]));
      expect(yb.get(`${c}|Low`)!).toBeLessThan(yb.get(`${c}|High`)!);
    }
  });

  it("the order is x_order, then the leftmost pane's own, whatever order the data lists the panes in", () => {
    // postsub's rows come first in the data, in another order; pane_order puts presub on the left.
    const presub = CATS.map((category, i) => ({ category, substitution: "presub", value: String(i + 1) }));
    const postsub = ["Delta", "Beta", "Alpha", "Gamma"].map((category, i) => ({ category, substitution: "postsub", value: String(i + 1) }));
    const rows = rowsOf([...postsub, ...presub]);
    const spec = { ...BY_FACET, small_multiples: { pane_order: ["presub", "postsub"] } } as ChartSpec;
    const fig = render(spec, rows);
    expect(fig.panes.map((p) => p.value)).toEqual(["presub", "postsub"]);
    expect(fig.panes[1]!.rowOrder).toEqual(CATS);
    expect([...labelYs(svgOf(fig.panes[0]!)).keys()]).toEqual(CATS);
    const withOrder = render({ ...spec, x_order: ["Gamma", "Alpha"] } as ChartSpec, rows);
    expect(withOrder.panes[1]!.rowOrder).toEqual(["Gamma", "Alpha", "Beta", "Delta"]);
  });

  it("series_order sets each series' sub-row slot in every pane", () => {
    const spec = { ...GROUPED, series_order: ["High", "Low"] } as ChartSpec;
    const fig = render(spec, groupedRows({ reversePane2: true }));
    for (const [i, pane] of (["presub", "postsub"] as const).entries()) {
      const y = new Map(namedRects(fig.panes[i]!, groupedValues(pane)).map((r) => [r.name, r.y]));
      for (const c of CATS) expect(y.get(`${c}|High`)!).toBeLessThan(y.get(`${c}|Low`)!);
    }
  });

  it("stacked, three panes in different data orders: every segment sits on its own label's row", () => {
    const spec: ChartSpec = {
      chartType: "stacked",
      orientation: "horizontal",
      title: "Stacks",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "category", facet: "pane", series: "part", value: "value" },
    } as ChartSpec;
    const values = new Map<string, number>();
    const rows: Row[] = [];
    ["a", "b", "c"].forEach((pane, pi) => {
      const cats = pi === 1 ? [...CATS].reverse() : pi === 2 ? ["Gamma", "Alpha", "Delta", "Beta"] : CATS;
      for (const category of cats) {
        const ci = CATS.indexOf(category);
        // One part per row: the stack's end names the row.
        const value = 1 + ci + pi * 0.1;
        values.set(`${pane}|${category}`, value);
        rows.push({ category, pane, part: "x", value: String(value) });
      }
    });
    const fig = render(spec, rowsOf(rows));
    expect(fig.panes.length).toBe(3);
    const labels = labelYs(svgOf(fig.panes[0]!));
    fig.panes.forEach((p, pi) => {
      const pane = ["a", "b", "c"][pi]!;
      const own = new Map([...values].filter(([k]) => k.startsWith(`${pane}|`)).map(([k, v]) => [k.split("|")[1]!, v]));
      const rects = namedRects(p, own);
      expect(rects.length).toBe(4);
      for (const r of rects) expect(Math.abs(r.y - (labels.get(r.name) as number))).toBeLessThanOrEqual(0.5);
    });
  });
});

describe("CONFIG-SPEC Horizontal panes: a blank value cell draws nothing and keeps its row", () => {
  it("facet != series: paints nothing, and every other bar keeps its row and sub-row slot", () => {
    const fig = render(GROUPED, groupedRows({ blank: ["Beta", "High"], reversePane2: true }));
    const labels = labelYs(svgOf(fig.panes[0]!));
    const a = namedRects(fig.panes[0]!, groupedValues("presub"));
    const valuesB = groupedValues("postsub");
    valuesB.delete("Beta|High");
    const b = namedRects(fig.panes[1]!, valuesB);
    expect(a.length).toBe(8);
    expect(b.length).toBe(7);
    expect(b.map((r) => r.name)).not.toContain("Beta|High");
    // Plot's rect for the blank cell, as on a single chart, has no width: one rect per row, as tagged.
    const rectsB = [...svgOf(fig.panes[1]!).querySelectorAll('g[aria-label="bar"] rect')];
    expect(rectsB.length).toBe(8);
    expect(rectsB.filter((r) => Number(r.getAttribute("width")) === 0).map((r) => r.getAttribute("data-series"))).toEqual(["High"]);
    const posA = new Map(a.map((r) => [r.name, r.y]));
    for (const r of b) {
      expect(nearestLabel(labels, r.y)).toBe(r.name.split("|")[0]);
      expect(Math.abs(r.y - (posA.get(r.name) as number))).toBeLessThanOrEqual(0.5);
    }
  });
});

describe("CONFIG-SPEC Horizontal panes: height", () => {
  it("facet = series: a single chart of one pane's rows with one bar a row, not doubled", () => {
    const rows = byFacetRows();
    const fig = render(BY_FACET, rows);
    const onePane = horizontalBarChartHeight(BY_FACET, rows.filter((r) => r.substitution === "presub"));
    for (const p of fig.panes) expect(Number(svgOf(p).getAttribute("height"))).toBe(onePane);
    expect(fig.paneHeights).toEqual([onePane, onePane]);
    // Counting the facet values as series would size the rows for two bars each.
    expect(horizontalBarChartHeight(BY_FACET, rows)).toBeGreaterThan(onePane);
    expect(horizontalPanesHeight(BY_FACET, rows, sharedPaneRowOrder(BY_FACET, rows))).toBe(onePane);
    expect(figurePaneHeight(BY_FACET, rows)).toBe(onePane);
    expect(computeChartHeight(BY_FACET, rows)).toBe(onePane);
  });

  it("facet != series: a single chart of one pane's rows, a bar's room for each of the figure's series", () => {
    const rows = groupedRows();
    const fig = render(GROUPED, rows);
    const onePane = horizontalBarChartHeight(GROUPED, rows.filter((r) => r.substitution === "presub"));
    expect(fig.paneHeights).toEqual([onePane, onePane]);
    expect(Number(svgOf(fig.panes[1]!).getAttribute("height"))).toBe(onePane);
  });

  it("a blank series cell's series takes a bar's room in every row, as it draws a bar there", () => {
    const rows = rowsOf(
      ["presub", "postsub"].flatMap((substitution) =>
        CATS.flatMap((category, ci) =>
          ["named", ""].map((scenario, si) => ({ category, substitution, scenario, value: String(1 + ci + si / 2) })),
        ),
      ),
    );
    expect(validateChart(GROUPED, rows).errors).toEqual([]);
    const fig = render(GROUPED, rows);
    // Two bars a row in every pane: the blank series draws one.
    for (const p of fig.panes) {
      const painted = [...svgOf(p).querySelectorAll('g[aria-label="bar"] rect')].filter((r) => Number(r.getAttribute("width")) > 0);
      expect(painted.length).toBe(2 * CATS.length);
    }
    const paneRows = rows.filter((r) => r.substitution === "presub");
    // The panes are sized as a single chart whose blank series had a name; horizontalBarChartHeight
    // (published single charts) counts only named series, so a bare single chart of these rows is shorter.
    const named = paneRows.map((r) => (r.scenario === "" ? { ...r, scenario: "(blank)" } : r));
    const asNamed = horizontalBarChartHeight(GROUPED, named);
    expect(fig.paneHeights).toEqual([asNamed, asNamed]);
    expect(horizontalBarChartHeight(GROUPED, paneRows)).toBeLessThan(asNamed);
  });

  it("a host height wins", () => {
    const fig = renderFigure(BY_FACET, byFacetRows(), { width: 720, height: 500, document });
    expect(fig.paneHeights).toEqual([500, 500]);
    expect(Number(svgOf(fig.panes[0]!).getAttribute("height"))).toBe(500);
  });

  it("min_plot_height floors each pane's plot area", () => {
    const rows = byFacetRows();
    const natural = horizontalPanesHeight(BY_FACET, rows, sharedPaneRowOrder(BY_FACET, rows));
    const spec = { ...BY_FACET, min_plot_height: 600 } as ChartSpec;
    const floored = horizontalPanesHeight(spec, rows, sharedPaneRowOrder(spec, rows));
    expect(floored).toBeGreaterThan(natural);
    // The floor is the plot area: the pane's height less its own top and bottom margins.
    expect(floored).toBe(horizontalBarChartHeight(spec, rows.filter((r) => r.substitution === "presub")));
    const fig = render(spec, rows);
    expect(fig.paneHeights).toEqual([floored, floored]);
    for (const p of fig.panes) {
      const svg = svgOf(p);
      const plot = Number(svg.getAttribute("height")) - Number(svg.dataset.marginTop) - Number(svg.dataset.marginBottom);
      expect(plot).toBeGreaterThanOrEqual(600);
    }
  });
});

describe("CONFIG-SPEC Horizontal panes: bars", () => {
  it("facet != series: grouped bars in each pane, one legend for the figure", () => {
    const fig = render(GROUPED, groupedRows());
    for (const p of fig.panes) {
      expect(svgOf(p).querySelectorAll('g[aria-label="bar"] > g').length).toBe(CATS.length);
      expect(svgOf(p).querySelectorAll('g[aria-label="bar"] rect').length).toBe(8);
    }
    expect(fig.legendItems?.map((l) => l.series)).toEqual(SCENARIOS);
    expect(sharedPaneSeries(GROUPED, groupedRows(), "postsub")).toEqual(SCENARIOS);
  });

  it("facet = series: one bar per row, each pane in its facet's colour", () => {
    const fig = render(BY_FACET, byFacetRows());
    const fills = fig.panes.map((p) => {
      const rects = [...svgOf(p).querySelectorAll('g[aria-label="bar"] rect')];
      expect(rects.length).toBe(CATS.length);
      expect(svgOf(p).querySelector('g[aria-label="bar"] > g')).toBeNull();
      return new Set(rects.map((r) => r.getAttribute("fill") ?? r.parentElement?.getAttribute("fill")));
    });
    expect([...fills[0]!]).toEqual([resolveColor("blue")]);
    expect([...fills[1]!]).toEqual([resolveColor("amber")]);
    expect(sharedPaneSeries(BY_FACET, byFacetRows(), "postsub")).toEqual(["postsub"]);
    expect(fig.legendItems?.map((l) => l.series)).toEqual(["presub", "postsub"]);
  });

  it("a blank series cell is the series \"\", in the same sub-row slot in every pane", () => {
    const rows = rowsOf(
      ["presub", "postsub"].flatMap((substitution) =>
        CATS.flatMap((category) => ["named", ""].map((scenario) => ({ category, substitution, scenario, value: "2" }))),
      ),
    );
    expect(sharedPaneSeries(GROUPED, rows, "presub")).toEqual(["named", ""]);
  });
});

describe("horizontal panes: a series keeps its colour in every pane whatever order its rows arrive in", () => {
  const fillsBySeries = (p: FigurePane): Map<string, Set<string>> => {
    const out = new Map<string, Set<string>>();
    for (const r of svgOf(p).querySelectorAll('g[aria-label="bar"] rect')) {
      const s = r.getAttribute("data-series") ?? "";
      if (!out.has(s)) out.set(s, new Set());
      out.get(s)!.add(r.getAttribute("fill") ?? "");
    }
    return out;
  };
  const oneFill = (m: Map<string, Set<string>>): Record<string, string> =>
    Object.fromEntries([...m].map(([s, f]) => {
      expect(f.size).toBe(1);
      return [s, [...f][0]!];
    }));

  it("mono stack: each series takes the same shade, and stack position, in every pane, as the legend keys it", () => {
    const spec = {
      chartType: "stacked",
      orientation: "horizontal",
      title: "Mono",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "category", facet: "pane", series: "part", value: "value" },
      barStack: { mono: { base: "blue" } },
    } as ChartSpec;
    const rows = rowsOf([
      { category: "Only", pane: "A", part: "Low", value: "2" },
      { category: "Only", pane: "A", part: "High", value: "3" },
      { category: "Only", pane: "B", part: "High", value: "3" },
      { category: "Only", pane: "B", part: "Low", value: "2" },
    ]);
    expect(validateChart(spec, rows).errors).toEqual([]);
    const fig = render(spec, rows);
    const [a, b] = fig.panes.map((p) => oneFill(fillsBySeries(p)));
    expect(a!.Low).not.toBe(a!.High);
    expect(b).toEqual(a);
    expect(Object.fromEntries((fig.legendItems ?? []).map((l) => [l.series, l.color]))).toEqual(a);
    expect(fig.panes[1]!.legendVisualOrder).toEqual(fig.panes[0]!.legendVisualOrder);
    expect(fig.panes[1]!.seriesOrder).toEqual(fig.panes[0]!.seriesOrder);
  });

  it("grouped bars: each series takes the same colour in every pane, as the legend keys it", () => {
    const fig = render(GROUPED, groupedRows({ reversePane2: true }));
    const [a, b] = fig.panes.map((p) => oneFill(fillsBySeries(p)));
    expect(a!.Low).not.toBe(a!.High);
    expect(b).toEqual(a);
    expect(Object.fromEntries((fig.legendItems ?? []).map((l) => [l.series, l.color]))).toEqual(a);
    expect(fig.panes[1]!.seriesOrder).toEqual(SCENARIOS);
  });
});

describe("CONFIG-SPEC Horizontal panes: annotations.xAxis", () => {
  it("a facet-scoped line draws only in its pane; an unscoped one in every pane", () => {
    const spec = {
      ...GROUPED,
      annotations: {
        xAxis: [
          { x: "2", label: "Only pre", facet: "presub" },
          { x: "3", label: "Every pane" },
        ],
      },
    } as ChartSpec;
    expect(validateChart(spec, groupedRows()).errors).toEqual([]);
    const fig = render(spec, groupedRows());
    const texts = (p: FigurePane): string[] => [...svgOf(p).querySelectorAll("text")].map((t) => t.textContent ?? "");
    expect(texts(fig.panes[0]!)).toContain("Only pre");
    expect(texts(fig.panes[0]!)).toContain("Every pane");
    expect(texts(fig.panes[1]!)).not.toContain("Only pre");
    expect(texts(fig.panes[1]!)).toContain("Every pane");
  });
});

describe("CONFIG-SPEC Small multiples: columns defaults to one row on horizontal panes", () => {
  const spec: ChartSpec = {
    chartType: "stacked",
    orientation: "horizontal",
    title: "Three",
    xAxisType: "categorical",
    data: "data.csv",
    columns: { x: "category", facet: "pane", series: "part", value: "value" },
  } as ChartSpec;
  const rows = rowsOf(
    ["a", "b", "c"].flatMap((pane) =>
      CATS.flatMap((category, i) => ["x", "y"].map((part, j) => ({ category, pane, part, value: String(1 + i + j) }))),
    ),
  );

  it("small_multiples omitted: 3 columns in one row", () => {
    const fig = render(spec, rows);
    // A stack takes one bar's room a row: a single chart of one pane's rows.
    expect(fig.paneHeights![0]).toBe(horizontalBarChartHeight(spec, rows.filter((r) => r.pane === "a")));
    expect(fig.panes.length).toBe(3);
    expect(fig.columns).toBe(3);
    expect(fig.rows).toBe(1);
    expect(fig.columnWidths?.length).toBe(3);
  });

  it("a caller's columns (a live reflow) cannot wrap the panes into a second row", () => {
    for (const columns of [1, 2]) {
      const fig = renderFigure(spec, rows, { width: 720, columns, document });
      expect(fig.columns).toBe(3);
      expect(fig.rows).toBe(1);
      expect(fig.panes.map((p) => svgOf(p).querySelectorAll("g.tbl-cat-label text").length)).toEqual([CATS.length, 0, 0]);
      expect(fig.panes.map((p) => p.titleDx)).toEqual([fig.panes[0]!.titleDx, SHARED_LABELLESS_MARGIN_LEFT, SHARED_LABELLESS_MARGIN_LEFT]);
    }
  });

  it("pane_order naming a value absent from the data: the 2 drawn panes in one 2-column row", () => {
    const fig = render({ ...spec, small_multiples: { pane_order: ["a", "b", "zz"] } } as ChartSpec, rows);
    expect(fig.panes.map((p) => p.value)).toEqual(["a", "b"]);
    expect(fig.columns).toBe(2);
    expect(fig.rows).toBe(1);
  });
});

describe("CONFIG-SPEC Horizontal panes: the live mount and the PNG export do not draw them yet", () => {
  // TEMPORARY until the live mount (Task 15) and the PNG export (Task 16) lay out horizontal panes.
  it("mountChart and buildExportSvg refuse them with a clear message", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    expect(() => mountChart(host, { spec: BY_FACET, rows: byFacetRows(), width: INNER_W })).toThrow(
      "horizontal panes are not yet drawn by the live mount",
    );
    expect(host.querySelector("svg")).toBeNull();
    expect(() => buildExportSvg(BY_FACET, byFacetRows())).toThrow("horizontal panes are not yet drawn by the PNG export");
  });
});

describe("horizontal panes: the State of Tariffs archive spec", () => {
  it("validates and renders two panes on the spec's x_order rows (its golden is in golden.test.ts)", () => {
    expect(validateChart(SOT_SPEC, SOT_ROWS).errors).toEqual([]);
    const fig = render(SOT_SPEC, SOT_ROWS);
    expect(fig.panes.map((p) => p.title)).toEqual(["Pre-substitution", "Post-substitution"]);
    expect(fig.panes.map((p) => p.rowOrder)).toEqual([SOT_SPEC.x_order, SOT_SPEC.x_order]);
    expect(fig.columns).toBe(2);
  });
});
