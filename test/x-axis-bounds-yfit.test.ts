// @vitest-environment jsdom
//
// Under a pinned `xAxisPolicy.min` / `max` the value axis fits only what the bound leaves visible:
// rows past it are clipped at the frame (test/x-axis-bounds.test.ts), so they no longer stretch the
// y-axis either. A line, a confidence band, a stacked area and a `column` overlay that cross a bound
// run to the frame edge, so their value AT the bound is fitted too. Every case has an unpinned
// control showing the clipped value did reach the axis before, and checks the PNG export's re-render.
// The rug past a bound is cut at the frame, as the data marks are (drawRug clamps to the frame, which
// a pinned bound sets).
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { RUG_CLASS } from "../src/engine/rug";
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
const AREA = { ...SCATTER, chartType: "area", columns: { x: "x", value: "y", series: "s" } } as unknown as ChartSpec;

const rows = (pts: Array<[number, number, string?]>, extra: (i: number) => Record<string, string> = () => ({})): TidyRow[] =>
  pts.map(([x, y, s], i) => ({ x: String(x), y: String(y), ...(s != null ? { s } : {}), ...extra(i) })) as unknown as TidyRow[];

const withX = (spec: ChartSpec, xAxisPolicy: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ ...spec, xAxisPolicy, ...extra }) as unknown as ChartSpec;

type Scaled = SVGSVGElement & {
  scale: (n: string) => { domain: number[]; apply: (v: number) => number } | undefined;
};
const yDomain = (svg: SVGSVGElement): number[] => (svg as Scaled).scale("y")!.domain;
/** The y domain of every Plot chart svg inside a PNG export (one per pane on a figure). */
const exportYDomains = (spec: ChartSpec, data: TidyRow[]): number[][] =>
  Array.from(buildExportSvg(spec, data).querySelectorAll("svg"))
    .filter((s) => typeof (s as Scaled).scale === "function" && (s as Scaled).scale("y") != null)
    .map((s) => yDomain(s as SVGSVGElement));
/** The y domain live and in the export, asserted to agree. */
const yDomainBoth = (spec: ChartSpec, data: TidyRow[]): number[] => {
  const live = yDomain(renderChart(spec, data, OPTS).svg);
  expect(exportYDomains(spec, data)).toEqual([live]);
  return live;
};

/** Scatter: every point under y 5 but an outlier at (72, 9). */
const SCATTER_DATA = rows([
  [3, 1],
  [20, 2],
  [45, 4],
  [72, 9],
]);

describe("CONFIG-SPEC Axes: the y-axis fits only what a pinned x bound leaves visible (scatter)", () => {
  it("min 0, max 60 with an outlier at (72, 9): the y-axis stops below 9, live and export", () => {
    const d = yDomainBoth(withX(SCATTER, { min: 0, max: 60 }), SCATTER_DATA);
    expect(d[1]).toBeLessThan(9);
    expect(d[1]).toBeGreaterThanOrEqual(4);
  });

  it("max 60 alone (the CONFIG-SPEC example): the point at 72 does not stretch the y-axis", () => {
    expect(yDomainBoth(withX(SCATTER, { max: 60 }), SCATTER_DATA)[1]).toBeLessThan(9);
  });

  it("a lone min clips the left end the same way: min 10 over a low point at x 3", () => {
    const data = rows([
      [3, -20],
      [20, 2],
      [45, 4],
    ]);
    expect(yDomainBoth(withX(SCATTER, { min: 10 }), data)[0]).toBeGreaterThan(-20);
    expect(yDomain(renderChart(SCATTER, data, OPTS).svg)[0]).toBeLessThanOrEqual(-20);
  });

  it("without a bound the outlier reaches the y-axis as before (control)", () => {
    expect(yDomainBoth(SCATTER, SCATTER_DATA)[1]).toBeGreaterThanOrEqual(9);
  });

  it("a hard yAxisPolicy min/max still wins", () => {
    const spec = withX(SCATTER, { min: 0, max: 60 }, { yAxisPolicy: { min: 0, max: 20 } });
    expect(yDomainBoth(spec, SCATTER_DATA)).toEqual([0, 20]);
    // A lone yAxisPolicy.min pins the floor; the open ceiling is fitted to what is visible.
    const lone = yDomainBoth(withX(SCATTER, { max: 60 }, { yAxisPolicy: { min: -10 } }), SCATTER_DATA);
    expect(lone[0]).toBe(-10);
    expect(lone[1]).toBeLessThan(9);
  });

  it("a y reference line past the visible data still folds in", () => {
    const spec = withX(SCATTER, { max: 60 }, { annotations: { yAxis: [{ y: 9, label: "Nine" }] } });
    expect(yDomainBoth(spec, SCATTER_DATA)[1]).toBeGreaterThanOrEqual(9);
  });
});

