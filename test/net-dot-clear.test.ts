// @vitest-environment jsdom
// A label its author did not place keeps off a stack's net dots as painted (radius plus half the stroke), live and
// in the PNG export: a callout BAR_CALLOUT_GAP px, a marker or reference-line label BAR_CLEAR px from its halo.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { renderFigure } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { BAR_CLEAR } from "../src/engine/bar-clear";
import { BAR_CALLOUT_GAP, CALLOUT_HALO_RIM } from "../src/engine/callout-placement";
import { barRects, boxesMeet, circles, leaders, textBox, type Box } from "./helpers/callout-geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const RIM = CALLOUT_HALO_RIM + BAR_CLEAR;
const make = (annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType: "stacked", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, barStack: { netDisplay: "dot" }, annotations, ...extra }) as unknown as ChartSpec;
const across = { orientation: "horizontal" };
/** Each category's values, series p, q, and so on. */
const data = (o: Record<string, number[]>, more: Record<string, string> = {}): TidyRow[] =>
  Object.entries(o).flatMap(([c, vs]) => vs.map((v, i) => ({ c, s: "pqr"[i], v: String(v), ...more }))) as unknown as TidyRow[];

const live = (s: ChartSpec, rows: TidyRow[], width: number, height = 420): Element => renderChart(s, rows, { width, height, document }).svg;
const exported = (s: ChartSpec, rows: TidyRow[]): Element =>
  [...buildExportSvg(s, rows).querySelectorAll("svg")].find((x) => (x as SVGSVGElement).dataset.marginLeft)!;
const everywhere = (s: ChartSpec, rows: TidyRow[], height?: number): Array<[string, Element]> => [
  ["728", live(s, rows, 728, height)],
  ["430", live(s, rows, 430, height)],
  ["png", exported(s, rows)],
];

