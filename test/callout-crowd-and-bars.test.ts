// @vitest-environment jsdom
//
// Crowded callouts laid out in columns, what a leader ends on, callouts at a bar's end (wholly outside
// it or wholly inside), hover pills that keep off callouts, and a dumbbell's callouts beside their dots.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { computeChartHeight } from "../src/engine/live/chart-body";
import { attachSecondaryBandCursor, attachHighlightPills } from "../src/engine/crosshair";
import { contrastText } from "../src/engine/treemap-labels";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { translateOf } from "./helpers/geometry";
import { barRects, boxesMeet, chartOf, circles, labelBox, leaders, linePoints, segMeetsBox, textBox, type Box, type Seg } from "./helpers/callout-geometry";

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
const live = (spec: Spec, rows: TidyRow[], width = 728, height?: number): Element =>
  chartOf(renderChart(spec as unknown as ChartSpec, rows, { document, width, height: height ?? computeChartHeight(spec as unknown as ChartSpec, rows) }).svg);
const both = (spec: Spec, rows: TidyRow[]): Array<[string, Element]> => [
  ["live", live(spec, rows)],
  ["narrow", live(spec, rows, 520)],
  ["export", chartOf(buildExportSvg(spec as unknown as ChartSpec, rows))],
];

const RISING = rowsOf(["year", "value"], ...Array.from({ length: 21 }, (_, i) => [2000 + i, 10 + i / 2]));
const line = (points: Spec[]): Spec => ({ chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "year", value: "value" }, annotations: { points } });
const cross = (a: Seg, b: Seg): boolean => {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return (
    o(a.x0, a.y0, a.x1, a.y1, b.x0, b.y0) * o(a.x0, a.y0, a.x1, a.y1, b.x1, b.y1) < 0 &&
    o(b.x0, b.y0, b.x1, b.y1, a.x0, a.y0) * o(b.x0, b.y0, b.x1, b.y1, a.x1, a.y1) < 0
  );
};
const distToLine = (x: number, y: number, pts: Array<[number, number]>): number =>
  Math.min(...pts.slice(1).map(([bx, by], i) => {
    const [ax, ay] = pts[i]!;
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
  }));
/** Every leader ends at a marker on the line, or on a small dot drawn at its point. */
const expectEndsOnSomething = (chart: Element, where: string): void => {
  const pts = linePoints(chart)[0]!;
  for (const l of leaders(chart)) {
    const onDot = pointDots(chart).some((d) => Math.hypot(d.x - l.x1, d.y - l.y1) < 1);
    const atMarker = lineMarkers(chart).some((m) => Math.abs(Math.hypot(m.x - l.x1, m.y - l.y1) - 6.6) < 0.8 && distToLine(m.x, m.y, pts) < 1);
    expect(onDot || atMarker, `${where}: a leader ends at ${l.x1},${l.y1}, on nothing`).toBe(true);
  }
};
/** At most two columns, each flush on the edge its leaders leave, rows at least `gap` apart; no leader
 *  crosses another or runs through a label. */
const expectColumns = (chart: Element, labels: string[], gap: number, where: string): void => {
  const boxes = labels.map((l) => labelBox(chart, l));
  const edges = new Map<string, Array<Box>>();
  for (const b of boxes) {
    const key = b.anchor === "end" ? `end ${Math.round(b.x1)}` : `${b.anchor} ${Math.round(b.x0)}`;
    edges.set(key, [...(edges.get(key) ?? []), b]);
  }
  expect(edges.size, `${where}: ${[...edges.keys()].join(" / ")}`).toBeLessThanOrEqual(2);
  for (const col of edges.values()) {
    const ys = col.sort((a, b) => a.y0 - b.y0);
    for (let i = 1; i < ys.length; i++) expect(ys[i]!.y0 - ys[i - 1]!.y1, `${where}: gap in a column`).toBeGreaterThan(gap);
  }
  const ls = leaders(chart);
  expect(ls.length, where).toBe(labels.length);
  ls.forEach((a, i) => ls.slice(i + 1).forEach((b) => expect(cross(a, b), `${where}: leaders cross`).toBe(false)));
  for (const l of ls) for (const b of boxes) expect(segMeetsBox(l, b), `${where}: a leader through a label`).toBe(false);
  for (const b of boxes) for (const [i, p] of linePoints(chart)[0]!.entries()) {
    const q = linePoints(chart)[0]![i + 1];
    if (q) expect(segMeetsBox({ x0: p[0], y0: p[1], x1: q[0], y1: q[1] }, b), `${where}: a label on the line`).toBe(false);
  }
};