describe("CONFIG-SPEC Axes: a line crossing a pinned x bound is fitted up to the frame edge", () => {
  // x 10, 40, 80 at y 1, 2, 20; max 60 cuts the last segment at y 2 + 18 * (20 / 40) = 11.
  const DATA = rows([
    [10, 1],
    [40, 2],
    [80, 20],
  ]);

  it("max 60: the line's value at the bound (11) is inside the y-axis, the clipped 20 is not, live and export", () => {
    const d = yDomainBoth(withX(LINE, { max: 60 }), DATA);
    expect(d[1]).toBeGreaterThanOrEqual(11);
    expect(d[1]).toBeLessThan(20);
  });

  it("min 25: the line's value at the left bound (-14) is inside the y-axis, the clipped -30 is not", () => {
    const data = rows([
      [10, -30],
      [40, 2],
      [80, 3],
    ]);
    // -30 + 32 * (15 / 30) = -14
    const d = yDomainBoth(withX(LINE, { min: 25 }), data);
    expect(d[0]).toBeLessThanOrEqual(-14);
    expect(d[0]).toBeGreaterThan(-30);
  });

  it("a series broken by a blank value is not joined across the bound", () => {
    const data = rows([
      [10, 1],
      [40, 2],
      [50, NaN],
      [80, 20],
    ]).map((r) => (r.y === "NaN" ? { ...r, y: "" } : r)) as TidyRow[];
    expect(yDomainBoth(withX(LINE, { max: 60 }), data)[1]).toBeLessThan(11);
  });

  it("without a bound the line's 20 reaches the y-axis (control)", () => {
    expect(yDomainBoth(LINE, DATA)[1]).toBeGreaterThanOrEqual(20);
  });

  it("a confidence band's edge is fitted at the bound too, and its clipped end is not", () => {
    // hi: 3, 4, 40 → 4 + 36 * 0.5 = 22 at x 60.
    const data = rows(
      [
        [10, 1],
        [40, 2],
        [80, 20],
      ],
      (i) => ({ lo: String([0, 1, 10][i]), hi: String([3, 4, 40][i]) }),
    );
    const spec = withX(LINE, { max: 60 }, { confidence_bands: [{ series: "", lower: "lo", upper: "hi" }] });
    const d = yDomainBoth(spec, data);
    expect(d[1]).toBeGreaterThanOrEqual(22);
    expect(d[1]).toBeLessThan(40);
    expect(yDomain(renderChart(withX(spec, undefined), data, OPTS).svg)[1]).toBeGreaterThanOrEqual(40);
  });

  it("a column overlay crossing the bound is fitted at it, and its clipped end is not", () => {
    // fit: 1, 2, 60 → 2 + 58 * 0.5 = 31 at x 60.
    const data = rows(
      [
        [10, 1],
        [40, 2],
        [80, 3],
      ],
      (i) => ({ fit: String([1, 2, 60][i]) }),
    );
    const spec = withX(LINE, { max: 60 }, { overlays: [{ column: "fit" }] });
    const d = yDomainBoth(spec, data);
    expect(d[1]).toBeGreaterThanOrEqual(31);
    expect(d[1]).toBeLessThan(60);
    expect(yDomain(renderChart(withX(spec, undefined), data, OPTS).svg)[1]).toBeGreaterThanOrEqual(60);
  });
});

