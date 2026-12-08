// @vitest-environment jsdom
//
// The conformance test for #30's own headline invariant: "whatever a hook changes appears
// identically in the PNG export." Tasks 2-6 built each static hook (tickLabel, valueLabel,
// legendKey, afterRender) and each already has its own export-parity test — this file does not
// repeat those. What it adds is the ONE thing none of them can prove alone: that all four still
// thread correctly at the SAME TIME, against the SAME spec, in a SINGLE render. #30 called the
// invariant "quietly false for three features so far" — every prior break was a hook (or a
// hook-shaped feature) that worked alone in a unit test and then lost its thread the moment
// another feature's wiring sat next to it. If this test ever fails, that is this exact defect
// recurring: fix the threading in render-live.ts / export-png.ts, not this test.
//
// The comparison basis is `renderChart` vs `buildExportSvg`, matching every other hook test in
// this repo — NOT `mountChart`, whose live DOM adds interactive hover chrome (a crosshair hit
// rect, coord-group elements) that a static export never has. Comparing a MOUNTED tree's mark
// count to the export's would fail for a reason that has nothing to do with hooks. `legendKey` is
// the one hook here that a bare `renderChart` never calls at all (the live legend is built by
// render-live.ts's mountChart, not by renderChart) — it gets its own mountChart-based check below,
// with its own small hooks object, so its `afterRender`/`tooltip` call counts don't leak into the
// main comparison's counters.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import { buildExportSvg } from "../src/embed/export-png";
import { treemapHeight } from "../src/engine/marks/treemap";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import type { RenderHooks } from "../src/spec/hooks";

const SVG_NS = "http://www.w3.org/2000/svg";

// A stacked, 2-series, categorical chart with value labels on: one spec that simultaneously
// exercises a value-axis tick (tickLabel), an in-bar segment label + net callout (valueLabel), a
// multi-series legend (legendKey), and the assembled SVG itself (afterRender) — all four static
// hooks, in one render, as the brief requires ("all four together — the point is the guarantee as
// a whole, not each hook again").
const ROWS: TidyRow[] = [
  { cat: "A", series: "x", value: "3" },
  { cat: "A", series: "y", value: "2" },
  { cat: "B", series: "x", value: "6" },
  { cat: "B", series: "y", value: "1" },
] as unknown as TidyRow[];

const SPEC = {
  chartType: "stacked",
  title: "t",
  xAxisType: "categorical",
  data: "data.csv",
  columns: { x: "cat", value: "value", series: "series" },
  valueLabels: { show: true },
} as unknown as ChartSpec;

const OPTS = { width: 720, height: 400, document };

// `svg.tblchart` (assemble-plot.ts's PLOT_CLASS) selects the plot itself.
const chartSvg = (root: ParentNode): SVGSVGElement => root.querySelector<SVGSVGElement>("svg.tblchart")!;

// Shape marks only (not text) — a hook rewrites TEXT content, never geometry, so this count must
// be identical on both paths regardless of which hooks are active. A mismatch means a mark layer
// silently failed to draw on one of the two paths, not a hook doing its job.
const MARK_SELECTOR = "rect, path, circle, line, polygon";
const markCount = (svg: SVGSVGElement) => svg.querySelectorAll(MARK_SELECTOR).length;
const textContents = (svg: SVGSVGElement) =>
  Array.from(svg.querySelectorAll("text")).map((t) => t.textContent ?? "").sort();

