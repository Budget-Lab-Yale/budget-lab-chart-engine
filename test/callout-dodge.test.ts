// @vitest-environment jsdom
//
// Callouts keep clear of what the chart draws: the marker a callout points at, the line it sits on,
// the bars of a horizontal chart, the other callouts and their leaders. Geometry is read off the SVG,
// on the live render and on the PNG export (buildExportSvg re-renders from the spec).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { mountChart } from "../src/engine/render-live";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, boxesMeet, boxMeetsDisk, chartOf, circles, labelBox, leaders, linePoints, segMeetsBox, textBox } from "./helpers/callout-geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

type Spec = Record<string, unknown>;
type Point = Record<string, unknown> & { label: string };
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const live = (spec: Spec, rows: TidyRow[], width = 640, height = 340): Element =>
  chartOf(renderChart(spec as unknown as ChartSpec, rows, { document, width, height }).svg);
const both = (spec: Spec, rows: TidyRow[], height?: number): Array<[string, Element]> => [
  ["live", live(spec, rows, 640, height)],
  ["export", chartOf(buildExportSvg(spec as unknown as ChartSpec, rows))],
];
/** No two labels meet and no leader runs through a label. */
const expectClear = (chart: Element, labels: string[], where: string): void => {
  const boxes = labels.map((l) => labelBox(chart, l));
  boxes.forEach((a, i) => {
    for (let j = i + 1; j < boxes.length; j++) expect(boxesMeet(a, boxes[j]!), `${where}: "${labels[i]}" on "${labels[j]}"`).toBe(false);
    for (const s of leaders(chart)) expect(segMeetsBox(s, a), `${where}: a leader through "${labels[i]}"`).toBe(false);
  });
};

describe("a callout clears the marker it points at", () => {
  const DUMBBELL = rowsOf(["c", "s", "v"], ["North", "A", 12], ["North", "B", 30], ["South", "A", 18], ["South", "B", 22], ["East", "A", 5], ["East", "B", 41], ["West", "A", 27], ["West", "B", 35]);
  const dumbbell = (points: Point[], extra: Spec = {}): Spec => ({
    chartType: "dumbbell", title: "t", xAxisType: "categorical", orientation: "vertical",
    columns: { category: "c", value: "v", series: "s" }, annotations: { points }, ...extra,
  });

  it("on a vertical dumbbell, one callout on a dot covers no dot", () => {
    for (const [where, chart] of both(dumbbell([{ x: "South", series: "B", label: "South B" }]), DUMBBELL)) {
      const b = labelBox(chart, "South B");
      expect(circles(chart).length, where).toBe(8);
      for (const d of circles(chart)) expect(boxMeetsDisk(b, d), `${where} dot at ${d.x},${d.y}`).toBe(false);
    }
  });

  it("two on one stem go to its two ends: neither covers a dot, the stem or the other", () => {
    const labels = ["South A label", "South B label"];
    for (const [where, chart] of both(dumbbell([{ x: "South", series: "A", label: labels[0]! }, { x: "South", series: "B", label: labels[1]! }]), DUMBBELL)) {
      expectClear(chart, labels, where);
      const [a, b] = labels.map((l) => labelBox(chart, l));
      for (const d of circles(chart)) expect(boxMeetsDisk(a!, d) || boxMeetsDisk(b!, d), where).toBe(false);
      expect(b!.y1, where).toBeLessThan(a!.y0); // B is the higher dot
    }
  });

  it("on a horizontal dumbbell the label sits beside its dot, level with it", () => {
    for (const [where, chart] of both(dumbbell([{ x: "East", series: "B", label: "East B" }], { orientation: undefined }), DUMBBELL)) {
      const b = labelBox(chart, "East B");
      const rightmost = circles(chart).reduce((m, d) => (d.x > m.x ? d : m));
      expect(b.x0, where).toBeGreaterThan(rightmost.x + rightmost.r);
      expect(b.x0 - rightmost.x, where).toBeLessThan(rightmost.r + 6);
      expect(Math.abs((b.y0 + b.y1) / 2 - rightmost.y), where).toBeLessThan(2.5);
    }
  });

  it("on a scatter, a lone callout clears its own dot, with no leader", () => {
    const rows = rowsOf(["x", "y", "k"], [0, 0, "a"], [5, 5, "mid"], [10, 10, "b"]);
    const spec = { chartType: "scatter", title: "t", xAxisType: "numeric", columns: { x: "x", value: "y", point_label: "k" }, annotations: { points: [{ point: "mid", label: "Middle" }] } };
    for (const [where, chart] of both(spec, rows)) {
      const b = labelBox(chart, "Middle");
      for (const d of circles(chart)) expect(boxMeetsDisk(b, d), where).toBe(false);
      expect(leaders(chart), where).toEqual([]);
    }
  });
});

