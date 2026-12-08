// @vitest-environment jsdom
//
// Nothing is drawn or hovered past a pinned `xAxisPolicy.min` / `max` (test/x-axis-bounds.test.ts
// covers the bounds themselves and the reference markers). One bug class, four sites: the line
// crosshair's snap targets (primary and coordinated), `annotations.bands`, `annotations.points`
// callouts, and a numeric area's projected veil. Each has a control proving the unpinned chart is
// unchanged. Drawn elements are checked live and on the PNG export; hover is live-only.
import { describe, it, expect, afterEach } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { buildAnnotationLegendItems } from "../src/engine/annotation-legend";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { mountHover, hoverPlotAt, cardText } from "./helpers/hover-harness";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const OPTS = { width: 720, height: 400, document } as const;

const SCATTER = {
  chartType: "scatter",
  title: "T",
  xAxisType: "numeric",
  columns: { x: "x", value: "y" },
  data: "d.csv",
} as unknown as ChartSpec;
const LINE = { ...SCATTER, chartType: "line" } as unknown as ChartSpec;

const rowsAt = (xs: number[], facet?: string): TidyRow[] =>
  xs.map((x, i) => ({ x: String(x), y: String(i + 1), ...(facet ? { f: facet } : {}) })) as unknown as TidyRow[];
/** x data 3..72. */
const DATA = rowsAt([3, 20, 45, 72]);

const withX = (spec: ChartSpec, xAxisPolicy: Record<string, unknown> | undefined): ChartSpec =>
  ({ ...spec, xAxisPolicy }) as unknown as ChartSpec;

type Scaled = SVGSVGElement & { scale: (n: string) => { domain: number[]; apply: (v: number) => number } };
/** The frame's left and right edges in svg px, from Plot's own x scale. */
const frameX = (svg: SVGSVGElement): { left: number; right: number } => {
  const s = (svg as Scaled).scale("x");
  const [d0, d1] = s.domain as [number, number];
  return { left: s.apply(d0), right: s.apply(d1) };
};
const pxOf = (svg: SVGSVGElement, x: number): number => (svg as Scaled).scale("x").apply(x);
const rightEdge = (r: Element): number => +r.getAttribute("x")! + +r.getAttribute("width")!;

describe("CONFIG-SPEC Axes: the line crosshair never snaps to an x past a pinned bound (live)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("max 60 over x 3, 20, 45, 72: hovering near the right edge snaps to 45, not the clipped 72", () => {
    const m = mountHover(withX(LINE, { max: 60 }), DATA);
    const svg = m.svgs[0]!;
    hoverPlotAt(svg, 0.98);
    const guide = svg.querySelector<SVGLineElement>(".tbl-crosshair")!;
    expect(+guide.getAttribute("x1")!).toBeLessThanOrEqual(frameX(svg).right + 0.5);
    expect(cardText()).toContain("45");
    expect(cardText()).not.toContain("72");
    m.teardown();
  });

  it("a lone min 10: hovering near the left edge snaps to 20, not the clipped 3", () => {
    const m = mountHover(withX(LINE, { min: 10 }), DATA);
    const svg = m.svgs[0]!;
    hoverPlotAt(svg, 0.01);
    const guide = svg.querySelector<SVGLineElement>(".tbl-crosshair")!;
    expect(+guide.getAttribute("x1")!).toBeGreaterThanOrEqual(frameX(svg).left - 0.5);
    expect(cardText()).toContain("20");
    m.teardown();
  });

  it("without a bound the same hover snaps to 72, as before (control)", () => {
    const m = mountHover(LINE, DATA);
    hoverPlotAt(m.svgs[0]!, 0.98);
    expect(cardText()).toContain("72");
    m.teardown();
  });

  it("coordinated small multiples: a sibling pane neither snaps nor draws past the bound", () => {
    const spec = {
      ...LINE,
      xAxisPolicy: { max: 60 },
      columns: { x: "x", value: "y", facet: "f" },
      small_multiples: { mode: "shared", columns: 2 },
    } as unknown as ChartSpec;
    const rows = [...rowsAt([3, 20, 45, 59, 72], "P"), ...rowsAt([3, 72], "Q")];
    const m = mountHover(spec, rows, true);
    expect(m.svgs).toHaveLength(2);
    const [p, q] = m.svgs as [SVGSVGElement, SVGSVGElement];
    // Hover P exactly at its own x = 59, inside the bound. Q's x values are 3 and the clipped 72.
    p.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
      new PointerEvent("pointermove", { clientX: pxOf(p, 59), clientY: 150, bubbles: true }),
    );
    const qGuide = q.querySelector<SVGLineElement>(".tbl-coord-guide");
    expect(qGuide).not.toBeNull();
    expect(+qGuide!.getAttribute("x1")!).toBeLessThanOrEqual(frameX(q).right + 0.5);
    expect(q.querySelectorAll(".tbl-coord-dot")).toHaveLength(0);
    m.teardown();
  });
});

