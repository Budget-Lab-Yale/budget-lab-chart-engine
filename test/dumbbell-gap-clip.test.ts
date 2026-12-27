// @vitest-environment jsdom
//
// A value axis pinned inside the data cuts dots off. A gap label is printed only when both dots of the
// pair it measures are on the axis: its place among the dots, its cell in a three-series column.
import { describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { horizontalBarChartHeight } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const spec = (extra: object = {}): ChartSpec => ({
  chartType: "dumbbell", title: "t", data: "d.csv", xAxisType: "categorical",
  columns: { x: "g", series: "s", value: "v" }, gap_annotation: true, yAxisPolicy: { min: 10, max: 40 }, ...extra,
}) as unknown as ChartSpec;
const tidy = (o: Record<string, Record<string, number>>, extra: object = {}): TidyRow[] =>
  Object.entries(o).flatMap(([g, s]) => Object.entries(s).map(([k, v]) => ({ g, s: k, v: String(v), ...extra }))) as unknown as TidyRow[];
// Print's fixture dumbbell-clip: North's A and East's B are off the axis, West's both.
const TWO = { North: { A: 2, B: 30 }, South: { A: 18, B: 22 }, East: { A: 25, B: 55 }, West: { A: 45, B: 50 } };
const withC = (c: number) => Object.fromEntries(Object.entries(TWO).map(([g, s]) => [g, { ...s, C: c }]));

const texts = (svg: Element, cls = "tbl-dumbbell-gap") => [...svg.querySelectorAll(`g.${cls} text`)].map((t) => t.textContent);
const live = (s: ChartSpec, rows: TidyRow[]): Element => renderChart(s, rows, { width: 640, height: 300, document }).svg;
const png = (s: ChartSpec, rows: TidyRow[]): Element => buildExportSvg(s, rows, {}).querySelector("svg[data-margin-right]")!;
const marginRight = (svg: Element) => Number(svg.getAttribute("data-margin-right"));

describe.each([["live", live], ["export", png]] as const)("%s", (_, draw) => {
  describe.each(["horizontal", "vertical"])("%s", (orientation) => {
    it("two series: only a row with both dots on the axis is labelled", () => {
      expect(texts(draw(spec({ orientation }), tidy(TWO)))).toEqual(["Δ4.0"]);
      expect(texts(draw(spec({ orientation, yAxisPolicy: {} }), tidy(TWO)))).toEqual(["Δ28.0", "Δ4.0", "Δ30.0", "Δ5.0"]);
    });
    it("three series: the other cells are blank, whether the third dot is on the axis or off it", () => {
      for (const c of [20, 60]) {
        const svg = draw(spec({ orientation }), tidy(withC(c)));
        expect(texts(svg)).toEqual(["Δ4.0"]);
        expect(texts(svg, "tbl-dumbbell-gap-header")).toEqual(["Gap, A to B"]);
      }
    });
    it("a third dot off the axis takes no label from a pair that is on it", () => {
      expect(texts(draw(spec({ orientation }), tidy({ N: { A: 12, B: 30, C: 90 } })))).toEqual(["Δ18.0"]);
    });
    it("three series with no pair on the axis: no header, and no room kept for the column", () => {
      const rows = tidy({ N: { A: 2, B: 30, C: 20 }, S: { A: 45, B: 50, C: 25 } });
      const svg = draw(spec({ orientation }), rows);
      expect(texts(svg)).toEqual([]);
      expect(texts(svg, "tbl-dumbbell-gap-header")).toEqual([]);
      const plain = draw(spec({ orientation, gap_annotation: undefined }), rows);
      for (const k of ["data-margin-right", "data-margin-top", "height"]) expect(svg.getAttribute(k)).toBe(plain.getAttribute(k));
    });
    it("a dot exactly on a pinned bound is on the axis", () => {
      expect(texts(draw(spec({ orientation }), tidy({ N: { A: 10, B: 40 }, S: { A: 9, B: 40 } })))).toEqual(["Δ30.0"]);
    });
    it("a reversed axis and a lone bound cut alike", () => {
      expect(texts(draw(spec({ orientation, yAxisPolicy: { min: 40, max: 10 } }), tidy(TWO)))).toEqual(["Δ4.0"]);
      expect(texts(draw(spec({ orientation, yAxisPolicy: { max: 40 } }), tidy(TWO)))).toEqual(["Δ28.0", "Δ4.0"]);
    });
  });

  it("sections (print's dumbbell-sectioned-clip-max)", () => {
    const rows = [
      ...tidy({ North: { A: 12, B: 30 }, South: { A: 18, B: 22 } }, { sec: "P" }),
      ...tidy({ East: { A: 5, B: 44 }, West: { A: 40, B: 41 } }, { sec: "Q" }),
    ];
    const s = spec({ columns: { x: "g", series: "s", value: "v", section: "sec" }, yAxisPolicy: { max: 35 } });
    expect(texts(draw(s, rows))).toEqual(["Δ18.0", "Δ4.0"]);
  });
});

it("the axis ends at the tick it is rounded out to, and a dot up to there is on it", () => {
  const s = spec({ yAxisPolicy: { min: 10, max: 38 } }); // drawn to 40
  expect(texts(live(s, tidy({ N: { A: 20, B: 39 }, S: { A: 20, B: 41 } })))).toEqual(["Δ19.0"]);
});

it("the column is as wide as the labels it prints", () => {
  const rows = tidy({ N: { A: 12, B: 30, C: 20 }, S: { A: 12, B: 3000000000000, C: 20 } });
  const one = tidy({ N: { A: 12, B: 30, C: 20 } });
  expect(marginRight(live(spec(), rows))).toBe(marginRight(live(spec(), one)));
});

it("a header with nothing under it adds no height to the model", () => {
  const rows = tidy({ N: { A: 2, B: 30, C: 20 }, S: { A: 45, B: 50, C: 25 } });
  const long = { series_labels: { A: "Current law as enacted", B: "Collected after behavior" } };
  expect(horizontalBarChartHeight(spec(long), rows)).toBe(horizontalBarChartHeight(spec({ ...long, gap_annotation: undefined }), rows));
  expect(horizontalBarChartHeight(spec({ ...long, yAxisPolicy: {} }), rows)).toBeGreaterThan(horizontalBarChartHeight(spec(long), rows));
});

it.each(["shared", "per-pane"])("small multiples, %s: each pane blanks its own, and the plots align", (mode) => {
  const s = spec({ orientation: "vertical", columns: { x: "g", series: "s", value: "v", facet: "p" }, small_multiples: { columns: 2, mode } });
  const rows = [...tidy(withC(20), { p: "some" }), ...tidy({ North: { A: 2, B: 3, C: 20 } }, { p: "none" })];
  const panes = renderFigure(s, rows, { width: 300, gridWidth: 600, height: 320, document }).panes.map((p) => p.svg!);
  expect(panes.map((p) => texts(p))).toEqual([["Δ4.0"], []]);
  expect(new Set(panes.map((p) => p.getAttribute("data-margin-top"))).size).toBe(1);
});

it("a callout stands where a dropped label would have been", () => {
  const point = { x: "West", y: 40, label: "Off the axis" };
  const place = (gap: boolean | undefined) => {
    const svg = live(spec({ gap_annotation: gap, annotations: { points: [point] } }), tidy({ West: { A: 45, B: 50 } }));
    const t = [...svg.querySelectorAll("text")].find((e) => /Off the axis/.test(e.textContent ?? ""))!;
    return t.outerHTML + t.parentElement!.getAttribute("transform");
  };
  expect(place(true)).toBe(place(undefined));
});