describe("a callout on a line stands clear of it, joined to its point by a leader", () => {
  const YEARS = rowsOf(["time", "value"], ...Array.from({ length: 21 }, (_, i) => [2000 + i, 10 + i / 2]));
  const line = (points: Point[], extra: Spec = {}): Spec => ({ chartType: "line", title: "t", xAxisType: "temporal", columns: { x: "time", value: "value" }, annotations: { points }, ...extra });
  /** The line's px at an x, off its drawn path. */
  const yOn = (chart: Element, x: number): number => {
    const p = linePoints(chart)[0]!;
    const i = Math.max(1, p.findIndex((q) => q[0] >= x));
    const [a, b] = [p[i - 1]!, p[i]!];
    return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
  };
  const clearOfLine = (chart: Element, label: string): boolean => {
    const b = labelBox(chart, label);
    for (let x = b.x0; x <= b.x1; x += 0.5) {
      const y = yOn(chart, x);
      if (y > b.y0 && y < b.y1) return false;
    }
    return true;
  };

  it("draws the leader with `connector` omitted, from beside the label to just short of the line", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 15, label: "On the line" }]), YEARS)) {
      expect(clearOfLine(chart, "On the line"), where).toBe(true);
      const [s, ...rest] = leaders(chart);
      expect(rest, where).toEqual([]);
      expect(s, where).toBeDefined();
      const px = linePoints(chart)[0]![10]!;
      expect(Math.abs(Math.hypot(s!.x1 - px[0], s!.y1 - px[1]) - 6.6), where).toBeLessThan(0.8);
      const b = labelBox(chart, "On the line");
      expect(Math.hypot(Math.max(b.x0 - s!.x0, 0, s!.x0 - b.x1), Math.max(b.y0 - s!.y0, 0, s!.y0 - b.y1)), where).toBeLessThan(6);
    }
  });

  it("`connector: false` keeps the label off the line and draws no leader", () => {
    const chart = live(line([{ x: "2010", y: 15, label: "Quiet", connector: false }]), YEARS);
    expect(clearOfLine(chart, "Quiet")).toBe(true);
    expect(leaders(chart)).toEqual([]);
  });

  it("works on a categorical x-axis too", () => {
    const rows = rowsOf(["time", "value"], ["Q1", 1], ["Q2", 2], ["Q3", 3], ["Q4", 4]);
    for (const [where, chart] of both(line([{ x: "Q2", y: 2, label: "Second" }], { xAxisType: "categorical" }), rows)) {
      expect(clearOfLine(chart, "Second"), where).toBe(true);
      const [s] = leaders(chart);
      const px = linePoints(chart)[0]![1]!;
      expect(Math.abs(Math.hypot(s!.x1 - px[0], s!.y1 - px[1]) - 6.6), where).toBeLessThan(0.8);
    }
  });

  it("free text away from every line keeps its place and draws no leader", () => {
    const chart = live(line([{ x: "2010", y: 19, label: "Free" }]), YEARS);
    const pinned = live(line([{ x: "2010", y: 19, label: "Free", dy: 6 }]), YEARS);
    expect(labelBox(chart, "Free")).toEqual(labelBox(pinned, "Free"));
    expect(leaders(chart)).toEqual([]);
  });

  it("in a crowd on one stretch of line, no leader runs through a label and no labels meet", () => {
    const labels = Array.from({ length: 11 }, (_, i) => `Label ${i}`);
    const points = labels.map((label, i) => ({ x: String(2008 + (i % 3)), y: 14 + i / 10, label, ...(i % 2 ? { connector: true } : {}) }));
    for (const [where, chart] of both(line(points), YEARS)) {
      expectClear(chart, labels, where);
      expect(leaders(chart).length, where).toBeGreaterThan(3);
    }
  });

  it("seven tall labels on one point: all apart, each with its own leader, none through a label", () => {
    const labels = Array.from({ length: 7 }, (_, i) => `Three\nline\nno. ${i}`);
    for (const [where, chart] of both(line(labels.map((label) => ({ x: "2010", y: 15, label }))), YEARS)) {
      expectClear(chart, labels, where);
      expect(leaders(chart).length, where).toBe(7);
    }
  });

  it("the same spec always lands the same way", () => {
    const s = line([{ x: "2010", y: 15, label: "A" }, { x: "2010", y: 15, label: "B" }, { x: "2011", y: 15.5, label: "C" }]);
    expect(live(s, YEARS).outerHTML).toBe(live(s, YEARS).outerHTML);
  });
});