/** The small dots drawn at points that are on nothing. */
const pointDots = (chart: Element): Array<{ x: number; y: number; r: number }> =>
  [...chart.querySelectorAll('g[aria-label="callout point"] circle')].map((c) => {
    const [x, y] = translateOf(c);
    return { x: Number(c.getAttribute("cx")) + x, y: Number(c.getAttribute("cy")) + y, r: Number(c.getAttribute("r")) };
  });

describe("a crowd of callouts", () => {
  const crowd = Array.from({ length: 11 }, (_, i) => ({ x: String(2008 + (i % 3)), y: 14 + i / 10, label: `Label ${i}`, ...(i % 2 ? { connector: true } : {}) }));
  const seven = Array.from({ length: 7 }, (_, i) => ({ x: "2010", y: 15, label: `Four\nline\nlabel\nno. ${i}`, connector: true }));

  it("eleven on three years: two tidy columns, leaders in order, each ending on the line or a dot", () => {
    for (const [where, chart] of both(line(crowd), RISING)) {
      expectColumns(chart, crowd.map((p) => p.label), 5, where);
      expectEndsOnSomething(chart, where);
    }
  });

  it("seven four-line labels on one point: two columns, clear gaps, every leader to the point", () => {
    for (const [where, chart] of both(line(seven), RISING)) {
      expectColumns(chart, seven.map((p) => p.label), where === "narrow" ? 3 : 7, where);
      expectEndsOnSomething(chart, where);
      expect(lineMarkers(chart), where).toHaveLength(1);
    }
  });

  it("a column reads in the order of its points", () => {
    const pts = [18, 17, 16, 15, 14, 13].map((y, i) => ({ x: "2003", y, label: `P${i}`, connector: true }));
    for (const [where, chart] of both(line(pts), RISING)) {
      const byColumn = new Map<string, Array<[string, Box]>>();
      for (const p of pts) {
        const b = labelBox(chart, p.label);
        byColumn.set(b.anchor, [...(byColumn.get(b.anchor) ?? []), [p.label, b]]);
      }
      for (const col of byColumn.values()) {
        const down = [...col].sort((a, b) => a[1].y0 - b[1].y0).map(([l]) => l);
        expect(down, where).toEqual([...down].sort());
      }
    }
  });

  it("four near one another are not a crowd: placed as before", () => {
    const four = crowd.slice(0, 4);
    const edges = (chart: Element, points: typeof crowd): number =>
      new Set(points.map((p) => labelBox(chart, p.label)).map((b) => Math.round(b.anchor === "end" ? b.x1 : b.anchor === "start" ? b.x0 : (b.x0 + b.x1) / 2))).size;
    for (const [where, chart] of both(line(four), RISING)) expect(edges(chart, four), where).toBeGreaterThan(2);
    for (const [where, chart] of both(line(crowd.slice(0, 5)), RISING)) expect(edges(chart, crowd.slice(0, 5)), where).toBeLessThanOrEqual(2);
  });

  it("`connector: false` keeps a callout out of the columns, with no leader", () => {
    const points = seven.map((p, i) => ({ ...p, connector: i !== 3 }));
    for (const [where, chart] of both(line(points), RISING)) expect(leaders(chart), where).toHaveLength(6);
  });
});

/** The markers drawn where a leader ends on a line. */
const lineMarkers = (chart: Element): Array<{ x: number; y: number; r: number; fill: string; series: string | null }> =>
  [...chart.querySelectorAll('g[aria-label="callout marker"] circle')].map((c) => {
    const [x, y] = translateOf(c);
    const g = c.closest('g[aria-label="callout marker"]')!;
    expect(c.getAttribute("stroke") ?? g.getAttribute("stroke")).toBe("#ffffff");
    return { x: Number(c.getAttribute("cx")) + x, y: Number(c.getAttribute("cy")) + y, r: Number(c.getAttribute("r")), fill: (c.getAttribute("fill") ?? g.getAttribute("fill"))!, series: c.getAttribute("data-series") };
  });