describe("CONFIG-SPEC Axes: a stacked area crossing a pinned x bound is fitted up to the frame edge", () => {
  // A and B at x 10, 40, 80: 1, 1, 10 each. The stack top at x 60 is 2 + 18 * 0.5 = 11; at 80, 20.
  const DATA = rows([
    [10, 1, "A"],
    [40, 1, "A"],
    [80, 10, "A"],
    [10, 1, "B"],
    [40, 1, "B"],
    [80, 10, "B"],
  ]);

  it("max 60: the stack top at the bound (11) is inside the y-axis, the clipped 20 is not, live and export", () => {
    const d = yDomainBoth(withX(AREA, { max: 60 }), DATA);
    expect(d[0]).toBe(0);
    expect(d[1]).toBeGreaterThanOrEqual(11);
    expect(d[1]).toBeLessThan(20);
  });

  it("a negative stack's floor at the bound is fitted the same way", () => {
    const neg = DATA.map((r) => ({ ...r, y: String(-Number(r.y)) })) as TidyRow[];
    const d = yDomainBoth(withX(AREA, { max: 60 }), neg);
    expect(d[0]).toBeLessThanOrEqual(-11);
    expect(d[0]).toBeGreaterThan(-20);
    expect(d[1]).toBe(0);
  });

  it("min 25: the stack top at the left bound is fitted, the clipped one is not", () => {
    // A and B at x 10, 40, 80: 10, 1, 1 each. The stack top at x 25 is 20 - 18 * 0.5 = 11; at 10, 20.
    const left = rows([
      [10, 10, "A"],
      [40, 1, "A"],
      [80, 1, "A"],
      [10, 10, "B"],
      [40, 1, "B"],
      [80, 1, "B"],
    ]);
    const d = yDomainBoth(withX(AREA, { min: 25 }), left);
    expect(d[1]).toBeGreaterThanOrEqual(11);
    expect(d[1]).toBeLessThan(20);
  });

  it("without a bound the stack's 20 reaches the y-axis (control)", () => {
    expect(yDomainBoth(AREA, DATA)[1]).toBeGreaterThanOrEqual(20);
  });
});

describe("CONFIG-SPEC Axes: shared-mode small multiples fit the shared y-axis to what each pane shows", () => {
  const FIGURE = {
    ...SCATTER,
    columns: { x: "x", value: "y", facet: "f" },
    small_multiples: { mode: "shared", columns: 2 },
  } as unknown as ChartSpec;
  const DATA = [
    ...rows([
      [3, 1],
      [45, 4],
      [72, 9],
    ]).map((r) => ({ ...r, f: "P" })),
    ...rows([
      [10, 2],
      [50, 3],
    ]).map((r) => ({ ...r, f: "Q" })),
  ] as unknown as TidyRow[];
  const figDomains = (spec: ChartSpec): number[][] =>
    renderFigure(spec, DATA, { gridWidth: 720, gridGap: 16, height: 300 }).panes.map((p) => yDomain(p.svg as SVGSVGElement));

  it("max 60: no pane's y-axis reaches the clipped (72, 9), live and export", () => {
    const spec = withX(FIGURE, { max: 60 });
    const live = figDomains(spec);
    expect(live).toHaveLength(2);
    for (const d of live) expect(d[1]).toBeLessThan(9);
    expect(exportYDomains(spec, DATA)).toEqual(live);
  });

  it("without a bound the shared y-axis reaches 9 (control)", () => {
    for (const d of figDomains(FIGURE)) expect(d[1]).toBeGreaterThanOrEqual(9);
  });
});

describe("CONFIG-SPEC X-axis rug: a rug interval past a pinned x bound is cut at the frame", () => {
  const spec = (policy: Record<string, unknown> | undefined): ChartSpec =>
    withX(SCATTER, policy, {
      rug: { tracks: [{ label: "Span", color: "blue", intervals: [{ from: "50", to: "90" }, { from: "65", to: "90" }] }] },
    });
  const LEFT_RUG = {
    rug: { tracks: [{ label: "Span", color: "blue", intervals: [{ from: "0", to: "30" }, { from: "0", to: "5" }] }] },
  };
  const rugRects = (svg: Element): Element[] => Array.from(svg.querySelectorAll(`g.${RUG_CLASS} rect`));
  const frameRight = (svg: SVGSVGElement): number => {
    const s = (svg as Scaled).scale("x")!;
    return s.apply(s.domain[1]!);
  };
  const rightEdge = (r: Element): number => +r.getAttribute("x")! + +r.getAttribute("width")!;

  it("max 60: the 50-90 block stops at the frame and the 65-90 block is not drawn, live and export", () => {
    const s = spec({ max: 60 });
    const { svg } = renderChart(s, SCATTER_DATA, OPTS);
    const live = rugRects(svg);
    expect(live).toHaveLength(1);
    expect(rightEdge(live[0]!)).toBeCloseTo(frameRight(svg), 1);
    const ex = buildExportSvg(s, SCATTER_DATA);
    const png = rugRects(ex);
    expect(png).toHaveLength(1);
    expect(rightEdge(png[0]!)).toBeCloseTo(frameRight(ex.querySelector("svg")!), 1);
  });

  it("min 10: a block from 0 to 30 starts at the frame and one from 0 to 5 is not drawn, live and export", () => {
    const s = withX(SCATTER, { min: 10 }, LEFT_RUG);
    for (const svg of [renderChart(s, SCATTER_DATA, OPTS).svg, buildExportSvg(s, SCATTER_DATA).querySelector("svg")!]) {
      const r = rugRects(svg);
      expect(r).toHaveLength(1);
      const sc = (svg as Scaled).scale("x")!;
      expect(+r[0]!.getAttribute("x")!).toBeCloseTo(sc.apply(sc.domain[0]!), 1);
    }
  });

  it("without a bound both blocks are drawn on either side (control)", () => {
    expect(rugRects(renderChart(spec(undefined), SCATTER_DATA, OPTS).svg)).toHaveLength(2);
    expect(rugRects(renderChart(withX(SCATTER, undefined, LEFT_RUG), SCATTER_DATA, OPTS).svg)).toHaveLength(2);
  });
});