describe("two `position` callouts on one point", () => {
  const rows = rowsOf(["x", "y", "k"], [0, 0, "lo"], [5, 5, "mid"], [10, 10, "hi"]);
  const spec = (points: Point[]): Spec => ({ chartType: "scatter", title: "t", xAxisType: "numeric", columns: { x: "x", value: "y", point_label: "k" }, annotations: { points } });
  const first = { point: "mid", label: "First, right", position: "right" };

  it("the first keeps its side exactly; the second moves clear of it and of the dot", () => {
    for (const [where, chart] of both(spec([first, { point: "mid", label: "Second, right", position: "right" }]), rows)) {
      const alone = both(spec([first]), rows).find(([w]) => w === where)![1];
      expect(labelBox(chart, "First, right"), where).toEqual(labelBox(alone, "First, right"));
      expectClear(chart, ["First, right", "Second, right"], where);
      for (const d of circles(chart)) expect(boxMeetsDisk(labelBox(chart, "Second, right"), d), where).toBe(false);
    }
  });

  it("two that do not overprint both stay where they were put", () => {
    const pts = [first, { point: "mid", label: "Left one", position: "left" }];
    const chart = live(spec(pts), rows);
    for (const p of pts) expect(labelBox(chart, p.label)).toEqual(labelBox(live(spec([p]), rows), p.label));
  });

  it("at the frame's corner, where the sides fold together, the second takes a leader clear of the first", () => {
    for (const [where, chart] of both(spec([{ point: "hi", label: "Corner, above", position: "above" }, { point: "hi", label: "Corner, right", position: "right" }]), rows)) {
      expectClear(chart, ["Corner, above", "Corner, right"], where);
      expect(leaders(chart).length, where).toBe(1);
    }
  });

  it("`dx`/`dy` callouts are left exactly as written, overprinting or not", () => {
    const at = (label: string) => ({ point: "mid", label, dx: 10, dy: 10 });
    const chart = live(spec([at("Nudged"), at("Nudgee")]), rows);
    expect(labelBox(chart, "Nudged").y0).toBe(labelBox(chart, "Nudgee").y0);
  });

  it("on a horizontal bar the second sits further out, not on the bar", () => {
    const bars = rowsOf(["c", "v"], ["Alpha", 5], ["Beta", 12], ["Gamma", 40]);
    const s = { chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points: ["one", "two"].map((label) => ({ x: "Beta", y: 12, label, position: "right" })) } };
    for (const [where, chart] of both(s, bars)) {
      expectClear(chart, ["one", "two"], where);
      for (const r of barRects(chart)) expect(boxesMeet(r, labelBox(chart, "two")), where).toBe(false);
    }
  });
});