describe("a leader that ends on a line ends in that line's marker", () => {
  const pin = { dx: 40, dy: 40, connector: true };
  const strokeOf = (chart: Element, series: string): string => {
    const p = chart.querySelector(`g[aria-label="line"] path[data-series="${series}"]`)!;
    return (p.getAttribute("stroke") ?? p.closest("g[stroke]")!.getAttribute("stroke"))!;
  };

  it("on the line exactly: engine-placed and pinned, in the line's colour, the leader 6.6px short of it", () => {
    for (const p of [{ x: "2010", y: 15, label: "On" }, { x: "2010", y: 15, label: "On", color: "#aa0000", ...pin }]) {
      for (const [where, chart] of both(line([p]), RISING)) {
        const px = linePoints(chart)[0]![10]!;
        const [m, ...more] = lineMarkers(chart);
        expect(more, where).toEqual([]);
        expect(m!.r, where).toBe(3.6);
        expect(m!.fill, where).toBe(strokeOf(chart, ""));
        expect(Math.hypot(m!.x - px[0], m!.y - px[1]), where).toBeLessThan(0.8);
        const [l] = leaders(chart);
        expect(Math.abs(Math.hypot(l!.x1 - px[0], l!.y1 - px[1]) - 6.6), where).toBeLessThan(0.8);
        expect(pointDots(chart), where).toEqual([]);
      }
    }
  });

  it("a little off the line: at the line's data point there, one marker for two such callouts", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 14.95, label: "Under", ...pin }, { x: "2010", y: 15.05, label: "Over", ...pin, dx: -40 }]), RISING)) {
      const px = linePoints(chart)[0]![10]!;
      expect(leaders(chart), where).toHaveLength(2);
      const [m, ...more] = lineMarkers(chart);
      expect(more, where).toEqual([]);
      expect(Math.hypot(m!.x - px[0], m!.y - px[1]), where).toBeLessThan(0.8);
    }
  });

  it("eleven round three data points: one marker to a data point, none overlapping", () => {
    const crowd = Array.from({ length: 11 }, (_, i) => ({ x: String(2008 + (i % 3)), y: 14 + i / 10, label: `Label ${i}` }));
    for (const [where, chart] of both(line(crowd), RISING)) {
      const ms = lineMarkers(chart);
      expect(ms.length, where).toBeGreaterThan(1);
      const pts = linePoints(chart)[0]!;
      for (const m of ms) expect(Math.min(...pts.map(([x, y]) => Math.hypot(m.x - x, m.y - y))), where).toBeLessThan(0.8);
      // No leader runs through another callout's dot or marker.
      for (const l of leaders(chart)) for (const m of [...ms, ...pointDots(chart)]) {
        if (Math.hypot(m.x - l.x1, m.y - l.y1) > 7.5) expect(distToLine(m.x, m.y, [[l.x0, l.y0], [l.x1, l.y1]]), where).toBeGreaterThan(m.r + 0.4);
      }
      ms.forEach((a, i) => ms.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y), where).toBeGreaterThan(7.2)));
    }
  });

  it("each takes its own line's colour, also where two lines meet", () => {
    const rows = rowsOf(["year", "s", "value"], ...Array.from({ length: 11 }, (_, i) => [[2000 + i, "Up", i], [2000 + i, "Down", 10 - i]]).flat());
    const s = { ...line([{ x: "2008", y: 8, label: "A", ...pin, dy: -40 }, { x: "2008", y: 2, label: "B", ...pin }, { x: "2005", series: "Down", label: "C", ...pin }]), columns: { x: "year", series: "s", value: "value" } };
    for (const [where, chart] of both(s, rows)) {
      const ms = lineMarkers(chart);
      expect(ms.map((m) => m.series), where).toEqual(["Up", "Down", "Down"]);
      for (const m of ms) expect(m.fill, where).toBe(strokeOf(chart, m.series!));
    }
  });

  it("none where the chart draws its own points, where there is no leader, or off the line", () => {
    const off = { x: "2004", y: 18, label: "Off", ...pin };
    const cases: Array<[string, Spec]> = [
      ["points", { ...line([{ x: "2010", y: 15, label: "P", ...pin }, { x: "2010", y: 15.05, label: "Q" }]), points: true }],
      ["no leader", line([{ x: "2010", y: 15, label: "N", connector: false }, { x: "2008", y: 14, label: "M", dx: 40, dy: 40 }])],
      ["off", line([off])],
    ];
    for (const [name, s] of cases) for (const [where, chart] of both(s, RISING)) {
      expect(lineMarkers(chart), `${name} ${where}`).toEqual([]);
      if (name === "points") expect(chart.querySelectorAll('g[aria-label="dot"] > *'), where).toHaveLength(RISING.length);
    }
  });

  it("3.3px in a pane, live and export", () => {
    const rows = rowsOf(["year", "g", "value"], ...["One", "Two"].flatMap((g) => Array.from({ length: 11 }, (_, i) => [2000 + i, g, i])));
    const s = { ...line([{ x: "2005", y: 5, facet: "One", label: "In One", ...pin }]), columns: { x: "year", value: "value", facet: "g" }, small_multiples: { columns: 2 } } as unknown as ChartSpec;
    const panes: Array<[string, Element[]]> = [
      ["live", renderFigure(s, rows, { document, width: 640, gridWidth: 640, height: 240 }).panes.map((p) => p.svg!)],
      ["export", [...buildExportSvg(s, rows).querySelectorAll('svg[class^="tblchart-p"]')]],
    ];
    for (const [where, ps] of panes) expect(ps.map((p) => lineMarkers(p).map((m) => m.r)), where).toEqual([[3.3], []]);
  });
});

