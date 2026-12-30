// @vitest-environment jsdom
//
// A marker label lifted from the middle or bottom of the plot is a text the engine's own labels and carried lines keep
// off; ticks along a numeric axis are thinned from their values; and listed ticks whose labels would touch give way to the first and the last.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { keepTickLabelsInside, listedTicksShown, measuredLabelWidth } from "../src/engine/axes";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];

interface Box { x0: number; x1: number; y0: number; y1: number }
/** A marker label's ink as drawn. */
const inkOf = (root: Element, text: string): Box => {
  const t = [...root.querySelectorAll('g[aria-label="text"] text')].find((e) => e.textContent === text)!;
  const [x, y] = translateOf(t, root);
  const dy = parseFloat(t.getAttribute("y") ?? t.getAttribute("dy") ?? "0") * 11;
  const w = measuredLabelWidth(text, 11);
  const anchor = t.getAttribute("text-anchor") ?? t.parentElement?.getAttribute("text-anchor") ?? "middle";
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  return { x0, x1: x0 + w, y0: y + dy - 0.7 * 11, y1: y + dy + 0.21 * 11 };
};
const meet = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const labels = (root: Element): string => [...root.querySelectorAll('g[aria-label="text"][font-weight="600"]')].map((g) => g.outerHTML).join("");