describe("CONFIG-SPEC Axes: an annotations.bands band is cut at a pinned x bound", () => {
  const banded = (start: string, end: string, extra: Record<string, unknown> = {}): ChartSpec =>
    ({
      ...withX(SCATTER, { max: 60 }),
      annotations: { bands: [{ start, end, label: "Band", ...extra }] },
    }) as unknown as ChartSpec;
  const bandRects = (svg: Element): Element[] => Array.from(svg.querySelectorAll('g[aria-label="rect"] rect'));

  it("a band from 50 to 80 under max 60 stops at the frame, live and export", () => {
    const spec = banded("50", "80");
    const { svg } = renderChart(spec, DATA, OPTS);
    const live = bandRects(svg);
    expect(live).toHaveLength(1);
    expect(rightEdge(live[0]!)).toBeCloseTo(frameX(svg).right, 3);
    const ex = buildExportSvg(spec, DATA);
    const png = bandRects(ex);
    expect(png).toHaveLength(1);
    expect(rightEdge(png[0]!)).toBeCloseTo(frameX(ex.querySelector("svg")!).right, 3);
  });

  it("a band wholly past the bound is not drawn, labelled or keyed", () => {
    const spec = banded("65", "80");
    const { svg } = renderChart(spec, DATA, OPTS);
    expect(bandRects(svg)).toHaveLength(0);
    expect(svg.textContent).not.toContain("Band");
    expect(bandRects(buildExportSvg(spec, DATA))).toHaveLength(0);
    expect(buildAnnotationLegendItems(banded("65", "80", { legend: true }), [""], new Map())).toHaveLength(0);
    expect(buildAnnotationLegendItems(banded("50", "80", { legend: true }), [""], new Map())).toHaveLength(1);
  });

  it("without a bound the band reaches 80 as before (control)", () => {
    const { svg } = renderChart(withX(banded("50", "80"), undefined), DATA, OPTS);
    expect(rightEdge(bandRects(svg)[0]!)).toBeCloseTo(pxOf(svg, 80), 3);
  });
});

describe("CONFIG-SPEC Axes: an annotations.points callout past a pinned x bound is not drawn", () => {
  const LABELLED = {
    ...withX(SCATTER, { max: 60 }),
    columns: { x: "x", value: "y", point_label: "name" },
  } as unknown as ChartSpec;
  const named = DATA.map((r, i) => ({ ...r, name: `p${i}` })) as unknown as TidyRow[];
  const called = (callout: Record<string, unknown>): ChartSpec =>
    ({ ...LABELLED, annotations: { points: [{ label: "Callout", connector: true, dy: 20, ...callout }] } }) as unknown as ChartSpec;

  it("a point: callout on the row at x = 72 under max 60: no label, live and export", () => {
    const spec = called({ point: "p3" });
    expect(renderChart(spec, named, OPTS).svg.textContent).not.toContain("Callout");
    expect(buildExportSvg(spec, named).textContent).not.toContain("Callout");
  });

  it("an x/y callout at x = 72 is not drawn either", () => {
    expect(renderChart(called({ x: "72", y: 4 }), named, OPTS).svg.textContent).not.toContain("Callout");
  });

  it("a callout inside the bound is drawn (control)", () => {
    for (const spec of [called({ point: "p2" }), called({ x: "45", y: 3 })]) {
      expect(renderChart(spec, named, OPTS).svg.textContent).toContain("Callout");
      expect(buildExportSvg(spec, named).textContent).toContain("Callout");
    }
  });

  it("without a bound the x = 72 callout is drawn as before (control)", () => {
    const spec = withX(called({ point: "p3" }), undefined);
    expect(renderChart(spec, named, OPTS).svg.textContent).toContain("Callout");
  });
});

