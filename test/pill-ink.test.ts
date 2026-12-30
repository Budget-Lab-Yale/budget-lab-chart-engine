// @vitest-environment jsdom
//
// The text of a hover value pill: its series' colour, or that colour's darker shade where it does not read on the pill,
// whose white plate lets some of the bar or area under it through.
import { beforeEach, describe, expect, it } from "vitest";
import { READS_AT, PILL_PLATE_OPACITY, pillInk, scoreOver } from "../src/engine/callout-ink";
import { attachHighlightPills } from "../src/engine/crosshair";
import { addBarPill } from "../src/engine/crosshair/coord-draw";
import { TBL_COLORS, labelColor, resolveColor } from "../src/engine/palette";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { BAR_MARK, HIST_MARK, PLOT_MIDDLE, hoverFirstMark, mountHover } from "./helpers/hover-harness";

const [BLUE, AMBER, ROSE] = ["blue", "amber", "rose"].map((c) => resolveColor(c)!) as [string, string, string];
beforeEach(() => { document.body.innerHTML = ""; });

const PILL = ".tbl-coord-pill-text";
const inks = (svgs: Element[]): string[] => [...new Set(svgs.flatMap((s) => [...s.querySelectorAll(PILL)].map((t) => t.getAttribute("fill")!)))];
const rowsOf = (x: string[], series: string[], f = ["P", "Q"]): TidyRow[] =>
  f.flatMap((p) => series.flatMap((s, i) => x.map((c, k) => ({ f: p, x: c, s, v: String(4 + i + k) })))) as unknown as TidyRow[];
const spec = (chartType: string, xAxisType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", data: "d.csv", xAxisType, columns: { x: "x", value: "v", series: "s", facet: "f" }, small_multiples: { columns: 2 }, ...extra }) as unknown as ChartSpec;

describe("pillInk", () => {
  it("keeps a colour that reads, and darkens one that does not", () => {
    expect(pillInk(BLUE)).toBe(BLUE);
    expect(pillInk(AMBER)).toBe("#985E00");
    expect(pillInk(resolveColor("sky")!)).toBe("#0070AF");
    expect(pillInk(resolveColor("grey-200")!)).toBe("#666666");
    expect(pillInk("var(--x)")).toBe("var(--x)");
  });
  it("counts what shows through the plate: rose reads on white, and not over a rose segment", () => {
    expect(pillInk(ROSE)).toBe(ROSE);
    expect(pillInk(ROSE, [{ fill: ROSE }])).toBe(labelColor(ROSE));
    expect(pillInk(ROSE, [{ fill: null }, { fill: "url(#h)" }, { fill: ROSE, opacity: 0 }])).toBe(ROSE);
  });
  it("every palette colour ends in one that reads on the pill, alone and over its own fill", () => {
    const tint = (hex: string): string => `rgb(${[1, 3, 5].map((i) => Math.round(255 + (parseInt(hex.slice(i, i + 2), 16) - 255) * (1 - PILL_PLATE_OPACITY))).join(", ")})`;
    const colors = Object.keys(TBL_COLORS).flatMap((k) => resolveColor(k) ?? []).filter((c) => /^#[0-9A-F]{6}$/i.test(c));
    expect(colors.length).toBeGreaterThan(50);
    for (const c of colors) {
      expect(scoreOver(pillInk(c), ["#FFFFFF"]), c).toBeGreaterThanOrEqual(READS_AT);
      expect(scoreOver(pillInk(c, [{ fill: c }]), [tint(c)]), c).toBeGreaterThanOrEqual(READS_AT);
    }
  });
});

describe("a bar's pill", () => {
  it("takes the bars it lies on where it is drawn, moved off a callout or not", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "400");
    svg.setAttribute("height", "300");
    const bar = { x: 100, y: 100, w: 60, h: 80, fill: ROSE };
    const ink = (cy: number): string => {
      const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      addBarPill(svg, g, document, 130, cy, "middle", "4.00", ROSE, 700, "y", [bar]);
      return g.querySelector(PILL)!.getAttribute("fill")!;
    };
    expect(ink(91)).toBe(ROSE);
    expect(ink(140)).toBe(labelColor(ROSE));
  });
});

describe("the pills a hover draws", () => {
  const cats = ["a", "b"];
  const cases: Array<[string, ChartSpec, TidyRow[], string, string[]]> = [
    ["grouped bars", spec("bar", "categorical"), rowsOf(cats, ["One", "Two"]), BAR_MARK, [BLUE, "#985E00"]],
    ["horizontal bars", spec("bar", "categorical", { orientation: "horizontal", series_colors: { One: "rose", Two: "amber" } }), rowsOf(cats, ["One", "Two"]), BAR_MARK, [ROSE, "#985E00"]],
    ["a stack", spec("stacked", "categorical", { series_colors: { One: "rose", Two: "amber" } }), rowsOf(cats, ["One", "Two"]), BAR_MARK, [labelColor(ROSE), "#985E00"]],
    ["lines", spec("line", "categorical", { series_colors: { One: "rose", Two: "amber" } }), rowsOf(cats, ["One", "Two"]), PLOT_MIDDLE, [ROSE, "#985E00"]],
    ["lines on a numeric axis", spec("line", "numeric", { series_colors: { One: "rose", Two: "amber" } }), rowsOf(["1", "2", "3"], ["One", "Two"]), PLOT_MIDDLE, [ROSE, "#985E00"]],
    ["an area", spec("area", "numeric", { series_colors: { One: "rose", Two: "blue" } }), rowsOf(["1", "2", "3"], ["One", "Two"]), PLOT_MIDDLE, [labelColor(ROSE), BLUE]],
    ["an area on a category axis", spec("area", "categorical", { series_colors: { One: "rose", Two: "blue" } }), rowsOf(cats, ["One", "Two"]), PLOT_MIDDLE, [labelColor(ROSE), BLUE]],
    ["a histogram", spec("histogram", "numeric", { columns: { value: "v", facet: "f" }, bar_color: "amber" }), rowsOf(["1", "2", "3"], ["One"]), HIST_MARK, ["#985E00"]],
  ];
  for (const [name, s, rows, mark, want] of cases) {
    it(name, () => {
      const m = mountHover(s, rows, true);
      hoverFirstMark(m.svgs[0]!, mark);
      expect(inks(m.svgs).sort()).toEqual([...want].sort());
      // The dots and bars keep the series' colour.
      if (s.chartType === "line") expect([...m.svgs[0]!.querySelectorAll(".tbl-coord-dot")].map((d) => d.getAttribute("stroke"))).toContain(AMBER);
      m.teardown();
    });
  }
  it("a picked series' pills", () => {
    const m = mountHover(spec("bar", "categorical", { small_multiples: undefined, columns: { x: "x", value: "v", series: "s" } }), rowsOf(cats, ["One", "Two"], ["P"]));
    const svg = m.svgs[0]!;
    attachHighlightPills(svg, { chartType: "bar", rows: cats.map((c) => ({ _xc: c, series: "Two", _y: 4 })), categories: cats, isFaceted: true } as never).setActive(new Set(["Two"]));
    expect(inks([svg])).toEqual(["#985E00"]);
    m.teardown();
  });
});