describe("pinned-x y fit: a crossing at a tiny x scale is not lost to floating-point underflow", () => {
  // (1e-200, 0) to (3e-200, 100) crosses max 2e-200 at y 50. The product of the two offsets from the
  // bound (1e-200 * 1e-200) underflows to -0, so a sign test by multiplication missed it.
  const DATA = rows([
    [1e-200, 0],
    [3e-200, 100],
  ]);

  it("max 2e-200: the line's value at the bound (50) is inside the y-axis, live and export", () => {
    const d = yDomainBoth(withX(LINE, { max: 2e-200 }), DATA);
    expect(d[1]).toBeGreaterThanOrEqual(50);
    expect(d[1]).toBeLessThan(100);
  });
});

describe("CONFIG-SPEC Axes: a blank value in a stacked area pinches the band, it does not break it", () => {
  // Plot's stack puts B's blank row at x 50 at the positive total (y1 = y2 = 1), and its area joins
  // through it, so B's top runs from 1 at x 50 to 20 at x 80: 1 + 19 * (10 / 30) = 7.33 at x 60.
  const DATA = rows([
    [10, 1, "A"],
    [40, 1, "A"],
    [50, 1, "A"],
    [80, 10, "A"],
    [10, 1, "B"],
    [40, 1, "B"],
    [50, NaN, "B"],
    [80, 10, "B"],
  ]).map((r) => (r.y === "NaN" ? { ...r, y: "" } : r)) as TidyRow[];

  it("max 60: B's top at the bound (7.33) is inside the y-axis, live and export", () => {
    const d = yDomainBoth(withX(AREA, { max: 60 }), DATA);
    expect(d[0]).toBe(0);
    expect(d[1]).toBeGreaterThanOrEqual(7.33);
    expect(d[1]).toBeLessThan(20);
  });

  it("the drawn band is one unbroken path per series across the blank (control for the rule above)", () => {
    const { svg } = renderChart(AREA, DATA, OPTS);
    const ds = Array.from(svg.querySelectorAll("g[aria-label='area'] path")).map((p) => p.getAttribute("d") ?? "");
    expect(ds).toHaveLength(2);
    for (const d of ds) expect(d.match(/M/g)).toHaveLength(1);
  });
});

