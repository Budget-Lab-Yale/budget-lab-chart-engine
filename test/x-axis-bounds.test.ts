// @vitest-environment jsdom
//
// `xAxisPolicy.min` / `max` / `tickCount` on a numeric x-axis (line, area and scatter). The bounds
// are exact (never niced, as the numeric x domain never was), hard (a marker past one does not widen
// it), never reversed (`min > max` is a validation error), and a lone bound is read as ascending the
// way the y axis reads one (Ruling 74, `resolveHardDomain`). Every render check runs live and on the
// PNG export's re-render (`buildExportSvg`), which renders from the spec rather than the live DOM.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { buildAnnotationLegendItems } from "../src/engine/annotation-legend";
import { validateSpec } from "../src/spec/validate";
import { loneBoundWarnings } from "../src/engine/figure";
import { OVERLAY_LINE_CLASS } from "../src/engine/marks/overlay";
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
const FIGURE = {
  ...SCATTER,
  columns: { x: "x", value: "y", facet: "f" },
  small_multiples: { mode: "shared", columns: 2 },
} as unknown as ChartSpec;

const rowsAt = (xs: number[], facet?: string): TidyRow[] =>
  xs.map((x, i) => ({ x: String(x), y: String(i + 1), ...(facet ? { f: facet } : {}) })) as unknown as TidyRow[];
/** x data 3..72, the brief's fixture. */
const DATA = rowsAt([3, 20, 45, 72]);

const withX = (spec: ChartSpec, xAxisPolicy: Record<string, unknown>): ChartSpec =>
  ({ ...spec, xAxisPolicy }) as unknown as ChartSpec;

type Scaled = SVGSVGElement & {
  scale: (n: string) => { domain: number[]; apply: (v: number) => number } | undefined;
};
/** Plot's own x domain on a rendered chart svg, as drawn (not sorted, so a reversal shows). */
const xDomain = (svg: SVGSVGElement): number[] => (svg as Scaled).scale("x")!.domain;
/** The x domain of every Plot chart svg inside a PNG export (one per pane on a figure). */
const exportXDomains = (spec: ChartSpec, rows: TidyRow[]): number[][] =>
  Array.from(buildExportSvg(spec, rows).querySelectorAll("svg"))
    .filter((s) => typeof (s as Scaled).scale === "function" && (s as Scaled).scale("x") != null)
    .map((s) => xDomain(s as SVGSVGElement));
const xTickTexts = (svg: Element): string[] =>
  Array.from(svg.querySelectorAll('[aria-label="x-axis tick label"] text')).map((t) => (t.textContent ?? "").trim());
/** Dashed vertical reference-marker rules (drawXAxisMarker's `3 2` dash). */
const markerRules = (svg: Element): Element[] =>
  Array.from(svg.querySelectorAll('g[aria-label="rule"][stroke-dasharray="3 2"]'));

