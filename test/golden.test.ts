// @vitest-environment jsdom
//
// Golden-SVG parity + determinism gate. Each case renders a real tracker chart spec
// against committed fixture data and locks the resulting SVG to a baseline file. The
// baseline is the visual contract: any change to the engine that alters a known chart's
// output fails here until the baseline is deliberately regenerated (-u) and reviewed.
//
// This is the headless engine path (engine/index.ts → assemblePlot) running under jsdom,
// so it also proves the render is deterministic and DOM-document-injectable for SSR.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderChart, renderFigure, TOTAL_SERIES_KEY } from "../src/engine/index";
import { mountChart, computeChartHeight } from "../src/engine/render-live";
import { fallbackSpec } from "../src/engine/horizontal-panes";
import type { FigureRenderResult, FigurePane } from "../src/engine/index";
import { buildStackedMarks } from "../src/engine/marks/stacked";
import type { PreparedRow, MarkLayers } from "../src/engine/marks/index";
import { boxesMeet, textBox } from "./helpers/callout-geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { assemblePlot } from "../src/engine/assemble-plot";
import { Plot, d3 } from "../src/engine/vendor";
import {
  TBL,
  SHARED_LABELLESS_MARGIN_LEFT,
  TBL_MARGIN_LEFT,
  TBL_MARGIN_RIGHT,
} from "../src/engine/theme";
import { temporalXTicks } from "../src/engine/axes";

import { makeXAdapter } from "../src/engine/x-adapter";
import { resolveColor } from "../src/engine/palette";
import { makeTickFormatter } from "../src/engine/scales";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { csvFixtureReader } from "./helpers/csv";
import { translateOf } from "./helpers/geometry";

// Minimal CSV → TidyRow[]. The real data layer (engine step 5) handles quoting/remote
// sources; these fixtures are deliberately comma-free so a plain split suffices.
const parseCsv = csvFixtureReader(import.meta.url);
// A fixture's text, named relative to this file. The path is a parameter on purpose: Vite rewrites a
// literal `new URL("./…", import.meta.url)` to a dev-server URL, which is not a file.
const readFixture = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

// Absolute x of an SVG element, accumulating every `transform="translate(x,y)"` up the
// ancestor chain to the root <svg>. jsdom has no layout engine, so we read the transforms
// Plot emits (per-element + per-group) directly. Used to assert label-vs-bar alignment.
function absX(el: Element | null): number {
  return translateOf(el)[0];
}

// Mirror of absX: absolute y of an SVG element, accumulating every ancestor
// `transform="translate(x,y)"` up to the root <svg>. Used to assert a section header's
// vertical position lands within the reserved top margin (not clipped above y=0).
/** The retired section-spacer band sentinel (sections used to be padded with " section:" slots). */
const isSectionSpacer = (t: string): boolean => t.startsWith(" section:");

function absY(el: Element | null): number {
  return translateOf(el)[1];
}

const GRADS_SPEC: ChartSpec = {
  chartType: "line",
  title:
    "Dissimilarity in the Occupational Mix Between Recent College Graduates (Ages 20-24) and Older College Graduates (Ages 25-34)",
  subtitle: "Dissimilarity index (percentage points)",
  source: "CPS, The Budget Lab analysis",
  note: "Dissimilarity index is calculated using a 3-month moving average of employment data",
  xAxisType: "temporal",
  data: "grads-recent.csv",
};

const AUGMENTED_SPEC: ChartSpec = {
  chartType: "line",
  title:
    "Proportion of Workers in Occupations Augmented by AI by Duration of Unemployment",
  subtitle: "Percent. Three-month moving average.",
  value_suffix: "%",
  source: "CPS, Anthropic, The Budget Lab analysis",
  xAxisType: "temporal",
  series_order: ["<5 Weeks", "5-14 Weeks", "15-26 Weeks", "27+ Weeks"],
  data: "augmented-occ-observed.csv",
};

describe("golden SVG", () => {
  it("renders the single-series temporal grads chart 1:1", async () => {
    const rows = parseCsv("./fixtures/grads-recent.csv");
    const { svg, legendItems } = renderChart(GRADS_SPEC, rows, {
      width: 720,
      height: 400,
      document,
    });
    // Single unstyled series → no legend.
    expect(legendItems).toBeNull();
    expect(svg.tagName.toLowerCase()).toBe("svg");
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/grads-recent.golden.svg");
  });

  it("renders the 4-series temporal chart in series_order with a legend", async () => {
    const rows = parseCsv("./fixtures/augmented-occ-observed.csv");
    const { svg, legendItems, seriesOrder, colors } = renderChart(AUGMENTED_SPEC, rows, {
      width: 720,
      height: 400,
      document,
    });
    expect(seriesOrder).toEqual(["<5 Weeks", "5-14 Weeks", "15-26 Weeks", "27+ Weeks"]);
    expect(legendItems?.map((l) => l.series)).toEqual(seriesOrder);
    // First four palette base hues, assigned in series_order.
    expect(colors.get("<5 Weeks")).toBe("#0072B2");
    expect(colors.get("27+ Weeks")).toBe("#2A8B3A");
    await expect(svg.outerHTML).toMatchFileSnapshot(
      "./fixtures/augmented-occ-observed.golden.svg",
    );
  });

  it("is deterministic: rendering twice is byte-identical", () => {
    const rows = parseCsv("./fixtures/grads-recent.csv");
    const a = renderChart(GRADS_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    const b = renderChart(GRADS_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    expect(a).toBe(b);
  });
});

// --- `legend: false` (hide the legend, keep coloring/tooltips) ---

describe("legend: false", () => {
  it("multi-series + legend:false -> legendItems is null", () => {
    const rows = parseCsv("./fixtures/augmented-occ-observed.csv");
    const { legendItems } = renderChart({ ...AUGMENTED_SPEC, legend: false }, rows, {
      width: 720,
      height: 400,
      document,
    });
    expect(legendItems).toBeNull();
  });

  it("multi-series + legend absent (default) -> legendItems unchanged (non-null)", () => {
    const rows = parseCsv("./fixtures/augmented-occ-observed.csv");
    const { legendItems } = renderChart(AUGMENTED_SPEC, rows, { width: 720, height: 400, document });
    expect(legendItems).not.toBeNull();
    expect(legendItems?.length).toBe(4);
  });

  it("multi-series + legend:true (explicit) -> legendItems unchanged (non-null)", () => {
    const rows = parseCsv("./fixtures/augmented-occ-observed.csv");
    const { legendItems } = renderChart({ ...AUGMENTED_SPEC, legend: true }, rows, {
      width: 720,
      height: 400,
      document,
    });
    expect(legendItems).not.toBeNull();
    expect(legendItems?.length).toBe(4);
  });

  it("legend:false also nulls the single-series dash-override legend (hasDashOverrides case)", () => {
    const rows = parseCsv("./fixtures/grads-recent.csv");
    const dashedSpec: ChartSpec = { ...GRADS_SPEC, series_styles: { Dissimilarity: { dashed: true } } };
    // Sanity: a dash override on a single series normally DOES produce a legend.
    const withLegend = renderChart(dashedSpec, rows, { width: 720, height: 400, document });
    expect(withLegend.legendItems).not.toBeNull();
    const { legendItems } = renderChart({ ...dashedSpec, legend: false }, rows, {
      width: 720,
      height: 400,
      document,
    });
    expect(legendItems).toBeNull();
  });

  it("legend:false does not affect series colors (colors map unchanged)", () => {
    const rows = parseCsv("./fixtures/augmented-occ-observed.csv");
    const shown = renderChart(AUGMENTED_SPEC, rows, { width: 720, height: 400, document });
    const hidden = renderChart({ ...AUGMENTED_SPEC, legend: false }, rows, {
      width: 720,
      height: 400,
      document,
    });
    expect(hidden.colors.get("<5 Weeks")).toBe(shown.colors.get("<5 Weeks"));
    expect(hidden.colors.get("27+ Weeks")).toBe(shown.colors.get("27+ Weeks"));
    // The rendered <path data-series> elements still carry distinct stroke colors.
    const strokeFor = (svg: SVGSVGElement, series: string) =>
      svg.querySelector(`g[aria-label="line"] path[data-series="${series}"]`)?.getAttribute("stroke");
    expect(strokeFor(hidden.svg, "<5 Weeks")).toBe(strokeFor(shown.svg, "<5 Weeks"));
    expect(strokeFor(hidden.svg, "<5 Weeks")).not.toBe(strokeFor(hidden.svg, "27+ Weeks"));
  });
});

// --- Bar charts (task A6) ---

const BAR_SINGLE_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Effect by region",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  data: "bar-single.csv",
};

const BAR_MULTI_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Effect by region over time",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  series_order: ["2019", "2022", "2025"],
  data: "bar-multi.csv",
};

const BAR_NEGATIVE_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Change by sector",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  data: "bar-negative.csv",
};

const BAR_THIN_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Many thin bars",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  data: "bar-thin.csv",
};

const BAR_HORIZONTAL_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Share by region",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  orientation: "horizontal",
  data: "bar-horizontal.csv",
};

const BAR_GROUPED_HORIZONTAL_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Effect by region over time",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  orientation: "horizontal",
  series_order: ["2019", "2022", "2025"],
  data: "bar-multi.csv",
};