describe("CONFIG-SPEC Axes: a numeric area's projected veil stops at a pinned x bound", () => {
  const AREA = {
    chartType: "area",
    title: "T",
    xAxisType: "numeric",
    columns: { x: "x", value: "y", series: "s" },
    projected_field: "p",
    data: "d.csv",
  } as unknown as ChartSpec;
  const rows = [10, 20, 30, 40, 50, 60, 70, 80].map((x) => ({
    x: String(x),
    s: "A",
    y: "5",
    p: x >= 50 ? "1" : "0",
  })) as unknown as TidyRow[];
  const veilRects = (svg: Element): Element[] =>
    Array.from(svg.querySelectorAll('g[aria-label="rect"][fill="#FFFFFF"] rect'));

  it("the veil from 40 to 80 under max 60 ends at the frame, live and export", () => {
    const spec = withX(AREA, { max: 60 });
    const { svg } = renderChart(spec, rows, OPTS);
    const v = veilRects(svg);
    expect(v).toHaveLength(1);
    expect(rightEdge(v[0]!)).toBeCloseTo(frameX(svg).right, 3);
    const ex = buildExportSvg(spec, rows);
    const pv = veilRects(ex);
    expect(pv).toHaveLength(1);
    expect(rightEdge(pv[0]!)).toBeCloseTo(frameX(ex.querySelector("svg")!).right, 3);
  });

  it("a veil run wholly past the bound is not drawn", () => {
    const { svg } = renderChart(withX(AREA, { max: 35 }), rows, OPTS);
    expect(veilRects(svg)).toHaveLength(0);
  });

  it("without a bound the veil reaches 80 (control)", () => {
    const { svg } = renderChart(AREA, rows, OPTS);
    expect(rightEdge(veilRects(svg)[0]!)).toBeCloseTo(pxOf(svg, 80), 3);
  });
});

describe("CONFIG-SPEC Axes: the same holds left of a pinned min", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const leftOf = (annotations: Record<string, unknown>): ChartSpec =>
    ({ ...withX(SCATTER, { min: 10 }), annotations }) as unknown as ChartSpec;

  it("a band from 0 to 30 under min 10 starts at the frame; one from 0 to 5 is not drawn", () => {
    const rects = (s: ChartSpec) => {
      const { svg } = renderChart(s, DATA, OPTS);
      return { svg, rects: Array.from(svg.querySelectorAll('g[aria-label="rect"] rect')) };
    };
    const cut = rects(leftOf({ bands: [{ start: "0", end: "30" }] }));
    expect(cut.rects).toHaveLength(1);
    expect(+cut.rects[0]!.getAttribute("x")!).toBeCloseTo(frameX(cut.svg).left, 3);
    expect(rects(leftOf({ bands: [{ start: "0", end: "5" }] })).rects).toHaveLength(0);
  });

  it("an x/y callout at x = 3 under min 10 is not drawn", () => {
    const spec = leftOf({ points: [{ x: "3", y: 1, label: "Callout" }] });
    expect(renderChart(spec, DATA, OPTS).svg.textContent).not.toContain("Callout");
    expect(buildExportSvg(spec, DATA).textContent).not.toContain("Callout");
  });

  it("a projected area's fade from 10 to 40 under min 25 starts at the frame", () => {
    const spec = {
      chartType: "area",
      title: "T",
      xAxisType: "numeric",
      columns: { x: "x", value: "y", series: "s" },
      projected_field: "p",
      data: "d.csv",
      xAxisPolicy: { min: 25 },
    } as unknown as ChartSpec;
    const rows = [10, 20, 30, 40, 50, 60].map((x) => ({ x: String(x), s: "A", y: "5", p: x <= 30 ? "1" : "0" }));
    const { svg } = renderChart(spec, rows as unknown as TidyRow[], OPTS);
    const v = Array.from(svg.querySelectorAll('g[aria-label="rect"][fill="#FFFFFF"] rect'));
    expect(v).toHaveLength(1);
    expect(+v[0]!.getAttribute("x")!).toBeCloseTo(frameX(svg).left, 3);
  });

  it("an area chart's crosshair does not snap to an x left of min", () => {
    const spec = { ...withX(LINE, { min: 10 }), chartType: "area" } as unknown as ChartSpec;
    const m = mountHover(spec, DATA);
    const svg = m.svgs[0]!;
    hoverPlotAt(svg, 0.01);
    const guide = svg.querySelector<SVGLineElement>(".tbl-crosshair")!;
    expect(+guide.getAttribute("x1")!).toBeGreaterThanOrEqual(frameX(svg).left - 0.5);
    expect(cardText()).toContain("20");
    m.teardown();
  });
});
