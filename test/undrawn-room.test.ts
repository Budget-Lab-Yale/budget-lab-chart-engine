// @vitest-environment jsdom
//
// An annotation that draws nothing takes no room: the labels beside it stand where they would without it.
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

const VALUES: Record<string, number[]> = { One: [3, 6, 4, 7, 5, 3], Two: [4, 7, 5, 3, 6, 4] };
const rowsOf = (xs: string[], series = ["One", "Two"], panes = [""]): TidyRow[] =>
  panes.flatMap((p) => xs.flatMap((c, i) => series.map((s) => ({ c, s, p, v: String(VALUES[s]![i]) })))) as unknown as TidyRow[];
const CATS = rowsOf(["A", "B", "C", "D", "E", "F"]);
const YEARS = rowsOf(["2015", "2016", "2017", "2018", "2019", "2020"]);
const make = (more: Record<string, unknown>): ChartSpec =>
  ({ chartType: "bar", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", series: "s", value: "v" }, ...more }) as unknown as ChartSpec;

/** Every text of the plots with where it stands, down to its transforms, but for the undrawn one's. */
const texts = (svgs: Element[], but: string): string[] =>
  svgs.flatMap((svg) =>
    [...svg.querySelectorAll("text")].filter((t) => t.textContent !== but).map((t) => {
      const at: string[] = [];
      for (let n: Element | null = t; n && n !== svg; n = n.parentElement) at.push(n.getAttribute("transform") ?? "");
      return `${t.textContent} ${at.join(" ")}`;
    }),
  );
const drawings = (spec: ChartSpec, rows: TidyRow[]): Array<[string, Element[]]> => [
  ...[900, 728, 430].map((gridWidth): [string, Element[]] => [
    `page ${gridWidth}`,
    spec.small_multiples ? renderFigure(spec, rows, { gridWidth, gridGap: 20, document }).panes.map((p) => p.svg!) : [renderChart(spec, rows, { width: gridWidth, height: 360, document }).svg],
  ]),
  ["PNG", [buildExportSvg(spec, rows)]],
];
const NAME = "A labelled band here";
/** The drawings where `add` among the annotations of `spec` moves another text. */
const moved = (spec: ChartSpec, rows: TidyRow[], add: Record<string, unknown>): string[] => {
  const without = drawings(spec, rows);
  return drawings({ ...spec, annotations: { ...spec.annotations, ...add } } as ChartSpec, rows).flatMap(([where, svgs], i) =>
    texts(svgs, NAME).join("\n") === texts(without[i]![1], NAME).join("\n") ? [] : [where],
  );
};

const LINES = { xAxis: [{ x: "B", label: "A line here" }, { x: "C", label: "Another line here" }] };
const BAND = [{ start: "A", end: "B", label: NAME }];

describe("a band on grouped bars, which draws nothing", () => {
  it("leaves the reference lines' labels where they stand", () => expect(moved(make({ annotations: LINES }), CATS, { bands: BAND })).toEqual([]));
  it("does so in small multiples", () =>
    expect(moved(make({ annotations: LINES, columns: { x: "c", series: "s", value: "v", facet: "p" }, small_multiples: { mode: "shared" } }), rowsOf(["A", "B", "C", "D", "E", "F"], ["One", "Two"], ["P", "Q"]), { bands: BAND })).toEqual([]));
  it("draws nothing where a series has a category's name", () => {
    const rows = CATS.map((r) => ({ ...r, s: (r as unknown as { s: string }).s === "One" ? "A" : "B" })) as unknown as TidyRow[];
    for (const [where, svgs] of drawings(make({ annotations: { bands: BAND } }), rows))
      expect(svgs.some((s) => [...s.querySelectorAll("text")].some((t) => t.textContent === NAME)), where).toBe(false);
  });
  it("still takes its row on the bars of one series, where it is drawn", () =>
    expect(moved(make({ annotations: LINES }), rowsOf(["A", "B", "C", "D", "E", "F"], ["One"]), { bands: BAND })).toContain("page 728"));
});

describe("a horizontal line far off a pinned value axis, whose label is off the image", () => {
  const beside = (chartType: string): ChartSpec =>
    make({ chartType, xAxisType: "numeric", yAxisPolicy: { min: 0, max: 8 }, annotations: { xAxis: [{ x: "2019", label: "Edge line label here" }] } });
  for (const chartType of ["line", "scatter"])
    for (const y of [900, -900])
      it(`leaves the labels beside it on a ${chartType} chart, at ${y}`, () => expect(moved(beside(chartType), YEARS, { yAxis: [{ y, label: NAME }] })).toEqual([]));
  it("still moves them where its label is seen", () => expect(moved(beside("line"), YEARS, { yAxis: [{ y: 8, label: NAME }] })).toContain("page 728"));
});