describe("golden SVG — bars", () => {
  it("renders a single-series bar chart (brand.blue)", async () => {
    const rows = parseCsv("./fixtures/bar-single.csv");
    const { svg } = renderChart(BAR_SINGLE_SPEC, rows, { width: 720, height: 400, document });
    // 4 bars rendered.
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(4);
    // Category labels are CENTERED under each bar (tweak-r2): each label's resolved x equals
    // the corresponding bar's CENTER x (left + width/2), within tolerance.
    const labelG = Array.from(svg.querySelectorAll('g[aria-label="text"]')).find((g) =>
      Array.from(g.querySelectorAll("text")).some((t) => t.textContent === "Northeast"),
    );
    const labels = Array.from(labelG?.querySelectorAll("text") ?? []);
    expect(labels.map((t) => t.textContent)).toEqual(["Northeast", "Midwest", "South", "West"]);
    labels.forEach((label, i) => {
      const rect = rects[i] as Element;
      const barCenter =
        absX(rect.parentElement) + Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")) / 2;
      expect(Math.abs(absX(label) - barCenter)).toBeLessThan(1);
    });
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-single.golden.svg");
  });

  it("orders categorical x-axis categories by x_order (overriding data-encounter order)", () => {
    const rows = parseCsv("./fixtures/bar-single.csv"); // data order: Northeast, Midwest, South, West
    const spec: ChartSpec = { ...BAR_SINGLE_SPEC, x_order: ["West", "South", "Northeast", "Midwest"] };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const labelG = Array.from(svg.querySelectorAll('g[aria-label="text"]')).find((g) =>
      Array.from(g.querySelectorAll("text")).some((t) => t.textContent === "Northeast"),
    );
    const labels = Array.from(labelG?.querySelectorAll("text") ?? []);
    expect(labels.map((t) => t.textContent)).toEqual(["West", "South", "Northeast", "Midwest"]);
  });

  it("x_order is order-only: unlisted categories keep encounter order after the listed ones", () => {
    const rows = parseCsv("./fixtures/bar-single.csv"); // data order: Northeast, Midwest, South, West
    // Only two of four categories listed. Unlike series_order, x_order does NOT filter: the
    // unlisted categories (Northeast, Midwest — original encounter order) follow, none dropped.
    const spec: ChartSpec = { ...BAR_SINGLE_SPEC, x_order: ["West", "South"] };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const labelG = Array.from(svg.querySelectorAll('g[aria-label="text"]')).find((g) =>
      Array.from(g.querySelectorAll("text")).some((t) => t.textContent === "Northeast"),
    );
    const labels = Array.from(labelG?.querySelectorAll("text") ?? []);
    expect(labels.map((t) => t.textContent)).toEqual(["West", "South", "Northeast", "Midwest"]);
  });

  it("renders a 3-group x 3-series grouped bar chart via fx", async () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const { svg } = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    // 3 groups (declaration order: Northeast, Midwest, South) x 3 series. Midwest's 2022
    // value is missing in the fixture, but Plot 0.6.16 does NOT omit the rect - it renders
    // it at zero height - so the full 3x3 = 9 rects are emitted. The tagging order is the
    // facet-major cross-product (group order, then series in x order), so each group is
    // tagged 2019,2022,2025 regardless of the gap. The Midwest/2022 rect is the zero-height
    // one but is still correctly tagged "2022".
    expect(rects.length).toBe(9);
    expect(rects[0]?.getAttribute("data-series")).toBe("2019"); // Northeast 2019
    expect(rects[2]?.getAttribute("data-series")).toBe("2025"); // Northeast 2025
    expect(rects[3]?.getAttribute("data-series")).toBe("2019"); // Midwest 2019
    expect(rects[4]?.getAttribute("data-series")).toBe("2022"); // Midwest 2022 (zero-height)
    expect(rects[4]?.getAttribute("height")).toBe("0"); // the omitted value -> zero height
    expect(rects[5]?.getAttribute("data-series")).toBe("2025"); // Midwest 2025
    expect(rects[6]?.getAttribute("data-series")).toBe("2019"); // South 2019
    expect(rects[8]?.getAttribute("data-series")).toBe("2025"); // South 2025
    // Group (fx) labels are CENTERED under each cluster (tweak-r2). The group center is the
    // midpoint between the group's leftmost bar-left and rightmost bar-right; the label's
    // resolved x must match it.
    const groupCenters = [0, 3, 6].map((start) => {
      const groupRects = [start, start + 1, start + 2].map((i) => rects[i] as Element);
      const left = Math.min(
        ...groupRects.map((r) => absX(r.parentElement) + Number(r.getAttribute("x"))),
      );
      const right = Math.max(
        ...groupRects.map(
          (r) => absX(r.parentElement) + Number(r.getAttribute("x")) + Number(r.getAttribute("width")),
        ),
      );
      return (left + right) / 2;
    });
    const fxLabelG = Array.from(svg.querySelectorAll('g[aria-label="text"]')).find((g) =>
      Array.from(g.querySelectorAll("text")).some((t) => t.textContent === "Northeast"),
    );
    const fxLabels = Array.from(fxLabelG?.querySelectorAll("text") ?? []);
    expect(fxLabels.map((t) => t.textContent)).toEqual(["Northeast", "Midwest", "South"]);
    fxLabels.forEach((label, i) => {
      expect(Math.abs(absX(label) - (groupCenters[i] as number))).toBeLessThan(1);
    });
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-multi.golden.svg");
  });

  it("grouped bar render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const a = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    const b = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    expect(a).toBe(b);
  });

  it("annotation reference line on a grouped (fx-faceted) bar spans the full width (one line)", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const spec: ChartSpec = { ...BAR_MULTI_SPEC, yAxisPolicy: { markers: [{ y: 1.5, label: "Target" }] } };
    const width = 720;
    const { svg } = renderChart(spec, rows, { width, height: 400, document });
    // The per-facet copies are collapsed to ONE line that runs edge-to-edge (absolute 0..width
    // once the kept group's translate is applied), not three facet-bounded segments.
    const lines = Array.from(svg.querySelectorAll<SVGLineElement>('g[class*="tbl-annotation-line-"] line'));
    expect(lines.length).toBe(1);
    const line = lines[0]!;
    const tx = (() => {
      const m = /translate\(\s*(-?[\d.]+)/.exec(line.closest("g[class*='tbl-annotation-line-']")?.getAttribute("transform") ?? "");
      return m ? Number(m[1]) : 0;
    })();
    expect(tx + Number(line.getAttribute("x1"))).toBeCloseTo(0, 0);
    expect(tx + Number(line.getAttribute("x2"))).toBeCloseTo(width, 0);
  });

  it("renders bars crossing zero (labels above/below)", async () => {
    const rows = parseCsv("./fixtures/bar-negative.csv");
    const { svg } = renderChart(BAR_NEGATIVE_SPEC, rows, { width: 720, height: 400, document });
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(5);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-negative.golden.svg");
  });

  it("emits no in-bar value labels (the feature was removed)", async () => {
    const rows = parseCsv("./fixtures/bar-thin.csv");
    const { svg } = renderChart(BAR_THIN_SPEC, rows, { width: 720, height: 400, document });
    // Bars still render...
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(24);
    // ...with NO value-label text mark: only the chrome text groups are present — the y-tick-label
    // group and the band x-axis group (2 total). A value-label Plot.text call would add a third
    // g[aria-label="text"]. (Counts groups, not specific text strings, so it's content-robust.)
    const textGroups = svg.querySelectorAll('g[aria-label="text"]');
    expect(textGroups.length).toBe(2);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-thin.golden.svg");
  });

  it("renders the horizontal single-series variant", async () => {
    const rows = parseCsv("./fixtures/bar-horizontal.csv");
    const { svg } = renderChart(BAR_HORIZONTAL_SPEC, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(4);
    // The left gutter widens responsively to fit the longest category label ("Northeastern
    // region", ~19 chars) so it isn't clipped. Assert: (1) the gutter exceeds the default
    // 44px, and (2) the longest label's estimated width fits within it (the labels are
    // left-justified at svg x=0 and must end before the plot/bars begin at x=marginLeft).
    const marginLeft = Number(svg.dataset.marginLeft);
    expect(marginLeft).toBeGreaterThan(44);
    const longestLabel = rows.reduce((w, r) => Math.max(w, (r.time as string).length), 0);
    // Standalone horizontal bars now render category labels at the faceted-matching 13px size
    // (task 17), not the 10.5px axis default — matches axes.estimateLabelWidth heuristic.
    const estWidth = longestLabel * 13 * 0.55;
    expect(estWidth).toBeLessThanOrEqual(marginLeft);
    // Bars begin at the gutter edge (value-axis origin = marginLeft), past the labels.
    rects.forEach((r) => expect(Number(r.getAttribute("x"))).toBeGreaterThanOrEqual(marginLeft - 1));
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-horizontal.golden.svg");
  });

  it("x_axis_ticks: both renders a top value-tick row on a STANDALONE (unfaceted) horizontal bar chart", async () => {
    // Item 6: top/both value-axis ticks already worked for horizontal bars before task 17 — this
    // locks the plain-y (unsectioned, non-faceted) emission with a golden, not just a margin
    // assertion (the sectioned/faceted cases already have golden coverage above/below).
    const rows = parseCsv("./fixtures/bar-horizontal.csv");
    const { svg } = renderChart({ ...BAR_HORIZONTAL_SPEC, x_axis_ticks: "both" }, rows, {
      width: 720,
      height: 400,
      document,
    });
    // A top tick-label row (frameAnchor:"top" text marks) in addition to the default bottom row —
    // 6 tick values (0..5) rendered twice (top + bottom). Matched on the bare number: this fixture's
    // subtitle is "Percentage points" and it sets no `value_suffix`, so the ticks carry no unit.
    const tickTexts = Array.from(svg.querySelectorAll("text")).filter((t) => /^\d$/.test(t.textContent ?? ""));
    expect(tickTexts.length).toBe(12);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-horizontal-both-ticks.golden.svg");
  });

  it("renders a multi-series grouped HORIZONTAL bar chart via fy", async () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const { svg } = renderChart(BAR_GROUPED_HORIZONTAL_SPEC, rows, {
      width: 720,
      height: 400,
      document,
    });
    // 3 groups (Northeast, Midwest, South) x 3 series. Midwest/2022 is missing in the
    // fixture, but the engine keeps the null-value row in scope and Plot's fy+barX renders
    // it at zero WIDTH (it does NOT omit the rect — verified empirically, same as the
    // vertical fx+barY full cross-product). So the full 3x3 = 9 rects are emitted.
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(9);
    // Tagging order is facet-major: each group tagged 2019,2022,2025 regardless of the gap.
    expect(rects[0]?.getAttribute("data-series")).toBe("2019"); // Northeast 2019
    expect(rects[1]?.getAttribute("data-series")).toBe("2022"); // Northeast 2022
    expect(rects[2]?.getAttribute("data-series")).toBe("2025"); // Northeast 2025
    expect(rects[3]?.getAttribute("data-series")).toBe("2019"); // Midwest 2019
    expect(rects[4]?.getAttribute("data-series")).toBe("2022"); // Midwest 2022 (zero-width)
    expect(rects[4]?.getAttribute("width")).toBe("0"); // the omitted value -> zero width
    expect(rects[5]?.getAttribute("data-series")).toBe("2025"); // Midwest 2025
    expect(rects[6]?.getAttribute("data-series")).toBe("2019"); // South 2019
    expect(rects[8]?.getAttribute("data-series")).toBe("2025"); // South 2025
    // fy facet-chrome collapse: exactly ONE value-axis tick-label group and one gridline
    // group survive (the per-facet duplicates were dropped).
    expect(svg.querySelectorAll("g.tbl-x-tick-label").length).toBe(1);
    expect(svg.querySelectorAll("g.tbl-gridline").length).toBe(1);
    expect(svg.querySelectorAll("g.tbl-zero-baseline").length).toBe(1);
    // Surviving gridlines span the full plot height (continuous vertical rules): the kept group's
    // lines were stretched top→bottom, with the top extended ~8px ABOVE the first bar (marginTop)
    // for immediate context, down to the bottom plot edge (height-marginBottom).
    const mt = Number(svg.dataset.marginTop);
    const mb = Number(svg.dataset.marginBottom);
    const gridGroup = svg.querySelector("g.tbl-gridline");
    const gridTy = (() => {
      const m = /translate\(\s*-?[\d.]+\s*[ ,]\s*(-?[\d.]+)/.exec(gridGroup?.getAttribute("transform") ?? "");
      return m ? Number(m[1]) : 0;
    })();
    const firstLine = gridGroup?.querySelector("line");
    expect(Number(firstLine?.getAttribute("y1")) + gridTy).toBeCloseTo(mt - 8, 0);
    expect(Number(firstLine?.getAttribute("y2")) + gridTy).toBeCloseTo(400 - mb, 0);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-grouped-horizontal.golden.svg");
  });

  it("grouped horizontal render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const a = renderChart(BAR_GROUPED_HORIZONTAL_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    const b = renderChart(BAR_GROUPED_HORIZONTAL_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    expect(a).toBe(b);
  });
});

// --- category_colors + bar_color (task 7) ---

const BAR_CATCOLOR_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Effect by quarter",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  data: "bar-category-colors.csv",
};

describe("golden SVG — bar category_colors / bar_color", () => {
  it("category_colors recolors a named category; others keep the base fill (vertical)", () => {
    const rows = parseCsv("./fixtures/bar-category-colors.csv");
    const spec: ChartSpec = { ...BAR_CATCOLOR_SPEC, category_colors: { Total: "navy" } };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(4);
    const fills = Array.from(rects).map((r) => r.getAttribute("fill"));
    expect(fills).toEqual([TBL.color.blue, TBL.color.blue, TBL.color.blue, resolveColor("navy")]);
  });

  it("category_colors recolors a named category; others keep the base fill (horizontal)", () => {
    const rows = parseCsv("./fixtures/bar-category-colors.csv");
    const spec: ChartSpec = {
      ...BAR_CATCOLOR_SPEC,
      orientation: "horizontal",
      category_colors: { Total: "navy" },
    };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(4);
    const fills = Array.from(rects).map((r) => r.getAttribute("fill"));
    expect(fills).toEqual([TBL.color.blue, TBL.color.blue, TBL.color.blue, resolveColor("navy")]);
  });

  // No `columns.series` and no "series" column in the data ⇒ the implicit single-series key
  // (SINGLE_SERIES_KEY = "") — the case the `series_colors: {"": color}` idiom targets.
  const BAR_NOSERIES_SPEC: ChartSpec = { ...BAR_SINGLE_SPEC, data: "bar-single-noseries.csv" };

  it('bar_color sets the single-series fill, identical to the series_colors: {"": color} idiom', () => {
    const rows = parseCsv("./fixtures/bar-single-noseries.csv");
    const viaBarColor = renderChart({ ...BAR_NOSERIES_SPEC, bar_color: "amber" }, rows, {
      width: 720,
      height: 400,
      document,
    }).svg.outerHTML;
    const viaIdiom = renderChart(
      { ...BAR_NOSERIES_SPEC, series_colors: { "": "amber" } },
      rows,
      { width: 720, height: 400, document },
    ).svg.outerHTML;
    expect(viaBarColor).toBe(viaIdiom);
  });

  it("bar_color wins over the series_colors {\"\": color} idiom when both are set", () => {
    const rows = parseCsv("./fixtures/bar-single-noseries.csv");
    const { svg } = renderChart(
      { ...BAR_NOSERIES_SPEC, bar_color: "amber", series_colors: { "": "navy" } },
      rows,
      { width: 720, height: 400, document },
    );
    // A constant fill (no category_colors) is hoisted to the group, not repeated per-<rect>.
    expect(svg.querySelector('g[aria-label="bar"]')?.getAttribute("fill")).toBe(resolveColor("amber"));
  });

  it("bar_color + category_colors together: the named category wins, others get bar_color", () => {
    const rows = parseCsv("./fixtures/bar-category-colors.csv");
    const spec: ChartSpec = {
      ...BAR_CATCOLOR_SPEC,
      bar_color: "amber",
      category_colors: { Total: "navy" },
    };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    const fills = Array.from(rects).map((r) => r.getAttribute("fill"));
    expect(fills).toEqual([
      resolveColor("amber"),
      resolveColor("amber"),
      resolveColor("amber"),
      resolveColor("navy"),
    ]);
  });

  it("category_colors is scoped to single-series bars: a multi-series chart's series colors are unchanged", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const withoutCatColors = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document })
      .svg.outerHTML;
    const withCatColors = renderChart(
      { ...BAR_MULTI_SPEC, category_colors: { Northeast: "navy" } },
      rows,
      { width: 720, height: 400, document },
    ).svg.outerHTML;
    expect(withCatColors).toBe(withoutCatColors);
  });

  it("bar_color is ignored on multi-series bars: output byte-identical with/without it", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const without = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document })
      .svg.outerHTML;
    const withBarColor = renderChart(
      { ...BAR_MULTI_SPEC, bar_color: "amber" },
      rows,
      { width: 720, height: 400, document },
    ).svg.outerHTML;
    expect(withBarColor).toBe(without);
  });

  // --- inline-selector accentColor on no-series / single-series bars (post-1.3.0) ---
  const ACCENT = resolveColor("amber") as string;

  it("accentColor recolors a no-series bar chart's fill (matches the tinted selector label)", () => {
    const rows = parseCsv("./fixtures/bar-single-noseries.csv");
    const { svg } = renderChart(BAR_NOSERIES_SPEC, rows, { width: 720, height: 400, document, accentColor: ACCENT });
    // Constant fill (no category_colors) hoists to the group.
    expect(svg.querySelector('g[aria-label="bar"]')?.getAttribute("fill")).toBe(ACCENT);
  });

  it("accentColor wins over bar_color on a no-series bar", () => {
    const rows = parseCsv("./fixtures/bar-single-noseries.csv");
    const { svg } = renderChart(
      { ...BAR_NOSERIES_SPEC, bar_color: "navy" },
      rows,
      { width: 720, height: 400, document, accentColor: ACCENT },
    );
    expect(svg.querySelector('g[aria-label="bar"]')?.getAttribute("fill")).toBe(ACCENT);
  });

  it("accentColor is applied, but category_colors still overrides the named category", () => {
    const rows = parseCsv("./fixtures/bar-category-colors.csv");
    const { svg } = renderChart(
      { ...BAR_CATCOLOR_SPEC, category_colors: { Total: "navy" } },
      rows,
      { width: 720, height: 400, document, accentColor: ACCENT },
    );
    const fills = Array.from(svg.querySelectorAll('g[aria-label="bar"] rect')).map((r) => r.getAttribute("fill"));
    expect(fills).toEqual([ACCENT, ACCENT, ACCENT, resolveColor("navy")]);
  });

  it("accentColor does NOT touch multi-series bars (palette kept, byte-identical)", () => {
    const rows = parseCsv("./fixtures/bar-multi.csv");
    const without = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    const withAccent = renderChart(BAR_MULTI_SPEC, rows, { width: 720, height: 400, document, accentColor: ACCENT }).svg.outerHTML;
    expect(withAccent).toBe(without);
  });

  // Regression (task 7 review): a single-series bar with highlightSeries and NONE of the new
  // fields must keep the ORIGINAL SVG structure — an accessor fill emits a per-<rect> fill
  // attribute (no fill on the parent <g>), whereas a constant fill hoists onto the <g>. The
  // first task-7 implementation collapsed the highlight accessor to a constant, silently moving
  // the fill up to the group; this locks the per-rect structure (and the exact fill values).
  it("single-series + highlightSeries (no new fields): per-rect fill attrs, none on the group", async () => {
    const rows = parseCsv("./fixtures/bar-single.csv");
    const spec: ChartSpec = { ...BAR_SINGLE_SPEC, highlightSeries: ["Effect"] };
    const { svg } = renderChart(spec, rows, { width: 720, height: 400, document });
    const group = svg.querySelector('g[aria-label="bar"]');
    expect(group?.getAttribute("fill")).toBeNull();
    const rects = Array.from(svg.querySelectorAll('g[aria-label="bar"] rect'));
    expect(rects.length).toBe(4);
    rects.forEach((r) => expect(r.getAttribute("fill")).toBe(TBL.color.blue));
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/bar-single-highlight.golden.svg");
  });

  it("bar_color replaces the BASE color under highlightSeries; dimming still applies", () => {
    const rows = parseCsv("./fixtures/bar-single.csv");
    // Highlighted: the sole series is in the set — bars take bar_color (per-rect, accessor path).
    const highlighted = renderChart(
      { ...BAR_SINGLE_SPEC, bar_color: "amber", highlightSeries: ["Effect"] },
      rows,
      { width: 720, height: 400, document },
    ).svg;
    const highlightedBars = Array.from(highlighted.querySelectorAll('g[aria-label="bar"] rect'));
    expect(highlightedBars.length).toBeGreaterThan(0);
    highlightedBars.forEach((r) => expect(r.getAttribute("fill")).toBe(resolveColor("amber")));
    // Not highlighted: dimming wins over bar_color.
    const dimmed = renderChart(
      { ...BAR_SINGLE_SPEC, bar_color: "amber", highlightSeries: ["Other"] },
      rows,
      { width: 720, height: 400, document },
    ).svg;
    const dimmedBars = Array.from(dimmed.querySelectorAll('g[aria-label="bar"] rect'));
    expect(dimmedBars.length).toBeGreaterThan(0);
    dimmedBars.forEach((r) => expect(r.getAttribute("fill")).toBe(TBL.color.annotationDim));
  });
});