describe("CONFIG-SPEC Axes: xAxisPolicy bounds, validation", () => {
  for (const field of ["min", "max", "tickCount"] as const) {
    for (const xAxisType of ["temporal", "quarterly", "categorical"]) {
      it(`${field} on a ${xAxisType} x-axis is an error naming numeric`, () => {
        const spec = { ...LINE, xAxisType, xAxisPolicy: { [field]: 4 } };
        const res = validateSpec(spec);
        expect(res.valid).toBe(false);
        expect(res.errors.join("\n")).toMatch(new RegExp(`xAxisPolicy\\.${field} .*numeric`));
      });
    }
    it(`${field} on a numeric histogram is an error (its x-axis is the bin edges)`, () => {
      const spec = { ...LINE, chartType: "histogram", xAxisPolicy: { [field]: 4 } };
      const res = validateSpec(spec);
      expect(res.valid).toBe(false);
      expect(res.errors.join("\n")).toMatch(new RegExp(`xAxisPolicy\\.${field} .*histogram`));
    });
  }

  it("min greater than max is an error: the x-axis is not reversible", () => {
    const res = validateSpec(withX(LINE, { min: 60, max: 0 }));
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/xAxisPolicy\.min .* greater than .*max/);
  });

  it("min equal to max is an error (an axis with no width)", () => {
    const res = validateSpec(withX(LINE, { min: 60, max: 60 }));
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/xAxisPolicy\.min .*equals .*max/);
  });

  it("tickCount with x_ticks is an error: both set the ticks", () => {
    const res = validateSpec({ ...withX(LINE, { tickCount: 4 }), x_ticks: [0, 30, 60] });
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/xAxisPolicy\.tickCount .*x_ticks/);
  });

  it("the schema bounds them as yAxisPolicy's: |min|,|max| <= 1e300, tickCount an integer >= 1", () => {
    expect(validateSpec(withX(LINE, { min: -1e301 })).valid).toBe(false);
    expect(validateSpec(withX(LINE, { max: 1e301 })).valid).toBe(false);
    expect(validateSpec(withX(LINE, { tickCount: 0 })).valid).toBe(false);
    expect(validateSpec(withX(LINE, { tickCount: 2.5 })).valid).toBe(false);
  });

  it("accepts them on numeric line, area and scatter charts", () => {
    for (const chartType of ["line", "area", "scatter"]) {
      const spec = { ...LINE, chartType, xAxisPolicy: { min: 0, max: 60, tickCount: 4, anchorAtZero: true } };
      expect(validateSpec(spec)).toEqual({ valid: true, errors: [] });
    }
    expect(validateSpec(withX(LINE, { min: 0 })).valid).toBe(true);
    expect(validateSpec(withX(LINE, { max: 60 })).valid).toBe(true);
  });
});

describe("CONFIG-SPEC Axes: xAxisPolicy bounds are exact, not niced", () => {
  it("min 0, max 60 pins the domain to exactly [0, 60] (not niced), live and export", () => {
    const spec = withX(SCATTER, { min: 0, max: 60 });
    expect(xDomain(renderChart(spec, DATA, OPTS).svg)).toEqual([0, 60]);
    expect(exportXDomains(spec, DATA)).toEqual([[0, 60]]);
  });

  it("bounds that do not land on a tick step are still exact", () => {
    const spec = withX(SCATTER, { min: 1.5, max: 63 });
    expect(xDomain(renderChart(spec, DATA, OPTS).svg)).toEqual([1.5, 63]);
  });

  it("a lone max keeps the data's min as the open end, unniced: [3, 60]", () => {
    const spec = withX(SCATTER, { max: 60 });
    expect(xDomain(renderChart(spec, DATA, OPTS).svg)).toEqual([3, 60]);
    expect(exportXDomains(spec, DATA)).toEqual([[3, 60]]);
  });

  it("a lone min keeps the data's max as the open end: [10, 72]", () => {
    expect(xDomain(renderChart(withX(SCATTER, { min: 10 }), DATA, OPTS).svg)).toEqual([10, 72]);
  });

  it("without bounds the axis fits the data, as before (the tests above are not vacuous)", () => {
    expect(xDomain(renderChart(SCATTER, DATA, OPTS).svg)).toEqual([3, 72]);
  });

  it("a line chart takes the bounds too", () => {
    expect(xDomain(renderChart(withX(LINE, { min: 0, max: 60 }), DATA, OPTS).svg)).toEqual([0, 60]);
  });
});

describe("CONFIG-SPEC Axes: xAxisPolicy bounds with anchorAtZero: explicit bounds win, 0 moves only an open end", () => {
  it("min 5 with anchorAtZero gives [5, 72]", () => {
    const spec = withX(SCATTER, { anchorAtZero: true, min: 5 });
    expect(xDomain(renderChart(spec, DATA, OPTS).svg)).toEqual([5, 72]);
    expect(exportXDomains(spec, DATA)).toEqual([[5, 72]]);
  });

  it("max 60 alone with anchorAtZero gives [0, 60]", () => {
    const spec = withX(SCATTER, { anchorAtZero: true, max: 60 });
    expect(xDomain(renderChart(spec, DATA, OPTS).svg)).toEqual([0, 60]);
    expect(exportXDomains(spec, DATA)).toEqual([[0, 60]]);
  });

  it("all-negative data with a lone min: anchorAtZero moves the open max to 0", () => {
    const spec = withX(SCATTER, { anchorAtZero: true, min: -40 });
    expect(xDomain(renderChart(spec, rowsAt([-30, -20, -10]), OPTS).svg)).toEqual([-40, 0]);
  });
});