describe("what a leader ends on", () => {
  it("a point a few px off the line: the leader ends at the line's marker, with no dot", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 15.08, label: "Near", dx: 40, dy: 40, connector: true }]), RISING)) {
      expect(leaders(chart), where).toHaveLength(1);
      expect(pointDots(chart), where).toHaveLength(0);
      const l = leaders(chart)[0]!;
      const [m] = lineMarkers(chart);
      expect(Math.abs(Math.hypot(l.x1 - m!.x, l.y1 - m!.y) - 6.6), where).toBeLessThan(0.8);
      expect(distToLine(m!.x, m!.y, linePoints(chart)[0]!), where).toBeLessThan(1);
    }
  });

  it("a point on nothing: a small dot there, in the callout's colour", () => {
    for (const [where, chart] of both(line([{ x: "2004", y: 18, label: "Off", dx: 40, dy: 30, connector: true, color: "#aa0000" }]), RISING)) {
      const [l] = leaders(chart);
      const [d, ...more] = pointDots(chart);
      expect(more, where).toEqual([]);
      expect(d!.r, where).toBe(2);
      expect(Math.hypot(d!.x - l!.x1, d!.y - l!.y1), where).toBeLessThan(0.8);
      expect(chart.querySelector('g[aria-label="callout point"]')!.outerHTML, where).toContain("#aa0000");
    }
  });

  it("no dot where there is no leader, nor inside a bar, an area or at a marker", () => {
    const cat = rowsOf(["c", "v"], ["A", 3], ["B", 5], ["C", 8]);
    const pin = { label: "Pin", dx: 50, dy: 30, connector: true };
    const cases: Array<[string, Spec, TidyRow[], number]> = [
      ["no leader", line([{ x: "2004", y: 18, label: "Off" }]), RISING, 0],
      ["bar", { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: [{ x: "B", y: 5, ...pin }] } }, cat, 0],
      ["above a bar", { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: [{ x: "A", y: 6, ...pin }] } }, cat, 1],
      ["area", { ...line([{ x: "2005", y: 5, ...pin }]), chartType: "area" }, RISING, 0],
      ["above an area", { ...line([{ x: "2005", y: 17, ...pin }]), chartType: "area" }, RISING, 1],
      ["waterfall", { chartType: "waterfall", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: [{ x: "B", y: 6, ...pin }] } }, cat, 0],
      ["histogram", { chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x0: "a", x1: "b", value: "n" }, annotations: { points: [{ x: 15, y: 9, ...pin }] } }, rowsOf(["a", "b", "n"], [0, 10, 8], [10, 20, 12], [20, 30, 5]), 0],
    ];
    for (const [name, s, rows, n] of cases) for (const [where, chart] of both(s, rows)) expect(pointDots(chart), `${name} ${where}`).toHaveLength(n);
  });
});

