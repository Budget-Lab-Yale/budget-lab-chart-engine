// @vitest-environment jsdom
//
// Callout layout cases a review found: labels spread along a series are not a crowd, a crowd's leaders and
// labels keep off its own markers, two callouts on a full bar stay apart, a callout above its bar stays
// there, what counts as a mark under a leader's end, and a fitted dumbbell inside its frame.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { computeChartHeight } from "../src/engine/live/chart-body";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { calloutCrowds } from "../src/engine/callout-crowd";
import { barCalloutDomain, barCalloutFits, layoutBarCallouts, type BarFrame } from "../src/engine/callout-placement";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, boxesMeet, chartOf, labelBox, leaders } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

type Spec = Record<string, unknown>;
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const live = (spec: Spec, rows: TidyRow[], width = 728): Element =>
  chartOf(renderChart(spec as unknown as ChartSpec, rows, { document, width, height: computeChartHeight(spec as unknown as ChartSpec, rows) }).svg);
const both = (spec: Spec, rows: TidyRow[]): Array<[string, Element]> => [
  ["live", live(spec, rows)],
  ["export", chartOf(buildExportSvg(spec as unknown as ChartSpec, rows))],
];
const dotsOf = (chart: Element): Array<{ x: number; y: number }> =>
  [...chart.querySelectorAll('g[aria-label="dot"] circle, g[aria-label="dot"] path')].map((c) => {
    const [x, y] = translateOf(c);
    return { x: Number(c.getAttribute("cx") ?? 0) + x, y: Number(c.getAttribute("cy") ?? 0) + y };
  });