describe("CONFIG-SPEC Axes: a pane or selection with nothing visible adds nothing to a shared y-axis", () => {
  // Pane / selection P lies wholly past max 60; Q is visible from 150 to 200.
  const P = rows([
    [72, 140],
    [80, 150],
  ]);
  const Q = rows([
    [10, 150],
    [50, 200],
  ]);
  const figure = (base: ChartSpec): ChartSpec =>
    ({
      ...base,
      columns: { ...(base as unknown as { columns: object }).columns, facet: "f" },
      small_multiples: { mode: "shared", columns: 2 },
    }) as unknown as ChartSpec;
  const figData = (sign = 1): TidyRow[] =>
    [...P.map((r) => ({ ...r, f: "P" })), ...Q.map((r) => ({ ...r, f: "Q" }))].map((r) => ({
      ...r,
      y: String(sign * Number((r as unknown as { y: string }).y)),
      s: "A",
    })) as unknown as TidyRow[];
  const figDomains = (spec: ChartSpec, data: TidyRow[]): number[][] =>
    renderFigure(spec, data, { gridWidth: 720, gridGap: 16, height: 300 }).panes.map((p) => yDomain(p.svg as SVGSVGElement));

  it.each([
    ["line", LINE],
    ["scatter", SCATTER],
  ] as const)("shared %s, max 60: both panes take Q's y-axis, not one pulled to 0, live and export", (_, base) => {
    const spec = withX(figure(base), { max: 60 });
    const live = figDomains(spec, figData());
    expect(live).toHaveLength(2);
    for (const d of live) {
      expect(d[0]).toBeGreaterThanOrEqual(140);
      expect(d[1]).toBeGreaterThanOrEqual(200);
    }
    expect(exportYDomains(spec, figData())).toEqual(live);
    // Unpinned control: P's rows reach the axis.
    for (const d of figDomains(figure(base), figData())) expect(d[0]).toBeLessThanOrEqual(140);
  });

  // An area pane with nothing visible fits [0, 0], which the zero baseline every area pane draws
  // already holds, so it never pulled the shared axis; this pins that it still does not.
  it("shared area, max 60, all negative: the empty pane does not lift the ceiling past 0, live and export", () => {
    const spec = withX(figure(AREA), { max: 60 });
    const live = figDomains(spec, figData(-1));
    expect(live).toHaveLength(2);
    for (const d of live) {
      expect(d[0]).toBeLessThanOrEqual(-200);
      expect(d[1]).toBe(0);
    }
    expect(exportYDomains(spec, figData(-1))).toEqual(live);
  });

  it("every pane empty: the figure keeps the fallback axis", () => {
    const data = figData().filter((r) => (r as unknown as { f: string }).f === "P");
    const live = figDomains(withX(figure(LINE), { max: 60 }), [
      ...data,
      ...data.map((r) => ({ ...r, f: "R" })),
    ] as unknown as TidyRow[]);
    expect(live).toHaveLength(2);
    for (const d of live) expect(d).toEqual([0, 1]);
  });

  const selector = (base: ChartSpec): ChartSpec =>
    ({
      ...base,
      title: "{g}",
      title_selectors: { g: { column: "g", options: [{ id: "p" }, { id: "q" }] } },
    }) as unknown as ChartSpec;
  const selData = [...P.map((r) => ({ ...r, g: "p" })), ...Q.map((r) => ({ ...r, g: "q" }))] as unknown as TidyRow[];

  it.each([
    ["line", LINE],
    ["scatter", SCATTER],
  ] as const)("filtering selector on a %s, max 60: the selection wholly past the bound adds nothing", (_, base) => {
    const spec = withX(selector(base), { max: 60 });
    for (const sel of ["p", "q"]) {
      const d = yDomain(renderChart(spec, selData, { ...OPTS, selections: { g: sel } }).svg);
      expect(d[0]).toBeGreaterThanOrEqual(140);
      expect(d[1]).toBeGreaterThanOrEqual(200);
    }
    // Unpinned control: the union reaches P's 140.
    expect(yDomain(renderChart(selector(base), selData, { ...OPTS, selections: { g: "q" } }).svg)[0]).toBeLessThanOrEqual(140);
  });
});

describe("pinned-x y fit: a live area restack under a filtering selector measures its own order", () => {
  // At x 10, 40, 80 with max 60. Spec order B, A (B's rows first): the visible extent is 0 to 10.5
  // (B's top at the bound), so the axis is [0, 12]. Restacked A, B, B's top at the bound is
  // 6 + 14 * 0.5 = 13, past that axis.
  const DATA = [
    ...rows([
      [10, 1, "B"],
      [40, 1, "B"],
      [80, 20, "B"],
      [10, 5, "A"],
      [40, 5, "A"],
      [80, -5, "A"],
    ]),
  ].map((r) => ({ ...r, g: "a" })) as unknown as TidyRow[];
  const spec = withX(
    { ...AREA, title: "{g}", title_selectors: { g: { column: "g", options: [{ id: "a" }] } } } as unknown as ChartSpec,
    { max: 60 },
  );

  it("a restack to A, B after a render in spec order fits B's top at the bound (13)", () => {
    expect(yDomain(renderChart(spec, DATA, OPTS).svg)[1]).toBeLessThan(13);
    const d = yDomain(renderChart(spec, DATA, { ...OPTS, stackOrder: ["A", "B"] }).svg);
    expect(d[1]).toBeGreaterThanOrEqual(13);
    // And the spec order is still served its own axis afterwards.
    expect(yDomain(renderChart(spec, DATA, OPTS).svg)[1]).toBeLessThan(13);
  });

  it("unpinned, a restack reuses the cached axis as before (control)", () => {
    const free = withX(spec, undefined);
    const a = yDomain(renderChart(free, DATA, OPTS).svg);
    expect(yDomain(renderChart(free, DATA, { ...OPTS, stackOrder: ["A", "B"] }).svg)).toEqual(a);
  });
});