// --- D6: horizontal xAxis marker label placement (top margin, not on the flush-top first bar) ---
//
// The horizontal category band uses `align: 0` so the (small) outer pad goes to the BOTTOM only —
// the first bar sits flush at marginTop, with no gap above it. A "top"-position xAxis marker label
// used a fixed positive dy (frameAnchor "top"), which sits INSIDE the frame a few px below its top
// edge — exactly where the first bar starts, so the label painted over the bar (gallery 07b). The
// fix places the label in the TOP MARGIN instead (negative dy, above the frame's top edge).

describe("D6: horizontal xAxis marker label sits in the top margin (fig07b regression)", () => {
  const rows = parseCsv("./fixtures/bar-horizontal.csv");
  const SPEC: ChartSpec = {
    chartType: "bar",
    title: "t",
    xAxisType: "categorical",
    orientation: "horizontal",
    columns: { x: "time", value: "value" },
    annotations: { xAxis: [{ x: "1", label: "All items" }] },
    data: "bar-horizontal.csv",
  };

  it("labelPosition 'top' (default) renders ABOVE the frame's top edge, clear of the flush first bar", () => {
    const { svg } = renderChart(SPEC, rows, { width: 520, height: 400, document });
    const label = Array.from(svg.querySelectorAll("text")).find((t) => t.textContent === "All items");
    expect(label).toBeDefined();
    const marginTop = Number(svg.dataset.marginTop);
    // Above the frame top edge (smaller absY = higher on the canvas) — i.e. IN the margin, not
    // inside the plot area where the first bar (flush at marginTop) would sit under it.
    expect(absY(label ?? null)).toBeLessThan(marginTop);
    // Still on-canvas (not clipped above y=0).
    expect(absY(label ?? null)).toBeGreaterThanOrEqual(0);
  });

  it("an explicit labelDy still nudges the label from its (now top-margin) base position", () => {
    // Set to 0, not left out: a label with no labelDy also rises clear of the bars.
    const base = renderChart({ ...SPEC, annotations: { xAxis: [{ x: "1", label: "All items", labelDy: 0 }] } }, rows, { width: 520, height: 400, document });
    const nudged = renderChart(
      { ...SPEC, annotations: { xAxis: [{ x: "1", label: "All items", labelDy: 5 }] } },
      rows,
      { width: 520, height: 400, document },
    );
    const y = (svg: SVGSVGElement) =>
      absY(Array.from(svg.querySelectorAll("text")).find((t) => t.textContent === "All items") ?? null);
    // labelDy is + = UP, so the nudged label sits strictly higher (smaller absY) than the base.
    expect(y(nudged.svg)).toBeLessThan(y(base.svg));
  });
});

// --- Grouped horizontal bars (Figure 7: scenario groups, grouped Pre/Post bars) ---
//
// The scenarios are sections of one chart (columns.section; columns.facet is rejected on a horizontal
// chart, spec/facet-groups.ts). The golden was recorded from the facet spelling, which Ruling 80
// mapped exactly to this one.

const FIG7_GROUPED_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Consumer Price Effects by PCE Spending Category",
  subtitle: "Percent change in consumer prices",
  value_suffix: "%",
  xAxisType: "categorical",
  orientation: "horizontal",
  series_order: ["Pre-Substitution", "Post-Substitution"],
  columns: { x: "category", value: "value", series: "series", section: "facet" },
  section_order: ["Section 122 Expires", "Section 122 Extended"],
  data: "figure7-tariff.csv",
};

describe("grouped horizontal bars (Figure 7)", () => {
  // At the height the live mount and the PNG export give it (it grows with its rows), not the
  // 353px default, which squeezes 80 bars to 2px.
  const fig7 = (spec: ChartSpec, rows: TidyRow[]) =>
    renderChart(spec, rows, { width: 900, height: horizontalBarChartHeight(spec, rows), document });
  const groupTitles = (svg: SVGSVGElement): string[] =>
    Array.from(svg.querySelectorAll('g[font-weight="700"] text'))
      .map((t) => ({ text: t.textContent ?? "", y: absY(t) }))
      .sort((a, b) => a.y - b.y)
      .map((h) => h.text);

  it("one chart: a title per section in section_order over its own rows, one value axis", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv");
    const { svg } = fig7(FIG7_GROUPED_SPEC, rows);
    expect(groupTitles(svg)).toEqual(["Section 122 Expires", "Section 122 Extended"]);
    // Both groups' bars: 2 groups × 20 categories × 2 series.
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(80);
    // Every category is labelled under each group, in a gutter wide enough for the longest label.
    const labels = Array.from(svg.querySelectorAll("g.tbl-cat-label text")).filter((t) =>
      /Motor vehicles/.test(t.textContent ?? ""),
    );
    expect(labels.length).toBe(2);
    expect(Number(svg.dataset.marginLeft)).toBeGreaterThan(120);
    expect(svg.querySelectorAll("g.tbl-x-tick-label").length).toBe(1);
  });

  it("wraps long category labels onto multiple lines (no overflow into the plot)", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv");
    const { svg } = fig7(FIG7_GROUPED_SPEC, rows);
    const wrapped = Array.from(svg.querySelectorAll("text")).find((t) =>
      (t.textContent ?? "").startsWith("Food and beverages"),
    );
    expect(wrapped).toBeTruthy();
    expect(wrapped!.querySelectorAll("tspan").length).toBeGreaterThan(1);
  });

  it("x_axis_ticks 'both' draws one value-tick row at the top and one at the bottom", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv");
    const { svg } = fig7({ ...FIG7_GROUPED_SPEC, x_axis_ticks: "both" }, rows);
    expect(svg.querySelectorAll("g.tbl-x-tick-label").length).toBe(1);
    expect(svg.querySelectorAll("g.tbl-x-tick-label-top").length).toBe(1);
  });

  it("is deterministic and matches the golden", async () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv");
    const a = fig7(FIG7_GROUPED_SPEC, rows).svg.outerHTML;
    const b = fig7(FIG7_GROUPED_SPEC, rows).svg.outerHTML;
    expect(a).toBe(b);
    await expect(a).toMatchFileSnapshot("./fixtures/figure7-tariff-grouped.golden.svg");
  });
});

// --- Sectioned horizontal category axis (columns.section) ---

describe("bar builder — sectioned horizontal category axis", () => {
  const SECTIONED_SINGLE: ChartSpec = {
    chartType: "bar",
    title: "t",
    subtitle: "Percent change in consumer prices",
    value_suffix: "%",
    xAxisType: "categorical",
    orientation: "horizontal",
    series_order: ["Pre-Substitution", "Post-Substitution"],
    columns: { x: "category", value: "value", series: "series", section: "toplevel" },
    section_order: ["Durable goods", "Nondurable goods", "Services"],
    data: "figure7-tariff.csv",
  };

  it("orders categories by section and renders bold section headers", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
      (r) => r.facet === "Section 122 Expires",
    );
    const { svg } = renderChart(SECTIONED_SINGLE, rows, { width: 520, height: 760, document });
    const texts = Array.from(svg.querySelectorAll("text")).map((t) => t.textContent ?? "");
    // Section headers present.
    expect(texts).toContain("Durable goods");
    expect(texts).toContain("Nondurable goods");
    expect(texts).toContain("Services");
    // Headers are bold (700).
    const bold = Array.from(svg.querySelectorAll('g[font-weight="700"] text')).map(
      (t) => t.textContent ?? "",
    );
    expect(bold).toContain("Durable goods");
    // The spacer sentinel never leaks into rendered text.
    expect(texts.some((t) => isSectionSpacer(t))).toBe(false);
    // Still one rect per (category × series): 20 × 2 = 40.
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(40);
  });

  it("section_labels overrides the header text", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
      (r) => r.facet === "Section 122 Expires",
    );
    const spec: ChartSpec = {
      ...SECTIONED_SINGLE,
      section_labels: { "Durable goods": "Durables" },
    };
    const { svg } = renderChart(spec, rows, { width: 520, height: 760, document });
    const texts = Array.from(svg.querySelectorAll("text")).map((t) => t.textContent ?? "");
    expect(texts).toContain("Durables");
    expect(texts).not.toContain("Durable goods");
  });

  it("first section header is fully visible (not clipped above the plot) with default bottom ticks", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
      (r) => r.facet === "Section 122 Expires",
    );
    const { svg } = renderChart(SECTIONED_SINGLE, rows, { width: 520, height: 760, document });
    const header = Array.from(svg.querySelectorAll('g[font-weight="700"] text')).find(
      (t) => t.textContent === "Durable goods",
    );
    expect(header).toBeDefined();
    // The header's absolute y (accumulated transforms, root-svg-relative) must land at or below
    // the canvas top (>= 0, not lifted above it and clipped) and still sit inside the reserved
    // top margin, above the first bar (< marginTop).
    const marginTop = Number(svg.dataset.marginTop);
    const y = absY(header ?? null);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThan(marginTop);
  });

  it("x_axis_ticks: both keeps the tick-driven top margin (no double gap from the header floor)", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
      (r) => r.facet === "Section 122 Expires",
    );
    const spec: ChartSpec = { ...SECTIONED_SINGLE, x_axis_ticks: "both" };
    const { svg } = renderChart(spec, rows, { width: 520, height: 760, document });
    // Tick-driven margin (HVALUE_TICK_PX + SECTION_HEADER_GAP + 12 = 18+10+12 = 40) exceeds the
    // header-lift floor, so Math.max picks the tick-driven value untouched (no extra gap stacked on).
    expect(Number(svg.dataset.marginTop)).toBe(40);
    const header = Array.from(svg.querySelectorAll('g[font-weight="700"] text')).find(
      (t) => t.textContent === "Durable goods",
    );
    expect(absY(header ?? null)).toBeGreaterThanOrEqual(0);
  });

  it("x_order reorders categories WITHIN a section without disturbing cross-section order", () => {
    const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
      (r) => r.facet === "Section 122 Expires",
    );
    // Default (data-encounter) order within "Durable goods" is: Motor vehicles and parts,
    // Furnishings and durable household equipment, Recreational goods and vehicles, Other durable
    // goods. Reverse just that section's categories via x_order; the other two sections' category
    // sets are unlisted so they keep encounter order, and section_order still drives which section
    // comes first/second/third.
    const spec: ChartSpec = {
      ...SECTIONED_SINGLE,
      x_order: [
        "Other durable goods",
        "Recreational goods and vehicles",
        "Furnishings and durable household equipment",
        "Motor vehicles and parts",
      ],
    };
    const { svg } = renderChart(spec, rows, { width: 520, height: 760, document });
    // Pull every category-axis label (font-weight 500, not the bold 700 section headers), in
    // top-to-bottom render order (band position ⇒ ascending absY). Labels that wrap onto two
    // lines join their tspans with no space in textContent, so compare whitespace-stripped.
    const norm = (s: string): string => s.replace(/\s+/g, "");
    const durableGoods = new Map(
      [
        "Motor vehicles and parts",
        "Furnishings and durable household equipment",
        "Recreational goods and vehicles",
        "Other durable goods",
      ].map((c) => [norm(c), c] as const),
    );
    const labels = Array.from(svg.querySelectorAll('g[font-weight="500"] text'))
      .filter((t) => durableGoods.has(norm(t.textContent ?? "")))
      .map((t) => ({ text: durableGoods.get(norm(t.textContent ?? "")) as string, y: absY(t) }))
      .sort((a, b) => a.y - b.y)
      .map((l) => l.text);
    expect(labels).toEqual([
      "Other durable goods",
      "Recreational goods and vehicles",
      "Furnishings and durable household equipment",
      "Motor vehicles and parts",
    ]);
    // Sections stay contiguous and in section_order: the bold headers render top-to-bottom in
    // section_order ("Durable goods" is still the FIRST section — x_order only reordered its
    // categories, it did not move the section itself or split it from its header). DOM order of
    // the header marks is not visual order (the top header is a separate mark), so sort by absY.
    const headers = Array.from(svg.querySelectorAll('g[font-weight="700"] text'))
      .map((t) => ({ text: t.textContent ?? "", y: absY(t) }))
      .sort((a, b) => a.y - b.y)
      .map((h) => h.text);
    expect(headers).toEqual(["Durable goods", "Nondurable goods", "Services"]);
  });

  it("non-first section header has SECTION_HEADER_GAP clear above and below (dense chart)", () => {
    const rows = parseCsv("./fixtures/sectioned-dense.csv");
    const spec: ChartSpec = {
      chartType: "bar",
      orientation: "horizontal",
      columns: { x: "category", value: "value", section: "panel" },
      xAxisType: "categorical",
      section_order: ["Group A", "Group B"],
      data: "sectioned-dense.csv",
    } as unknown as ChartSpec;
    const { svg } = renderChart(spec, rows, { width: 720, height: 900 });

    const texts = Array.from(svg.querySelectorAll("text"));
    const header = texts.find((t) => t.textContent === "Group B");
    expect(header).toBeTruthy();
    const headerY = absY(header ?? null);

    // Last bar of Group A (category "Hotel") and first bar of Group B (category "P01").
    const rectY = (cat: string): number => {
      const label = texts.find((t) => (t.textContent ?? "").trim() === cat);
      return absY(label ?? null);
    };
    const lastAbove = rectY("Hotel");
    const firstBelow = rectY("P01");

    // Row pitch: the smallest step between category labels. Each bar is 0.8 of it, centred on its
    // label, so the clear space is measured from the bar edges to the header's 13px line.
    const ys = Array.from(svg.querySelectorAll("g.tbl-cat-label text")).map((t) => absY(t)).sort((x, y) => x - y);
    const pitch = Math.min(...ys.slice(1).map((y, i) => y - ys[i]!));
    const gapAbove = headerY - (lastAbove + 0.4 * pitch); // last Group A bar → header line
    const gapBelow = firstBelow - 0.4 * pitch - (headerY + 13); // header line → first Group B bar
    // SECTION_HEADER_GAP (10px) clear on both sides; above also holds the row's inner padding.
    expect(gapBelow).toBeGreaterThanOrEqual(9);
    expect(gapBelow).toBeLessThanOrEqual(11);
    expect(gapAbove).toBeGreaterThanOrEqual(9);
    expect(gapAbove).toBeLessThanOrEqual(11 + 0.2 * pitch);
  });
});

