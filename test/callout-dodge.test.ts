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
import { translateOf } from "./helpers/geometry";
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

  /** The leader ends in a marker at `px` on the line, 6.6px from its centre. */
  const expectAtMarker = (chart: Element, s: { x1: number; y1: number }, px: [number, number], where: string): void => {
    const marks = [...chart.querySelectorAll('g[aria-label="callout marker"] circle')].map((c) => {
      const [x, y] = translateOf(c);
      return Math.hypot(Number(c.getAttribute("cx")) + x - px[0], Number(c.getAttribute("cy")) + y - px[1]);
    });
    expect(Math.min(...marks), `${where}: a marker at the point`).toBeLessThan(0.8);
    expect(Math.abs(Math.hypot(s.x1 - px[0], s.y1 - px[1]) - 6.6), `${where}: the leader reaches the marker`).toBeLessThan(0.8);
  };

  it("draws the leader with `connector` omitted, from beside the label to a marker on the line", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 15, label: "On the line" }]), YEARS)) {
      expect(clearOfLine(chart, "On the line"), where).toBe(true);
      const [s, ...rest] = leaders(chart);
      expect(rest, where).toEqual([]);
      expect(s, where).toBeDefined();
      const px = linePoints(chart)[0]![10]!;
      expectAtMarker(chart, s!, px, where);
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
      expectAtMarker(chart, s!, px, where);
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
      expect(leaders(chart), where).toHaveLength(labels.length);
      // The line runs 10 to 20 over 2000 to 2020, half a unit a year.
      const run = linePoints(chart)[0]!;
      const [a, b] = [run[0]!, run.at(-1)!];
      const at = labels.map((_, i) => [run[8 + (i % 3)]![0], a[1] + ((4 + i / 10) / 10) * (b[1] - a[1])]);
      const offLine = (x: number, y: number): number => Math.abs((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
      const centres = (kind: string): Array<[number, number]> =>
        [...chart.querySelectorAll(`g[aria-label="callout ${kind}"] circle`)].map((c) => {
          const [x, y] = translateOf(c);
          return [Number(c.getAttribute("cx")) + x, Number(c.getAttribute("cy")) + y];
        });
      const marks = centres("marker");
      const dots = centres("point");
      expect(marks.length, where).toBeGreaterThan(0);
      // Every marker is on the line, close to a callout's point.
      for (const [x, y] of marks) {
        expect(offLine(x, y), where).toBeLessThan(0.8);
        expect(Math.min(...at.map((p) => Math.hypot(p[0]! - x, p[1]! - y))), where).toBeLessThan(7.4);
      }
      // Every leader stops at one of them, or, where its point is further off the line, on the dot at its point.
      for (const s of leaders(chart)) {
        const to = ([x, y]: number[]): number => Math.hypot(x! - s.x1, y! - s.y1);
        const atMarker = marks.some((m) => Math.abs(to(m) - 6.6) < 0.8);
        const atDot = dots.some((d) => to(d) < 0.8) && at.some((p) => to(p) < 0.8);
        expect(atMarker || atDot, `${where}: a leader ends at ${s.x1},${s.y1}, on nothing`).toBe(true);
      }
    }
  });

  it("seven tall labels on one point: all apart, each with its own leader, none through a label", () => {
    const labels = Array.from({ length: 7 }, (_, i) => `Three\nline\nno. ${i}`);
    for (const [where, chart] of both(line(labels.map((label) => ({ x: "2010", y: 15, label }))), YEARS)) {
      expectClear(chart, labels, where);
      expect(leaders(chart).length, where).toBe(7);
      const px = linePoints(chart)[0]![10]!;
      for (const s of leaders(chart)) expectAtMarker(chart, s, px, where);
      expect(chart.querySelectorAll('g[aria-label="callout marker"] circle'), where).toHaveLength(1);
    }
  });

  it("where the line draws a marker at the point, the leader stops 2px clear of it", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 15, label: "Marked" }], { points: true }), YEARS)) {
      const [s] = leaders(chart);
      const px = linePoints(chart)[0]![10]!;
      expect(Math.abs(Math.hypot(px[0] - s!.x1, px[1] - s!.y1) - 6.6), where).toBeLessThan(0.8);
    }
  });

  it("a pinned `connector: true` callout's leader ends in a marker on the line too", () => {
    for (const [where, chart] of both(line([{ x: "2010", y: 15, label: "Pinned", dx: 30, dy: -30, connector: true }]), YEARS)) {
      const px = linePoints(chart)[0]![10]!;
      const [s] = leaders(chart);
      expectAtMarker(chart, s!, px, where);
    }
  });

  it("the same spec always lands the same way", () => {
    const s = line([{ x: "2010", y: 15, label: "A" }, { x: "2010", y: 15, label: "B" }, { x: "2011", y: 15.5, label: "C" }]);
    expect(live(s, YEARS).outerHTML).toBe(live(s, YEARS).outerHTML);
  });
});