describe("hooks export parity — all four static hooks together (#30)", () => {
  const afterRenderPhases: string[] = [];
  let tooltipCalls = 0;

  const hooks: RenderHooks = {
    tickLabel: (v) => `T:${v}`,
    valueLabel: (ctx) => `V:${ctx.rendered}`,
    afterRender: (svg, ctx) => {
      afterRenderPhases.push(ctx.phase);
      svg.setAttribute("data-hooked", "1");
    },
    // SCREEN-ONLY, deliberately included alongside the static hooks (see spec/hooks.ts's module
    // note and CONFIG-SPEC.md's Customisation section): a static PNG has no hover state, so there
    // is nothing for `tooltip` to be identical to. Do NOT thread this into buildExportSvg to make
    // the assertion below pass differently — that would undo a deliberate design decision, not
    // fix a gap.
    tooltip: () => {
      tooltipCalls++;
      return '<div class="hooked-tooltip">should never appear in a static export</div>';
    },
    // Screen-only for the same reason.
    tooltipHeader: () => {
      tooltipCalls++;
      return "hooked-header";
    },
  };

  const liveSvg = renderChart(SPEC, ROWS, { ...OPTS, hooks }).svg;
  const exportRoot = buildExportSvg(SPEC, ROWS, { hooks });
  const exportChartSvg = chartSvg(exportRoot);

  it("has sane preconditions (both svgs found, at least one mark each)", () => {
    expect(liveSvg).not.toBeUndefined();
    expect(exportChartSvg).not.toBeUndefined();
    expect(markCount(liveSvg)).toBeGreaterThan(0);
  });

  it("draws the same number of marks in the chart body, live and exported", () => {
    expect(markCount(exportChartSvg)).toBe(markCount(liveSvg));
  });

  it("renders the same tick-label and value-label text, live and exported", () => {
    expect(textContents(exportChartSvg)).toEqual(textContents(liveSvg));
    // Sanity: both hooks actually fired, or the equality above would be vacuously true.
    expect(textContents(liveSvg).some((t) => t.startsWith("T:"))).toBe(true);
    expect(textContents(liveSvg).some((t) => t.startsWith("V:"))).toBe(true);
  });

  it("fires afterRender exactly once per path, with the matching phase, mutating both svgs", () => {
    expect(afterRenderPhases).toEqual(["live", "export"]);
    expect(liveSvg.getAttribute("data-hooked")).toBe("1");
    expect(exportChartSvg.getAttribute("data-hooked")).toBe("1");
  });

  // The one deliberate exception to the guarantee this file otherwise proves. Not a gap — see the
  // module comment above and the `tooltip` hook's own comment.
  it("never calls the tooltip or tooltipHeader hook while building the export — screen-only, by design", () => {
    expect(tooltipCalls).toBe(0);
    expect(exportRoot.outerHTML).not.toContain("hooked-tooltip");
    expect(exportRoot.outerHTML).not.toContain("hooked-header");
  });
});

// legendKey gets its own render pair (a mountChart live legend + a fresh buildExportSvg call),
// with its own hooks object, so it does not share `afterRenderPhases`/`tooltipCalls` with the
// suite above.
describe("hooks export parity — legendKey (own render, own hooks)", () => {
  const legendMediums: string[] = [];
  const legendHooks: RenderHooks = {
    legendKey: (ctx) => {
      legendMediums.push(ctx.medium);
      // Medium-aware, as CONFIG-SPEC.md / spec/hooks.ts require: an HTML fragment on the live
      // ("html") legend, an SVG fragment on the export ("svg") legend — a hook that returned HTML
      // unconditionally would look right on screen and silently vanish from the download.
      return ctx.medium === "svg"
        ? `<g class="hooked-legend-key">${ctx.rendered}</g>`
        : `<span class="hooked-legend-key">${ctx.rendered}</span>`;
    },
  };

  const container = document.createElement("div");
  document.body.appendChild(container);
  mountChart(container, { spec: SPEC, rows: ROWS, width: 720, height: 400, hooks: legendHooks });
  const exportRoot = buildExportSvg(SPEC, ROWS, { hooks: legendHooks });

  it("threads legendKey to the export in the SVG vocabulary, matching the live HTML-vocabulary call", () => {
    // Live: an HTML legend button consumes the hook's HTML fragment.
    expect(container.querySelector(".hooked-legend-key")).not.toBeNull();
    // Export: an SVG <g> consumes the hook's SVG fragment, properly namespaced — the failure mode
    // this guards against is a medium-blind hook whose HTML lands in the export as an
    // XHTML-namespaced node that a canvas rasterizer never paints (spec/hooks.ts, CONFIG-SPEC.md).
    const exportedKey = exportRoot.querySelector("g.hooked-legend-key");
    expect(exportedKey).not.toBeNull();
    expect(exportedKey!.namespaceURI).toBe(SVG_NS);
    expect(legendMediums).toContain("html");
    expect(legendMediums).toContain("svg");
  });
});

