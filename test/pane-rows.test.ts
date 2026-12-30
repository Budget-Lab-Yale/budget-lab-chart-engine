// @vitest-environment jsdom
//
// The rows of horizontal panes line up whatever room each pane's own marker labels need above them, and the PNG is as tall
// as what it draws. One label alone takes room when it has two or more lines and rises off the first bar.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const CATS = ["North", "South", "East", "West"];
const rowsOf = (panes: Record<string, number[]>): TidyRow[] =>
  Object.entries(panes).flatMap(([p, vs]) => vs.map((v, i) => ({ p, c: CATS[i], v: String(v), k: i < 2 ? "Up" : "Down" }))) as unknown as TidyRow[];
/** A long first bar in P, a shorter one in Q, a short one in R. */
const PANES = rowsOf({ P: [30, 12, 22, 9], Q: [11, 12, 22, 9], R: [2, 3, 5, 9] });
const make = (xAxis: unknown[], more: Record<string, unknown> = {}): ChartSpec =>
  ({
    chartType: "bar", title: "t", orientation: "horizontal", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", facet: "p" },
    small_multiples: { mode: "shared" }, yAxisPolicy: { min: 0, max: 40 }, annotations: { xAxis }, ...more,
  }) as unknown as ChartSpec;
const heightOf = (svg: Element): number => Number(svg.getAttribute("height"));
/** The top of each bar, down the svg. */
const tops = (svg: Element): number[] =>
  [...svg.querySelectorAll('g[aria-label="bar"] rect')]
    .map((r) => {
      let y = Number(r.getAttribute("y"));
      for (let n: Element | null = r; n && n !== svg; n = n.parentElement) y += Number(/translate\([^,]+,\s*([-\d.]+)\)/.exec(n.getAttribute("transform") ?? "")?.[1] ?? 0);
      return Math.round(y * 100) / 100;
    })
    .sort((a, b) => a - b);
const plotsOf = (png: Element): Element[] => [...png.querySelectorAll("svg")].filter((s) => s.querySelector('g[aria-label="bar"]'));
const FRAME = { frame: { width: 700, height: 360, fitRows: true } } as never;

const figures = (s: ChartSpec): Array<[string, Element[]]> => [
  ...[728, 430].map((gridWidth): [string, Element[]] => [`page ${gridWidth}`, renderFigure(s, PANES, { gridWidth, gridGap: 20, document }).panes.map((p) => p.svg!)]),
  ["page, the host's height", renderFigure(s, PANES, { gridWidth: 728, gridGap: 20, height: 200, document }).panes.map((p) => p.svg!)],
  ["PNG", plotsOf(buildExportSvg(s, PANES))],
  ["PNG, rows fitted", plotsOf(buildExportSvg(s, PANES, FRAME))],
];

describe("rows of horizontal panes", () => {
  const LINES2 = "Average of\nall rows";
  const LINES3 = "Average\nof all\nrows";
  for (const [name, xAxis, more] of [
    ["one label of two lines", [{ x: 10, label: LINES2 }], {}],
    ["one of three lines", [{ x: 10, label: LINES3 }], {}],
    ["one in one pane only", [{ x: 10, label: LINES2, facet: "P" }], {}],
    ["one on stacked bars", [{ x: 10, label: LINES2 }], { chartType: "stacked" }],
    ["one over sections (whose first header leaves room for two lines)", [{ x: 10, label: LINES3 }], { columns: { x: "c", value: "v", facet: "p", section: "k" } }],
    ["two that stack", [{ x: 10, label: "Median household" }, { x: 11, label: "National average" }], {}],
  ] as Array<[string, unknown[], Record<string, unknown>]>) {
    it(`line up with ${name}`, () => {
      const bare = tops(renderFigure(make([], more), PANES, { gridWidth: 728, gridGap: 20, document }).panes[0]!.svg!);
      for (const [at, svgs] of figures(make(xAxis, more))) {
        expect(svgs, at).toHaveLength(3);
        const [p, q, r] = svgs.map(tops);
        expect(p!.length, at).toBeGreaterThan(3);
        expect(q, at).toEqual(p);
        expect(r, at).toEqual(p);
        expect(new Set(svgs.map(heightOf)).size, at).toBe(1);
        // The label does take room there, or the test says nothing.
        if (at === "page 728") expect(p![0]!).toBeGreaterThan(bare[0]! + 5);
      }
    });
  }

  it("the figure and its PNG are as tall as the panes drawn", () => {
    const s = make([{ x: 10, label: LINES3 }]);
    const fig = renderFigure(s, PANES, { gridWidth: 728, gridGap: 20, document });
    const plain = renderFigure(make([]), PANES, { gridWidth: 728, gridGap: 20, document });
    expect(fig.paneHeights).toEqual(fig.panes.map((p) => heightOf(p.svg!)));
    const grown = fig.paneHeights![0]! - plain.paneHeights![0]!;
    expect(grown).toBeGreaterThan(5);
    expect(plotsOf(buildExportSvg(s, PANES)).map(heightOf)).toEqual(fig.paneHeights);
    expect(heightOf(buildExportSvg(s, PANES)) - heightOf(buildExportSvg(make([]), PANES))).toBe(grown);
  });

  it("a label that needs no room moves nothing", () => {
    const rowsAt = (xAxis: unknown[]): Array<[string, number[][]]> => figures(make(xAxis, { yAxisPolicy: { min: 0, max: 100 } })).map(([at, svgs]) => [at, svgs.map(tops)]);
    const plain = rowsAt([]);
    for (const m of [{ x: 10, label: "Average" }, { x: 40, label: LINES2 }, { x: 10, label: LINES2, labelPosition: "middle" }]) expect(rowsAt([m]), JSON.stringify(m)).toEqual(plain);
  });
});

it("a single horizontal chart's PNG is as tall as the page with one label raised off the first bar, so it is not drawn smaller to fit", () => {
  const one = rowsOf({ P: [30, 12, 22, 9] });
  const s = make([{ x: 10, label: "Average of\nall rows" }], { columns: { x: "c", value: "v" }, small_multiples: undefined });
  const plain = { ...s, annotations: undefined } as ChartSpec;
  const page = (c: ChartSpec): number => heightOf(renderChart(c, one, { document, width: 640, height: 180, heightFromModel: true }).svg);
  const grown = page(s) - page(plain);
  expect(grown).toBeGreaterThan(5);
  for (const opts of [undefined, FRAME]) {
    const [png, bare] = [buildExportSvg(s, one, opts), buildExportSvg(plain, one, opts)];
    expect(heightOf(plotsOf(png)[0]!) - heightOf(plotsOf(bare)[0]!)).toBe(grown);
  }
});
