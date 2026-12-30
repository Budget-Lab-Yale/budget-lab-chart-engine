// @vitest-environment jsdom
//
// The text of a hover value pill: its series' colour, or that colour's darker shade where it does not read on the pill,
// whose white plate lets some of a fill through. One ink for a series, wherever its pills stand.
import { beforeEach, describe, expect, it } from "vitest";
import { READS_AT, cardInk, scoreOver } from "../src/engine/callout-ink";
import { buildExportSvg } from "../src/embed/export-png";
import { renderChart } from "../src/engine/index";
import { TBL_COLORS, resolveColor } from "../src/engine/palette";
import { PILL_PLATE_OPACITY, filledPillInk, pillInk } from "../src/engine/pill-ink";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { hoverPlotAt, mountHover } from "./helpers/hover-harness";

const [BLUE, AMBER, ROSE, GREEN] = ["blue", "amber", "rose", "green"].map((c) => resolveColor(c)!) as [string, string, string, string];
const DARK_ROSE = "#9F507D";
const DARK_GREEN = "#127B2C";
beforeEach(() => { document.body.innerHTML = ""; });

describe("pillInk", () => {
  it("a line's or dot's colour: kept where it reads on white, else darker", () => {
    expect([BLUE, ROSE, GREEN].map((c) => pillInk(c))).toEqual([BLUE, ROSE, GREEN]);
    expect([AMBER, resolveColor("sky")!, resolveColor("grey-200")!].map((c) => pillInk(c))).toEqual(["#985E00", "#0070AF", "#666666"]);
    expect(pillInk("var(--x)")).toBe("var(--x)");
  });
  it("a fill's: has to read over the fill showing through too, and over its texture's lines", () => {
    expect(filledPillInk(ROSE, "One", ROSE, undefined)).toBe(DARK_ROSE);
    expect(filledPillInk(GREEN, "One", GREEN, undefined)).toBe(GREEN);
    expect(filledPillInk(GREEN, "One", GREEN, { One: "/" })).toBe(DARK_GREEN);
    expect(filledPillInk(GREEN, "One", GREEN, { Two: "/" })).toBe(GREEN);
    // A mark that names no fill is painted in the page's ink, or with a texture in the series' colour.
    expect(filledPillInk(ROSE, "One", null, undefined)).toBe(DARK_ROSE);
    expect(filledPillInk(BLUE, "One", null, { One: "/" })).toBe(BLUE);
  });
  it("a translucent colour: the shade of the colour it makes over white, for a pill and a callout alike", () => {
    const pale = "rgba(230,159,0,0.5)";
    const shade = pillInk(pale);
    expect(shade).toBe(pillInk("#F3CF80"));
    expect(shade).toMatch(/^#[0-9A-F]{6}$/i);
    expect(scoreOver(shade, ["#FFFFFF"])).toBeGreaterThanOrEqual(READS_AT);
    expect([cardInk(pale), filledPillInk(pale, "One", pale, undefined)]).toEqual([shade, shade]);
    // One that reads as it looks stays as written; so does one that paints nothing.
    for (const c of ["rgba(0,0,0,0.8)", "rgba(230,159,0,0)"]) expect([pillInk(c), cardInk(c)]).toEqual([c, c]);
  });
  it("every palette colour ends in one that reads on the pill, over white and over its own fill", () => {
    const tint = (hex: string): string => `rgb(${[1, 3, 5].map((i) => Math.round(255 + (parseInt(hex.slice(i, i + 2), 16) - 255) * (1 - PILL_PLATE_OPACITY))).join(", ")})`;
    const colors = Object.keys(TBL_COLORS).flatMap((k) => resolveColor(k) ?? []).filter((c) => /^#[0-9A-F]{6}$/i.test(c));
    expect(colors.length).toBeGreaterThan(50);
    for (const c of colors) {
      expect(scoreOver(pillInk(c), ["#FFFFFF"]), c).toBeGreaterThanOrEqual(READS_AT);
      expect(scoreOver(filledPillInk(c, "s", c, undefined), ["#FFFFFF", tint(c)]), c).toBeGreaterThanOrEqual(READS_AT);
    }
  });
});

type Point = [x: string, series: string, value: number, pane: string];
const rowsOf = (points: Point[]): TidyRow[] => points.map(([x, s, v, f]) => ({ x, s, v: String(v), f })) as unknown as TidyRow[];
const grid = (xs: string[], series: string[], v = (i: number, k: number): number => 4 + i + k): TidyRow[] =>
  rowsOf(["P", "Q"].flatMap((f) => series.flatMap((s, i) => xs.map((x, k): Point => [x, s, v(i, k), f]))));
const spec = (chartType: string, xAxisType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", data: "d.csv", xAxisType, columns: { x: "x", value: "v", series: "s", facet: "f" }, small_multiples: { columns: 2 }, ...extra }) as unknown as ChartSpec;
/** The inks of every pill, hovering a two-pane chart from one end to the other. */
const inksOver = (s: ChartSpec, rows: TidyRow[]): { inks: string[]; pills: number; dots: string[] } => {
  const m = mountHover(s, rows, true);
  const [seen, dots] = [[] as string[], new Set<string>()];
  for (let i = 0; i <= 40; i++) {
    hoverPlotAt(m.svgs[0]!, i / 40);
    for (const svg of m.svgs) {
      seen.push(...[...svg.querySelectorAll(".tbl-coord-pill-text")].map((t) => t.getAttribute("fill")!));
      svg.querySelectorAll(".tbl-coord-dot").forEach((d) => dots.add(d.getAttribute("stroke")!));
    }
  }
  m.teardown();
  return { inks: [...new Set(seen)].sort(), pills: seen.length, dots: [...dots].sort() };
};

describe("a series has one ink over every place a pill stands", () => {
  const [cats, nums, colors] = [["a", "b", "c"], ["1", "2", "3"], { series_colors: { One: "rose", Two: "blue" } }];
  const both = ["One", "Two"];
  const [filled, onWhite] = [[DARK_ROSE, BLUE].sort(), [ROSE, BLUE].sort()];
  const cases: Array<[string, ChartSpec, TidyRow[], string[]]> = [
    ["bars", spec("bar", "categorical", colors), grid(cats, both), filled],
    ["horizontal bars", spec("bar", "categorical", { ...colors, orientation: "horizontal", small_multiples: { columns: 2, mode: "per-pane" } }), grid(cats, both), filled],
    ["a stack", spec("stacked", "categorical", colors), grid(cats, both), filled],
    ["an area", spec("area", "numeric", colors), grid(nums, both), filled],
    ["an area on a category axis", spec("area", "categorical", colors), grid(cats, both), filled],
    ["a histogram", spec("histogram", "numeric", { columns: { value: "v", facet: "f" }, bar_color: "rose" }), grid(nums, ["One"]), [DARK_ROSE]],
    ["lines", spec("line", "numeric", colors), grid(nums, both), onWhite],
    ["lines on a category axis", spec("line", "categorical", colors), grid(cats, both), onWhite],
    ["dots", spec("dotplot", "categorical", colors), grid(cats, both), onWhite],
  ];
  for (const [name, s, rows, want] of cases) {
    it(name, () => {
      const { inks, pills, dots } = inksOver(s, rows);
      expect(pills).toBeGreaterThan(4);
      expect(inks).toEqual(want);
      // Only the text is darker: the dots keep the series' colours.
      if (s.chartType === "area") expect(dots).toEqual([BLUE, ROSE].sort());
    });
  }

  it("an area whose pill stands on white beside its band", () => {
    expect(inksOver(spec("area", "numeric", { series_colors: { One: "rose" } }), rowsOf(["P", "Q"].flatMap((f): Point[] => [["1", "One", 100, f], ["1.05", "One", 0, f], ["3", "One", 0, f]]))).inks).toEqual([DARK_ROSE]);
  });
  it("a translucent series, whose callout has the same ink on the page and in the PNG", () => {
    const pale = { series_colors: { One: "rgba(230,159,0,0.5)" } };
    const want = pillInk("#F3CF80");
    expect(inksOver(spec("bar", "categorical", pale), grid(cats, ["One"])).inks).toEqual([want]);
    const s = spec("line", "categorical", { ...pale, small_multiples: undefined, columns: { x: "x", value: "v", series: "s" }, annotations: { points: [{ x: "b", series: "One", label: "Note" }] } });
    const rows = rowsOf(cats.map((x, k): Point => [x, "One", 4 + k, "P"]));
    for (const svg of [renderChart(s, rows, { document, width: 728, height: 400 }).svg, buildExportSvg(s, rows)]) {
      const note = [...svg.querySelectorAll("text")].find((t) => t.textContent === "Note")!;
      expect((note.getAttribute("fill") ?? note.closest("[fill]")!.getAttribute("fill"))!.toUpperCase()).toBe(want.toUpperCase());
    }
  });
  it("narrow bars, one far shorter than its neighbours", () => {
    expect(inksOver(spec("bar", "categorical", { series_colors: { One: "rose" } }), grid(Array.from({ length: 24 }, (_, i) => `c${i}`), ["One"], (_, k) => (k ? 10 : 4))).inks).toEqual([DARK_ROSE]);
  });
  it("a value pinned by a callout, which moves the pill", () => {
    const s = spec("bar", "categorical", { series_colors: { One: "rose" }, annotations: { points: cats.map((x) => ({ x, label: "A note in words" })) } });
    expect(inksOver(s, grid(cats, ["One"])).inks).toEqual([DARK_ROSE]);
  });
});

describe("a textured series", () => {
  const green = { series_colors: { One: "green", Two: "blue" } };
  const both = ["One", "Two"];
  for (const [type, axis, xs] of [["bar", "categorical", ["a", "b"]], ["stacked", "categorical", ["a", "b"]], ["area", "numeric", ["1", "2", "3"]], ["area", "categorical", ["a", "b"]]] as Array<[string, string, string[]]>) {
    it(`${type}, ${axis}: the texture's lines count`, () => {
      expect(inksOver(spec(type, axis, green), grid(xs, both)).inks).toEqual([BLUE, GREEN].sort());
      expect(inksOver(spec(type, axis, { ...green, series_patterns: { One: "/" } }), grid(xs, both)).inks).toEqual([BLUE, DARK_GREEN].sort());
    });
  }
});

describe("the pills of a picked series", () => {
  const cats = ["a", "b"];
  const picked = (extra: Record<string, unknown>, rows: TidyRow[]): string[] => {
    const m = mountHover(spec("stacked", "categorical", { small_multiples: undefined, columns: { x: "x", value: "v", series: "s" }, ...extra }), rows);
    m.container.querySelectorAll<HTMLElement>(".tbl-legend-item")[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const out = [...m.svgs[0]!.querySelectorAll(".tbl-hl-pills .tbl-coord-pill-text")].map((t) => t.getAttribute("fill")!);
    m.teardown();
    return out;
  };
  const rows = rowsOf(["One", "Two"].flatMap((s) => cats.map((x, k): Point => [x, s, 4 + k, "P"])));
  it("are in the ink a hover's are, textured or not", () => {
    expect(picked({ series_colors: { One: "rose" } }, rows)).toEqual([DARK_ROSE, DARK_ROSE]);
    expect(picked({ series_colors: { One: "green" } }, rows)).toEqual([GREEN, GREEN]);
    expect(picked({ series_colors: { One: "green" }, series_patterns: { One: "/" } }, rows)).toEqual([DARK_GREEN, DARK_GREEN]);
  });
  it("a dot plot's are judged on white", () => {
    expect(picked({ chartType: "dotplot", series_colors: { One: "rose" } }, rows)).toEqual([ROSE, ROSE]);
    expect(picked({ chartType: "dotplot", series_colors: { One: "amber" } }, rows)).toEqual(["#985E00", "#985E00"]);
  });
});