// --- SINGLE-SERIES sectioned horizontal category axis (Task 16 / D1-D4 regression) ---
//
// Before the fy-topology fix, a single-series sectioned chart pushed fy-bound section-header
// marks (tblSectionHeaderYAxis/tblSectionTopHeader) onto an UNfaceted plain-`y` band mark. Any
// mark carrying fy/fx facets the WHOLE plot in Observable Plot, so the header marks alone made
// Plot auto-derive a phantom 3-value fy domain (2 spacer sentinels + the first category) —
// producing 27 rects instead of 9, the raw " section:" sentinel as Plot's default fy-axis text,
// starved bar height, and header/category collisions (gallery figures 09/10). These assertions
// fail on the pre-fix plain-y path and pass once single-series sectioned routes onto the same fy
// topology the multi-series sectioned path already uses correctly (Figure 7, above).

describe("bar builder — SINGLE-SERIES sectioned horizontal category axis (fig09 regression)", () => {
  const rows = parseCsv("./fixtures/figure7-tariff.csv").filter(
    (r) => r.facet === "Section 122 Expires" && r.series === "Pre-Substitution",
  );
  const catCount = new Set(rows.map((r) => r.category)).size;

  const SINGLE_SERIES_SECTIONED: ChartSpec = {
    chartType: "bar",
    title: "t",
    xAxisType: "categorical",
    orientation: "horizontal",
    columns: { x: "category", value: "value", section: "toplevel" },
    section_order: ["Durable goods", "Nondurable goods", "Services"],
    data: "figure7-tariff.csv",
  };

  it("renders exactly one rect per category (not per category × phantom-facet)", () => {
    const { svg } = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document });
    expect(catCount).toBe(20);
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(catCount);
  });

  it("never prints the raw section-spacer sentinel as rendered axis text", () => {
    const { svg } = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document });
    const texts = Array.from(svg.querySelectorAll("text")).map((t) => t.textContent ?? "");
    expect(texts.some((t) => isSectionSpacer(t))).toBe(false);
  });

  it("renders each section header exactly once, in bold", () => {
    const { svg } = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document });
    const bold = Array.from(svg.querySelectorAll('g[font-weight="700"] text')).map((t) => t.textContent ?? "");
    for (const label of ["Durable goods", "Nondurable goods", "Services"]) {
      expect(bold.filter((t) => t === label).length).toBe(1);
    }
  });

  it("uses the fy facet topology (one facet group per category, matching the multi-series path)", () => {
    const { svg } = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document });
    // Non-empty facet groups (spacer-slot facets carry no bars and are excluded) == category count.
    const groups = Array.from(svg.querySelectorAll('g[aria-label="bar"] > g')).filter((g) =>
      g.querySelector("rect"),
    );
    expect(groups.length).toBe(catCount);
  });

  it("is deterministic and matches the golden", async () => {
    const a = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document }).svg.outerHTML;
    const b = renderChart(SINGLE_SERIES_SECTIONED, rows, { width: 520, height: 760, document }).svg.outerHTML;
    expect(a).toBe(b);
    await expect(a).toMatchFileSnapshot("./fixtures/bar-sectioned-single.golden.svg");
  });
});

// --- assemblePlot invariant guard: a mark with a facet channel MUST declare its facet scale ---
//
// D1's root cause: a mark builder pushed fy-BOUND marks (the section-header text) without ever
// declaring `layers.fyScaleOpts`. In Observable Plot, ANY mark carrying an fx/fy channel facets
// the WHOLE plot — including marks that never asked for it — so Plot silently derived its own
// phantom facet domain and rendered its OWN default facet-axis chrome (raw domain values as
// text) instead of the engine's collapsed chrome. This guard makes that failure mode loud instead
// of silent: assemblePlot checks its OWN rendered output for Plot's default fy/fx-axis chrome and
// throws if the layer never declared the matching scale.

describe("assemblePlot — fy/fx facet invariant guard", () => {
  const baseXOpts = makeXAdapter("categorical").buildXOpts([{ _xc: "a" }, { _xc: "b" }]);
  const baseArgs = {
    yDomain: [0, 1] as [number, number],
    yTicks: [0, 1],
    valueAffixes: { prefix: "", suffix: "" },
    xOpts: baseXOpts,
    seriesNames: ["Series"],
    colors: new Map([["Series", TBL.color.blue]]),
    spec: { chartType: "bar", title: "t", xAxisType: "categorical", data: "d" } as ChartSpec,
    document,
  };

  it("throws when a mark carries an fy channel but the layer declares no fyScaleOpts", () => {
    // Hand-built BAD layer: an fy-bound mark (mirrors the real defect — a section-header text
    // mark bound to fy) with no fyScaleOpts declared anywhere in the layer.
    const badLayer: MarkLayers = {
      underlay: [],
      overlay: [Plot.text([{ cat: "a", label: "Header" }], { fy: "cat", text: "label" })],
      tagging: [],
      dashedNames: new Set<string>(),
    };
    expect(() => assemblePlot({ layers: badLayer, ...baseArgs })).toThrow(/fyScaleOpts/);
  });

  it("throws when a mark carries an fx channel but the layer declares neither fxScaleOpts nor xScaleField:\"fx\"", () => {
    const badLayer: MarkLayers = {
      underlay: [],
      overlay: [Plot.text([{ cat: "a", label: "Header" }], { fx: "cat", text: "label" })],
      tagging: [],
      dashedNames: new Set<string>(),
    };
    expect(() => assemblePlot({ layers: badLayer, ...baseArgs })).toThrow(/fxScaleOpts/);
  });

  it("does NOT throw for a healthy fy-faceted layer (fyScaleOpts declared)", () => {
    const goodLayer: MarkLayers = {
      underlay: [],
      overlay: [Plot.barX([{ cat: "a", v: 1 }], { fy: "cat", x: "v" })],
      tagging: [],
      dashedNames: new Set<string>(),
      yScaleOpts: { type: "band", domain: ["Series"], padding: 0, axis: null },
      fyScaleOpts: { domain: ["a", "b"], axis: null },
    };
    expect(() => assemblePlot({ layers: goodLayer, ...baseArgs })).not.toThrow();
  });

  it("does NOT throw for a healthy fx-faceted (xScaleField:\"fx\") layer", () => {
    const goodLayer: MarkLayers = {
      underlay: [],
      overlay: [Plot.barY([{ cat: "a", v: 1 }], { fx: "cat", y: "v" })],
      tagging: [],
      dashedNames: new Set<string>(),
      fxScaleOpts: { domain: ["a", "b"], axis: null },
      xScaleField: "fx",
    };
    expect(() => assemblePlot({ layers: goodLayer, ...baseArgs })).not.toThrow();
  });

  it("does NOT throw for an ordinary unfaceted layer", () => {
    const goodLayer: MarkLayers = {
      underlay: [],
      overlay: [Plot.barY([{ cat: "a", v: 1 }], { x: "cat", y: "v" })],
      tagging: [],
      dashedNames: new Set<string>(),
    };
    expect(() => assemblePlot({ layers: goodLayer, ...baseArgs })).not.toThrow();
  });
});

// --- Variable pane widths (small_multiples.pane_widths) ---

describe("figure — variable pane widths", () => {
  const BASE: ChartSpec = {
    chartType: "bar",
    title: "Variable widths",
    xAxisType: "categorical",
    columns: { x: "category", value: "value", facet: "facet" },
    data: "facet-varwidth.csv",
    small_multiples: { mode: "shared", pane_order: ["Durable goods", "Services"] },
  };
  // Durable goods has 4 categories (bars); Services has 2. Single row of 2 panes.
  // Inner data width from the outer column width + its left margin (col 0 = gutter, col 1 = small).
  const dataW = (colW: number, col: number) =>
    colW - (col === 0 ? TBL_MARGIN_LEFT : SHARED_LABELLESS_MARGIN_LEFT) - TBL_MARGIN_RIGHT;

  it("equal (default): both panes get the same data width despite different bar counts", () => {
    const rows = parseCsv("./fixtures/facet-varwidth.csv");
    const fig = renderFigure(BASE, rows, { width: 900, document });
    expect(fig.panes.length).toBe(2);
    const w = fig.columnWidths!;
    expect(dataW(w[0]!, 0)).toBeCloseTo(dataW(w[1]!, 1), 4);
  });

  it("equal-bar: a pane's data width is proportional to its band span (4 vs 2 bars → 4.2 : 2.2), so bars match", () => {
    const rows = parseCsv("./fixtures/facet-varwidth.csv");
    const spec: ChartSpec = {
      ...BASE,
      small_multiples: { ...BASE.small_multiples!, pane_widths: "equal-bar" },
    };
    const fig = renderFigure(spec, rows, { width: 900, document });
    const w = fig.columnWidths!;
    // n bars span n + 2·paddingOuter − paddingInner = n + 0.2 band steps (not n: 2:1 left the
    // 4-bar pane's bars wider).
    expect(dataW(w[0]!, 0) / dataW(w[1]!, 1)).toBeCloseTo(4.2 / 2.2, 6);
    const barW = (i: number): number =>
      Number(fig.panes[i]!.svg!.querySelector('g[aria-label="bar"] rect')!.getAttribute("width"));
    expect(Math.abs(barW(0) - barW(1))).toBeLessThanOrEqual(0.5);
    // Bars per pane unchanged (4 and 2).
    expect(fig.panes[0]!.svg!.querySelectorAll('g[aria-label="bar"] rect').length).toBe(4);
    expect(fig.panes[1]!.svg!.querySelectorAll('g[aria-label="bar"] rect').length).toBe(2);
  });

  it("coordinates x-axis label mode so panes share one bottom margin (baselines align)", () => {
    // Pane A has 5 long category labels (would rotate at this width); pane B has 2 short ones
    // (would stay single). Without coordination their bottom margins — and baselines — would differ.
    const rows: TidyRow[] = [] as TidyRow[];
    const aCats = ["Motor vehicles and parts", "Furnishings and equipment", "Recreation goods",
      "Financial services", "Health care services"];
    for (const c of aCats) rows.push({ facet: "A", category: c, value: "2" } as TidyRow);
    for (const c of ["X", "Y"]) rows.push({ facet: "B", category: c, value: "1" } as TidyRow);
    const spec: ChartSpec = {
      chartType: "bar", title: "t", xAxisType: "categorical",
      columns: { x: "category", value: "value", facet: "facet" },
      data: "x", small_multiples: { mode: "shared", pane_order: ["A", "B"] },
    };
    const fig = renderFigure(spec, rows, { width: 640, document });
    const mbs = fig.panes.map((p) => (p.svg as SVGSVGElement).dataset.marginBottom);
    expect(new Set(mbs).size).toBe(1); // every pane reserves the same bottom margin
  });

  it("custom proportions [2,1]: column 0's data width is twice column 1's", async () => {
    const rows = parseCsv("./fixtures/facet-varwidth.csv");
    const spec: ChartSpec = {
      ...BASE,
      small_multiples: { ...BASE.small_multiples!, pane_widths: [2, 1] },
    };
    const fig = renderFigure(spec, rows, { width: 900, document });
    const w = fig.columnWidths!;
    expect(dataW(w[0]!, 0)).toBeCloseTo(2 * dataW(w[1]!, 1), 3);
    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/facet-varwidth.golden.svg");
  });
});