/** The net dots' boxes, half their 2px stroke included. */
const dots = (svg: Element): Box[] => circles(svg).map(({ x, y, r }) => ({ x0: x - r - 1, x1: x + r + 1, y0: y - r - 1, y1: y + r + 1 }));
const boxOf = (svg: Element, label: string): Box => {
  const t = [...svg.querySelectorAll("text")].filter((e) => ([...e.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") || e.textContent) === label);
  if (t.length !== 1) throw new Error(`${t.length} texts read "${label}"`);
  return textBox(t[0]!);
};
/** The gap along x or y between a label and the nearest dot that shares its span the other way. */
const gap = (svg: Element, label: string, along: "x" | "y"): number => {
  const b = boxOf(svg, label);
  const [a0, a1, o0, o1] = along === "x" ? (["x0", "x1", "y0", "y1"] as const) : (["y0", "y1", "x0", "x1"] as const);
  return Math.min(...dots(svg).filter((d) => d[o0] < b[o1] && d[o1] > b[o0]).map((d) => Math.max(d[a0] - b[a1], b[a0] - d[a1])));
};
/** Whether a marker label's halo comes within BAR_CLEAR px of a dot. The helper's widths run 3% over. */
const nearDot = (svg: Element, label: string): boolean => {
  const b = boxOf(svg, label);
  const slack = (b.x1 - b.x0) * 0.03 + 0.6;
  return dots(svg).some((d) => boxesMeet({ x0: b.x0 - RIM + slack, x1: b.x1 + RIM - slack, y0: b.y0 - RIM + 0.6, y1: b.y1 + RIM - 0.6 }, d));
};

// A: its net at its top. C: at its foot. B: in the middle of its bar.
const ROWS = data({ A: [6, 4], B: [8, -6], C: [-5, -3] });
const NOTES = { points: [{ x: "A", y: 10, label: "At the top" }, { x: "C", y: -8, label: "At the foot" }, { x: "B", y: 8, label: "Far off" }] };

describe("a callout past its bar's end", () => {
  it("stands 6px off a net dot on a vertical stack", () => {
    for (const [at, svg] of everywhere(make(NOTES), ROWS)) {
      expect(dots(svg).length, at).toBe(3);
      for (const l of ["At the top", "At the foot"]) expect(gap(svg, l, "y"), `${at}: ${l}`).toBeCloseTo(BAR_CALLOUT_GAP, 0);
    }
  });

  it("stands 6px off a net dot beside a horizontal stack", () => {
    for (const [at, svg] of everywhere(make(NOTES, across), ROWS)) {
      expect(dots(svg).length, at).toBe(3);
      for (const l of ["At the top", "At the foot"]) expect(gap(svg, l, "x"), `${at}: ${l}`).toBeGreaterThan(BAR_CALLOUT_GAP - 1.5);
    }
  });

  it("does so on a reversed axis", () => {
    for (const [at, svg] of everywhere(make(NOTES, { yAxisPolicy: { reversed: true } }), ROWS))
      for (const l of ["At the top", "At the foot"]) expect(gap(svg, l, "y"), `${at}: ${l}`).toBeGreaterThan(BAR_CALLOUT_GAP - 0.6);
  });

  it("does so in a pane, off that pane's smaller dot", () => {
    const rows = ["P", "Q"].flatMap((f) => data({ A: [6, 4], B: [8, -6], C: [-5, -3] }, { f }));
    const s = make({ points: [{ x: "A", y: 10, label: "Up top", facet: "P" }, { x: "C", y: -8, label: "Low", facet: "Q" }] }, { columns: { x: "c", value: "v", series: "s", facet: "f" }, small_multiples: { columns: 2 } });
    const panes = renderFigure(s, rows, { document, gridWidth: 728, gridGap: 16, height: 320 }).panes.map((p) => p.svg!);
    expect(panes.map((p) => circles(p)[0]!.r)).toEqual([5.6, 5.6]);
    expect(gap(panes[0]!, "Up top", "y")).toBeCloseTo(BAR_CALLOUT_GAP, 0);
    expect(gap(panes[1]!, "Low", "y")).toBeCloseTo(BAR_CALLOUT_GAP, 0);
  });

  it("starts a horizontal leader at the dot, not at the bar's end", () => {
    // The callout on A is pushed out past the longer bar under it.
    const s = make({ points: [{ x: "A", y: 2, label: "Three lines of text\nthat reach over\nthe row below it\nand more" }] }, across);
    const svg = live(s, data({ A: [1, 1], B: [6, 4], C: [1, 1] }), 728, 160);
    const [l] = leaders(svg);
    const a = dots(svg)[0]!;
    expect(l).toBeDefined();
    expect(Math.min(l!.x0, l!.x1)).toBeCloseTo(a.x1 + 2, 3);
  });

  it("does not move for a dot it is clear of", () => {
    for (const o of [{}, across]) {
      const at = (netDisplay: string) => boxOf(live(make({ points: [NOTES.points[2]] }, { ...o, barStack: { netDisplay }, legendPosition: "top" }), data({ A: [6, 4], B: [8, -6] }), 728), "Far off");
      expect(at("dot")).toEqual(at("none"));
    }
  });

  it("is left where its author put it", () => {
    const hand = make({ points: [{ x: "A", y: 10, label: "By hand", dx: 0, dy: 0 }] });
    const svg = live(hand, ROWS, 728);
    expect(gap(svg, "By hand", "y")).toBeLessThan(0);
  });
});

describe("a callout inside its bar", () => {
  it("stands 2px past a net dot, as before", () => {
    // The axis ends at the bar's top, so the label goes in.
    const s = make({ points: [{ x: "A", y: 20, label: "In" }] }, { yAxisPolicy: { min: -4, max: 20 } });
    for (const [at, svg] of everywhere(s, data({ A: [20, -1], B: [5, -1] }))) {
      const [bar] = barRects(svg).filter((r) => boxesMeet(r, boxOf(svg, "In")));
      expect(bar, at).toBeDefined();
      expect(gap(svg, "In", "y"), at).toBeCloseTo(2, 0);
    }
  });
});

describe("a marker label", () => {
  it("rises off a dot taller than its bar, over a horizontal stack", () => {
    const s = make({ xAxis: [{ x: 9.9, label: "Mark" }] }, across);
    for (const [at, svg] of [["728", live(s, ROWS, 728, 90)], ["430", live(s, ROWS, 430, 90)]] as const) {
      const [d, bar] = [dots(svg)[0]!, barRects(svg)[0]!];
      expect(d.y0, at).toBeLessThan(bar.y0);
      expect(nearDot(svg, "Mark"), at).toBe(false);
    }
  });

  it("gets room above a dot at the top of a vertical stack", () => {
    const s = make({ xAxis: [{ x: "A", label: "A mark" }] });
    for (const [at, svg] of everywhere(s, data({ A: [6, 7], B: [2, 1] }))) expect(nearDot(svg, "A mark"), at).toBe(false);
  });

  it("of a reference line keeps off the last bar's dot", () => {
    const many = data(Object.fromEntries([..."ABCDEFGHIJKLMNOP"].map((c) => [c, c === "P" ? [6, 4] : [2, 1]])));
    for (let y = 9.8; y < 12; y += 0.2) {
      const s = make({ yAxis: [{ y, label: "Goal for the year" }] }, { yAxisPolicy: { min: 0, max: 20 } });
      expect(nearDot(live(s, many, 728), "Goal for the year"), `y ${y}`).toBe(false);
    }
  });
});

it("a callout held over a dot alone is warned of", () => {
  // Some of these frames have room for the label past the bar, not past the dot, and the bar is too narrow to hold it.
  let seen = 0;
  for (let top = 9; top <= 10; top += 0.05) {
    const rows = data(Object.fromEntries([..."ABCDEFGHIJKLMNOP"].map((c) => [c, c === "A" ? [6, top - 6] : [1, 1]])));
    const s = make({ points: [{ x: "A", y: top, label: "Unwrappable" }] }, { yAxisPolicy: { min: 0, max: 10 } });
    const svg = exported(s, rows);
    const b = boxOf(svg, "Unwrappable");
    if (barRects(svg).some((r) => boxesMeet(b, r)) || !dots(svg).some((d) => boxesMeet(b, d))) continue;
    seen++;
    expect(calloutInkWarnings(s, rows).join(), `top ${top}`).toContain('"Unwrappable" at x "A" is on a bar');
  }
  expect(seen).toBeGreaterThan(0);
});

describe("a net past a pinned end of the axis", () => {
  // The segments are cut at the frame and the dot is not (marks/stacked.ts), so it is a mark like any other.
  const pinned = { yAxisPolicy: { min: 0, max: 10 } };
  const over = data({ A: [6, 4.001], B: [2, 1] });

  it("has its dot painted whole, and a horizontal marker label rises off it", () => {
    const svg = live(make({ xAxis: [{ x: 10, label: "Mark" }] }, { ...across, ...pinned }), over, 728, 90);
    expect(svg.querySelector('g[aria-label="bar"]')!.getAttribute("clip-path")).toMatch(/^url/);
    expect(svg.querySelector("g.tbl-net-marker")!.closest("[clip-path]")).toBeNull();
    expect(nearDot(svg, "Mark")).toBe(false);
  });

  it("is kept clear of by a reference line's label", () => {
    const many = data(Object.fromEntries([..."ABCDEFGHIJKLMNOP"].map((c) => [c, c === "P" ? [6, 4.001] : [2, 1]])));
    for (const y of [9, 9.2, 9.4, 9.6]) expect(nearDot(live(make({ yAxis: [{ y, label: "Goal for the year" }] }, pinned), many, 728), "Goal for the year"), `y ${y}`).toBe(false);
  });

  it("is warned of under a vertical top label, which has no room to move", () => {
    const s = make({ xAxis: [{ x: "A", label: "A mark" }] }, pinned);
    expect(nearDot(exported(s, over), "A mark")).toBe(true);
    expect(calloutInkWarnings(s, over).join()).toContain('annotations.xAxis "A mark" is on a bar');
  });

  it("is stood clear of by a callout, across and up", () => {
    for (const o of [{}, across]) {
      const svg = live(make({ points: [{ x: "A", y: 10, label: "In" }, { x: "B", y: 3, label: "By" }] }, { ...o, ...pinned }), over, 728);
      for (const l of ["In", "By"]) expect(dots(svg).some((d) => boxesMeet(boxOf(svg, l), d)), l).toBe(false);
    }
  });
});
