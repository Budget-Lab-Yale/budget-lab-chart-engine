// @vitest-environment jsdom
// Waterfall `total` steps (the start and end levels) fill with the house grey by default, live and in
// the PNG export; deltas keep blue/red; `waterfall.colors.total` and `category_colors` still win.
import { describe, it, expect } from "vitest";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { buildExportSvg } from "../src/embed/export-png";
import { TBL_COLORS } from "../src/engine/palette";
import { mountHover, hoverFirstMark, coordShown, BAR_MARK } from "./helpers/hover-harness";

const GREY = TBL_COLORS.grey!; // #6D6D6D, the palette token `grey`
const BLUE = TBL_COLORS.blue!;
const RED = TBL_COLORS.red!;
const NAVY = TBL_COLORS.navy!;

const base = {
  chartType: "waterfall", xAxisType: "categorical", title: "t",
  columns: { x: "time", value: "value", kind: "kind" }, data: "d.csv",
} as unknown as ChartSpec;
const rows = [["Start", "10", "total"], ["Up", "4", ""], ["Down", "-3", ""], ["End", "", "total"]]
  .map(([time, value, kind]) => ({ time, value, kind })) as unknown as TidyRow[];

const fills = (svg: Element): string[] =>
  Array.from(svg.querySelectorAll(BAR_MARK)).map((r) => (r.getAttribute("fill") ?? "").toUpperCase());

describe("waterfall totals draw grey", () => {
  it("grey is a palette token distinct from the old navy default", () => {
    expect(GREY).toBe("#6D6D6D");
    expect(GREY).not.toBe(NAVY);
  });

  it("live: start and end totals fill grey, deltas keep blue and red", () => {
    const { svgs, teardown } = mountHover(base, rows);
    expect(fills(svgs[0]!)).toEqual([GREY, BLUE, RED, GREY]);
    teardown();
  });

  it("export: the PNG path paints the same fills", () => {
    expect(fills(buildExportSvg(base, rows))).toEqual([GREY, BLUE, RED, GREY]);
  });

  it("a middle subtotal is a total step too, and draws grey", () => {
    const sub = [["Start", "10", "total"], ["Up", "4", ""], ["Sub", "", "total"], ["Down", "-3", ""], ["End", "", "total"]]
      .map(([time, value, kind]) => ({ time, value, kind })) as unknown as TidyRow[];
    expect(fills(buildExportSvg(base, sub))).toEqual([GREY, BLUE, GREY, RED, GREY]);
  });

  it("an explicit waterfall.colors.total still wins, live and export", () => {
    const spec = { ...base, waterfall: { colors: { total: "navy" } } } as unknown as ChartSpec;
    const { svgs, teardown } = mountHover(spec, rows);
    expect(fills(svgs[0]!)).toEqual([NAVY, BLUE, RED, NAVY]);
    teardown();
    expect(fills(buildExportSvg(spec, rows))).toEqual([NAVY, BLUE, RED, NAVY]);
  });

  it("category_colors still wins over the grey default", () => {
    const spec = { ...base, category_colors: { End: "green" } } as unknown as ChartSpec;
    expect(fills(buildExportSvg(spec, rows))).toEqual([GREY, BLUE, RED, TBL_COLORS.green!.toUpperCase()]);
  });

  it("the running-total value labels on totals are grey too, live and export", () => {
    const spec = { ...base, valueLabels: { show: true } } as unknown as ChartSpec;
    const labelFills = (svg: Element): Record<string, string> =>
      Object.fromEntries(
        Array.from(svg.querySelectorAll("text[fill]"))
          .filter((t) => /^\d+$/.test(t.textContent ?? ""))
          .map((t) => [t.textContent!, (t.getAttribute("fill") ?? "").toUpperCase()]),
      );
    const { svgs, teardown } = mountHover(spec, rows);
    // Down and End both read "11", so check Start (10, a total) and Up (14, a rise).
    expect(labelFills(svgs[0]!)["10"]).toBe(GREY);
    expect(labelFills(svgs[0]!)["14"]).toBe(BLUE);
    teardown();
    expect(labelFills(buildExportSvg(spec, rows))["10"]).toBe(GREY);
  });

  it("hovering a total: its value pill text follows the grey fill", () => {
    const { svgs, teardown } = mountHover(base, rows);
    const svg = svgs[0]!;
    hoverFirstMark(svg, BAR_MARK); // Start, a total
    expect(coordShown(svg)).toBe(true);
    const pillText = svg.querySelector("g.tbl-coord .tbl-coord-pill-text")!;
    expect(pillText.textContent).toBe("10");
    expect(pillText.getAttribute("fill")!.toUpperCase()).toBe(GREY);
    teardown();
  });
});