// --- Stacked bars (task A7) ---

const STACKED_CUMULATIVE_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Compensation by component",
  subtitle: "Thousands of dollars",
  xAxisType: "categorical",
  series_order: ["Wages", "Benefits", "Taxes"],
  data: "stacked-cumulative.csv",
};

const STACKED_DIVERGING_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Contributions to the net effect",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  series_order: ["Lower rates", "Wider brackets", "Limit deductions", "Repeal credit"],
  data: "stacked-diverging.csv",
};

const STACKED_MONO_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Tiered composition",
  subtitle: "Units",
  xAxisType: "categorical",
  series_order: ["Tier A", "Tier B", "Tier C", "Tier D"],
  barStack: { mono: { base: "blue" } },
  data: "stacked-mono.csv",
};

const STACKED_NONE_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Net markers suppressed",
  subtitle: "Units",
  xAxisType: "categorical",
  series_order: ["Positive A", "Positive B", "Negative A"],
  barStack: { netDisplay: "none" },
  data: "stacked-none.csv",
};

const STACKED_100_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Share of spending by level of government",
  subtitle: "Percent",
  value_suffix: "%",
  xAxisType: "categorical",
  series_order: ["Federal", "State", "Local"],
  barStack: { normalize: true },
  data: "stacked-100.csv",
};

const STACKED_HORIZONTAL_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Compensation by component",
  subtitle: "Thousands of dollars",
  xAxisType: "categorical",
  orientation: "horizontal",
  series_order: ["Wages", "Benefits", "Taxes"],
  data: "stacked-cumulative.csv",
};

describe("golden SVG — stacked bars", () => {
  it("all-zero stack renders zero-height bars, not full-height (degenerate-domain regression)", () => {
    // Every series in every category is 0 — the reachable first-touch state that used to paint
    // full-height single-color bars because the value domain collapsed to [0,0]. Bars must draw
    // at zero height instead. (See scales.ts floorDegenerateExtent.)
    const rows: TidyRow[] = [
      { series: "Wages", time: "2021", value: "0" },
      { series: "Benefits", time: "2021", value: "0" },
      { series: "Taxes", time: "2021", value: "0" },
      { series: "Wages", time: "2022", value: "0" },
      { series: "Benefits", time: "2022", value: "0" },
      { series: "Taxes", time: "2022", value: "0" },
    ] as TidyRow[];
    const { svg } = renderChart(STACKED_CUMULATIVE_SPEC, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(6);
    rects.forEach((r) => expect(Number(r.getAttribute("height"))).toBe(0));
  });

  it("renders a cumulative HORIZONTAL stack (single y band, no fy faceting)", async () => {
    const rows = parseCsv("./fixtures/stacked-cumulative.csv");
    const { svg } = renderChart(STACKED_HORIZONTAL_SPEC, rows, { width: 720, height: 400, document });
    // 3 categories x 3 series = 9 rects (all present). Horizontal stacked uses a single
    // y band (no faceting), so there is exactly ONE value-axis tick-label / gridline set.
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(9);
    expect(rects[0]?.getAttribute("data-series")).toBe("Wages");
    expect(rects[1]?.getAttribute("data-series")).toBe("Benefits");
    expect(rects[2]?.getAttribute("data-series")).toBe("Taxes");
    // No fy collapse classes (single-band stacked is not faceted).
    expect(svg.querySelectorAll("g.tbl-x-tick-label").length).toBe(0);
    // Responsive left gutter for the category labels.
    expect(Number(svg.dataset.marginLeft)).toBeGreaterThan(0);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-horizontal.golden.svg");
  });

  it("renders a cumulative (all-positive) stack with net text above", async () => {
    const rows = parseCsv("./fixtures/stacked-cumulative.csv");
    const { svg, legendItems } = renderChart(STACKED_CUMULATIVE_SPEC, rows, {
      width: 720,
      height: 400,
      document,
    });
    // 3 categories x 3 series = 9 rects (all present).
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects.length).toBe(9);
    // Tagging order: category-major, declaration order within each category. The bottom of
    // the first category's stack (first rect) is the first-declared series "Wages".
    expect(rects[0]?.getAttribute("data-series")).toBe("Wages");
    expect(rects[1]?.getAttribute("data-series")).toBe("Benefits");
    expect(rects[2]?.getAttribute("data-series")).toBe("Taxes");
    // No diverging dot → no "Total" legend extra; per-series legend present (3 series).
    expect(legendItems?.length).toBe(3);
    // Net text above each stack: stack mark + one net-text mark = a g[aria-label="text"]
    // for the net beyond the chrome (y-tick + band-x = 2) → 3 text groups.
    expect(svg.querySelectorAll('g[aria-label="text"]:not(.tbl-hl-value)').length).toBe(3);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-cumulative.golden.svg");
  });

  it("barStack.stackOrder moves a series to the bottom of the stack without changing the legend", () => {
    const rows = parseCsv("./fixtures/stacked-cumulative.csv");
    // Default order is [Wages, Benefits, Taxes] → Taxes on top. Pin Taxes to the bottom.
    const spec: ChartSpec = { ...STACKED_CUMULATIVE_SPEC, barStack: { stackOrder: ["Taxes"] } };
    const { svg, legendItems } = renderChart(spec, rows, { width: 720, height: 400, document });
    const rects = Array.from(svg.querySelectorAll<SVGRectElement>('g[aria-label="bar"] rect'));
    // The bottom segment of EVERY category (largest y attribute = closest to the baseline in an
    // all-positive stack) is now Taxes — verified by geometry, independent of DOM emission order.
    const byCat = new Map<number, SVGRectElement[]>();
    for (const r of rects) {
      const key = Math.round(parseFloat(r.getAttribute("x") ?? "0"));
      (byCat.get(key) ?? byCat.set(key, []).get(key)!).push(r);
    }
    expect(byCat.size).toBe(3); // 3 categories
    for (const group of byCat.values()) {
      const bottom = group.reduce((a, b) =>
        parseFloat(a.getAttribute("y") ?? "0") >= parseFloat(b.getAttribute("y") ?? "0") ? a : b,
      );
      expect(bottom.getAttribute("data-series")).toBe("Taxes");
    }
    // Legend is unchanged by stackOrder (visual-only): identical to the no-stackOrder baseline.
    const baseLegend = renderChart(STACKED_CUMULATIVE_SPEC, rows, { width: 720, height: 400, document }).legendItems;
    expect(legendItems?.map((i) => i.series)).toEqual(baseLegend?.map((i) => i.series));
  });

  it("renders a diverging stack with a net dot (no static label) and Total legend extra", async () => {
    const rows = parseCsv("./fixtures/stacked-diverging.csv");
    const { svg } = renderChart(STACKED_DIVERGING_SPEC, rows, { width: 720, height: 400, document });
    // 3 categories x 4 series = 12 rects.
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(12);
    // A net dot exists (Plot.dot → g[aria-label="dot"] with circles).
    const dots = svg.querySelectorAll('g[aria-label="dot"] circle');
    expect(dots.length).toBe(3); // one per category
    dots.forEach((d) => expect(d.getAttribute("data-series")).toBe(TOTAL_SERIES_KEY));
    // The net value shows on hover (tooltip Total row), so no static net label is drawn.
    expect(svg.querySelectorAll("g.tbl-net-label text").length).toBe(0);
    // Diverging stack-order pin: within category A, declaration order from 0 is
    // Lower rates (bottom positive), Wider brackets, then the negatives. The first rect
    // (visual bottom of the positive sub-stack) is the first-declared positive series.
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    expect(rects[0]?.getAttribute("data-series")).toBe("Lower rates");
    expect(rects[1]?.getAttribute("data-series")).toBe("Wider brackets");
    expect(rects[2]?.getAttribute("data-series")).toBe("Limit deductions");
    expect(rects[3]?.getAttribute("data-series")).toBe("Repeal credit");
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-diverging.golden.svg");
  });

  it("diverging stack exposes a Total legendExtras entry; cumulative does not", () => {
    // legendExtras is a mark-layer field (A7 produces it; A8 renders it), so assert it via
    // the builder directly rather than through the render path.
    const divData: PreparedRow[] = parseCsv("./fixtures/stacked-diverging.csv").map((r) => ({
      series: r.series as string,
      time: r.time as string,
      _y: r.value === "" ? null : +(r.value as string),
      _xc: r.time as string,
    }));
    const divLayers = buildStackedMarks(divData, STACKED_DIVERGING_SPEC, {
      xField: "_xc",
      colors: new Map(),
      seriesNames: STACKED_DIVERGING_SPEC.series_order,
    });
    expect(divLayers.legendExtras).toEqual([
      { series: TOTAL_SERIES_KEY, label: "Total", markerShape: "dot" },
    ]);

    const cumData: PreparedRow[] = parseCsv("./fixtures/stacked-cumulative.csv").map((r) => ({
      series: r.series as string,
      time: r.time as string,
      _y: r.value === "" ? null : +(r.value as string),
      _xc: r.time as string,
    }));
    const cumLayers = buildStackedMarks(cumData, STACKED_CUMULATIVE_SPEC, {
      xField: "_xc",
      colors: new Map(),
      seriesNames: STACKED_CUMULATIVE_SPEC.series_order,
    });
    expect(cumLayers.legendExtras).toBeUndefined();
  });

  it("renders monochromatic segments in darkest-bottom tier order", async () => {
    const rows = parseCsv("./fixtures/stacked-mono.csv");
    const { svg } = renderChart(STACKED_MONO_SPEC, rows, { width: 720, height: 400, document });
    const rects = svg.querySelectorAll('g[aria-label="bar"] rect');
    // 3 categories x 4 series = 12 rects. First category's 4 segments, bottom→top, carry
    // the 4 darkest blue tiers (700, 600, 500, 400) since all values are positive and the
    // declaration order maps directly to bottom→top.
    expect(rects.length).toBe(12);
    expect(rects[0]?.getAttribute("fill")).toBe("#002B61"); // 700, bottom
    expect(rects[1]?.getAttribute("fill")).toBe("#00407A"); // 600
    expect(rects[2]?.getAttribute("fill")).toBe("#005794"); // 500
    expect(rects[3]?.getAttribute("fill")).toBe("#0070AF"); // 400, top
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-mono.golden.svg");
  });

  it("renders a 100%-stacked chart with a 0–100 y-axis and no net callout", async () => {
    const rows = parseCsv("./fixtures/stacked-100.csv");
    const { svg } = renderChart(STACKED_100_SPEC, rows, { width: 720, height: 400, document });
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(9);
    // No net text/dot for normalized (every bar tops at 100%). Only chrome text groups
    // (y-tick labels + band x-axis) → 2.
    expect(svg.querySelectorAll('g[aria-label="text"]:not(.tbl-hl-value)').length).toBe(2);
    expect(svg.querySelectorAll('g[aria-label="dot"] circle').length).toBe(0);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-100.golden.svg");
  });

  it("netDisplay:none suppresses all net markers and Total legend entry", async () => {
    const rows = parseCsv("./fixtures/stacked-none.csv");
    const { svg, legendItems } = renderChart(STACKED_NONE_SPEC, rows, {
      width: 720,
      height: 400,
      document,
    });
    // 3 categories x 3 series = 9 rects.
    expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(9);
    // No net dot (diverging data would normally produce one).
    expect(svg.querySelectorAll('g[aria-label="dot"] circle').length).toBe(0);
    // No net text above (only chrome text groups: y-tick + band-x = 2).
    expect(svg.querySelectorAll('g[aria-label="text"]:not(.tbl-hl-value)').length).toBe(2);
    // No "Total" legend extra — only the 3 series entries.
    expect(legendItems?.length).toBe(3);
    expect(legendItems?.every((l) => l.series !== TOTAL_SERIES_KEY)).toBe(true);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stacked-none.golden.svg");
  });

  it("netDisplay:none via buildStackedMarks emits no legendExtras", () => {
    const noneData: PreparedRow[] = parseCsv("./fixtures/stacked-none.csv").map((r) => ({
      series: r.series as string,
      time: r.time as string,
      _y: r.value === "" ? null : +(r.value as string),
      _xc: r.time as string,
    }));
    const noneLayers = buildStackedMarks(noneData, STACKED_NONE_SPEC, {
      xField: "_xc",
      colors: new Map(),
      seriesNames: STACKED_NONE_SPEC.series_order,
    });
    expect(noneLayers.legendExtras).toBeUndefined();
  });

  it("diverging stacked render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/stacked-diverging.csv");
    const a = renderChart(STACKED_DIVERGING_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    const b = renderChart(STACKED_DIVERGING_SPEC, rows, { width: 720, height: 400, document }).svg.outerHTML;
    expect(a).toBe(b);
  });
});