describe("a bar callout is wholly outside its bar's end or wholly inside it", () => {
  const PANES = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["One", "Mid", 5], ["Two", "Top", 7], ["Two", "Mid", 3]);
  const panes = (points: Spec[], extra: Spec = {}): Spec => ({ chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", facet: "g" }, annotations: { points }, ...extra });
  const paneCharts = (spec: Spec, rows: TidyRow[]): Array<[string, Element[]]> => [
    ["live", renderFigure(spec as unknown as ChartSpec, rows, { document, width: 728, gridWidth: 728, height: 90 }).panes.map((p) => chartOf(p.svg!))],
    ["export", [...buildExportSvg(spec as unknown as ChartSpec, rows).querySelectorAll('svg[class^="tblchart-p"]')]],
  ];
  /** Which bar the label is level with, and whether it stands outside its end or inside. */
  const standing = (chart: Element, label: string): { side: "outside" | "inside" | "across"; bar: Box; box: Box } => {
    const box = labelBox(chart, label);
    const bar = barRects(chart).find((r) => (box.y0 + box.y1) / 2 > r.y0 && (box.y0 + box.y1) / 2 < r.y1)!;
    const side = box.x0 >= bar.x1 + 4 ? "outside" : box.x1 <= bar.x1 - 4 && box.x0 >= bar.x0 && box.y0 >= bar.y0 - 0.5 && box.y1 <= bar.y1 + 0.5 ? "inside" : "across";
    return { side, bar, box };
  };
  const groupOf = (chart: Element, label: string): Element => [...chart.querySelectorAll("text")].find((t) => t.textContent === label)!.parentElement!;

  it("horizontal panes: inside its bar, 6px from the end, legible, where the pane has no room", () => {
    for (const [where, ps] of paneCharts(panes([{ x: "Top", y: 9, label: "Only in One", facet: "One" }, { x: "Mid", y: 5, label: "Everywhere" }]), PANES)) {
      const only = standing(ps[0]!, "Only in One");
      expect(only.side, where).toBe("inside");
      expect(only.bar.x1 - only.box.x1, where).toBeGreaterThan(4.5);
      expect(only.bar.x1 - only.box.x1, where).toBeLessThan(8);
      const g = groupOf(ps[0]!, "Only in One");
      const fill = ps[0]!.querySelector('g[aria-label="bar"] rect')!.getAttribute("fill") ?? ps[0]!.querySelector('g[aria-label="bar"]')!.getAttribute("fill")!;
      expect(g.getAttribute("fill"), where).toBe(contrastText(fill));
      expect(g.getAttribute("stroke"), `${where}: no white halo on the fill`).toBeNull();
      for (const p of ps) expect(standing(p, "Everywhere").side, where).not.toBe("across");
    }
  });

  it("too short a bar to hold it: wrapped narrower until it fits outside", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 10], ["One", "Mid", 5], ["Two", "Top", 10], ["Two", "Mid", 5]);
    for (const [where, ps] of paneCharts(panes([{ x: "Mid", y: 5, label: "A longish note on the middle bar here" }]), rows)) {
      for (const p of ps) {
        const t = [...p.querySelectorAll("text")].find((x) => (x.textContent ?? "").startsWith("A longish"))!;
        expect(t.querySelectorAll("tspan").length, where).toBeGreaterThan(1);
        const b = textBox(t);
        const bar = barRects(p)[1]!;
        expect(b.x0, where).toBeGreaterThan(bar.x1 + 4);
        expect(b.x1, where).toBeLessThanOrEqual(Number(p.getAttribute("width")));
      }
    }
  });

  it("a pinned axis: vertical and horizontal bars and stacks never straddle the end", () => {
    const cat = rowsOf(["c", "s", "v"], ["A", "p", 6], ["B", "p", 10], ["C", "p", 4]);
    for (const chartType of ["bar", "stacked"]) for (const orientation of ["vertical", "horizontal"]) {
      const s = { chartType, orientation, title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", ...(chartType === "stacked" ? { series: "s" } : {}) }, yAxisPolicy: { min: 0, max: 10 }, annotations: { points: [{ x: "B", y: 10, label: "Peak" }] } };
      for (const [where, chart] of both(s, cat)) {
        const b = labelBox(chart, "Peak");
        const bar = barRects(chart).find((r) => (orientation === "vertical" ? r.x0 < (b.x0 + b.x1) / 2 && r.x1 > (b.x0 + b.x1) / 2 : r.y0 < (b.y0 + b.y1) / 2 && r.y1 > (b.y0 + b.y1) / 2))!;
        const depth = orientation === "vertical" ? b.y0 - bar.y0 : bar.x1 - b.x1;
        expect(depth, `${chartType} ${orientation} ${where}`).toBeGreaterThan(4);
        expect(depth, `${chartType} ${orientation} ${where}`).toBeLessThan(9);
      }
    }
  });
});

