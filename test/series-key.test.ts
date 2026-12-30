// @vitest-environment jsdom
//
// A series' legend key includes every painted bar colour across the panes.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { renderFigure } from "../src/engine/index";
import { resolveColor } from "../src/engine/palette";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { tokens } from "../src/theme/tokens";
import { iconFromLegendItem, iconShapes } from "../src/engine/icon";

const OPTS = { document, width: 728, height: 400 };
const row = (time: string, series: string, value: number, f: string): TidyRow => ({ time, series, value: String(value), f }) as unknown as TidyRow;
/** One alone in the first pane, beside Two in the second. */
const MIXED = [row("A", "One", 4, "L"), row("B", "One", 6, "L"), row("A", "One", 3, "R"), row("A", "Two", 5, "R"), row("B", "One", 2, "R"), row("B", "Two", 7, "R")];
/** Each series alone in a pane. */
const ALONE = [row("A", "One", 4, "L"), row("B", "One", 6, "L"), row("A", "Two", 5, "R"), row("B", "Two", 7, "R")];
const spec = (extra: Record<string, unknown>, mode = "shared"): ChartSpec =>
  ({ chartType: "bar", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "f" }, small_multiples: { columns: 2, mode }, ...extra }) as unknown as ChartSpec;
const keys = (s: ChartSpec, rows: TidyRow[]): string[][] => {
  const items = renderFigure(s, rows, OPTS).legendItems!;
  return ["One", "Two"].map(series => items.filter(i => i.series === series)
    .flatMap(i => iconShapes(iconFromLegendItem(i))).filter(p => p.kind === "rect").map(p => p.fill.toUpperCase()));
};
const hex = (name: string): string => resolveColor(name)!.toUpperCase();
const [BLUE, AMBER, VIOLET] = [hex("blue"), hex("amber"), hex("violet")];

describe("the legend key of a series over panes", () => {
  for (const mode of ["shared", "per-pane"]) {
    it(`${mode}: a series painted in two colours keys both`, () => {
      expect(keys(spec({ bar_color: "violet" }, mode), MIXED)).toEqual([[VIOLET, BLUE], [AMBER]]);
      expect(keys(spec({ bar_color: "currentColor" }, mode), MIXED)).toEqual([[tokens.structural.text_body.toUpperCase(), BLUE], [AMBER]]);
    });
    it(`${mode}: category colours are included in appearance order`, () => {
      expect(keys(spec({ bar_color: "violet", category_colors: { A: "amber" } }, mode), MIXED)).toEqual([[AMBER, VIOLET, BLUE], [AMBER]]);
      expect(keys(spec({ bar_color: "violet", category_colors: { A: "amber" } }, mode), ALONE)).toEqual([[AMBER, VIOLET], [AMBER, VIOLET]]);
    });
    it(`${mode}: a series painted in one other colour throughout takes that colour`, () => {
      expect(keys(spec({ bar_color: "violet" }, mode), ALONE)).toEqual([[VIOLET], [VIOLET]]);
      expect(keys(spec({ category_colors: { A: "violet", B: "violet" } }, mode), ALONE)).toEqual([[VIOLET], [VIOLET]]);
      expect(keys(spec({ bar_color: "currentColor" }, mode), ALONE)).toEqual([[tokens.structural.text_body.toUpperCase()], [tokens.structural.text_body.toUpperCase()]]);
    });
  }

  it("a hatched key has the texture of the colour it is keyed in, one the chart draws", () => {
    const s = spec({ bar_color: "violet", series_patterns: { One: "/" } });
    const fig = renderFigure(s, MIXED, OPTS);
    const hatches = fig.legendItems!.filter(i => i.series === "One").flatMap(i => i.paints?.map(p => p.hatch!) ?? [i.hatch!]);
    expect(hatches.map(h => h.ground.toUpperCase())).toEqual([VIOLET, BLUE]);
    for (const hatch of hatches) expect(fig.panes.some((p) => p.svg!.querySelector(`pattern[id="${hatch.id}"]`))).toBe(true);
  });

  it("a texture is keyed only over a colour the chart draws it on", () => {
    // Every bar of One is a category's colour, and no two alike: its own blue is nowhere.
    const fig = renderFigure(spec({ category_colors: { A: "amber", B: "violet" }, series_patterns: { One: "/" } }), ALONE, OPTS);
    const hatches = fig.legendItems!.filter(i => i.series === "One").flatMap(i => i.paints?.map(p => p.hatch!) ?? [i.hatch!]);
    expect(hatches.map(h => h.ground.toUpperCase())).toEqual([AMBER, VIOLET]);
  });

  it("the PNG's legend agrees", () => {
    const svg = buildExportSvg(spec({ bar_color: "violet", category_colors: { A: "amber" } }), MIXED);
    // CSSOM normalizes hex to rgb(); preserve the full ordered list of paints.
    const expected = [AMBER, VIOLET, BLUE, AMBER].map(color => {
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.style.fill = color;
      return rect.style.fill;
    });
    expect([...svg.querySelectorAll<SVGElement>(".tbl-icon rect")].map(e => e.style.fill))
      .toEqual(expected);
  });
});