describe("a callout keeps clear of a dumbbell's gap label", () => {
  const gapped = (points: Point[], extra: Spec = {}): Spec => ({
    chartType: "dumbbell", title: "t", xAxisType: "categorical", columns: { category: "c", value: "v", series: "s" },
    gap_annotation: true, annotations: { points }, ...extra,
  });
  const gapBoxes = (chart: Element) => [...chart.querySelectorAll("text")].filter((t) => /^Δ/.test(t.textContent ?? "")).map(textBox);
  const expectOff = (chart: Element, label: string, gaps: number, where: string): void => {
    const g = gapBoxes(chart);
    expect(g.length, where).toBe(gaps);
    const b = labelBox(chart, label);
    for (const o of g) {
      expect(boxesMeet(b, o), `${where}: "${label}" on a gap label`).toBe(false);
      for (const s of leaders(chart)) expect(segMeetsBox(s, o), `${where}: a leader through a gap label`).toBe(false);
    }
    for (const d of circles(chart)) expect(boxMeetsDisk(b, d), `${where}: "${label}" on a dot`).toBe(false);
  };

  it("horizontal: one category, its gap label beside the dot the callout names", () => {
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 10], ["G", "B", 11]);
    const s = gapped([{ x: "G", y: 11, label: "Target" }], { yAxisPolicy: { min: 0, max: 20 } });
    expectOff(live(s, rows, 720, 200), "Target", 1, "live");
    expectOff(chartOf(buildExportSvg(s as unknown as ChartSpec, rows)), "Target", 1, "export");
  });

  it("horizontal: with room over the dot the label goes there, not across the row beside the other dot", () => {
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 10], ["G", "B", 11]);
    const chart = live(gapped([{ x: "G", y: 11, label: "Target" }], { yAxisPolicy: { min: 0, max: 20 } }), rows, 720, 200);
    const b = labelBox(chart, "Target");
    const [, dotB] = circles(chart).sort((p, q) => p.x - q.x);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(dotB!.x, 0);
    expect(b.y1).toBeLessThan(dotB!.y);
    expect(leaders(chart)).toEqual([]);
  });

  it("horizontal, among other rows and in sections", () => {
    const rows = rowsOf(["g", "c", "s", "v"], ["One", "P", "A", 2], ["One", "P", "B", 15], ["One", "Q", "A", 10], ["One", "Q", "B", 11], ["Two", "R", "A", 9], ["Two", "R", "B", 10]);
    const points = [{ x: "Q", y: 11, label: "Near Q" }, { x: "R", y: 10, label: "Near R" }];
    for (const columns of [{ category: "c", value: "v", series: "s" }, { category: "c", value: "v", series: "s", section: "g" }]) {
      for (const [where, chart] of both(gapped(points, { columns, yAxisPolicy: { min: 0, max: 20 } }), rows)) {
        for (const p of points) expectOff(chart, p.label, 3, `${where} ${"section" in columns ? "sectioned" : "plain"}`);
      }
    }
  });

  it("vertical: a callout whose default spot is under a gap label moves off it", () => {
    // The gap labels stand right of each stem, level with its middle; the callout is centred just below there.
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 0], ["G", "B", 20], ["H", "A", 4], ["H", "B", 16]);
    const s = gapped([{ x: "G", y: 9.6, label: "A wide target note" }], { orientation: "vertical" });
    for (const [where, chart] of both(s, rows)) expectOff(chart, "A wide target note", 2, where);
  });

  it("a callout clear of every gap label stays where it was", () => {
    const rows = rowsOf(["c", "s", "v"], ["G", "A", 2], ["G", "B", 15]);
    const p = [{ x: "G", y: 15, label: "Far" }];
    expect(labelBox(live(gapped(p), rows), "Far")).toEqual(labelBox(live(gapped(p, { gap_annotation: undefined }), rows), "Far"));
  });
});