describe("inside a stack", () => {
  const rows = rowsOf(["c", "s", "v"], ["A", "p", 6], ["A", "q", 4], ["B", "p", 3], ["B", "q", 3]);
  const stack = (extra: Spec = {}): Spec => ({ chartType: "stacked", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" }, yAxisPolicy: { min: 0, max: 10 }, annotations: { points: [{ x: "A", y: 10, label: "Peak" }] }, ...extra });

  it("the label stands in the outermost segment", () => {
    for (const [where, chart] of both(stack(), rows)) {
      const b = labelBox(chart, "Peak");
      const last = barRects(chart).filter((r) => r.y0 < (b.y0 + b.y1) / 2 && r.y1 > (b.y0 + b.y1) / 2).sort((p, q) => q.x1 - p.x1)[0]!;
      expect(b.x0, where).toBeGreaterThan(last.x0);
      expect(b.x1, where).toBeLessThan(last.x1 - 4);
    }
  });

  it("but not where the segments print their values: the label is held at the frame's edge", () => {
    for (const [where, chart] of both(stack({ valueLabels: { show: true } }), rows)) {
      expect(chart.querySelector('[class*="tbl-callout-inside"]'), where).toBeNull();
    }
    for (const [where, chart] of both(stack(), rows)) expect(chart.querySelector('[class*="tbl-callout-inside"]'), where).not.toBeNull();
  });
});

describe("an engine-placed callout on a vertical bar", () => {
  it("is centred over its own bar, with no leader, `connector` or not", () => {
    const rows = rowsOf(["c", "v"], ["A", 3], ["B", 5], ["C", 8], ["D", 4]);
    for (const connector of [undefined, true]) {
      const s = { chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: ["A", "B", "C", "D"].map((x, i) => ({ x, y: [3, 5, 8, 4][i], label: `Note ${x}`, ...(connector ? { connector } : {}) })) } };
      for (const [where, chart] of both(s, rows)) {
        expect(leaders(chart), where).toEqual([]);
        const bars = barRects(chart).sort((a, b) => a.x0 - b.x0);
        ["A", "B", "C", "D"].forEach((c, i) => {
          const b = labelBox(chart, `Note ${c}`);
          expect((b.x0 + b.x1) / 2, where).toBeCloseTo((bars[i]!.x0 + bars[i]!.x1) / 2, -0.3);
          expect(b.y1, where).toBeLessThan(bars[i]!.y0);
          for (const r of bars) expect(boxesMeet(b, r), where).toBe(false);
        });
      }
    }
  });
});

describe("a histogram callout with `connector: true` that stands off its point", () => {
  const rows = rowsOf(["x"], ...[0, 1.5, 1.6, 2.2, 2.4, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5].map((v) => [v]));
  const binRects = (chart: Element): Box[] =>
    [...chart.querySelectorAll('g[aria-label="rect"] rect')]
      .map((el) => {
        const n = (k: string): number => Number(el.getAttribute(k));
        const [x, y] = translateOf(el);
        return { x0: n("x") + x, x1: n("x") + n("width") + x, y0: n("y") + y, y1: n("y") + n("height") + y };
      })
      .sort((p, q) => p.x0 - q.x0);
  const hist = (points: Spec[]): Spec => ({ chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x: "x" }, histogram: { binWidth: 1 }, annotations: { points } });
  const clear = (chart: Element, labels: string[], where: string): void => {
    const boxes = labels.map((l) => labelBox(chart, l));
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(boxesMeet(a, b), where).toBe(false)));
    for (const l of leaders(chart)) for (const b of boxes) expect(segMeetsBox(l, b), `${where}: a leader through a label`).toBe(false);
    expect(binRects(chart).length, where).toBe(5);
    for (const r of binRects(chart)) for (const b of boxes) expect(boxesMeet(b, r), `${where}: a label on a bin`).toBe(false);
  };

  it("two on one point: each has a leader to it, through neither label", () => {
    const s = hist([{ x: "2.5", y: 3.5, label: "First", connector: true }, { x: "2.5", y: 3.5, label: "Second", connector: true }]);
    for (const [where, chart] of both(s, rows)) {
      const ls = leaders(chart);
      expect(ls, where).toHaveLength(2);
      expect(Math.hypot(ls[0]!.x1 - ls[1]!.x1, ls[0]!.y1 - ls[1]!.y1), where).toBeLessThan(1);
      clear(chart, ["First", "Second"], where);
    }
  });

  it("one lifted over a taller bin beside it: a straight leader down to its point", () => {
    const s = hist([{ x: "2.5", y: 3, label: "A label wide enough to span the next bin over", connector: true }]);
    for (const [where, chart] of both(s, rows)) {
      const t = [...chart.querySelectorAll("text")].find((x) => (x.textContent ?? "").startsWith("A label"))!;
      const b = textBox(t);
      const own = binRects(chart)[2]!;
      const [l, ...more] = leaders(chart);
      expect(more, where).toEqual([]);
      expect(l!.x0, where).toBeCloseTo(l!.x1, 1);
      expect(l!.y0 - b.y1, where).toBeLessThan(4);
      expect(Math.abs(l!.y1 - own.y0), where).toBeLessThan(1);
      expect(pointDots(chart), where).toEqual([]);
    }
  });

  it("without `connector: true` they stack with no leader, as before", () => {
    const s = hist([{ x: "2.5", y: 3.5, label: "First" }, { x: "2.5", y: 3.5, label: "Second" }]);
    for (const [where, chart] of both(s, rows)) {
      expect(leaders(chart), where).toEqual([]);
      clear(chart, ["First", "Second"], where);
    }
  });
});

