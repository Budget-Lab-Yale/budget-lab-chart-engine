// @vitest-environment jsdom
//
// A reference-line or band label at the top of a plot shares its rows with the others on a category axis too, and
// never prints over a line or dot of the data.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { chartOf } from "./helpers/callout-geometry";

const OPTS = { document, width: 728, height: 400 };
const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, xAxisType: string, annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType, data: "d.csv", columns: { x: "x", value: "v", series: "s" }, annotations, ...extra }) as unknown as ChartSpec;
/** A text's px above or below its own anchor: what its mark's group and its own transform add. */
const shiftY = (el: Element): number => {
  let y = 0;
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) y += Number(/translate\([^,)]*,\s*([-\d.]+)/.exec(n.getAttribute("transform") ?? "")?.[1] ?? 0);
  return y;
};
const textY = (svg: Element, label: string): number => shiftY([...svg.querySelectorAll("text")].find((t) => t.textContent === label)!);
const top = (svg: Element): number => Math.max(...[...chartOf(svg).querySelectorAll("g.tbl-y-tick-label text")].map((t) => Number(t.textContent)));
const CATS = rowsOf("x,v,s", ["A,4,One", "B,2,One", "C,3,One", "D,5,One"]);

describe("a band's label and a reference line's label on a category axis", () => {
  const both = { bands: [{ start: "B", end: "C", label: "Band" }], xAxis: [{ x: "B", label: "Bee" }] };
  for (const type of ["line", "area", "bar", "dotplot"]) {
    it(`${type}: each takes a row of its own, on the page and in the PNG`, () => {
      for (const svg of [renderChart(spec(type, "categorical", both), CATS, OPTS).svg, chartOf(buildExportSvg(spec(type, "categorical", both), CATS))]) {
        expect(Math.abs(textY(svg, "Band") - textY(svg, "Bee"))).toBe(13);
      }
    });
  }

  it("two that do not meet share the top row", () => {
    const { svg } = renderChart(spec("line", "categorical", { ...both, xAxis: [{ x: "D", label: "Dee", labelSide: "left" }] }), CATS, OPTS);
    expect(textY(svg, "Band")).toBe(textY(svg, "Dee"));
  });
});

describe("a label at the top over a line or dot", () => {
  const at = (x: unknown): unknown => ({ xAxis: [{ x, label: "A label here" }] });
  const num = rowsOf("x,v,s", ["0,3,One", "4,9.9,One", "8,9.9,One", "10,4,One"]);
  const cat = rowsOf("x,v,s", ["A,3,One", "B,9.9,One", "C,9.9,One", "D,4,One"]);
  const cases: Array<[string, string, unknown, TidyRow[], Record<string, unknown>]> = [
    ["line", "numeric", 4, num, {}],
    ["line", "categorical", "B", cat, {}],
    ["line", "temporal", "2020-02-01", rowsOf("x,v,s", ["2020-01-01,3,One", "2020-02-01,9.9,One", "2020-04-01,9.9,One", "2020-05-01,4,One"]), {}],
    ["area", "numeric", 4, rowsOf("x,v,s", ["0,3,One", "4,9.85,One", "8,9.85,One", "10,4,One"]), {}],
    ["scatter", "numeric", 3.8, num, {}],
    ["dotplot", "categorical", "B", rowsOf("x,v,s", ["A,3,One", "B,9.85,One", "C,4,One"]), { annotations: { xAxis: [{ x: "B", label: "A label here", labelSide: "middle" }] } }],
    ["dumbbell", "categorical", "B", rowsOf("x,v,s", ["A,3,One", "A,5,Two", "B,2,One", "B,9.6,Two", "C,4,One", "C,6,Two"]), { orientation: "vertical", annotations: { xAxis: [{ x: "B", label: "A label\nhere", labelSide: "middle" }] } }],
  ];
  for (const [type, axis, x, rows, extra] of cases) {
    it(`${type} on a ${axis} axis: the value axis runs on, on the page and in the PNG`, () => {
      const s = spec(type, axis, at(x), extra);
      const bare = spec(type, axis, {}, { ...extra, annotations: {} });
      expect(top(renderChart(bare, rows, OPTS).svg)).toBe(10);
      expect(top(renderChart(s, rows, OPTS).svg)).toBeGreaterThan(10);
      expect(top(buildExportSvg(s, rows))).toBeGreaterThan(10);
      expect(calloutInkWarnings(s, rows)).toEqual([]);
    });
  }

  it("a chart whose label covers nothing does not move", () => {
    expect(top(renderChart(spec("line", "numeric", at(0.2)), num, OPTS).svg)).toBe(10);
  });

  it("a label its author moved with labelDy, or set at the middle, moves no axis", () => {
    for (const m of [{ labelDy: 1 }, { labelPosition: "middle" }]) expect(top(renderChart(spec("line", "numeric", { xAxis: [{ x: 4, label: "A label here", ...m }] }), num, OPTS).svg)).toBe(10);
  });

  it("a pinned axis stays, and validate warns", () => {
    const s = spec("line", "numeric", at(4), { yAxisPolicy: { min: 0, max: 10 } });
    expect(top(renderChart(s, num, OPTS).svg)).toBe(10);
    expect(calloutInkWarnings(s, num)).toEqual(['annotations.xAxis "A label here" is on a line or dot of the data: no place for it is clear']);
  });

  it("panes on one axis run on together", () => {
    const rows = rowsOf("x,v,s,f", ["0,3,One,P", "4,9.9,One,P", "10,9.9,One,P", "0,1,One,Q", "10,2,One,Q"]);
    const s = spec("line", "numeric", { xAxis: [{ x: 4, label: "A label here", facet: "P" }] }, { columns: { x: "x", value: "v", series: "s", facet: "f" }, small_multiples: { columns: 2 } });
    expect(top(renderFigure(s, rows, OPTS).panes[0]!.svg!)).toBeGreaterThan(10);
    // Q's line is drawn on the same axis: its value of 2 at the same height in both panes' scale.
    const yOf = (svg: Element, last: boolean): number => { const d = [...svg.querySelectorAll('g[aria-label="line"] path')].at(-1)!.getAttribute("d")!; const n = d.match(/-?[\d.]+/g)!.map(Number); return last ? n.at(-1)! : n[1]!; };
    const [P, Q] = renderFigure(s, rows, OPTS).panes.map((p) => p.svg!) as [SVGSVGElement, SVGSVGElement];
    const px = (yOf(P, false) - yOf(P, true)) / (9.9 - 3);
    expect(yOf(Q, false) - yOf(Q, true)).toBeCloseTo(px, 0);
  });
});