// Findings 1/2/3 (second review wave): the hook contract promises PARITY across live DOM /
// markup string / PNG export, and nothing tested the three against each other — a `legendKey`
// hook could pass its own unit test in isolation and still lay out wrong the moment the row it
// touches is a banded (multi-tint) chip, live or exported. These two cases are the concrete
// divergences; each asserts something that actually fails without the corresponding fix (a
// clipped/overlapping layout), not merely that the hook fired.
describe("hooks export parity — legendKey swatch width / layout regressions (2a/2b, second review wave)", () => {
  // Five series, so a `shading` region naming no series gets one tint PER in-scope series
  // (annotation-legend.ts's shadeSwatchColors → 5 bands): theme.ts's swatchWidthFor(bands) is
  // `max(SWATCH_WIDTH=14, bands * SWATCH_MIN_BAND=3)`, which stays AT 14 (== ICON_BOX, no
  // override needed) for 2-4 bands and only exceeds it from 5 bands on — so 5 series is the
  // smallest fixture that actually exercises the "wider than ICON_BOX" case both fixes are about.
  const SERIES = ["S1", "S2", "S3", "S4", "S5"];
  const ROWS: TidyRow[] = ["A", "B"].flatMap((cat, ci) =>
    SERIES.map((s, si) => ({ cat, series: s, value: String(1 + ci + si) })),
  ) as unknown as TidyRow[];

  // A `shading` region naming no series gets one tint PER in-scope series (annotation-legend.ts's
  // shadeSwatchColors), so its legend row is a BANDED chip wider than ICON_BOX (icon.ts's
  // iconWidth) — the one shape a bare `<span class="tbl-legend-swatch">` (no width override)
  // silently clips against the CSS rule that pins that class to ICON_BOX.
  const SPEC_WITH_SHADING: ChartSpec = {
    chartType: "line",
    title: "t",
    xAxisType: "categorical",
    data: "data.csv",
    columns: { x: "cat", value: "value", series: "series" },
    series_order: SERIES,
    shading: [{ label: "Fill", legend: true }],
  } as unknown as ChartSpec;

  it("2a: a pass-through legendKey hook's banded chip gets the SAME swatch width the default branch sets — a no-op stays a no-op", () => {
    const findFillSwatch = (root: ParentNode): HTMLElement =>
      Array.from(root.querySelectorAll<HTMLElement>(".tbl-legend-swatch")).find((s) =>
        s.parentElement?.textContent?.includes("Fill"),
      )!;

    const plain = document.createElement("div");
    document.body.appendChild(plain);
    mountChart(plain, { spec: SPEC_WITH_SHADING, rows: ROWS, width: 720, height: 400 });
    const defaultSwatch = findFillSwatch(plain);
    // Precondition: this is genuinely the wide-banded case, not a vacuous same-width comparison —
    // the default branch itself only sets an inline width when the icon is wider than the box.
    expect(defaultSwatch.style.width).not.toBe("");

    const hooked = document.createElement("div");
    document.body.appendChild(hooked);
    mountChart(hooked, {
      spec: SPEC_WITH_SHADING,
      rows: ROWS,
      width: 720,
      height: 400,
      hooks: { legendKey: (ctx) => ctx.rendered }, // pure pass-through — must be a true no-op
    });
    const hookedSwatch = findFillSwatch(hooked);
    expect(hookedSwatch.style.width).toBe(defaultSwatch.style.width);
  });

  it("2b: an export legend item's cursor advances by what the hook ACTUALLY drew, not the pre-hook label width", () => {
    const TWO_SERIES_ROWS: TidyRow[] = [
      { cat: "A", series: "Alpha", value: "3" },
      { cat: "A", series: "Beta", value: "2" },
      { cat: "B", series: "Alpha", value: "6" },
      { cat: "B", series: "Beta", value: "1" },
    ] as unknown as TidyRow[];
    const SPEC_TWO_SERIES: ChartSpec = {
      chartType: "line",
      title: "t",
      xAxisType: "categorical",
      data: "data.csv",
      columns: { x: "cat", value: "value", series: "series" },
      series_order: ["Alpha", "Beta"],
    } as unknown as ChartSpec;

    // Only "Alpha" is hooked; "Beta" (the very next legend item) always takes the untouched
    // default branch, so its position is a clean probe of where the PREVIOUS item's cursor left
    // off.
    const shortHook: RenderHooks = { legendKey: (ctx) => (ctx.series === "Alpha" ? ctx.rendered : null) };
    const suffixHook: RenderHooks = {
      legendKey: (ctx) =>
        ctx.series === "Alpha"
          ? `${ctx.rendered}<text>EXTRA WIDE SUFFIX TEXT EXTRA WIDE SUFFIX TEXT</text>`
          : null,
    };

    const betaLabelX = (root: SVGSVGElement): number =>
      parseFloat(
        Array.from(root.querySelectorAll("text")).find((t) => t.textContent === "Beta")!.getAttribute("x")!,
      );

    const xShort = betaLabelX(buildExportSvg(SPEC_TWO_SERIES, TWO_SERIES_ROWS, { hooks: shortHook }));
    const xSuffixed = betaLabelX(buildExportSvg(SPEC_TWO_SERIES, TWO_SERIES_ROWS, { hooks: suffixHook }));

    // "Beta" must be pushed further right when "Alpha"'s hooked markup is longer — proving the
    // cursor advance used the hook's ACTUAL rendered content, not "Alpha"'s original (short)
    // label width. Under the old code this held regardless of what the hook returned, which is
    // exactly how a hooked item could overlap (or run off the right edge into) the one after it.
    expect(xSuffixed).toBeGreaterThan(xShort);
  });
});

