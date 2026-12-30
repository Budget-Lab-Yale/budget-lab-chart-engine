// @vitest-environment jsdom
//
// A series' legend key: the one colour every bar of it is painted in, else its series colour.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { renderFigure } from "../src/engine/index";
import { resolveColor } from "../src/engine/palette";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { tokens } from "../src/theme/tokens";

const OPTS = { document, width: 728, height: 400 };
const row = (time: string, series: string, value: number, f: string): TidyRow => ({ time, series, value: String(value), f }) as unknown as TidyRow;
/** One alone in the first pane, beside Two in the second. */
const MIXED = [row("A", "One", 4, "L"), row("B", "One", 6, "L"), row("A", "One", 3, "R"), row("A", "Two", 5, "R"), row("B", "One", 2, "R"), row("B", "Two", 7, "R")];
/** Each series alone in a pane. */
const ALONE = [row("A", "One", 4, "L"), row("B", "One", 6, "L"), row("A", "Two", 5, "R"), row("B", "Two", 7, "R")];
const spec = (extra: Record<string, unknown>, mode = "shared"): ChartSpec =>
  ({ chartType: "bar", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "f" }, small_multiples: { columns: 2, mode }, ...extra }) as unknown as ChartSpec;
const keys = (s: ChartSpec, rows: TidyRow[]): Array<string | undefined> => renderFigure(s, rows, OPTS).legendItems!.map((i) => i.color?.toUpperCase());
const hex = (name: string): string => resolveColor(name)!.toUpperCase();
const [BLUE, AMBER, VIOLET] = [hex("blue"), hex("amber"), hex("violet")];

describe("the legend key of a series over panes", () => {
  for (const mode of ["shared", "per-pane"]) {
    it(`${mode}: a series painted in two colours takes its series colour`, () => {
      expect(keys(spec({ bar_color: "violet" }, mode), MIXED)).toEqual([BLUE, AMBER]);
      expect(keys(spec({ bar_color: "currentColor" }, mode), MIXED)).toEqual([BLUE, AMBER]);
    });
    it(`${mode}: a category's colour does not key the series`, () => {
      expect(keys(spec({ bar_color: "violet", category_colors: { A: "amber" } }, mode), MIXED)).toEqual([BLUE, AMBER]);
      expect(keys(spec({ bar_color: "violet", category_colors: { A: "amber" } }, mode), ALONE)).toEqual([VIOLET, VIOLET]);
    });
    it(`${mode}: a series painted in one other colour throughout takes that colour`, () => {
      expect(keys(spec({ bar_color: "violet" }, mode), ALONE)).toEqual([VIOLET, VIOLET]);
      expect(keys(spec({ category_colors: { A: "violet", B: "violet" } }, mode), ALONE)).toEqual([VIOLET, VIOLET]);
      expect(keys(spec({ bar_color: "currentColor" }, mode), ALONE)).toEqual([tokens.structural.text_body.toUpperCase(), tokens.structural.text_body.toUpperCase()]);
    });
  }

  it("a hatched key has the texture of the colour it is keyed in, one the chart draws", () => {
    const s = spec({ bar_color: "violet", series_patterns: { One: "/" } });
    const fig = renderFigure(s, MIXED, OPTS);
    const key = fig.legendItems!.find((i) => i.series === "One")!;
    expect(key.hatch!.ground.toUpperCase()).toBe(BLUE);
    expect(key.color!.toUpperCase()).toBe(BLUE);
    expect(fig.panes.some((p) => p.svg!.querySelector(`pattern[id="${key.hatch!.id}"]`))).toBe(true);
  });

  it("a texture is keyed only over a colour the chart draws it on", () => {
    // Every bar of One is a category's colour, and no two alike: its own blue is nowhere.
    const fig = renderFigure(spec({ category_colors: { A: "amber", B: "violet" }, series_patterns: { One: "/" } }), ALONE, OPTS);
    const key = fig.legendItems!.find((i) => i.series === "One")!;
    expect(key.hatch!.ground.toUpperCase()).toBe(AMBER);
    expect(key.color!.toUpperCase()).toBe(AMBER);
  });

  it("the PNG's legend agrees", () => {
    const svg = buildExportSvg(spec({ bar_color: "violet", category_colors: { A: "amber" } }), MIXED).outerHTML.toUpperCase();
    const inKey = svg.slice(0, svg.indexOf(">TWO<"));
    expect(inKey.slice(0, inKey.indexOf(">ONE<"))).toContain(BLUE);
  });
});