describe("a marker label lifted from the middle or bottom, on a horizontal chart", () => {
  const h = (xAxis: object[], extra: object = {}): ChartSpec =>
    ({ chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" }, yAxisPolicy: { min: 0, max: 100 }, annotations: { xAxis }, ...extra }) as unknown as ChartSpec;
  const ROWS = rowsOf("c,v,s", ["A,30,One", "B,42,One", "C,25,Two"]);
  const auto = { x: 52, label: "Average last year", style: "solid" };
  const draw = (s: ChartSpec, extra: object = {}) => renderChart(s, ROWS, { document, width: 700, height: 130, ...extra }).svg;

  it.each([["one band of rows", {}], ["sections", { columns: { x: "c", value: "v", section: "s" } }]])("moves the engine's label off it, by %s", (_, extra) => {
    for (const labelPosition of ["middle", "bottom"]) {
      let hits = 0;
      for (let labelDy = 0; labelDy <= 130; labelDy += 3) {
        const svg = draw(h([{ x: 50, label: "Lifted by hand", labelPosition, labelDy }, auto], extra));
        const alone = draw(h([auto], extra));
        const [lifted, now, was] = [inkOf(svg, "Lifted by hand"), inkOf(svg, auto.label), inkOf(alone, auto.label)];
        // Where the label would stand without the other, on the plot as now drawn.
        if (meet(lifted, was)) hits++;
        expect(meet(lifted, now), `${labelPosition} ${labelDy}`).toBe(false);
      }
      expect(hits, labelPosition).toBeGreaterThan(1);
    }
  });

  it("carries no line through it, live or in the PNG", () => {
    // Print's fixture marker-stack-line-past-middle.
    const s = h([{ x: -16, label: "Label number 1", labelPosition: "middle", labelDy: 40 }, { x: -13, label: "Label number 3", style: "solid" }], {
      columns: { x: "c", value: "v", section: "s" }, yAxisPolicy: { min: -100, max: 100 },
    });
    const rows = rowsOf("c,v,s", ["A,60,One", "B,-60,One"]);
    for (const root of [renderChart(s, rows, { document, width: 728, height: 90, heightFromModel: true } as never).svg, buildExportSvg(s, rows)]) {
      const [one, three] = [inkOf(root, "Label number 1"), inkOf(root, "Label number 3")];
      expect(meet(one, three)).toBe(false);
      const stem = root.querySelector('[class*="stem"] path, path[class*="stem"]')!;
      const [x, y] = translateOf(stem, root);
      expect(x).toBeGreaterThan(one.x0);
      expect(x).toBeLessThan(one.x1);
      const ys = [...stem.getAttribute("d")!.matchAll(/([ML])[-\d.e]+,([-\d.e]+)/g)].map((m) => y + Number(m[2]));
      for (let i = 0; i < ys.length; i += 2) expect(Math.min(ys[i]!, ys[i + 1]!) >= one.y1 || Math.max(ys[i]!, ys[i + 1]!) <= one.y0).toBe(true);
    }
  });

  it("one that stays inside the rows changes nothing", () => {
    for (const labelPosition of ["middle", "bottom"]) {
      const inside = labels(draw(h([auto, { x: 50, label: "Stays", labelPosition, labelDy: 8 }])));
      const other = labels(draw(h([auto])));
      expect(inside.startsWith(other)).toBe(true);
    }
  });
});

describe("the same on a vertical chart", () => {
  const v = (xAxis: object[]): ChartSpec =>
    ({ chartType: "line", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", value: "v" }, annotations: { xAxis } }) as unknown as ChartSpec;
  const ROWS = rowsOf("x,v", ["0,1", "10,3"]);
  const auto = { x: 4.3, label: "Placed by the engine", style: "solid" };
  const draw = (s: ChartSpec) => renderChart(s, ROWS, { document, width: 600, height: 300 }).svg;

  it.each(["middle", "bottom"])("the engine's label takes a row clear of one lifted from the %s", (labelPosition) => {
    const was = inkOf(draw(v([auto])), auto.label);
    let hits = 0;
    for (let labelDy = 0; labelDy <= 290; labelDy += 5) {
      const svg = draw(v([{ x: 4, label: "Lifted by hand", labelPosition, labelDy }, auto]));
      const [lifted, now] = [inkOf(svg, "Lifted by hand"), inkOf(svg, auto.label)];
      if (meet(lifted, was)) hits++;
      else expect(now, String(labelDy)).toEqual(was);
      expect(meet(lifted, now), String(labelDy)).toBe(false);
    }
    expect(hits).toBeGreaterThan(1);
  });
});

describe("a top label its author nudged, on a vertical chart", () => {
  const ROWS = rowsOf("x,v", ["0,1", "10,3"]);
  const draw = (xAxis: object[]) =>
    renderChart({ chartType: "line", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", value: "v" }, annotations: { xAxis } } as unknown as ChartSpec, ROWS, { document, width: 600, height: 300 }).svg;
  const auto = { x: 4.3, label: "Placed by the engine" };

  it.each([{}, { labelSide: "right" }, { label: "Nudged by hand,\nin two lines" }])("keeps its place, and the engine's label keeps off it: %o", (own) => {
    let moved = 0;
    for (let labelDy = -60; labelDy <= 20; labelDy += 1) {
      const hand = { x: 4, label: "Nudged by hand", ...own };
      const text = hand.label.replace("\n", "");
      const [plain, svg] = [draw([hand, auto]), draw([{ ...hand, labelDy }, auto])];
      const at = (root: Element) => translateOf([...root.querySelectorAll("text")].find((t) => t.textContent === text)!, root);
      const [x, y] = at(plain);
      expect(at(svg)[0], String(labelDy)).toBeCloseTo(x, 6);
      expect(at(svg)[1], String(labelDy)).toBeCloseTo(y - labelDy, 6);
      const [now, was] = [inkOf(svg, auto.label), inkOf(plain, auto.label)];
      const lines = hand.label.split("\n");
      const w = Math.max(...lines.map((l) => measuredLabelWidth(l, 11)));
      const box = { x0: at(svg)[0], x1: at(svg)[0] + w, y0: at(svg)[1] + 0.01 * 11, y1: at(svg)[1] + (0.71 + lines.length - 1 + 0.21) * 11 };
      expect(meet(box, now), String(labelDy)).toBe(false);
      if (JSON.stringify(now) !== JSON.stringify(was)) moved++;
    }
    expect(moved).toBeGreaterThan(5);
    expect(moved).toBeLessThan(60);
  });
});

const numeric = (extra: object = {}): ChartSpec =>
  ({ chartType: "line", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", value: "v" }, ...extra }) as unknown as ChartSpec;
const ticksOf = (root: Element): number[] => [...root.querySelectorAll('g[aria-label="x-axis tick label"] text')].map((t) => parseFloat(t.textContent!.replace("−", "-")));

describe("thinned ticks of a numeric x axis", () => {
  const s = numeric({ x_value_suffix: " thousand households" });
  const ROWS = rowsOf("x,v", ["-20,1", "7,3"]);

  it("are counted from zero, on the page and in the PNG", () => {
    const e = buildExportSvg(s, ROWS);
    const svg = e.querySelector('g[aria-label="x-axis tick label"]')!.closest("svg")!;
    const page = renderChart(s, ROWS, { document, width: Number(svg.getAttribute("width")), height: Number(svg.getAttribute("height")) }).svg;
    expect(ticksOf(e)).toEqual([-18, -12, -6, 0, 6]);
    expect(ticksOf(page)).toEqual(ticksOf(e));
  });

  // Plot shifts its marks half a px on a 1x screen and not on a 2x one.
  it.each([0, 0.5])("are the same where Plot shifts its marks by %s px", (shift) => {
    const NS = "http://www.w3.org/2000/svg";
    const values = Array.from({ length: 14 }, (_, i) => -20 + 2 * i);
    const px = values.map((_, i) => 40 + i * 30);
    const next = () => {
      const g = document.createElementNS(NS, "g");
      g.setAttribute("transform", `translate(${shift},${shift})`);
      for (const x of px) g.appendChild(document.createElementNS(NS, "text")).setAttribute("transform", `translate(${x},0)`);
      return g;
    };
    const text = values.map((v) => `${v} thousand households`);
    const g = keepTickLabelsInside({ thin: true }).call({}, values.map((_, i) => i), {}, { text, x: px, channels: { x: { value: values } } }, { width: 470 }, {}, next)!;
    const kept = [...g.querySelectorAll("text")].map((t) => values[px.indexOf(Number(/translate\(([-\d.]+)/.exec(t.getAttribute("transform")!)![1]))]);
    expect(kept.filter((v) => v != null)).toContain(0);
    expect(g.querySelectorAll("text")).toHaveLength(3);
  });
});

describe("tick labels clear by 8px wherever Plot draws them", () => {
  const boxes = (root: Element, suffix: RegExp) =>
    [...root.querySelectorAll("text")].filter((t) => suffix.test(t.textContent!)).map((t) => {
      const x = translateOf(t, root)[0];
      const w = measuredLabelWidth(t.textContent!);
      const anchor = t.getAttribute("text-anchor") ?? t.parentElement!.getAttribute("text-anchor") ?? "middle";
      return anchor === "start" ? [x, x + w] : anchor === "end" ? [x - w, x] : [x - w / 2, x + w / 2];
    }).sort((a, b) => a[0]! - b[0]!);
  const least = (b: number[][]): number => Math.min(...b.slice(1).map((q, i) => q[0]! - b[i]![1]!));

  // At 698 the last label, moved in to the edge, stood 7.7px from the one before it, which Plot shifts half a px.
  it.each([697, 698, 699, 700])("on a numeric x axis %i wide", (width) => {
    const s = numeric({ xAxisPolicy: { tickCount: 3 }, x_value_suffix: " thousand households" });
    const b = boxes(renderChart(s, rowsOf("x,v", ["0,1", "2,3"]), { document, width, height: 300 }).svg, /households$/);
    expect(b.length).toBeGreaterThan(1);
    expect(least(b)).toBeGreaterThanOrEqual(8 - 1e-6);
  });

  it("on a horizontal chart's value axis", () => {
    const s = { chartType: "bar", orientation: "horizontal", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "x", value: "v" }, value_suffix: " thousand households" } as unknown as ChartSpec;
    for (let max = 1; max < 40; max += 1.5) for (let width = 400; width < 800; width += 20) {
      const b = boxes(renderChart(s, rowsOf("x,v", ["A,1", `B,${max}`]), { document, width, height: 120 }).svg, /households$/);
      expect(least(b), `${max} at ${width}`).toBeGreaterThanOrEqual(8 - 1e-6);
    }
  });
});

describe("listed ticks whose labels would touch", () => {
  const ROWS = rowsOf("x,v", ["0,1", "10,3"]);
  const LONG = numeric({ x_ticks: [0, 5, 10], x_value_suffix: " thousand households of two people in the state" });
  const draw = (s: ChartSpec, width = 728) => renderChart(s, ROWS, { document, width, height: 300 });

  it("lose the ones that touch an end, and a warning names them", () => {
    const d = draw(LONG);
    expect(ticksOf(d.svg)).toEqual([0, 10]);
    expect(d.labelWarnings).toEqual(['x_ticks: the label "5 thousand households of two people in the state" would touch the others: not drawn']);
    expect(ticksOf(draw(LONG, 430).svg)).toEqual([0]);
    const narrower = numeric({ x_ticks: [0, 2, 4, 6, 8, 10], x_value_suffix: " thousand households of two people" });
    expect(ticksOf(buildExportSvg(narrower, ROWS))).toEqual([0, 4, 10]);
    expect(calloutInkWarnings(narrower, ROWS)).toHaveLength(1);
  });

  it("are all drawn where they fit, and nothing is said", () => {
    const s = numeric({ x_ticks: [0, 2.5, 7, 10], x_value_suffix: " miles" });
    const d = draw(s);
    expect(ticksOf(d.svg)).toEqual([0, 2.5, 7, 10]);
    expect(d.labelWarnings ?? []).toEqual([]);
    expect(calloutInkWarnings(s, ROWS)).toEqual([]);
  });

  it("are thinned to a wider step only where the rest still touch", () => {
    const s = (over: object) => numeric({ x_value_suffix: " thousand households", ...over });
    const six = s({ x_ticks: [0, 2, 4, 6, 8, 10] });
    expect(ticksOf(draw(six).svg)).toEqual([0, 2, 4, 6, 10]);
    expect(ticksOf(draw(six, 430).svg)).toEqual([0, 4, 10]);
    expect(ticksOf(draw(s({ x_ticks: [0, 1, 3, 5, 7.5, 10] })).svg)).toEqual([0, 3, 5, 7.5, 10]);
  });

  it("from the data keep the first and last too, without a warning", () => {
    const rows = rowsOf("x,v", ["0,1", "2,1", "4,2", "6,2", "8,1", "10,3"]);
    const s = numeric({ x_ticks: "data", x_value_suffix: " thousand households" });
    const d = renderChart(s, rows, { document, width: 728, height: 300 });
    expect(ticksOf(d.svg)).toEqual([0, 2, 4, 6, 10]);
    expect(d.labelWarnings ?? []).toEqual([]);
  });

  it("in panes side by side are the same ones", () => {
    const s = numeric({ x_ticks: [0, 5, 10], columns: { x: "x", value: "v", facet: "p" }, small_multiples: { columns: 2, mode: "shared" } });
    const rows = rowsOf("x,v,p", ["0,1,One", "10,3,One", "0,2,Two", "10,1,Two"]);
    for (let n = 0; n < 40; n += 2) {
      const [a, b] = renderFigure({ ...s, x_value_suffix: ` ${"m".repeat(n)}` } as ChartSpec, rows, { document, width: 728, gridWidth: 728, gridGap: 28, height: 260 } as never).panes.map((p) => ticksOf(p.svg!));
      expect(b, String(n)).toEqual(a);
    }
  });

  it("keep the first and last while those two fit, and drop the ones that touch them", () => {
    const apart = (px: number) => (some: number[]) => some.every((n, i) => i === 0 || n - some[i - 1]! >= px);
    expect(listedTicksShown([0, 1, 2, 3, 4], apart(1))).toEqual([0, 1, 2, 3, 4]);
    expect(listedTicksShown([0, 1, 2, 3, 4], apart(2))).toEqual([0, 2, 4]);
    expect(listedTicksShown([0, 1, 2], () => false)).toEqual([0]);
    const uneven = [-1, 0, 1, 2, 3, 4];
    expect(listedTicksShown(uneven, apart(2)).map((i) => uneven[i])).toEqual([-1, 2, 4]);
  });
});