// --- Figure orchestrator: shared-mode small multiples (task B4) ---
//
// Drives the WHOLE figure path through `renderFigure`: the orchestrator partitions the
// facet-regions fixture by `facet`, lays out a 2x2 grid, computes ONE shared y-domain, and
// renders one SVG per pane through renderPane, then locks the panes to a golden.

const FIGURE_SPEC: ChartSpec = {
  chartType: "line",
  title: "Trend by region",
  subtitle: "Index",
  xAxisType: "temporal",
  data: "facet-regions.csv",
  columns: { facet: "facet" },
  small_multiples: {
    columns: 2,
    mode: "shared",
    pane_titles: { Northeast: "Northeast", Midwest: "Midwest", South: "South", West: "West" },
  },
};

describe("golden figure — shared-mode small multiples (renderFigure, rewritten)", () => {
  it("renders a 2x2 grid of per-pane SVGs that share ONE y-scale, y-labels left column only", async () => {
    const rows = parseCsv("./fixtures/facet-regions.csv");
    const fig = renderFigure(FIGURE_SPEC, rows, { width: 720, height: 460, document });

    // Shared mode is now a per-pane composition: NO combined SVG, one SVG per pane.
    expect(fig.mode).toBe("shared");
    expect(fig.panes.length).toBe(4);
    expect(fig.columns).toBe(2);
    expect(fig.rows).toBe(2);
    expect(fig.panes.map((p) => p.value)).toEqual(["Northeast", "Midwest", "South", "West"]);
    // Each pane is its own SVG.
    fig.panes.forEach((p) => {
      expect((p.svg as SVGSVGElement).tagName.toLowerCase()).toBe("svg");
    });

    // SHARED y-scale: every pane's y-tick VALUES are identical (the gridlines are present in
    // every pane). The left-column panes carry their label text; read the tick set from one.
    // Index by grid column: 2 columns → panes 0,2 are col 0 (left); panes 1,3 are col 1 (right).
    const left0 = yTickLabels(fig.panes[0]!.svg as SVGSVGElement);
    const left2 = yTickLabels(fig.panes[2]!.svg as SVGSVGElement);
    expect(left0.length).toBeGreaterThan(0);
    // Both left-column panes show the SAME tick labels (one shared domain).
    expect(left2).toEqual(left0);

    // y-tick LABEL text appears ONLY on the leftmost column (col 0 = panes 0 & 2). The right
    // column (col 1 = panes 1 & 3) has NO y-tick-label text marks (gridlines stay; just labels
    // are dropped), so panes stay aligned with the left margin intact.
    expect(yTickLabels(fig.panes[1]!.svg as SVGSVGElement)).toEqual([]);
    expect(yTickLabels(fig.panes[3]!.svg as SVGSVGElement)).toEqual([]);

    // Gridlines ARE still present in the right-column panes (plot area kept) — the ruleY
    // gridline group renders even when its label text is suppressed.
    fig.panes.forEach((p) => {
      const svg = p.svg as SVGSVGElement;
      // A line mark (the data) renders in every pane.
      expect(svg.querySelectorAll('g[aria-label="line"]').length).toBeGreaterThan(0);
    });

    // Unique clip-path scope per pane (classNameSuffix p0..p3).
    const paneClasses = fig.panes.map((p) => (p.svg as SVGSVGElement).getAttribute("class"));
    expect(paneClasses).toEqual(["tblchart-p0", "tblchart-p1", "tblchart-p2", "tblchart-p3"]);

    // Single, unstyled series → no figure legend (pane titles carry identity).
    expect(fig.legendItems).toBeNull();

    // Unequal OUTER column widths: the labeled left column is WIDER (carries the 44px label
    // gutter); the label-less columns are NARROWER (small 2px left margin, no gutter). Returned
    // per-column widths drive the live grid template + the export layout.
    expect(fig.columnWidths).toBeDefined();
    expect(fig.columnWidths!.length).toBe(2);
    expect(fig.columnWidths![0]).toBeGreaterThan(fig.columnWidths![1]!);

    // Per-pane SVG widths match the column widths (col 0 = panes 0,2; col 1 = panes 1,3).
    const svgW = (p: FigurePane): number => Number((p.svg as SVGSVGElement).getAttribute("width"));
    expect(svgW(fig.panes[0]!)).toBe(fig.columnWidths![0]);
    expect(svgW(fig.panes[2]!)).toBe(fig.columnWidths![0]);
    expect(svgW(fig.panes[1]!)).toBe(fig.columnWidths![1]);
    expect(svgW(fig.panes[3]!)).toBe(fig.columnWidths![1]);

    // Left margin: leftmost column keeps the full 44px label gutter; label-less columns use the
    // small 2px margin (NO blank gutter). Stamped on the SVG as data-margin-left.
    const marginLeft = (p: FigurePane): number =>
      Number((p.svg as SVGSVGElement).dataset.marginLeft);
    expect(marginLeft(fig.panes[0]!)).toBe(44);
    expect(marginLeft(fig.panes[2]!)).toBe(44);
    expect(marginLeft(fig.panes[1]!)).toBe(2);
    expect(marginLeft(fig.panes[3]!)).toBe(2);

    // IDENTICAL inner DATA width across the row: outerWidth − marginLeft − marginRight is equal
    // for the labeled and the label-less panes (so the series renders at the same apparent width).
    const dataW = (p: FigurePane): number => {
      const svg = p.svg as SVGSVGElement;
      return (
        Number(svg.getAttribute("width")) -
        Number(svg.dataset.marginLeft) -
        Number(svg.dataset.marginRight)
      );
    };
    expect(dataW(fig.panes[1]!)).toBe(dataW(fig.panes[0]!));
    expect(dataW(fig.panes[2]!)).toBe(dataW(fig.panes[0]!));
    expect(dataW(fig.panes[3]!)).toBe(dataW(fig.panes[0]!));

    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/figure-regions.golden.svg");
  });

  it("figure render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/facet-regions.csv");
    const a = serializePanes(renderFigure(FIGURE_SPEC, rows, { width: 720, height: 460, document }));
    const b = serializePanes(renderFigure(FIGURE_SPEC, rows, { width: 720, height: 460, document }));
    expect(a).toBe(b);
  });

  it("renders bar SHARED small multiples (shared y-scale, y-labels left column only)", async () => {
    // SHARED mode now supports every chart type: each pane is an independent single frame, so a
    // grouped bar's own `fx` faceting never collides with the CSS-composed grid.
    const rows = parseCsv("./fixtures/figure-bar-perpane.csv");
    const barShared: ChartSpec = {
      chartType: "bar",
      title: "Effect by year, by region",
      subtitle: "Percentage points",
      xAxisType: "categorical",
      data: "figure-bar-perpane.csv",
      columns: { facet: "facet" },
      small_multiples: {
        columns: 2,
        mode: "shared",
        pane_order: ["Northeast", "Midwest", "South", "West"],
        pane_titles: { Northeast: "Northeast", Midwest: "Midwest", South: "South", West: "West" },
      },
    };
    const fig = renderFigure(barShared, rows, { width: 720, height: 460, document });

    expect(fig.mode).toBe("shared");
    expect(fig.panes.length).toBe(4);
    // Each pane keeps its own bars (3 categories) — no faceting collision with the grid.
    fig.panes.forEach((p) => {
      expect((p.svg as SVGSVGElement).querySelectorAll('g[aria-label="bar"] rect').length).toBe(3);
    });
    // SHARED y-scale: the two left-column panes (0,2) carry the SAME y-tick values.
    const left0 = yTickLabels(fig.panes[0]!.svg as SVGSVGElement);
    expect(left0.length).toBeGreaterThan(0);
    expect(yTickLabels(fig.panes[2]!.svg as SVGSVGElement)).toEqual(left0);
    // y-tick LABELS only on the leftmost column; the right column (panes 1,3) drops them.
    expect(yTickLabels(fig.panes[1]!.svg as SVGSVGElement)).toEqual([]);
    expect(yTickLabels(fig.panes[3]!.svg as SVGSVGElement)).toEqual([]);
    // Equal inner DATA width across the row (same bar apparent width); col 0 outer width wider.
    const dataW = (p: FigurePane): number => {
      const svg = p.svg as SVGSVGElement;
      return (
        Number(svg.getAttribute("width")) -
        Number(svg.dataset.marginLeft) -
        Number(svg.dataset.marginRight)
      );
    };
    expect(dataW(fig.panes[1]!)).toBe(dataW(fig.panes[0]!));
    expect(fig.columnWidths![0]).toBeGreaterThan(fig.columnWidths![1]!);
    // Labeled left column keeps the 44px gutter; label-less columns use the small 2px margin.
    expect(Number((fig.panes[0]!.svg as SVGSVGElement).dataset.marginLeft)).toBe(44);
    expect(Number((fig.panes[1]!.svg as SVGSVGElement).dataset.marginLeft)).toBe(2);

    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/figure-bar-shared.golden.svg");
  });

  it("shared stacked y-domain is the per-pane UNION, not the cross-pane sum", () => {
    // A single combined probe over all rows would, for stacked, sum same-category stacks ACROSS
    // panes and inflate the scale. The shared domain must instead equal the UNION of the panes'
    // independent (per-pane) domains: same top/bottom as the widest single pane, never the sum.
    const rows = parseCsv("./fixtures/figure-stacked-perpane.csv");
    const base: ChartSpec = {
      chartType: "stacked",
      title: "Contributions to the net effect, by plan",
      subtitle: "Percentage points",
      xAxisType: "categorical",
      series_order: ["Lower rates", "Wider brackets", "Limit deductions", "Repeal credit"],
      data: "figure-stacked-perpane.csv",
      columns: { facet: "facet" },
      small_multiples: {
        columns: 2,
        pane_order: ["Plan A", "Plan B"],
        pane_titles: { "Plan A": "Plan A", "Plan B": "Plan B" },
      },
    };
    const opts = { width: 720, height: 360, document };
    const shared = renderFigure({ ...base, small_multiples: { ...base.small_multiples!, mode: "shared" } }, rows, opts);
    const perpane = renderFigure({ ...base, small_multiples: { ...base.small_multiples!, mode: "per-pane" } }, rows, opts);

    const top = (svg: SVGSVGElement): number => Math.max(...yTickLabels(svg).map((t) => parseFloat(t)));
    const bot = (svg: SVGSVGElement): number => Math.min(...yTickLabels(svg).map((t) => parseFloat(t)));
    // Per-pane domains (both panes labeled in per-pane mode).
    const ppTop = Math.max(top(perpane.panes[0]!.svg as SVGSVGElement), top(perpane.panes[1]!.svg as SVGSVGElement));
    const ppBot = Math.min(bot(perpane.panes[0]!.svg as SVGSVGElement), bot(perpane.panes[1]!.svg as SVGSVGElement));
    // Shared domain (read from the labeled left-column pane 0).
    const shTop = top(shared.panes[0]!.svg as SVGSVGElement);
    const shBot = bot(shared.panes[0]!.svg as SVGSVGElement);

    expect(shared.mode).toBe("shared");
    expect(shTop).toBe(ppTop); // union top == widest single pane, NOT the summed (~2x) total
    expect(shBot).toBe(ppBot);
    // Both panes share one scale: left column pane 2-of-row? here only 2 panes — pane 1 hides
    // labels but renders the same bars under the same (shared) gridlines.
    expect((shared.panes[1]!.svg as SVGSVGElement).querySelectorAll('g[aria-label="bar"] rect').length)
      .toBe((shared.panes[0]!.svg as SVGSVGElement).querySelectorAll('g[aria-label="bar"] rect').length);
  });

  it("mountChart dispatches: small_multiples -> figure grid, else -> single chart", () => {
    const fig = document.createElement("div");
    mountChart(fig, { spec: FIGURE_SPEC, rows: parseCsv("./fixtures/facet-regions.csv"), width: 720 });
    expect(fig.querySelectorAll(".figure-grid .figure-pane").length).toBe(4);

    // No small_multiples → the single-chart mount: one canvas SVG, no pane grid.
    const single = document.createElement("div");
    mountChart(single, { spec: GRADS_SPEC, rows: parseCsv("./fixtures/grads-recent.csv"), width: 720 });
    expect(single.querySelector(".figure-grid")).toBeNull();
    expect(single.querySelectorAll(".figure-canvas > svg").length).toBe(1);
  });
});

// --- Figure orchestrator: per-pane small multiples (task B5) ---
//
// Per-pane mode renders each pane as its OWN single-frame SVG with an independent y-scale,
// units, and x-domain (Plot faceting can't give independent y-scales). The fixture has four
// panes with deliberately different value ranges (≈1-4, ≈40-62, ≈800-1020, ≈12000-17000) so
// the per-pane y-tick labels visibly differ. Asserts pane count/order, independent y-domains,
// unique clip-path ids per pane, the thinner pane line stroke, and determinism.

const PERPANE_SPEC: ChartSpec = {
  chartType: "line",
  title: "Trend by magnitude",
  subtitle: "Index",
  xAxisType: "temporal",
  data: "facet-perpane.csv",
  columns: { facet: "facet" },
  small_multiples: {
    columns: 2,
    mode: "per-pane",
    pane_order: ["Small", "Medium", "Large", "Huge"],
    pane_titles: { Small: "Small", Medium: "Medium", Large: "Large", Huge: "Huge" },
  },
};

// Serialize every pane SVG into one deterministic string for the golden snapshot. A horizontal pane's
// title offset (FigurePane.titleDx) joins its comment; every other figure leaves it undefined, so its
// golden is unchanged.
function serializePanes(fig: FigureRenderResult): string {
  return fig.panes
    .map((p) => {
      const dx = p.titleDx != null ? ` titleDx=${p.titleDx}` : "";
      return `<!-- pane: ${p.value} (${p.title})${dx} -->\n${(p.svg as SVGSVGElement).outerHTML}`;
    })
    .join("\n\n");
}