const distToSeg = (x: number, y: number, l: { x0: number; y0: number; x1: number; y1: number }): number => {
  const [dx, dy] = [l.x1 - l.x0, l.y1 - l.y0];
  const t = Math.min(1, Math.max(0, ((x - l.x0) * dx + (y - l.y0) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - l.x0 - t * dx, y - l.y0 - t * dy);
};

const EVENTS = ["Tax Reform Act", "Budget deal passes", "Welfare reform", "EGTRRA is enacted", "Pension act signed"];

describe("event labels spread along a series are not a crowd", () => {
  const years = Array.from({ length: 41 }, (_, i) => [1980 + i, 20 + ((i * 7) % 5) / 10]);
  const cats = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const timed = EVENTS.map((label, i) => ({ x: String(1986 + 5 * i), y: 20.2, label }));
  const placed = EVENTS.map((label, i) => ({ x: cats[i + 1]!, y: i % 2 ? 20 : 21, label }));
  const cases: Array<[string, Spec, TidyRow[]]> = [
    ["line", { chartType: "line", title: "t", xAxisType: "temporal", yAxisPolicy: { min: 0 }, columns: { x: "x", value: "v" }, annotations: { points: timed } }, rowsOf(["x", "v"], ...years)],
    ["area", { chartType: "area", title: "t", xAxisType: "temporal", yAxisPolicy: { min: 0 }, columns: { x: "x", value: "v" }, annotations: { points: timed } }, rowsOf(["x", "v"], ...years)],
    ["dotplot", { chartType: "dotplot", title: "t", xAxisType: "categorical", yAxisPolicy: { min: 0 }, columns: { x: "x", value: "v" }, annotations: { points: placed } }, rowsOf(["x", "v"], ...cats.map((c, i) => [c, i % 2 ? 21 : 20]))],
    ["waterfall", { chartType: "waterfall", title: "t", xAxisType: "categorical", columns: { x: "x", value: "v" }, annotations: { points: placed.map((p) => ({ ...p, y: 24 })) } }, rowsOf(["x", "v"], ...cats.map((c) => [c, 3]))],
  ];
  for (const [name, spec, rows] of cases) it(name, () => {
    const points = (spec.annotations as { points: Array<{ label: string }> }).points;
    for (const [where, chart] of both(spec, rows)) {
      const centres = points.map((p) => labelBox(chart, p.label)).map((b) => (b.x0 + b.x1) / 2);
      // One label a point, in the points' order, a step apart across the plot, and no long leader.
      centres.slice(1).forEach((c, i) => expect(c - centres[i]!, where).toBeGreaterThan(20));
      expect(centres.at(-1)! - centres[0]!, where).toBeGreaterThan(220);
      for (const l of leaders(chart)) expect(Math.hypot(l.x1 - l.x0, l.y1 - l.y0), where).toBeLessThan(90);
    }
  });

  it("a crowd's points span at most 100px each way, however its labels chain", () => {
    const item = (x: number, y: number) => ({ x, y, w: 60, up: 5, down: 5, rows: 1, spots: [], clear: 6.6, marked: false, pinned: false });
    expect(calloutCrowds([0, 20, 40, 60, 100].map((x) => item(x, 0)), () => true)).toEqual([[0, 1, 2, 3, 4]]);
    expect(calloutCrowds([0, 20, 40, 60, 101].map((x) => item(x, 0)), () => true)).toEqual([]);
    // A chain runs on: the close ones are still a crowd, the far one is not in it.
    expect(calloutCrowds([0, 10, 20, 30, 40, 110].map((x) => item(x, 0)), () => true)).toEqual([[0, 1, 2, 3, 4]]);
  });
});

describe("a crowd on a dot plot", () => {
  // Close enough for a crowd on screen; the wider export spreads them to one by one.
  const cats = Array.from({ length: 50 }, (_, i) => `c${i}`);
  const rows = rowsOf(["x", "v"], ...cats.map((c, i) => [c, i % 2 ? 21 : 20]));
  const spec = { chartType: "dotplot", title: "t", xAxisType: "categorical", yAxisPolicy: { min: 0 }, columns: { x: "x", value: "v" }, annotations: { points: EVENTS.map((label, i) => ({ x: `c${15 + i}`, y: (15 + i) % 2 ? 21 : 20, label })) } };

  it("no leader runs through another marker, and no label is on one", () => {
    for (const [where, chart] of both(spec, rows)) {
      if (where === "live") expect(leaders(chart).length, where).toBe(5);
      const marks = dotsOf(chart);
      expect(marks, where).toHaveLength(50);
      for (const l of leaders(chart)) for (const m of marks) {
        if (Math.hypot(m.x - l.x1, m.y - l.y1) > 7.5) expect(distToSeg(m.x, m.y, l), where).toBeGreaterThan(4);
      }
      for (const label of EVENTS) for (const m of marks) {
        const b = labelBox(chart, label);
        expect(m.x > b.x0 - 3 && m.x < b.x1 + 3 && m.y > b.y0 - 3 && m.y < b.y1 + 3, `${where}: ${label}`).toBe(false);
      }
    }
  });
});

describe("a bar callout that cannot stand past its bar", () => {
  const bar = (orientation: string, points: Spec[]): Spec => ({ chartType: "bar", orientation, title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, yAxisPolicy: { min: 0, max: 100 }, annotations: { points } });
  const full = rowsOf(["c", "v"], ["A", 40], ["B", 100], ["C", 70]);

  it("two on a full bar: apart, live and export", () => {
    for (const orientation of ["vertical", "horizontal"]) for (const labels of [["Peak", "Second note"], ["Peak", "Second note", "Third"]]) {
      for (const [where, chart] of both(bar(orientation, labels.map((label) => ({ x: "B", y: 100, label }))), full)) {
        const bs = labels.map((l) => labelBox(chart, l));
        bs.forEach((a, i) => bs.slice(i + 1).forEach((b) => expect(boxesMeet(a, b), `${orientation} ${where}`).toBe(false)));
      }
    }
  });

  it("a held label keeps off a neighbouring bar's inside label", () => {
    const rows = rowsOf(["c", "v"], ["A", 100], ["B", 98], ["C", 100]);
    const s = bar("vertical", [{ x: "A", y: 100, label: "Peak A" }, { x: "C", y: 100, label: "Peak C" }, { x: "B", y: 100, label: "A label wide enough to span the bars on both sides of it", maxWidth: 400 }]);
    for (const [where, chart] of both(s, rows)) {
      const bs = [...chart.querySelectorAll("text")].filter((t) => /^(Peak|A label)/.test(t.textContent ?? "")).map((t) => labelBox(chart, t.textContent!));
      expect(bs.length, where).toBe(3);
      bs.forEach((a, i) => bs.slice(i + 1).forEach((b) => expect(boxesMeet(a, b), where).toBe(false)));
    }
  });

  it("one put above its bar stays at its `y`; one at the bar's end goes inside", () => {
    const rows = rowsOf(["c", "v"], ["A", 40], ["B", 60], ["C", 30]);
    for (const [where, chart] of both(bar("vertical", [{ x: "B", y: 97, label: "Target" }]), rows)) {
      const own = barRects(chart).sort((a, b) => a.x0 - b.x0)[1]!;
      expect(labelBox(chart, "Target").y1, where).toBeLessThan(own.y0 - 60);
    }
    const [near, just] = [97, 95].map((y) => labelBox(live(bar("vertical", [{ x: "B", y, label: "Target" }]), rows), "Target").y0);
    expect(Math.abs(near! - just!)).toBeLessThan(12);
    for (const [where, chart] of both(bar("vertical", [{ x: "B", y: 100, label: "Full" }]), full)) {
      const own = barRects(chart).sort((a, b) => a.x0 - b.x0)[1]!;
      expect(labelBox(chart, "Full").y0, where).toBeGreaterThan(own.y0 + 4);
    }
  });

  it("the axis grows by the same measure a callout is judged to fit by", () => {
    for (let v = 40; v <= 120; v += 1) for (const width of [430, 728]) {
      const rows = rowsOf(["c", "v"], ["A", v / 2], ["B", v], ["C", v / 3]);
      const s = { ...bar("horizontal", [{ x: "B", y: v, label: "Longest bar" }]), yAxisPolicy: { min: 0 } };
      const chart = live(s, rows, width);
      const own = barRects(chart).sort((a, b) => a.y0 - b.y0)[1]!;
      expect(labelBox(chart, "Longest bar").x0, `${v} at ${width}`).toBeGreaterThan(own.x1);
    }
    // At any height of block, a layout the axis is not asked to grow for fits.
    for (let top = 0; top < 40; top += 0.25) {
      const f: BarFrame = { left: 0, right: 200, top: 20, bottom: 220, domain: [0, 100] };
      const c = [{ cx: 100, y: 100 - top / 2, w: 50, h: 12 }];
      const spots = layoutBarCallouts(c, [], f);
      expect(barCalloutDomain(c, spots, f, { raise: true, lower: true }) == null, String(top)).toBe(barCalloutFits(c[0]!, spots[0]!, f));
    }
  });
});

describe("what counts as a mark under a leader's end", () => {
  const rows = rowsOf(["x", "v"], ...Array.from({ length: 11 }, (_, i) => [i, 2 + (i % 3)]));
  const pin = { label: "Here", dx: 40, dy: 40, connector: true };
  const s = (over: Spec): Spec => ({ chartType: "scatter", title: "t", xAxisType: "numeric", columns: { x: "x", value: "v" }, yAxisPolicy: { min: 0, max: 12 }, ...over });
  const dots = (chart: Element): number => chart.querySelectorAll('g[aria-label="callout point"] circle').length;
  const cases: Array<[string, Spec, number]> = [
    ["on an overlay's curve", s({ overlays: [{ fun: "8 - x / 5" }], annotations: { points: [{ x: 5, y: 7, ...pin }] } }), 0],
    ["on a yAxis reference line", s({ annotations: { yAxis: [{ y: 9 }], points: [{ x: 4.5, y: 9, ...pin }] } }), 0],
    ["on an xAxis reference line", s({ annotations: { xAxis: [{ x: 4.5 }], points: [{ x: 4.5, y: 9, ...pin }] } }), 0],
    ["beside them", s({ overlays: [{ fun: "8 - x / 5" }], annotations: { yAxis: [{ y: 11 }], xAxis: [{ x: 2 }], points: [{ x: 4.5, y: 9, ...pin }] } }), 1],
  ];
  for (const [name, spec, n] of cases) it(name, () => {
    for (const [where, chart] of both(spec, rows)) {
      expect(leaders(chart), where).toHaveLength(1);
      expect(dots(chart), where).toBe(n);
    }
  });
});

describe("where a callout inside its bar applies", () => {
  const spec = (y: number): Spec => ({ chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, yAxisPolicy: { min: 0, max: 100 }, annotations: { points: [{ x: "B", y, label: "Note" }] } });
  const rows = rowsOf(["c", "v"], ["A", 40], ["B", 99], ["C", 30]);
  const inside = (chart: Element): boolean => chart.querySelector('[class*="tbl-callout-inside"]') != null;

  it("at the end, short of it, or within 3px past it", () => {
    for (const [y, want] of [[99, true], [50, true], [99.3, true]] as Array<[number, boolean]>) {
      for (const [where, chart] of both(spec(y), rows)) expect(inside(chart), `${y} ${where}`).toBe(want);
    }
    const low = rowsOf(["c", "v"], ["A", 40], ["B", 90], ["C", 30]);
    for (const [where, chart] of both(spec(99), low)) expect(inside(chart), where).toBe(false);
  });

  it("a second on the bar stands past the first, 4px on", () => {
    const two = { ...spec(99), annotations: { points: [{ x: "B", y: 99, label: "One" }, { x: "B", y: 99, label: "Two" }] } };
    for (const [where, chart] of both(two, rows)) {
      expect(chart.querySelectorAll('[class*="tbl-callout-inside"]'), where).toHaveLength(2);
      const [a, b] = [labelBox(chart, "One"), labelBox(chart, "Two")];
      expect(b.y0 - a.y1, where).toBeGreaterThan(0);
      expect(b.y0 - a.y1, where).toBeLessThan(6);
    }
  });
});

describe("a fitted dumbbell with a callout", () => {
  const rows = rowsOf(["c", "s", "v"], ...["A", "B", "C", "D", "E", "F", "G", "H"].flatMap((c, i) => [[c, "one", i + 2], [c, "two", i + 5]]));
  const spec = (points: Spec[]): ChartSpec => ({ chartType: "dumbbell", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" }, annotations: { points } }) as unknown as ChartSpec;

  it("compresses as far as it did without one, so a frame that held the chart still does", () => {
    const callout = spec([{ x: "C", y: 7, label: "A note of\ntwo lines" }]);
    for (const maxHeight of [160, 200, 260, 320]) {
      expect(horizontalBarChartHeight(callout, rows, { maxHeight }), String(maxHeight)).toBeLessThanOrEqual(Math.max(maxHeight, horizontalBarChartHeight(spec([]), rows, { maxHeight })));
    }
    // Unfitted, the rows still take the label's height.
    expect(horizontalBarChartHeight(callout, rows, {})).toBeGreaterThan(horizontalBarChartHeight(spec([]), rows, {}));
  });
});