describe("CONFIG-SPEC Axes: points beyond xAxisPolicy.max are clipped", () => {
  /** The scatter's dot group, the px of every circle in it, and its frame's right edge. */
  const dots = (svg: SVGSVGElement) => {
    const group = svg.querySelector('g[aria-label="dot"]')!;
    const circles = Array.from(group.querySelectorAll("circle"));
    return {
      clipPath: group.getAttribute("clip-path"),
      cx: circles.map((c) => +c.getAttribute("cx")!),
      r: circles.map((c) => +c.getAttribute("r")!),
    };
  };

  it("live: the dot group is clipped to the frame, and the x=72 point lies wholly past it", () => {
    const { svg } = renderChart(withX(SCATTER, { min: 0, max: 60 }), DATA, OPTS);
    const d = dots(svg);
    expect(d.clipPath).toMatch(/^url\(#/);
    const right = (svg as Scaled).scale("x")!.apply(60);
    const last = d.cx.indexOf(Math.max(...d.cx));
    expect(d.cx[last]! - d.r[last]!).toBeGreaterThan(right);
    // Every other point is inside the frame, so only the x=72 one is cut away.
    expect(d.cx.filter((cx) => cx <= right)).toHaveLength(3);
  });

  it("export: the dot group carries the same clip", () => {
    const ex = buildExportSvg(withX(SCATTER, { min: 0, max: 60 }), DATA);
    const group = ex.querySelector('g[aria-label="dot"]')!;
    expect(group.getAttribute("clip-path")).toMatch(/^url\(#/);
    const id = /^url\(#(.+)\)$/.exec(group.getAttribute("clip-path")!)![1]!;
    expect(ex.querySelector(`clipPath[id="${id}"]`)).not.toBeNull();
  });

  it("a line chart's line is clipped too", () => {
    const { svg } = renderChart(withX(LINE, { min: 0, max: 60 }), DATA, OPTS);
    expect(svg.querySelector('g[aria-label="line"]')!.getAttribute("clip-path")).toMatch(/^url\(#/);
  });

  it("bounds that hold all of the data do not clip (no extra <g>)", () => {
    const { svg } = renderChart(withX(SCATTER, { min: 0, max: 80 }), DATA, OPTS);
    expect(svg.querySelector('g[aria-label="dot"]')!.getAttribute("clip-path")).toBeNull();
    expect(svg.querySelectorAll("clipPath")).toHaveLength(0);
  });

  it("no bounds, no clip (control)", () => {
    const { svg } = renderChart(SCATTER, DATA, OPTS);
    expect(svg.querySelector('g[aria-label="dot"]')!.getAttribute("clip-path")).toBeNull();
  });

  it("a lone max clips the point past it: max 60 over 3..72", () => {
    const { svg } = renderChart(withX(SCATTER, { max: 60 }), DATA, OPTS);
    expect(svg.querySelector('g[aria-label="dot"]')!.getAttribute("clip-path")).toMatch(/^url\(#/);
  });

  it("data left of a min is clipped, live and export; the x=3 point lies wholly left of the frame", () => {
    const spec = withX(SCATTER, { min: 10 });
    const { svg } = renderChart(spec, DATA, OPTS);
    const d = dots(svg);
    expect(d.clipPath).toMatch(/^url\(#/);
    const left = (svg as Scaled).scale("x")!.apply(10);
    const first = d.cx.indexOf(Math.min(...d.cx));
    expect(d.cx[first]! + d.r[first]!).toBeLessThan(left);
    const ex = buildExportSvg(spec, DATA);
    expect(ex.querySelector('g[aria-label="dot"]')!.getAttribute("clip-path")).toMatch(/^url\(#/);
  });
});

describe("CONFIG-SPEC Axes: xAxisPolicy.tickCount", () => {
  it("tickCount 4 over [0, 60] draws 4-5 ticks, live and export; the default draws more", () => {
    const spec = withX(SCATTER, { min: 0, max: 60, tickCount: 4 });
    const live = xTickTexts(renderChart(spec, DATA, OPTS).svg);
    expect(live.length).toBeGreaterThanOrEqual(4);
    expect(live.length).toBeLessThanOrEqual(5);
    const png = xTickTexts(buildExportSvg(spec, DATA));
    expect(png.length).toBeGreaterThanOrEqual(4);
    expect(png.length).toBeLessThanOrEqual(5);
    // Control: without tickCount Plot picks by width and draws more than 5 here.
    expect(xTickTexts(renderChart(withX(SCATTER, { min: 0, max: 60 }), DATA, OPTS).svg).length).toBeGreaterThan(5);
  });

  it("the default is chosen from the chart's width: a wider chart draws more ticks", () => {
    const spec = withX(SCATTER, { min: 0, max: 60 });
    const narrow = xTickTexts(renderChart(spec, DATA, { ...OPTS, width: 360 }).svg).length;
    const wide = xTickTexts(renderChart(spec, DATA, { ...OPTS, width: 1200 }).svg).length;
    expect(wide).toBeGreaterThan(narrow);
    // With tickCount, width does not change the count.
    const fixed = withX(SCATTER, { min: 0, max: 60, tickCount: 4 });
    expect(xTickTexts(renderChart(fixed, DATA, { ...OPTS, width: 1200 }).svg)).toEqual(
      xTickTexts(renderChart(fixed, DATA, { ...OPTS, width: 360 }).svg),
    );
  });

  it("tickCount alone (no bounds) leaves the domain on the data", () => {
    const { svg } = renderChart(withX(SCATTER, { tickCount: 3 }), DATA, OPTS);
    expect(xDomain(svg)).toEqual([3, 72]);
    expect(xTickTexts(svg).length).toBeLessThanOrEqual(4);
  });

  it("x_ticks drop a listed value past a pinned bound", () => {
    const spec = { ...withX(SCATTER, { min: 0, max: 60 }), x_ticks: [0, 20, 40, 60, 80] } as unknown as ChartSpec;
    expect(xTickTexts(renderChart(spec, DATA, OPTS).svg)).toEqual(["0", "20", "40", "60"]);
  });
});

describe("CONFIG-SPEC Axes: a lone x bound beyond all data is never reversed", () => {
  const ascending = (d: number[]) => expect(d[0]!).toBeLessThan(d[1]!);
  const both = (spec: ChartSpec, rows: TidyRow[]): number[][] => [
    xDomain(renderChart(spec, rows, OPTS).svg),
    ...exportXDomains(spec, rows),
  ];

  it("data 3..72 with min 80: ascending, pinned at 80, open end past it", () => {
    const domains = both(withX(SCATTER, { min: 80 }), DATA);
    expect(domains).toHaveLength(2);
    for (const d of domains) {
      ascending(d);
      expect(d[0]).toBe(80);
      expect(d[1]!).toBeGreaterThan(80);
    }
  });

  it("data 72..90 with max 60: ascending, pinned at 60, open end below it", () => {
    const domains = both(withX(SCATTER, { max: 60 }), rowsAt([72, 80, 90]));
    expect(domains).toHaveLength(2);
    for (const d of domains) {
      ascending(d);
      expect(d[1]).toBe(60);
      expect(d[0]!).toBeLessThan(60);
    }
  });

  it("a lone bound equal to the data's far end gives a non-empty ascending domain", () => {
    for (const [policy, rows] of [
      [{ min: 72 }, DATA],
      [{ max: 3 }, DATA],
    ] as const) {
      for (const d of both(withX(SCATTER, policy), rows)) {
        ascending(d);
        expect(d[1]! - d[0]!).toBeGreaterThan(0);
      }
    }
  });

  it("small multiples with a shared x: every pane ascending, live and export", () => {
    const cases: Array<[Record<string, unknown>, TidyRow[]]> = [
      [{ min: 80 }, [...rowsAt([3, 20, 45, 72], "P"), ...rowsAt([10, 50], "Q")]],
      [{ max: 60 }, [...rowsAt([72, 80, 90], "P"), ...rowsAt([75, 85], "Q")]],
      [{ min: 72 }, [...rowsAt([3, 72], "P"), ...rowsAt([10, 50], "Q")]],
    ];
    for (const [policy, rows] of cases) {
      const spec = withX(FIGURE, policy);
      const fig = renderFigure(spec, rows, { gridWidth: 720, gridGap: 16, height: 300 });
      expect(fig.panes).toHaveLength(2);
      const live = fig.panes.map((p) => xDomain(p.svg as SVGSVGElement));
      const png = exportXDomains(spec, rows);
      expect(png).toHaveLength(2);
      for (const d of [...live, ...png]) {
        ascending(d);
        if (policy.min != null) expect(d[0]).toBe(policy.min);
        if (policy.max != null) expect(d[1]).toBe(policy.max);
      }
      // One shared range: every pane draws the same domain.
      for (const d of [...live, ...png]) expect(d).toEqual(live[0]);
    }
  });

  it("small multiples with both bounds share exactly [0, 60]", () => {
    const rows = [...rowsAt([3, 20, 72], "P"), ...rowsAt([10, 50], "Q")];
    const spec = withX(FIGURE, { min: 0, max: 60 });
    const fig = renderFigure(spec, rows, { gridWidth: 720, gridGap: 16, height: 300 });
    for (const p of fig.panes) expect(xDomain(p.svg as SVGSVGElement)).toEqual([0, 60]);
    expect(exportXDomains(spec, rows)).toEqual([[0, 60], [0, 60]]);
  });

  it("x_range: per-pane: every pane keeps the bound, and an end with no bound fits that pane's data", () => {
    const rows = [...rowsAt([3, 20, 72], "P"), ...rowsAt([10, 50], "Q")];
    const cases: Array<[Record<string, unknown>, number[][]]> = [
      [{ min: 0 }, [[0, 72], [0, 50]]],
      [{ max: 60 }, [[3, 60], [10, 60]]],
    ];
    for (const mode of ["shared", "per-pane"]) {
      for (const [policy, want] of cases) {
        const spec = {
          ...withX(FIGURE, policy),
          small_multiples: { mode, columns: 2, x_range: "per-pane" },
        } as unknown as ChartSpec;
        const fig = renderFigure(spec, rows, { gridWidth: 720, gridGap: 16, height: 300 });
        expect(fig.panes.map((p) => xDomain(p.svg as SVGSVGElement))).toEqual(want);
        expect(exportXDomains(spec, rows)).toEqual(want);
      }
    }
  });
});

describe("CONFIG-SPEC Axes: xAxisPolicy bounds are hard: a marker past one does not widen it and is not drawn", () => {
  const marked = (x: string, policy: Record<string, unknown>, extra: Record<string, unknown> = {}): ChartSpec =>
    ({ ...withX(SCATTER, policy), annotations: { xAxis: [{ x, label: "Marker", ...extra }] } }) as unknown as ChartSpec;

  it("a marker at 80 with max 60: the domain stays [3, 60] and the marker is not drawn, live and export", () => {
    const spec = marked("80", { max: 60 });
    const { svg } = renderChart(spec, DATA, OPTS);
    expect(xDomain(svg)).toEqual([3, 60]);
    expect(markerRules(svg)).toHaveLength(0);
    expect(svg.textContent).not.toContain("Marker");
    const ex = buildExportSvg(spec, DATA);
    expect(exportXDomains(spec, DATA)).toEqual([[3, 60]]);
    expect(markerRules(ex)).toHaveLength(0);
    expect(ex.textContent).not.toContain("Marker");
  });

  it("a marker left of a pinned min does not widen the axis and is not drawn, live and export", () => {
    const spec = marked("1", { min: 5 });
    const { svg } = renderChart(spec, DATA, OPTS);
    expect(xDomain(svg)).toEqual([5, 72]);
    expect(markerRules(svg)).toHaveLength(0);
    expect(exportXDomains(spec, DATA)).toEqual([[5, 72]]);
    expect(markerRules(buildExportSvg(spec, DATA))).toHaveLength(0);
  });

  it("a marker inside the bounds, or on one, is drawn (control)", () => {
    for (const x of ["50", "60"]) {
      const spec = marked(x, { max: 60 });
      const { svg } = renderChart(spec, DATA, OPTS);
      expect(markerRules(svg)).toHaveLength(1);
      expect(svg.textContent).toContain("Marker");
      expect(markerRules(buildExportSvg(spec, DATA))).toHaveLength(1);
    }
  });

  it("with no bound pinned, a numeric marker past the data is drawn as before", () => {
    expect(markerRules(renderChart(marked("80", {}), DATA, OPTS).svg)).toHaveLength(1);
  });

  it("a keyed marker past a pinned bound keys no legend row", () => {
    const past = marked("80", { max: 60 }, { legend: true });
    expect(buildAnnotationLegendItems(past, [""], new Map())).toHaveLength(0);
    const left = marked("1", { min: 5 }, { legend: true });
    expect(buildAnnotationLegendItems(left, [""], new Map())).toHaveLength(0);
    const inside = marked("50", { max: 60 }, { legend: true });
    expect(buildAnnotationLegendItems(inside, [""], new Map())).toHaveLength(1);
    // The PNG export's legend reads the same rows: the keyed label appears only when drawn.
    expect(buildExportSvg(past, DATA).textContent).not.toContain("Marker");
    expect(buildExportSvg(inside, DATA).textContent).toContain("Marker");
  });
});

describe("CONFIG-SPEC Axes: tbl-chart validate does not warn about a lone x bound past the data", () => {
  it("lone min right of, or lone max left of, every x value: no warning (yAxisPolicy only)", () => {
    expect(loneBoundWarnings(withX(SCATTER, { min: 80 }), DATA)).toEqual([]);
    expect(loneBoundWarnings(withX(SCATTER, { max: 1 }), DATA)).toEqual([]);
    // Control: the same data under a lone yAxisPolicy bound past every value does warn.
    expect(loneBoundWarnings({ ...SCATTER, yAxisPolicy: { min: 80 } } as ChartSpec, DATA)).toHaveLength(1);
  });
});

describe("CONFIG-SPEC Overlay lines: xAxisPolicy.min/max widen a numeric x-axis, and domain: axis spans it", () => {
  /** The x of every vertex of an overlay path, in px. */
  const pathXs = (svg: SVGSVGElement): number[] => {
    const d = svg.querySelector(`g.${OVERLAY_LINE_CLASS} path`)!.getAttribute("d") ?? "";
    return Array.from(d.matchAll(/[ML]([-\d.e]+),/g)).map((m) => +m[1]!);
  };

  it("fun with domain: axis runs from xAxisPolicy.min to max, past the data's 3..72", () => {
    const spec = {
      ...withX(SCATTER, { min: 0, max: 100 }),
      overlays: [{ fun: "x", domain: "axis" }],
    } as unknown as ChartSpec;
    for (const svg of [renderChart(spec, DATA, OPTS).svg, buildExportSvg(spec, DATA).querySelector("svg")!]) {
      expect(xDomain(svg)).toEqual([0, 100]);
      const xs = pathXs(svg);
      const x = (svg as Scaled).scale("x")!;
      expect(Math.min(...xs)).toBeCloseTo(x.apply(0), 3);
      expect(Math.max(...xs)).toBeCloseTo(x.apply(100), 3);
    }
  });
});