// Y-tick label texts for one pane's SVG, in document order.
function yTickLabels(svg: SVGSVGElement): string[] {
  return Array.from(svg.querySelectorAll("g.tbl-y-tick-label text")).map((t) => t.textContent ?? "");
}

describe("golden figure — per-pane small multiples (renderFigure, task B5)", () => {
  it("renders each pane as its own SVG with an independent y-scale", async () => {
    const rows = parseCsv("./fixtures/facet-perpane.csv");
    const fig = renderFigure(PERPANE_SPEC, rows, { width: 720, height: 460, document });

    // Per-pane mode: no combined SVG; one SVG per pane.
    expect(fig.mode).toBe("per-pane");
    expect(fig.panes.length).toBe(4);
    // Pane order follows pane_order.
    expect(fig.panes.map((p) => p.value)).toEqual(["Small", "Medium", "Large", "Huge"]);
    expect(fig.panes.map((p) => p.title)).toEqual(["Small", "Medium", "Large", "Huge"]);
    // Each pane carries its own SVG + per-pane interaction metadata.
    fig.panes.forEach((p) => {
      expect((p.svg as SVGSVGElement).tagName.toLowerCase()).toBe("svg");
      expect(p.dataInScope?.length).toBe(4);
      expect(p.seriesOrder).toEqual(["Series"]);
    });

    // Independent y-domains: the four panes' y-tick label sets are all distinct (different
    // value ranges → different scales). Compare the joined tick-label strings pairwise.
    const tickSets = fig.panes.map((p) => yTickLabels(p.svg as SVGSVGElement).join("|"));
    expect(new Set(tickSets).size).toBe(4);

    // Unique clip-path scope per pane: Plot derives its generated class + any clip-path ids
    // from the SVG's root className, which renderFigure makes unique per pane via the
    // classNameSuffix (p0..p3). So each pane's Plot class is distinct across the composed DOM,
    // guaranteeing clip-path ids never collide when the panes share one document.
    const paneClasses = fig.panes.map((p) => (p.svg as SVGSVGElement).getAttribute("class"));
    expect(paneClasses).toEqual(["tblchart-p0", "tblchart-p1", "tblchart-p2", "tblchart-p3"]);
    expect(new Set(paneClasses).size).toBe(paneClasses.length);

    // Pane line stroke is the thinner small-multiples width (1.75px), not the default 2px.
    // Plot emits stroke-width on the line mark's wrapping <g> (inside g[aria-label="line"]),
    // so read it from the nearest ancestor that carries the attribute.
    const lineGroup = (fig.panes[0]!.svg as SVGSVGElement).querySelector('g[aria-label="line"]');
    const strokeEl = lineGroup?.querySelector("[stroke-width]") ?? lineGroup;
    expect(strokeEl?.getAttribute("stroke-width")).toBe(String(TBL.strokeWidth.pane));

    // Single, unstyled series → no figure legend.
    expect(fig.legendItems).toBeNull();

    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/figure-perpane.golden.svg");
  });

  it("per-pane figure render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/facet-perpane.csv");
    const a = serializePanes(renderFigure(PERPANE_SPEC, rows, { width: 720, height: 460, document }));
    const b = serializePanes(renderFigure(PERPANE_SPEC, rows, { width: 720, height: 460, document }));
    expect(a).toBe(b);
  });

  it("mountChart dispatches a per-pane spec to the figure grid", () => {
    const host = document.createElement("div");
    mountChart(host, { spec: PERPANE_SPEC, rows: parseCsv("./fixtures/facet-perpane.csv"), width: 720 });
    expect(host.querySelectorAll(".figure-grid .figure-pane").length).toBe(4);
  });
});

// --- Figure orchestrator: per-pane BAR + STACKED small multiples (task B8) ---
//
// Per-pane mode supports all bar types: each pane is an independent single frame (the grid is
// CSS-composed), so bars render with no faceting collision. Pane suppression (gated on
// ctx.pane) drops in-bar VALUE labels (bar) and in-segment labels + the net TEXT (stacked) —
// but KEEPS the diverging net DOT. Single-chart bar/stacked output stays byte-identical.

const BAR_FIGURE_SPEC: ChartSpec = {
  chartType: "bar",
  title: "Effect by year, by region",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  data: "figure-bar-perpane.csv",
  columns: { facet: "facet" },
  small_multiples: {
    columns: 2,
    mode: "per-pane",
    pane_order: ["Northeast", "Midwest", "South", "West"],
    pane_titles: { Northeast: "Northeast", Midwest: "Midwest", South: "South", West: "West" },
  },
};

const STACKED_FIGURE_SPEC: ChartSpec = {
  chartType: "stacked",
  title: "Contributions to the net effect, by plan",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  series_order: ["Lower rates", "Wider brackets", "Limit deductions", "Repeal credit"],
  data: "figure-stacked-perpane.csv",
  columns: { facet: "facet" },
  small_multiples: {
    columns: 2,
    mode: "per-pane",
    pane_order: ["Plan A", "Plan B"],
    pane_titles: { "Plan A": "Plan A", "Plan B": "Plan B" },
  },
};

describe("golden figure — per-pane bar small multiples (renderFigure, task B8)", () => {
  it("renders each pane as its own single-series bar SVG with value labels suppressed", async () => {
    const rows = parseCsv("./fixtures/figure-bar-perpane.csv");
    const fig = renderFigure(BAR_FIGURE_SPEC, rows, { width: 360, height: 240, document });

    // Per-pane mode: no combined SVG; one SVG per pane, in pane_order.
    expect(fig.mode).toBe("per-pane");
    expect(fig.panes.length).toBe(4);
    expect(fig.panes.map((p) => p.value)).toEqual(["Northeast", "Midwest", "South", "West"]);
    expect(fig.panes.map((p) => p.title)).toEqual(["Northeast", "Midwest", "South", "West"]);

    // Each pane is its own SVG with 3 bars (3 categories), no faceting collision.
    fig.panes.forEach((p) => {
      const svg = p.svg as SVGSVGElement;
      expect(svg.tagName.toLowerCase()).toBe("svg");
      expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(3);
      // Value labels SUPPRESSED in panes (§6): the only text groups are the chrome
      // (y-tick-label group + band x-axis group = 2). A value-label Plot.text would add a 3rd.
      expect(svg.querySelectorAll('g[aria-label="text"]:not(.tbl-hl-value)').length).toBe(2);
    });

    // Single series, single chart-type → no figure legend (single-series bars get none).
    expect(fig.legendItems).toBeNull();

    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/figure-bar-perpane.golden.svg");
  });

  it("per-pane bar figure render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/figure-bar-perpane.csv");
    const a = serializePanes(renderFigure(BAR_FIGURE_SPEC, rows, { width: 360, height: 240, document }));
    const b = serializePanes(renderFigure(BAR_FIGURE_SPEC, rows, { width: 360, height: 240, document }));
    expect(a).toBe(b);
  });
});

describe("golden figure — per-pane stacked small multiples (renderFigure, task B8)", () => {
  it("renders diverging stacked panes: net DOT kept, net TEXT + segment labels suppressed", async () => {
    const rows = parseCsv("./fixtures/figure-stacked-perpane.csv");
    const fig = renderFigure(STACKED_FIGURE_SPEC, rows, { width: 360, height: 240, document });

    expect(fig.mode).toBe("per-pane");
    expect(fig.panes.length).toBe(2);
    expect(fig.panes.map((p) => p.value)).toEqual(["Plan A", "Plan B"]);

    fig.panes.forEach((p) => {
      const svg = p.svg as SVGSVGElement;
      expect(svg.tagName.toLowerCase()).toBe("svg");
      // 2 categories x 4 series = 8 rects per pane.
      expect(svg.querySelectorAll('g[aria-label="bar"] rect').length).toBe(8);
      // Diverging net DOT is KEPT — one per category (2 categories).
      const dots = svg.querySelectorAll('g[aria-label="dot"] circle');
      expect(dots.length).toBe(2);
      dots.forEach((d) => expect(d.getAttribute("data-series")).toBe(TOTAL_SERIES_KEY));
      // Net TEXT label SUPPRESSED in panes — no tbl-net-label text group.
      expect(svg.querySelectorAll("g.tbl-net-label text").length).toBe(0);
      // Segment labels SUPPRESSED (diverging already suppresses them, and panes too): the only
      // text groups are the chrome (y-tick-label + band x-axis = 2).
      expect(svg.querySelectorAll('g[aria-label="text"]:not(.tbl-hl-value)').length).toBe(2);
    });

    // Diverging stack → figure legend carries the 4 series (rect swatches) + a Total dot row.
    expect(fig.legendItems?.some((l) => l.series === TOTAL_SERIES_KEY)).toBe(true);
    expect(fig.legendItems?.every((l) => l.markerShape === "rect" || l.series === TOTAL_SERIES_KEY)).toBe(true);
    // The figure-level netMode reflects the diverging panes.
    expect(fig.netMode).toBe("dot");

    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/figure-stacked-perpane.golden.svg");
  });

  it("per-pane stacked figure render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/figure-stacked-perpane.csv");
    const a = serializePanes(renderFigure(STACKED_FIGURE_SPEC, rows, { width: 360, height: 240, document }));
    const b = serializePanes(renderFigure(STACKED_FIGURE_SPEC, rows, { width: 360, height: 240, document }));
    expect(a).toBe(b);
  });
});

// Grouped HORIZONTAL stacked: each plan a section of one chart, its rows under its title, the
// diverging net dot on every row. Reuses the diverging fixture. The golden was recorded from the
// facet spelling, which Ruling 80 mapped exactly to this one.
const HSTACK_GROUPED_SPEC: ChartSpec = {
  chartType: "stacked",
  orientation: "horizontal",
  title: "Contributions to the net effect, by plan",
  subtitle: "Percentage points",
  xAxisType: "categorical",
  series_order: ["Lower rates", "Wider brackets", "Limit deductions", "Repeal credit"],
  data: "figure-stacked-perpane.csv",
  columns: { x: "time", section: "facet" },
  section_order: ["Plan A", "Plan B"],
  section_labels: { "Plan A": "Plan A", "Plan B": "Plan B" },
};

describe("golden — grouped horizontal stacked", () => {
  it("one chart: each plan's rows under its title; a net dot per row", async () => {
    const rows = parseCsv("./fixtures/figure-stacked-perpane.csv");
    const r = renderChart(HSTACK_GROUPED_SPEC, rows, { width: 720, document });
    const svg = r.svg as SVGSVGElement;
    const titles = Array.from(svg.querySelectorAll('g[font-weight="700"] text')).map((t) => t.textContent);
    expect(titles).toEqual(expect.arrayContaining(["Plan A", "Plan B"]));
    // Diverging: a net dot per row (2 categories × 2 plans), tagged Total.
    const dots = svg.querySelectorAll('g[aria-label="dot"] circle');
    expect(dots.length).toBe(4);
    dots.forEach((d) => expect(d.getAttribute("data-series")).toBe(TOTAL_SERIES_KEY));
    expect(r.netMode).toBe("dot");
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/hstacked-grouped.golden.svg");
  });

  it("render is deterministic (byte-identical)", () => {
    const rows = parseCsv("./fixtures/figure-stacked-perpane.csv");
    const a = renderChart(HSTACK_GROUPED_SPEC, rows, { width: 720, document }).svg.outerHTML;
    const b = renderChart(HSTACK_GROUPED_SPEC, rows, { width: 720, document }).svg.outerHTML;
    expect(a).toBe(b);
  });
});

describe("axes primitives — tick density (task B3)", () => {
  it("a narrower data width yields fewer (or equal) x ticks", () => {
    const xDomain: [Date, Date] = [new Date(2010, 0, 1), new Date(2026, 0, 1)];
    const wide = temporalXTicks(xDomain, 640);
    const narrow = temporalXTicks(xDomain, 160);
    expect(narrow.length).toBeLessThan(wide.length);
    // No width: the span alone decides, as at a width where every label fits.
    expect(temporalXTicks(xDomain).length).toBe(wide.length);
    // A width that is not a positive number is no width.
    expect(temporalXTicks(xDomain, 0).length).toBe(wide.length);
    expect(temporalXTicks(xDomain, -3).length).toBe(wide.length);
    expect(temporalXTicks(xDomain, NaN).length).toBe(wide.length);
    // Sentinel against an unused import.
    expect(typeof makeTickFormatter([0, 1], { prefix: "", suffix: "" })).toBe("function");
    expect(typeof d3.timeFormat).toBe("function");
  });
});