describe("hover pills keep off callouts", () => {
  const cat = rowsOf(["c", "s", "v"], ["Top", "p", 9], ["Mid", "p", 5], ["Low", "p", 3]);
  const pillBoxes = (svg: Element): Box[] =>
    [...svg.querySelectorAll("rect.tbl-coord-pill")].map((r) => {
      const n = (k: string): number => Number(r.getAttribute(k));
      return { x0: n("x"), x1: n("x") + n("width"), y0: n("y"), y1: n("y") + n("height") };
    });
  const points = [{ x: "Top", y: 9, label: "Top note" }, { x: "Mid", y: 5, label: "A note" }, { x: "Low", y: 3, label: "Low pinned", dx: 40, dy: 0, connector: true }];
  for (const chartType of ["bar", "stacked"]) for (const orientation of ["vertical", "horizontal"]) for (const pinned of [false, true]) {
    it(`${orientation} ${chartType}${pinned ? ", axis pinned at the data" : ""}`, () => {
      const s = { chartType, orientation, title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", ...(chartType === "stacked" ? { series: "s" } : {}) }, ...(pinned ? { yAxisPolicy: { min: 0, max: 9 } } : {}), annotations: { points } };
      const svg = renderChart(s as unknown as ChartSpec, cat, { document, width: 640, height: orientation === "vertical" ? 340 : 160 }).svg as unknown as SVGSVGElement;
      const chart = chartOf(svg) as SVGSVGElement;
      const series = chartType === "stacked" ? "p" : "";
      const opts = { rows: cat.map((r) => ({ _xc: r.c as string, series, _y: Number(r.v) })), isStacked: chartType === "stacked", horizontal: orientation === "horizontal", categories: ["Top", "Mid", "Low"] };
      const notes = points.map((p) => labelBox(chart, p.label));
      const drive = attachSecondaryBandCursor(chart, opts);
      for (const c of ["Top", "Mid", "Low"]) {
        drive(c, true);
        const pills = pillBoxes(chart);
        expect(pills, c).toHaveLength(1);
        for (const p of pills) for (const n of notes) expect(boxesMeet(p, n), `hover ${c}: the pill on a callout`).toBe(false);
      }
      drive(null);
      const legend = attachHighlightPills(chart, { ...opts, chartType: chartType as "bar" | "stacked" });
      legend.setActive(new Set([series]));
      expect(pillBoxes(chart)).toHaveLength(3);
      for (const p of pillBoxes(chart)) for (const n of notes) expect(boxesMeet(p, n), "legend pills on a callout").toBe(false);
    });
  }
  it("with no callout on the chart a pill sits where it did: 6px past the bar's end", () => {
    const s = { chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" } };
    const chart = chartOf(renderChart(s as unknown as ChartSpec, cat, { document, width: 640, height: 160 }).svg) as SVGSVGElement;
    attachSecondaryBandCursor(chart, { rows: cat.map((r) => ({ _xc: r.c as string, series: "", _y: Number(r.v) })), horizontal: true, categories: ["Top", "Mid", "Low"] })("Low", true);
    const low = barRects(chart).at(-1)!;
    expect(pillBoxes(chart)[0]!.x0).toBeGreaterThan(low.x1);
    expect(pillBoxes(chart)[0]!.x0).toBeLessThan(low.x1 + 6);
  });
});

describe("a dumbbell's engine-placed callout", () => {
  const db = (points: Spec[], extra: Spec = {}): Spec => ({ chartType: "dumbbell", title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" }, annotations: { points }, ...extra });
  const ONE = rowsOf(["c", "s", "v"], ["G", "A", 10], ["G", "B", 11]);
  const THREE = rowsOf(["c", "s", "v"], ["F", "A", 3], ["F", "B", 8], ["G", "A", 10], ["G", "B", 11], ["H", "A", 9], ["H", "B", 14]);
  /** The dot nearest the label is the one it names, and it is close to it. */
  const expectBesideOwnDot = (chart: Element, label: string, own: { x: number; y: number }, where: string): void => {
    const b = labelBox(chart, label);
    const dist = (d: { x: number; y: number }): number => Math.hypot(d.x - Math.min(Math.max(d.x, b.x0), b.x1), d.y - Math.min(Math.max(d.y, b.y0), b.y1));
    const sorted = [...circles(chart)].sort((p, q) => dist(p) - dist(q));
    expect(Math.hypot(sorted[0]!.x - own.x, sorted[0]!.y - own.y), `${where}: "${label}" is nearest another dot`).toBeLessThan(1);
    expect(dist(own), `${where}: "${label}" stands off its dot`).toBeLessThan(12);
    expect(leaders(chart), where).toEqual([]);
  };

  it("one row with a gap label: over its own dot, no leader, with `connector: true` too", () => {
    for (const connector of [undefined, true]) {
      const s = db([{ x: "G", y: 11, label: "Target", ...(connector ? { connector } : {}) }], { gap_annotation: true, yAxisPolicy: { min: 0, max: 20 } });
      for (const [where, chart] of both(s, ONE)) {
        const [, b] = [...circles(chart)].sort((p, q) => p.x - q.x);
        expectBesideOwnDot(chart, "Target", b!, where);
        const gap = textBox([...chart.querySelectorAll("text")].find((t) => t.textContent!.startsWith("Δ"))!);
        expect(boxesMeet(labelBox(chart, "Target"), gap), where).toBe(false);
      }
    }
  });

  it("rows of a chart with one take the height a label needs, live and in the export", () => {
    const plain = db([], { annotations: undefined });
    const noted = db([{ x: "G", y: 11, label: "Two\nlines" }], { gap_annotation: true });
    const h = (s: Spec, rows: TidyRow[]): number => computeChartHeight(s as unknown as ChartSpec, rows);
    expect(h(noted, THREE)).toBeGreaterThan(h(plain, THREE));
    const pitch = (chart: Element): number => {
      const ys = [...new Set(circles(chart).map((d) => Math.round(d.y)))].sort((a, b) => a - b);
      return ys[1]! - ys[0]!;
    };
    for (const [where, chart] of both(noted, THREE)) {
      expect(pitch(chart), where).toBeGreaterThanOrEqual(38);
      const dotB = circles(chart).filter((d) => Math.abs(d.y - [...circles(chart)].sort((a, b) => a.y - b.y)[2]!.y) < 1).sort((a, b) => b.x - a.x)[0]!;
      expectBesideOwnDot(chart, "Two\nlines", dotB, where);
    }
  });

  it("each side: a left dot's label goes left, a middle dot's over or under it", () => {
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 5], ["G", "M", 10], ["G", "B", 15], ["H", "A", 6], ["H", "M", 9], ["H", "B", 13]);
    for (const [where, chart] of both(db([{ x: "G", y: 5, label: "Left" }, { x: "G", y: 15, label: "Right" }, { x: "H", y: 9, label: "Middle" }]), rows)) {
      const row = (y: number) => circles(chart).filter((d) => Math.abs(d.y - y) < 1).sort((a, b) => a.x - b.x);
      const ys = [...new Set(circles(chart).map((d) => d.y))].sort((a, b) => a - b);
      const [l, , r] = row(ys[0]!);
      expectBesideOwnDot(chart, "Left", l!, where);
      expect(labelBox(chart, "Left").x1, where).toBeLessThan(l!.x);
      expectBesideOwnDot(chart, "Right", r!, where);
      expect(labelBox(chart, "Right").x0, where).toBeGreaterThan(r!.x);
      const m = row(ys[1]!)[1]!;
      expectBesideOwnDot(chart, "Middle", m, where);
    }
  });

  it("vertical: over the top dot, under the bottom one, beside a middle one", () => {
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 5], ["G", "M", 10], ["G", "B", 15], ["H", "A", 6], ["H", "M", 9], ["H", "B", 13]);
    for (const [where, chart] of both(db([{ x: "G", y: 5, label: "Low" }, { x: "G", y: 10, label: "Mid" }, { x: "G", y: 15, label: "High" }], { orientation: "vertical" }), rows)) {
      const col = circles(chart).filter((d) => d.x === Math.min(...circles(chart).map((q) => q.x))).sort((a, b) => a.y - b.y);
      expectBesideOwnDot(chart, "High", col[0]!, where);
      expect(labelBox(chart, "High").y1, where).toBeLessThan(col[0]!.y);
      expectBesideOwnDot(chart, "Mid", col[1]!, where);
      expectBesideOwnDot(chart, "Low", col[2]!, where);
      expect(labelBox(chart, "Low").y0, where).toBeGreaterThan(col[2]!.y);
    }
  });

  it("one the author pinned keeps its leader with `connector: true`", () => {
    for (const [where, chart] of both(db([{ x: "G", y: 11, label: "Pinned", dx: 60, dy: 0, connector: true }], { yAxisPolicy: { min: 0, max: 20 } }), ONE)) expect(leaders(chart), where).toHaveLength(1);
  });
});