describe("a leader to a stack's net dot", () => {
  it("stops clear of the dot", () => {
    const rows = rowsOf(["c", "s", "v"], ["A", "x", 10], ["A", "y", -4], ["B", "x", 6], ["B", "y", -5]);
    const spec = { chartType: "stacked", title: "t", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" }, annotations: { points: [{ x: "A", y: 6, label: "Net", dx: 60, dy: 40, connector: true }] } };
    for (const [where, chart] of both(spec, rows)) {
      const [s] = leaders(chart);
      const d = circles(chart).reduce((m, c) => (Math.hypot(c.x - s!.x1, c.y - s!.y1) < Math.hypot(m.x - s!.x1, m.y - s!.y1) ? c : m));
      const gap = Math.hypot(d.x - s!.x1, d.y - s!.y1) - d.r;
      expect(gap, where).toBeGreaterThan(1);
      expect(gap, where).toBeLessThan(5);
    }
  });
});

describe("a `position` callout with `connector: true`, not moved", () => {
  const SIDES = ["above", "below", "left", "right"];
  const cat = rowsOf(["c", "s", "v"], ["A", "x", 10], ["B", "x", 6], ["C", "x", 12]);
  const num = rowsOf(["c", "v"], ["0", 10], ["5", 6], ["10", 12]);
  const NAMES: Array<[string, Spec, TidyRow[], string | number]> = [
    ["line", { chartType: "line", xAxisType: "numeric", columns: { x: "c", value: "v" } }, num, 5],
    ["categorical line", { chartType: "line", xAxisType: "categorical", columns: { x: "c", value: "v" } }, cat, "B"],
    ["area", { chartType: "area", xAxisType: "numeric", columns: { x: "c", value: "v" } }, num, 5],
    ["bar", { chartType: "bar", xAxisType: "categorical", columns: { x: "c", value: "v" } }, cat, "B"],
    ["horizontal bar", { chartType: "bar", orientation: "horizontal", xAxisType: "categorical", columns: { x: "c", value: "v" } }, cat, "B"],
    ["stacked", { chartType: "stacked", xAxisType: "categorical", columns: { x: "c", value: "v", series: "s" } }, cat, "B"],
  ];
  for (const [name, s, rows, x] of NAMES) {
    it(`${name}: no shaft on any side, with no marker at the point`, () => {
      for (const position of SIDES) {
        for (const [where, chart] of both({ title: "t", yAxisPolicy: { min: 0 }, ...s, annotations: { points: [{ x, y: 6, label: "Here", position, connector: true }] } }, rows)) {
          expect(leaders(chart), `${where} ${position}`).toEqual([]);
        }
      }
    });
  }

  it("one the frame hold moved well away keeps its leader, which ends in a marker at the point", () => {
    const s = { title: "t", chartType: "line", xAxisType: "numeric", columns: { x: "c", value: "v" }, annotations: { points: [{ x: 10, y: 12, label: "A long label held off the edge", position: "above", connector: true }] } };
    for (const [where, chart] of both(s, num)) {
      const [l] = leaders(chart);
      const end = linePoints(chart)[0]!.at(-1)!;
      expect(Math.abs(Math.hypot(l!.x1 - end[0], l!.y1 - end[1]) - 6.6), where).toBeLessThan(0.8);
      expect(chart.querySelectorAll('g[aria-label="callout marker"] circle'), where).toHaveLength(1);
    }
  });
});

describe("a pinned leader to a shaped marker", () => {
  it("stops 6.6px from the marker's centre on a numeric x, inside a triangle's, diamond's or star's tip", () => {
    const rows = rowsOf(["x", "y", "g", "p"], ...["a", "b", "c", "d", "e", "f"].map((g, i) => [i + 1, 8, g, `p${g}`]));
    let insideTip = 0;
    for (const p of ["pa", "pb", "pc", "pd", "pe", "pf"]) {
      const s = { chartType: "scatter", title: "t", xAxisType: "numeric", yAxisPolicy: { min: 0, max: 20 }, columns: { x: "x", value: "y", shape: "g", point_label: "p" }, annotations: { points: [{ point: p, label: "Here", dy: 30, connector: true }] } };
      for (const [where, chart] of both(s, rows)) {
        const [l] = leaders(chart);
        // The marker under the leader: a symbol path, its top read off its vertices.
        const marks = [...chart.querySelectorAll('g[aria-label="dot"] path')].map((m) => {
          const [mx, my] = translateOf(m);
          const n = (m.getAttribute("d") ?? "").match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
          return { x: mx, y: my, up: -Math.min(...n.filter((_, i) => i % 2 === 1)) };
        });
        const mark = marks.reduce((a, m) => (Math.hypot(m.x - l!.x1, m.y - l!.y1) < Math.hypot(a.x - l!.x1, a.y - l!.y1) ? m : a), marks[0]!);
        expect(marks.length, where).toBe(6);
        expect(Math.hypot(mark.x - l!.x1, mark.y - l!.y1), `${where} ${p}`).toBeCloseTo(6.6, 1);
        if (mark.up > 7) insideTip++;
      }
    }
    expect(insideTip).toBe(6); // three symbols, live and export
  });
});

describe("a `position` callout that moves keeps clear of the chart's bar callouts", () => {
  const rows = rowsOf(["c", "v"], ["Alpha", 8], ["Beta", 12], ["Gamma", 5], ["Delta", 9]);
  const points = [{ x: "Gamma", y: 5, label: "Auto label here" }, { x: "Gamma", y: 5, label: "First right", position: "right" }, { x: "Gamma", y: 5, label: "Second right", position: "right" }];
  const cat = { title: "t", xAxisType: "categorical", columns: { x: "c", value: "v" }, annotations: { points } };
  const parts = rowsOf(["c", "s", "v"], ["Alpha", "p", 8], ["Beta", "p", 12], ["Gamma", "p", 3], ["Gamma", "q", 2], ["Delta", "p", 9]);
  const bins = rowsOf(["a", "b", "n"], [0, 10, 8], [10, 20, 12], [20, 30, 5], [30, 40, 9]);
  const cases: Array<[string, Spec, TidyRow[]]> = [
    ["vertical bars", { chartType: "bar", ...cat }, rows],
    ["horizontal bars", { chartType: "bar", orientation: "horizontal", ...cat }, rows],
    ["stacks", { chartType: "stacked", ...cat, columns: { x: "c", value: "v", series: "s" } }, parts],
    ["horizontal stacks", { chartType: "stacked", orientation: "horizontal", ...cat, columns: { x: "c", value: "v", series: "s" } }, parts],
    ["a histogram", { chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x0: "a", x1: "b", value: "n" }, annotations: { points: points.map((p) => ({ ...p, x: 25 })) } }, bins],
  ];
  for (const [name, s, rows] of cases) {
    it(name, () => {
      for (const [where, chart] of both(s, rows)) {
        const second = labelBox(chart, "Second right");
        for (const other of ["Auto label here", "First right"]) expect(boxesMeet(second, labelBox(chart, other)), `${where}: on "${other}"`).toBe(false);
        for (const l of leaders(chart)) expect(segMeetsBox(l, labelBox(chart, "Auto label here")), `${where}: a leader through it`).toBe(false);
      }
    });
  }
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
    const s = bar([{ x: "Low", y: 3, label: "Low note" }, { x: "Top", y: 9, label: "Top note" }], { columns: { x: "c", value: "v", section: "g" } });
    for (const [where, chart] of both(s, rows)) {
      const rects = barRects(chart);
      expect(Math.abs(mid(labelBox(chart, "Low note")) - mid(rects[3]!)), where).toBeLessThan(2);
      const tops = [...chart.querySelectorAll("text")].filter((t) => t.textContent === "Top note").map(textBox).sort((a, b) => a.y0 - b.y0);
      expect(tops.length, where).toBe(2);
      expect(Math.abs(mid(tops[0]!) - mid(rects[0]!)), where).toBeLessThan(2);
      expect(Math.abs(mid(tops[1]!) - mid(rects[2]!)), where).toBeLessThan(2);
      // Each sits 6px past its OWN bar, though the callout's `y` is the other section's value.
      expect(Math.abs(tops[0]!.x0 - rects[0]!.x1 - 6), where).toBeLessThan(0.8);
      expect(Math.abs(tops[1]!.x0 - rects[2]!.x1 - 6), where).toBeLessThan(0.8);
      expect(leaders(chart), where).toEqual([]);
    }
  });

  it("a repeated category whose bars point opposite ways gets its callout at each bar's own end", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["Two", "Top", -6]);
    const s = bar([{ x: "Top", y: 9, label: "Note" }], { columns: { x: "c", value: "v", section: "g" } });
    for (const [where, chart] of both(s, rows)) {
      const rects = barRects(chart);
      const [a, b] = [...chart.querySelectorAll("text")].filter((t) => t.textContent === "Note").map(textBox).sort((p, q) => p.y0 - q.y0);
      expect(Math.abs(a!.x0 - rects[0]!.x1 - 6), where).toBeLessThan(0.8);
      expect(Math.abs(rects[1]!.x0 - b!.x1 - 6), where).toBeLessThan(0.8);
    }
  });

  it("in horizontal panes: only in the pane `facet` names, inside its bar's end where there is no room past it, on the axis the panes had", () => {
    const rows = rowsOf(["g", "c", "v"], ["One", "Top", 9], ["One", "Mid", 5], ["Two", "Top", 7], ["Two", "Mid", 3]);
    const s = bar([{ x: "Top", y: 9, label: "Only in One", facet: "One" }], { columns: { x: "c", value: "v", facet: "g" } });
    const bare = { ...s, annotations: undefined };
    const inPanes = (panes: Element[], without: Element[], where: string): void => {
      const has = panes.map((p) => [...p.querySelectorAll("text")].filter((t) => t.textContent === "Only in One").length);
      expect(has, where).toEqual([1, 0]);
      const b = labelBox(panes[0]!, "Only in One");
      const end = Math.max(...barRects(panes[0]!).map((r) => r.x1));
      expect(Math.abs(end - b.x1 - 6), `${where}: 6px inside the bar's end`).toBeLessThan(1.5);
      expect(panes.map(barRects), `${where}: the shared axis does not grow`).toEqual(without.map(barRects));
    };
    const liveOf = (x: Spec): Element[] => renderFigure(x as unknown as ChartSpec, rows, { document, width: 640, gridWidth: 640, height: 200 }).panes.map((p) => p.svg!);
    const exportOf = (x: Spec): Element[] => [...buildExportSvg(x as unknown as ChartSpec, rows).querySelectorAll('svg[class^="tblchart-p"]')];
    inPanes(liveOf(s), liveOf(bare), "live");
    inPanes(exportOf(s), exportOf(bare), "export");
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


describe("callouts on a histogram stand clear of its bins", () => {
  const ROWS = rowsOf(["x"], [1], [1.5], [2], [2.2], [3.4]);
  const hist = (points: Point[], extra: Spec = {}): Spec => ({ chartType: "histogram", title: "t", xAxisType: "numeric", columns: { x: "x" }, histogram: { binWidth: 1 }, annotations: { points }, ...extra });
  const bins = (chart: Element): Array<{ x0: number; x1: number; y0: number; y1: number }> =>
    [...chart.querySelectorAll('g[aria-label="rect"] rect')].map((r) => {
      const n = (k: string): number => Number(r.getAttribute(k));
      return { x0: n("x"), x1: n("x") + n("width"), y0: n("y"), y1: n("y") + n("height") };
    });
  const top = (chart: Element): number => Number(chart.getAttribute("data-margin-top"));

  it("6px above the tallest bin it spans, inside the plot, the value axis growing to fit", () => {
    for (const [where, chart] of both(hist([{ x: "2", y: 2, label: "A here" }]), ROWS)) {
      const b = labelBox(chart, "A here");
      const under = bins(chart).filter((r) => r.x0 < b.x1 && r.x1 > b.x0);
      expect(under.length, where).toBeGreaterThan(0);
      expect(Math.abs(Math.min(...under.map((r) => r.y0)) - b.y1 - 6), where).toBeLessThan(0.8);
      expect(b.y0, where).toBeGreaterThanOrEqual(top(chart) - 0.6);
    }
  });

  it("stays centred on its own x, and one whose `y` is inside a bin goes above the bin", () => {
    for (const [where, chart] of both(hist([{ x: "2.5", y: 0.5, label: "Mid" }]), ROWS)) {
      const b = labelBox(chart, "Mid");
      const second = bins(chart).sort((p, q) => p.x0 - q.x0)[1]!;
      expect(Math.abs((b.x0 + b.x1) / 2 - (second.x0 + second.x1) / 2), where).toBeLessThan(1);
      expect(b.y1, where).toBeLessThan(second.y0);
    }
  });

  it("two at one x stack, and a pinned `yAxisPolicy.max` does not move", () => {
    const pts = [{ x: "2", y: 2, label: "First" }, { x: "2", y: 2, label: "Second" }];
    for (const [where, chart] of both(hist(pts), ROWS)) expectClear(chart, ["First", "Second"], where);
    const height = (s: Spec): number => Math.min(...bins(live(s, ROWS)).map((r) => r.y0));
    expect(height(hist(pts, { yAxisPolicy: { max: 2 } }))).toBe(height(hist([], { yAxisPolicy: { max: 2 }, annotations: undefined })));
  });

  it("on a date axis too", () => {
    const rows = rowsOf(["x"], ["2024-01-05"], ["2024-01-20"], ["2024-02-10"], ["2024-02-11"], ["2024-03-02"]);
    for (const [where, chart] of both(hist([{ x: "2024-02-15", y: 2, label: "Peak" }], { xAxisType: "temporal", histogram: { binWidth: "month" } }), rows)) {
      const b = labelBox(chart, "Peak");
      for (const r of bins(chart)) expect(boxesMeet(r, b), where).toBe(false);
    }
  });

  it("without `maxWidth` it wraps at twice the widest bin, at least 100px", () => {
    const rows = rowsOf(["x"], ...Array.from({ length: 21 }, (_, i) => [i]));
    const label = "A long note that must wrap over a narrow bin";
    const lines = (binWidth: number): number => {
      const chart = live(hist([{ x: "10", y: 2, label }], { histogram: { binWidth } }), rows);
      return [...chart.querySelectorAll("text")].find((t) => (t.textContent ?? "").startsWith("A long note"))!.querySelectorAll("tspan").length;
    };
    expect(lines(1)).toBeGreaterThan(1);
    expect(lines(10)).toBe(0);
  });

  it("`dx`, `dy` and `position` callouts stay as written", () => {
    const p = { x: "2.5", y: 0.5, label: "Set", dy: -5 };
    const chart = live(hist([p]), ROWS);
    expect(bins(chart).some((r) => boxesMeet(r, labelBox(chart, "Set")))).toBe(true);
  });
});