describe("callouts on horizontal charts", () => {
  const bar = (points: Point[], extra: Spec = {}): Spec => ({ chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points }, ...extra });
  const BARS = rowsOf(["c", "v"], ["Alpha", 5], ["Beta", 12], ["Gamma", 40], ["Delta", -8], ["Eps", 20]);
  const mid = (b: { y0: number; y1: number }): number => (b.y0 + b.y1) / 2;
  const frameRight = (c: Element): number => Number(c.getAttribute("width")) - Number(c.getAttribute("data-margin-right"));

  it("sits past its bar's end, level with the row: right of a positive bar, left of a negative one", () => {
    for (const [where, chart] of both(bar([{ x: "Gamma", y: 40, label: "Largest" }, { x: "Delta", y: -8, label: "Fell" }]), BARS)) {
      const rects = barRects(chart);
      expect(rects.length, where).toBe(5);
      const [up, down] = [labelBox(chart, "Largest"), labelBox(chart, "Fell")];
      expect(Math.abs(up.x0 - rects[2]!.x1 - 6), where).toBeLessThan(0.8);
      expect(Math.abs(rects[3]!.x0 - down.x1 - 6), where).toBeLessThan(0.8);
      expect(Math.abs(mid(up) - mid(rects[2]!)), where).toBeLessThan(2);
      expect(Math.abs(mid(down) - mid(rects[3]!)), where).toBeLessThan(2);
      expect(up.x1, `${where}: the value axis grows to hold it`).toBeLessThanOrEqual(frameRight(chart) + 0.6);
      expect(leaders(chart), where).toEqual([]);
    }
  });

  it("a label whose lines reach a longer bar beside it goes past that bar, with a level leader back", () => {
    const label = "A note on\nthree lines\nof text";
    for (const [where, chart] of both(bar([{ x: "Beta", y: 12, label }]), BARS, 150)) {
      const rects = barRects(chart);
      const b = labelBox(chart, label);
      for (const r of rects) expect(boxesMeet(r, b), where).toBe(false);
      const [s, ...rest] = leaders(chart);
      expect(rest, where).toEqual([]);
      expect(s!.y0, where).toBeCloseTo(s!.y1, 3);
      expect(s!.x1, where).toBeGreaterThan(rects[1]!.x1 + 1);
      expect(s!.x0, where).toBeLessThan(b.x0);
    }
    expect(leaders(live(bar([{ x: "Beta", y: 12, label, connector: false }]), BARS, 640, 150))).toEqual([]);
  });

  it("two on one bar stand one after the other", () => {
    for (const [where, chart] of both(bar([{ x: "Beta", y: 12, label: "First note" }, { x: "Beta", y: 12, label: "Second note" }]), BARS)) {
      expectClear(chart, ["First note", "Second note"], where);
      expect(labelBox(chart, "Second note").x0, where).toBeGreaterThan(labelBox(chart, "First note").x1);
    }
  });

  it("on a stack it clears the whole stack and the net total printed beside it", () => {
    const rows = rowsOf(["c", "s", "v"], ["A", "x", 5], ["A", "y", 8], ["B", "x", 12], ["B", "y", 4]);
    const s = bar([{ x: "B", series: "x", label: "Stack note" }], { chartType: "stacked", columns: { x: "c", value: "v", series: "s" } });
    for (const [where, chart] of both(s, rows)) {
      const b = labelBox(chart, "Stack note");
      expect(b.x0, where).toBeGreaterThan(Math.max(...barRects(chart).filter((r) => r.y0 < mid(b) && r.y1 > mid(b)).map((r) => r.x1)));
      const net = [...chart.querySelectorAll("text")].filter((t) => t.textContent === "16");
      expect(net.length, where).toBe(1);
      expect(b.x0, where).toBeGreaterThan(textBox(net[0]!).x1);
    }
  });

  it("with sections, it is level with its row below an opened section gap, and a repeated label draws on each row", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["One", "Mid", 5], ["Two", "Top", 7], ["Two", "Low", 3]);
    const s = bar([{ x: "Low", y: 3, label: "Low note" }, { x: "Top", y: 7, label: "Top note" }], { columns: { x: "c", value: "v", section: "g" } });
    for (const [where, chart] of both(s, rows)) {
      const rects = barRects(chart);
      expect(Math.abs(mid(labelBox(chart, "Low note")) - mid(rects[3]!)), where).toBeLessThan(2);
      const tops = [...chart.querySelectorAll("text")].filter((t) => t.textContent === "Top note").map(textBox).sort((a, b) => a.y0 - b.y0);
      expect(tops.length, where).toBe(2);
      expect(Math.abs(mid(tops[0]!) - mid(rects[0]!)), where).toBeLessThan(2);
      expect(Math.abs(mid(tops[1]!) - mid(rects[2]!)), where).toBeLessThan(2);
    }
  });

  it("in horizontal panes: only in the pane `facet` names, inside it, on one shared axis", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["One", "Mid", 5], ["Two", "Top", 7], ["Two", "Mid", 3]);
    const s = bar([{ x: "Top", y: 9, label: "Only in One", facet: "One" }], { columns: { x: "c", value: "v", facet: "g" } });
    const inPanes = (panes: Element[], where: string): void => {
      const has = panes.map((p) => [...p.querySelectorAll("text")].filter((t) => t.textContent === "Only in One").length);
      expect(has, where).toEqual([1, 0]);
      const b = labelBox(panes[0]!, "Only in One");
      for (const r of barRects(panes[0]!)) expect(boxesMeet(r, b), where).toBe(false);
      expect(b.x1, where).toBeLessThanOrEqual(frameRight(panes[0]!) + 0.6);
      const unit = panes.map((p, i) => (barRects(p)[0]!.x1 - barRects(p)[0]!.x0) / (i ? 7 : 9));
      expect(unit[0]!, where).toBeCloseTo(unit[1]!, 0);
    };
    inPanes(renderFigure(s as unknown as ChartSpec, rows, { document, width: 640, gridWidth: 640, height: 200 }).panes.map((p) => p.svg!), "live");
    inPanes([...buildExportSvg(s as unknown as ChartSpec, rows).querySelectorAll('svg[class^="tblchart-p"]')], "export");
  });

  it("without `maxWidth` it wraps at 40% of the plot's width; `maxWidth` sets the width instead", () => {
    const label = "A long note that runs on well past two fifths of the plot width before it ends";
    const lines = (p: Spec): number => {
      const chart = live(bar([{ x: "Beta", y: 12, label, ...p }]), BARS);
      const plot = frameRight(chart) - Number(chart.getAttribute("data-margin-left"));
      const t = [...chart.querySelectorAll("text")].find((e) => (e.textContent ?? "").startsWith("A long note"))!;
      if (!("maxWidth" in p)) expect(textBox(t).x1 - textBox(t).x0).toBeLessThanOrEqual(plot * 0.4 * 1.05);
      return t.querySelectorAll("tspan").length;
    };
    const auto = lines({});
    expect(auto).toBeGreaterThan(1);
    expect(lines({ maxWidth: 100 })).toBeGreaterThan(auto);
  });

  it("a callout on a row the chart does not draw is dropped", () => {
    const chart = live(bar([{ x: "Nowhere", y: 12, label: "Lost" }]), BARS);
    expect([...chart.querySelectorAll("text")].filter((t) => t.textContent === "Lost")).toEqual([]);
  });

  it("panes too narrow to stand side by side: folded into grouped bars they draw none, into blocks they do", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["One", "Mid", 5], ["Two", "Top", 7], ["Two", "Mid", 3]);
    const count = (columns: Spec): number => {
      const host = document.createElement("div");
      document.body.append(host);
      const s = bar([{ x: "Top", y: 9, label: "Pane note", facet: "One" }], { columns });
      const mounted = mountChart(host, { spec: s as unknown as ChartSpec, rows, width: 240 });
      expect(host.querySelectorAll('svg[class^="tblchart-p"]').length, "folded into one chart").toBe(0);
      const n = [...host.querySelectorAll("text")].filter((t) => t.textContent === "Pane note").length;
      (mounted as { destroy?: () => void } | undefined)?.destroy?.();
      host.remove();
      return n;
    };
    expect(count({ x: "c", value: "v", facet: "g", series: "g" })).toBe(0);
    expect(count({ x: "c", value: "v", facet: "g" })).toBe(1);
  });

  it("horizontal grouped bars still draw none", () => {
    const rows = rowsOf(["c", "s", "v"], ["A", "x", 5], ["A", "y", 8], ["B", "x", 12], ["B", "y", 4]);
    const chart = live(bar([{ x: "B", y: 12, label: "None" }], { columns: { x: "c", value: "v", series: "s" } }), rows);
    expect([...chart.querySelectorAll("text")].filter((t) => t.textContent === "None")).toEqual([]);
  });
});