describe("figure — per-pane mode with variable pane widths (independent y-axes)", () => {
  // Two facets with deliberately different value ranges → different y-domains and different zero
  // points (one all-positive, one spanning negatives). Per-pane mode gives each its own y-axis.
  const ROWS: TidyRow[] = [
    { facet: "All positive", category: "A", value: "20" },
    { facet: "All positive", category: "B", value: "80" },
    { facet: "Signed", category: "A", value: "-40" },
    { facet: "Signed", category: "B", value: "35" },
  ];
  const SPEC: ChartSpec = {
    chartType: "bar",
    title: "Per-pane widths",
    xAxisType: "categorical",
    columns: { x: "category", value: "value", facet: "facet" },
    small_multiples: { mode: "per-pane", pane_order: ["All positive", "Signed"], pane_widths: [3, 1] },
    data: "x",
  };

  // Category labels ("A"/"B") and the title are non-numeric → filtered out, leaving the y ticks.
  const numericYTicks = (svg: SVGSVGElement): number[] =>
    Array.from(svg.querySelectorAll("text"))
      .map((t) => parseFloat(t.textContent ?? ""))
      .filter((v) => Number.isFinite(v));

  it("distributes column widths 3:1 while every pane keeps its own y-axis gutter", () => {
    const fig = renderFigure(SPEC, ROWS, { gridWidth: 900, gridGap: 16, document });
    expect(fig.mode).toBe("per-pane");
    expect(fig.columnWidths?.length).toBe(2);
    const R = TBL_MARGIN_RIGHT;
    const LM = TBL_MARGIN_LEFT;
    const d0 = fig.columnWidths![0]! - LM - R;
    const d1 = fig.columnWidths![1]! - LM - R;
    expect(d0).toBeCloseTo(3 * d1, 3);
    // Both panes carry the full label gutter (independent axes → col 1 is NOT the shared-mode
    // narrow label-less margin).
    expect(Number((fig.panes[0]!.svg as SVGSVGElement).dataset.marginLeft)).toBe(LM);
    expect(Number((fig.panes[1]!.svg as SVGSVGElement).dataset.marginLeft)).toBe(LM);
  });

  it("gives each pane an independent y-domain (different zero points)", () => {
    const fig = renderFigure(SPEC, ROWS, { gridWidth: 900, gridGap: 16, document });
    const pos = numericYTicks(fig.panes[0]!.svg as SVGSVGElement);
    const signed = numericYTicks(fig.panes[1]!.svg as SVGSVGElement);
    // All-positive pane: no negative ticks. Signed pane: has a negative tick (zero sits mid-axis).
    expect(Math.min(...pos)).toBeGreaterThanOrEqual(0);
    expect(Math.min(...signed)).toBeLessThan(0);
    // The domains genuinely differ (per-pane, not one shared scale).
    expect(Math.max(...pos)).toBeGreaterThan(Math.max(...signed));
  });

  it("coordinates x-label rotation across panes so their baselines align", () => {
    // One pane has short labels, the other has long labels that would rotate on their own. Both
    // panes must reserve the SAME bottom margin (worst-case mode) so the baselines line up.
    const rows: TidyRow[] = [
      { facet: "Short", category: "A", value: "10" },
      { facet: "Short", category: "B", value: "20" },
      { facet: "Long", category: "Administrative and support services", value: "12" },
      { facet: "Long", category: "Professional and technical services", value: "18" },
    ];
    const spec: ChartSpec = {
      chartType: "bar",
      title: "Coordinated rotation",
      xAxisType: "categorical",
      columns: { x: "category", value: "value", facet: "facet" },
      small_multiples: { mode: "per-pane", pane_order: ["Short", "Long"], pane_widths: [1, 1] },
      data: "x",
    };
    const fig = renderFigure(spec, rows, { gridWidth: 700, gridGap: 16, document });
    const mb0 = Number((fig.panes[0]!.svg as SVGSVGElement).dataset.marginBottom);
    const mb1 = Number((fig.panes[1]!.svg as SVGSVGElement).dataset.marginBottom);
    expect(mb0).toBe(mb1);
    // The long-label pane forces a taller margin than a short-only single-line axis would need.
    expect(mb0).toBeGreaterThan(28);
  });
});

// ---------------------------------------------------------------------------
// A stack carrying BOTH new channels at once: a hatched segment over a same-hue
// neighbour, and a 1px gap between every pair. The two interact — the gap shrinks the
// rects the pattern fills — so locking them together is what catches a regression in
// either that a single-feature test would miss. This is also the golden that pins the
// pattern's <defs> emission and its content-addressed id.
// ---------------------------------------------------------------------------
describe("golden: textured + gapped stack", () => {
  const SPEC: ChartSpec = {
    chartType: "stacked",
    title: "Where a dollar of new tax goes",
    xAxisType: "categorical",
    columns: { x: "time", value: "value", series: "series" },
    series_order: ["afterTaxIncome", "currentLawTax", "collectedNew", "lostToBehavior"],
    series_labels: {
      afterTaxIncome: "Income kept",
      currentLawTax: "Tax paid today",
      collectedNew: "New tax collected",
      lostToBehavior: "Lost to behavior",
    },
    // collectedNew / lostToBehavior are the same hue two tiers apart — the pair the texture and
    // the gap both exist to separate.
    series_colors: {
      afterTaxIncome: "grey",
      currentLawTax: "navy",
      collectedNew: "blue",
      lostToBehavior: "#58A3E7",
    },
    series_patterns: { lostToBehavior: "/" },
    barStack: { segmentGap: 1, netDisplay: "none" },
    data: "stack-textured-gapped.csv",
  };

  it("locks the combined output", async () => {
    const rows = parseCsv("./fixtures/stack-textured-gapped.csv");
    const { svg } = renderChart(SPEC, rows, { width: 720, height: 420, document });

    // The texture reached the marks, defined exactly once.
    expect(svg.querySelectorAll('pattern[id^="tblhatch-fwd-"]').length).toBe(1);
    const hatched = [...svg.querySelectorAll<SVGElement>('rect[data-series="lostToBehavior"]')];
    expect(hatched).toHaveLength(3);
    for (const r of hatched) expect(r.style.fill).toMatch(/^url\("?#tblhatch-fwd-/);

    // The gap opened between every pair, and only between pairs.
    const byBand = new Map<number, Array<{ y: number; h: number }>>();
    svg.querySelectorAll('g[aria-label="bar"] rect').forEach((r) => {
      const x = Math.round(+r.getAttribute("x")!);
      if (!byBand.has(x)) byBand.set(x, []);
      byBand.get(x)!.push({ y: +r.getAttribute("y")!, h: +r.getAttribute("height")! });
    });
    expect(byBand.size).toBe(3);
    for (const stack of byBand.values()) {
      stack.sort((a, b) => a.y - b.y);
      expect(stack).toHaveLength(4);
      for (let i = 0; i < stack.length - 1; i++) {
        expect(stack[i + 1]!.y - (stack[i]!.y + stack[i]!.h)).toBeCloseTo(1, 5);
      }
    }

    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/stack-textured-gapped.golden.svg");
  });
});

// --- Horizontal panes (1.22.0): one row of panes, labels in the leftmost, one row order ---
//
// The static render (renderFigure at the engine's own height). Row alignment, layout and height are
// asserted in test/horizontal-panes-render.test.ts; these lock the drawing.
describe("golden figure — horizontal panes", () => {
  const CATS = ["Alpha", "Beta", "Gamma", "Delta"];

  it("two-pane bar, facet = series (the State of Tariffs archive spec)", async () => {
    const spec = JSON.parse(readFixture("./fixtures/sot-consumer-prices-2026072409/spec.json")) as ChartSpec;
    const rows = parseCsv("./fixtures/sot-consumer-prices-2026072409/data.csv");
    const fig = renderFigure(spec, rows, { width: 720, document });
    expect(fig.panes.map((p) => p.value)).toEqual(["presub", "postsub"]);
    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/hpanes-bar-facet-series.golden.svg");
  });

  it("two-pane grouped bar, facet != series: pane 2's data reversed, one blank value", async () => {
    const spec: ChartSpec = {
      chartType: "bar",
      orientation: "horizontal",
      title: "Consumer prices by scenario",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
      small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
    };
    const pane = (substitution: string, base: number): TidyRow[] =>
      CATS.flatMap((category, ci) =>
        ["Low", "High"].map((scenario, si) => ({
          category,
          substitution,
          scenario,
          value: substitution === "postsub" && category === "Beta" && scenario === "High" ? "" : String(base + ci + si / 4),
        })),
      ) as unknown as TidyRow[];
    const rows = [...pane("presub", 1), ...pane("postsub", 1.5).reverse()];
    const fig = renderFigure(spec, rows, { width: 720, document });
    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/hpanes-grouped.golden.svg");
  });

  it("three-pane stacked, small_multiples omitted", async () => {
    const spec: ChartSpec = {
      chartType: "stacked",
      orientation: "horizontal",
      title: "Three plans",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "category", facet: "plan", series: "part", value: "value" },
    };
    const rows = ["a", "b", "c"].flatMap((plan, pi) =>
      (pi === 1 ? [...CATS].reverse() : CATS).flatMap((category) =>
        ["Labor", "Capital"].map((part, j) => ({ category, plan, part, value: String(1 + CATS.indexOf(category) + j + pi) })),
      ),
    ) as unknown as TidyRow[];
    const fig = renderFigure(spec, rows, { width: 720, document });
    expect(fig.columns).toBe(3);
    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/hpanes-stacked-3.golden.svg");
  });

  it("two-pane bar with sections, a label repeated across them, pane 2's rows reaching them in reverse", async () => {
    const spec: ChartSpec = {
      chartType: "bar",
      orientation: "horizontal",
      title: "Prices by sector",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "category", facet: "substitution", series: "substitution", section: "sector", value: "value" },
      series_colors: { presub: "blue", postsub: "amber" },
      section_labels: { Goods: "Goods (all)" },
      small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
    };
    const SECTIONS: Array<[string, string[]]> = [
      ["Goods", ["Food", "Apparel", "Total"]],
      ["Services", ["Shelter", "Medical", "Total"]],
    ];
    const pane = (substitution: string, base: number): TidyRow[] =>
      SECTIONS.flatMap(([sector, cats], si) =>
        cats.map((category, ci) => ({ category, substitution, sector, value: String(base + si * 3 + ci) })),
      ) as unknown as TidyRow[];
    const rows = [...pane("presub", 1), ...pane("postsub", 1.5).reverse()];
    const fig = renderFigure(spec, rows, { width: 720, document });
    expect(fig.panes.map((p) => p.value)).toEqual(["presub", "postsub"]);
    await expect(serializePanes(fig)).toMatchFileSnapshot("./fixtures/hpanes-sections.golden.svg");
  });

  it("the narrow live fallback, facet = series: grouped bars and pane-coloured total lines (State of Tariffs)", async () => {
    // The archive spec with the per-pane total lines State of Tariffs injects, drawn as the live card
    // draws it below the panes' width: the fallback spec, at the mount's own height, 400px wide.
    const sot = JSON.parse(readFixture("./fixtures/sot-consumer-prices-2026072409/spec.json")) as ChartSpec;
    const spec: ChartSpec = {
      ...sot,
      annotations: {
        xAxis: [
          { x: "0.79", label: "Total {value}%", facet: "presub", color: "grey" },
          { x: "0.67", label: "Total {value}%", facet: "postsub", color: "grey" },
        ],
      },
    };
    const rows = parseCsv("./fixtures/sot-consumer-prices-2026072409/data.csv");
    const fb = fallbackSpec(spec, rows, "grouped");
    const { svg } = renderChart(fb.spec, fb.rows, {
      width: 400,
      height: computeChartHeight(fb.spec, fb.rows),
      heightFromModel: true,
      paletteSeries: fb.paletteSeries,
      document,
    });
    // At this width each label wraps to two lines: both in full, inside the svg, and clear of each other.
    const boxes = ["Pre-substitution: Total 0.79%", "Post-substitution: Total 0.67%"].map((label) => {
      const els = [...svg.querySelectorAll("text")].filter((el) => [...el.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") === label);
      expect(els, label).toHaveLength(1);
      return textBox(els[0]!);
    });
    for (const b of boxes) {
      expect(b.x0).toBeGreaterThanOrEqual(0);
      expect(b.x1).toBeLessThanOrEqual(400);
      expect(b.y0).toBeGreaterThanOrEqual(0);
    }
    expect(boxesMeet(boxes[0]!, boxes[1]!)).toBe(false);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/hpanes-fallback-grouped.golden.svg");
  });

  it("the narrow live fallback, facet != series: a block per pane, block-scoped total lines (State of Tariffs scenarios)", async () => {
    // The alternative-scenarios shape: panes are the substitution, colour the scenario, with a
    // facet-scoped total line per pane and one unscoped line, drawn as the live card draws it below
    // the panes' width: the fallback spec, at the mount's own height, 400px wide. Pane 2's rows
    // reach the categories in reverse, which the blocks must not follow.
    const spec: ChartSpec = {
      chartType: "bar",
      orientation: "horizontal",
      title: "Consumer prices by scenario",
      xAxisType: "categorical",
      data: "data.csv",
      value_suffix: "%",
      columns: { x: "category", facet: "substitution", series: "scenario", value: "value" },
      small_multiples: { pane_titles: { presub: "Pre-substitution", postsub: "Post-substitution" } },
      annotations: {
        xAxis: [
          { x: "1.9", label: "Total {value}%", facet: "presub", color: "grey" },
          { x: "2.4", label: "Total {value}%", facet: "postsub", color: "grey" },
          { x: "3.5", label: "Target" },
        ],
      },
    };
    const CATS6 = ["Food", "Energy", "Housing", "Apparel", "Vehicles", "Medical"];
    const pane = (substitution: string, base: number): TidyRow[] =>
      CATS6.flatMap((category, ci) =>
        ["Low", "High"].map((scenario, si) => ({ category, substitution, scenario, value: String(base + ci * 0.5 + si / 4) })),
      ) as unknown as TidyRow[];
    const rows = [...pane("presub", 1), ...pane("postsub", 1.5).reverse()];
    const fb = fallbackSpec(spec, rows, "blocks");
    const { svg } = renderChart(fb.spec, fb.rows, {
      width: 400,
      height: computeChartHeight(fb.spec, fb.rows),
      heightFromModel: true,
      paletteSeries: fb.paletteSeries,
      document,
    });
    const text = [...svg.querySelectorAll("text")].map((el) => el.textContent);
    expect(text).toContain("Pre-substitution");
    expect(text).toContain("Post-substitution");
    expect(text).toContain("Total 1.9%");
    expect(svg.querySelectorAll('g[class^="tbl-annotation-vline"] line')).toHaveLength(3);
    await expect(svg.outerHTML).toMatchFileSnapshot("./fixtures/hpanes-fallback-blocks.golden.svg");
  });
});