// The LIMIT of the parity guarantee, for `afterRender` specifically. CONFIG-SPEC.md claimed its
// output was "guaranteed identical between the screen and the downloaded PNG"; it is not, and this
// pins the reason so the prose cannot drift back. The export re-renders at the fixed export frame
// (INNER_W = 920 by a computed content height), not at the live card width by its own height, so a
// hook that positions anything off the SVG's own dimensions produces DIFFERENT output on the two
// paths no matter how the hook is written. (A consumer can also branch on `ctx.phase` deliberately —
// a second, weaker reason.) What IS guaranteed is that the hook runs on both paths, with the phase
// naming which, and that both SVGs carry its mutation — gated by the suite above.
describe("afterRender parity has a limit: the two SVGs usually differ in size", () => {
  const frames: Array<{ phase: string; w: number; h: number }> = [];
  const hooks: RenderHooks = {
    afterRender: (svg, ctx) => {
      const w = Number(svg.getAttribute("width") ?? 0);
      frames.push({ phase: ctx.phase, w, h: Number(svg.getAttribute("height") ?? 0) });
      // A coordinate-dependent mutation — the kind the strong claim would have to cover: a marker
      // pinned to the frame's right edge.
      const r = svg.ownerDocument.createElementNS(SVG_NS, "rect");
      r.setAttribute("class", "hooked-edge");
      r.setAttribute("x", String(w - 10));
      r.setAttribute("y", "0");
      r.setAttribute("width", "10");
      r.setAttribute("height", "10");
      svg.appendChild(r);
    },
  };
  const liveSvg = renderChart(SPEC, ROWS, { ...OPTS, hooks }).svg;
  const exportChartSvg2 = chartSvg(buildExportSvg(SPEC, ROWS, { hooks }));
  const edgeX = (svg: SVGSVGElement): string | null =>
    svg.querySelector(".hooked-edge")!.getAttribute("x");

  it("hands the hook a differently sized SVG on each path", () => {
    expect(frames.map((f) => f.phase)).toEqual(["live", "export"]);
    // The export frame is the fixed INNER_W; the live one is the width it was asked for.
    expect(frames[0]!.w).toBe(720);
    expect(frames[1]!.w).toBe(920);
  });

  it("so a coordinate-dependent mutation lands at a different coordinate", () => {
    // Same hook, same hooks object, different result: 720-10 live vs 920-10 exported. No way to
    // write the hook makes these agree, which is why the guarantee is about the hook RUNNING on
    // both paths, not about its output being identical.
    expect(edgeX(liveSvg)).toBe("710");
    expect(edgeX(exportChartSvg2)).toBe("910");
  });

  it("but the mutation IS present on both — that much is guaranteed", () => {
    expect(liveSvg.querySelectorAll(".hooked-edge").length).toBe(1);
    expect(exportChartSvg2.querySelectorAll(".hooked-edge").length).toBe(1);
  });
});

// The other side of that limit: the export frame is chosen without reference to the card, so the
// sizes only USUALLY differ. A timeline's chart height is its content's on both paths, so a
// horizontal one whose live chart is the export's 920px is handed an identically sized SVG.
describe("afterRender on a horizontal timeline or a treemap at 920px gets the same-sized SVG on both paths", () => {
  const sizes = (spec: ChartSpec, rows: TidyRow[], width: number) => {
    const seen: Array<{ phase: string; w: string | null; h: string | null }> = [];
    const hooks: RenderHooks = {
      afterRender: (svg, ctx) => { seen.push({ phase: ctx.phase, w: svg.getAttribute("width"), h: svg.getAttribute("height") }); },
    };
    renderChart(spec, rows, { width, hooks });
    buildExportSvg(spec, rows, { hooks });
    return seen;
  };
  const TL = { chartType: "timeline", title: "t", xAxisType: "temporal", data: "d.csv", columns: { x: "date", label: "title" } } as ChartSpec;

  it("horizontal, no right legend, at 920", () => {
    const rows = [{ date: "2026", title: "Policy begins" }, { date: "2030", title: "Credits" }, { date: "2095", title: "Cohort turns 65" }] as TidyRow[];
    const seen = sizes(TL, rows, 920);
    expect(seen.map((s) => s.phase)).toEqual(["live", "export"]);
    expect(seen[0]!.w).toBe("920");
    expect(seen[1]).toEqual({ ...seen[0], phase: "export" });
  });

  // A treemap's export height is its content's too (the treemap area), never the fixed frame's.
  it("treemap, at 920", () => {
    const TMAP = { chartType: "treemap", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" } } as ChartSpec;
    const rows = [{ c: "Big", v: "1000000" }, { c: "Tiny", v: "1" }, { c: "Alpha", v: "400000" }] as TidyRow[];
    const seen = sizes(TMAP, rows, 920);
    expect(seen.map((s) => s.phase)).toEqual(["live", "export"]);
    expect(seen[0]!.w).toBe("920");
    expect(seen[0]!.h).toBe(String(treemapHeight(920)));
    expect(seen[1]).toEqual({ ...seen[0], phase: "export" });
  });
});
