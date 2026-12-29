// @vitest-environment jsdom
//
// A value tick never lies on a line, an area's outline, a dot or a dumbbell: where one would, the plot starts past it.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { measuredLabelWidth } from "../src/engine/axes";
import { renderChart, renderFigure } from "../src/engine/index";
import { tickMarksRoom } from "../src/engine/tick-marks";
import { mountChart } from "../src/engine/render-live";
import type { RenderOptions } from "../src/engine/pane";
import type { TidyRow } from "../src/data/index";
import { isColorRef } from "../src/spec/color-ref";
import type { ChartSpec } from "../src/spec/types";
import { chartOf } from "./helpers/callout-geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const LONG = " billion dollars";
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x", value: "v", series: "s" }, value_suffix: LONG, yAxisPolicy: { min: 0, max: 40 }, ...extra }) as unknown as ChartSpec;
/** Values that start at `from` and rise to 40, on x 0 to 10. */
const rise = (from: number): TidyRow[] => rowsOf("x,v,s", Array.from({ length: 11 }, (_, i) => `${i},${from + ((40 - from) * i) / 10},A`));
const OPTS = (width: number, more: Partial<RenderOptions> = {}): RenderOptions => ({ document, width, height: 400, ...more });
const marginOf = (svg: Element): number => Number((chartOf(svg) as SVGSVGElement).dataset.marginLeft);
const wide = (t: string): number => measuredLabelWidth(t, 10.5);
const margin = (s: ChartSpec, r: TidyRow[], width = 728, more: Partial<RenderOptions> = {}): number => marginOf(renderChart(s, r, OPTS(width, more)).svg);

describe("value ticks and a chart's marks", () => {
  it("a line that starts under a tick starts 4px past it, its stroke counted, at each width and in the PNG", () => {
    // At 400px tall, 11 is some 8px over the 10 gridline: behind that tick's text.
    const need = Math.ceil(wide("10" + LONG) + 4 + 1);
    for (const w of [728, 430]) expect(margin(spec("line"), rise(11), w)).toBe(need);
    expect(marginOf(buildExportSvg(spec("line"), rise(10.6)))).toBe(need);
  });

  it("only the ticks that cover a mark count: a wider one elsewhere does not", () => {
    const rows = rowsOf("x,v,s", ["0,120,A", "5,600,A", "10,1000,A"]);
    const s = spec("line", { yAxisPolicy: { min: 0, max: 1000 }, thousands_separator: true });
    const ticks = [...renderChart(s, rows, OPTS(728)).svg.querySelectorAll("g.tbl-y-tick-label text")].map((t) => t.textContent!);
    expect(ticks).toContain("1,000" + LONG);
    // On 0 to 1000 by 200, 120 is clear of every tick; 210 is under the 200 tick.
    expect(margin(s, rows)).toBe(44);
    const hit = rowsOf("x,v,s", ["0,210,A", "5,600,A", "10,1000,A"]);
    expect(margin(s, hit)).toBe(Math.ceil(wide("200" + LONG) + 5));
  });

  it("a line that passes under a tick further in counts, one that starts past every tick does not", () => {
    // From 3 up to 40 within the tick's width.
    expect(margin(spec("line"), rowsOf("x,v,s", ["0,3,A", "1,40,A", "10,40,A"]))).toBeGreaterThan(44);
    expect(margin(spec("line", { xAxisPolicy: { min: 0 } }), rowsOf("x,v,s", ["4,11,A", "10,40,A"]))).toBe(44);
  });

  it("a break in a line is not a line", () => {
    const rows = rowsOf("x,v,s", ["0,3,A", "1,,A", "2,40,A", "10,40,A"]);
    expect(margin(spec("line"), rows)).toBe(44);
  });

  it("a bold line and point markers count with what they paint", () => {
    const base = margin(spec("line"), rise(11));
    expect(margin(spec("line", { series_styles: { A: { bold: true } } }), rise(11))).toBeGreaterThanOrEqual(base);
    expect(margin(spec("line", { points: true }), rise(11))).toBeGreaterThan(base);
  });

  it("an area counts at its outline, not its fill", () => {
    expect(margin(spec("area"), rise(11))).toBe(Math.ceil(wide("10" + LONG) + 4));
    // The 10 and 20 ticks lie on the fill, and no tick on the outline.
    expect(margin(spec("area"), rise(25))).toBe(44);
  });

  it("scatter dots, dot plots and vertical dumbbells keep clear of the ticks", () => {
    expect(margin(spec("scatter"), rise(11))).toBeGreaterThan(Math.ceil(wide("10" + LONG) + 4));
    const cats = rowsOf("x,v,s", "abcdefghijkl".split("").flatMap((c) => [`${c},11,A`, `${c},31,B`]));
    for (const type of ["dotplot", "dumbbell"]) {
      const s = spec(type, { xAxisType: "categorical", orientation: "vertical" });
      const svg = renderChart(s, cats, OPTS(430)).svg;
      expect(marginOf(svg), type).toBeGreaterThan(44);
      expect(margin({ ...s, value_suffix: "" } as ChartSpec, cats, 430), type).toBe(44);
    }
  });

  it("the live card counts the plate; its text keeps the same 4px", () => {
    const c = document.createElement("div");
    document.body.append(c);
    Object.defineProperty(c, "clientWidth", { value: 728, configurable: true });
    const un = mountChart(c, { spec: spec("line"), rows: rise(11) });
    expect(marginOf(c)).toBe(Math.ceil(4 + wide("10" + LONG) + 4 + 1));
    (un as unknown as (() => void) | undefined)?.();
    c.remove();
  });

  it("ticks clear of the marks change nothing, nor does a tickLabel hook, nor ticks that would take half the plot", () => {
    expect(margin(spec("line", { value_suffix: "" }), rise(11))).toBe(44);
    expect(margin(spec("line"), rise(11), 728, { hooks: { tickLabel: (_: unknown, c: { default?: string }) => c?.default ?? "x" } as never })).toBe(44);
    expect(margin(spec("line"), rise(11), 120)).toBe(44);
  });

  it("a line cut at a pinned axis starts at the plot's edge, past the ticks it runs under", () => {
    const s = spec("line", { xAxisPolicy: { min: 5, max: 10 }, yAxisPolicy: { min: 0, max: 40 } });
    expect(margin(s, rowsOf("x,v,s", ["0,11,A", "10,11,A"]))).toBe(Math.ceil(wide("10" + LONG) + 4));
    expect(margin({ ...s, value_suffix: "" } as ChartSpec, rowsOf("x,v,s", ["0,11,A", "10,11,A"]))).toBe(44);
  });

  it("a tick that ends 1px short of a line counts, on a plate or not", () => {
    // "$4,000B" is 41.6px wide, and the line's stroke starts at 43.
    const s = spec("line", { value_prefix: "$", value_suffix: "B", thousands_separator: true, yAxisPolicy: { min: 4000, max: 9000 } });
    const rows = rowsOf("x,v,s", ["0,4074,A", "10,8600,A"]);
    expect(wide("$4,000B")).toBeLessThan(42);
    expect(margin(s, rows)).toBe(Math.ceil(wide("$4,000B") + 5));
    expect(margin(s, rows, 728, { tickPlates: true })).toBe(Math.ceil(wide("$4,000B") + 9));
  });

  it("dots on an axis of one value count, and overlays do not", () => {
    const flat = rowsOf("x,v,s", ["0,5,A", "4,5,A", "9,5,A"]);
    expect(margin(spec("scatter", { yAxisPolicy: { min: 5, max: 5 } }), flat)).toBeGreaterThan(44);
    const apart = rowsOf("x,v,s", ["5,25,A", "9,35,A"]);
    const s = spec("scatter", { xAxisPolicy: { min: 0 }, overlays: [{ slope: 0, intercept: 11, domain: "axis" }] });
    expect(margin(s, apart)).toBe(44);
  });

  it("marks that paint nothing do not count", () => {
    expect(margin(spec("line", { series_colors: { A: "transparent" } }), rise(11))).toBe(44);
    expect(margin(spec("line", { points: true, series_colors: { A: "transparent" } }), rise(11))).toBe(44);
    expect(margin(spec("area", { series_colors: { A: "transparent" } }), rise(11))).toBe(44);
    // Dots at 3 and 25, clear of every tick; the connector crosses the 10 and 20 ticks.
    const cats = rowsOf("x,v,s", "abcdefghijkl".split("").flatMap((c) => [`${c},3,A`, `${c},25,B`]));
    const stem = (connector: Record<string, unknown>): number =>
      margin(spec("dumbbell", { xAxisType: "categorical", orientation: "vertical", connector }), cats, 430);
    expect(stem({})).toBeGreaterThan(44);
    expect(stem({ color: "transparent" })).toBe(44);
    expect(stem({ color: "none" })).toBe(44);
    expect(stem({ width: 0 })).toBe(44);
    // A dot in the neutral ink is seen whatever its series' colour is.
    const low = rowsOf("x,v,s", "abcdefghijkl".split("").map((c) => `${c},11,A`));
    const ink = (series_marker: Record<string, string>): number =>
      margin(spec("dumbbell", { xAxisType: "categorical", orientation: "vertical", series_colors: { A: "none" }, series_marker }), low, 430);
    expect(ink({})).toBe(44);
    expect(ink({ A: "hollow" })).toBe(44);
    expect(ink({ A: "ink" })).toBeGreaterThan(44);
  });

  const UNSEEN = [
    "none", "NONE", " none ", "transparent", "#0720", "#0072B200",
    "rgba(0, 114, 178, 0)", "rgba(0,114,178,0%)", "rgba(0,114,178,0.0)", "rgba(0,114,178,-1)", "rgb(0, 114, 178, 0)", "rgba(0%, 50%, 70%, 0)",
    "rgb(0 114 178 / 0)", "rgb(0 114 178/0%)", "rgb(0 114 178 / none)", "rgb(none 114 178 / 0)", "rgb(0 114 178 /* c */ / 0)", "rgb(from red r g b / 0)",
    "hsla(200, 100%, 35%, 0)", "hsl(200deg 100% 35% / 0)", "hwb(200 0% 30% / 0)", "lab(45% -8 -40 / 0)", "lch(45% 41 258 / 0%)",
    "oklab(0.5 -0.05 -0.12 / 0)", "oklch(0.5 0.13 245 / 0)", "color(srgb 0 0.4 0.7 / 0)", "color(display-p3 0 0.4 0.7 / none)",
    "color-mix(in srgb, transparent, transparent)", "color-mix(in srgb, red 0%, rgb(0% 0% 0% / 0))", "color-mix(in oklch, transparent 100%, red)",
  ];
  const SEEN = [
    "blue", "currentcolor", "teal", "#072", "#0072B2", "#0721", "#0072B201", "rgb(0, 114, 178)", "rgba(0, 114, 178, 0.01)", "rgb(0 114 178)", "rgb(0 114 178 / 1%)",
    "rgb(none none none)", "hsl(200 100% 35%)", "hsl(0, 0%, 0%)", "hwb(200 0% 30%)", "lab(45% -8 -40)", "lch(45% 41 258 / 0.5)", "oklab(0.5 0 0)", "oklch(0.5 0 0 / 10%)",
    "color(srgb 0 0 0)", "color-mix(in srgb, transparent, red)", "color-mix(in srgb, red 1%, transparent)", "var(--c)", "url(#p)",
  ];
  it("a colour that paints nothing is known in every form a spec may give it", () => {
    for (const c of [...UNSEEN, ...SEEN]) expect(isColorRef(c), c).toBe(true);
    for (const c of UNSEEN) expect([c, margin(spec("line", { series_colors: { A: c } }), rise(11))]).toEqual([c, 44]);
    for (const c of SEEN) expect([c, margin(spec("line", { series_colors: { A: c } }), rise(11))]).toEqual([c, 81]);
  });

  it("an area's projected stretch faded to nothing does not count", () => {
    const rows = rise(11).map((r, i) => ({ ...r, p: i < 5 ? "true" : "false" })) as unknown as TidyRow[];
    const at = (fillOpacity: number): number => margin(spec("area", { projected_field: "p", projected_style: { fillOpacity } }), rows);
    expect(at(0.2)).toBeGreaterThan(44);
    expect(at(0)).toBe(44);
  });

  it("a mark cut at a pinned axis counts by the part that shows", () => {
    const pinned = { xAxisPolicy: { min: 0, max: 10 } };
    expect(margin(spec("scatter", pinned), rowsOf("x,v,s", ["-0.02,11,A", "10,35,A"]))).toBeGreaterThan(44);
    expect(margin(spec("scatter", pinned), rowsOf("x,v,s", ["-1,11,A", "10,35,A"]))).toBe(44);
    // Half the stroke of a line just below the axis' foot shows, under the "0" tick.
    expect(margin(spec("line"), rowsOf("x,v,s", ["0,-0.05,A", "10,-0.05,A"]))).toBeGreaterThan(44);
    expect(margin(spec("line"), rowsOf("x,v,s", ["0,-2,A", "10,-2,A"]))).toBe(44);
  });

  it("restacking an area does not move the plot", () => {
    // B's own top edge starts at 25, clear of the ticks; with A beneath it, at 11, under the 10 tick.
    const rows = rowsOf("x,v,s", ["0,25,A", "10,20,A", "0,11,B", "10,15,B"]);
    const s = spec("area", { series_order: ["A", "B"] });
    const usual = margin(s, rows);
    expect(margin(s, rows, 728, { stackOrder: ["B", "A"] })).toBe(usual);
  });

  it("a title selector's option takes the margin its own marks need", () => {
    const rows = [...rise(11).map((r) => ({ ...r, m: "Low" })), ...rise(25).map((r) => ({ ...r, m: "High" }))] as unknown as TidyRow[];
    const s = spec("line", { title: "Rate, {m}", title_selectors: { m: { column: "m", default: "Low", options: [{ id: "Low", label: "Low" }, { id: "High", label: "High" }] } } });
    expect(margin(s, rows, 728, { selections: { m: "Low" } })).toBe(Math.ceil(wide("10" + LONG) + 5));
    expect(margin(s, rows, 728, { selections: { m: "High" } })).toBe(44);
  });

  it("a hook is called as often as without wide ticks", () => {
    const calls = (value_suffix: string): number => {
      let n = 0;
      renderChart(spec("line", { value_suffix }), rise(11), OPTS(728, { hooks: { afterRender: () => { n++; } } as never }));
      return n;
    };
    expect(calls(LONG)).toBe(1);
    expect(calls("")).toBe(1);
  });

  it("a chart of 200,000 dots and line breaks does not overflow the call stack", () => {
    const n = 200_000;
    const xs = Array.from({ length: n }, (_, i) => i);
    const scene = {
      ticks: [{ value: 10, text: "10" + LONG }], yDomain: [0, 40] as [number, number], frame: { x0: 44, x1: 712, y0: 18, y1: 378 },
      x: { domain: [0, n] as [number, number] }, clipped: false, plates: false,
    };
    const dots = xs.map((x) => ({ x, y: 11, dx: 0, left: 4, right: 4, up: 4, down: 4 }));
    const paths = xs.map((x) => ({ points: [[x, 11], [x + 0.5, 11]] as Array<[number, number]>, half: 1 }));
    expect(tickMarksRoom({ ...scene, marks: { dots, paths } })?.covers).toBe(true);
    const gaps = rowsOf("x,v,s", xs.map((x) => `${x},${x % 3 ? 25 : ""},A`));
    expect(margin(spec("line"), gaps)).toBe(44);
  }, 60_000);

  it("panes that draw ticks share the margin any of them needs", () => {
    const rows = [...rise(11).map((r) => ({ ...r, f: "one" })), ...rise(25).map((r) => ({ ...r, f: "two" }))] as unknown as TidyRow[];
    const s = spec("line", { columns: { x: "x", value: "v", series: "s", facet: "f" }, small_multiples: { mode: "per-pane", columns: 2 }, yAxisPolicy: { min: 0, max: 40 } });
    const margins = renderFigure(s, rows, OPTS(728)).panes.map((p) => marginOf(p.svg!));
    expect(margins).toEqual([Math.ceil(wide("10" + LONG) + 5), Math.ceil(wide("10" + LONG) + 5)]);
  });

  it("beside a reference line's label, the plot keeps half its width, and only bars take a right margin for one", () => {
    const right = (svg: Element): number => Number((chartOf(svg) as SVGSVGElement).dataset.marginRight);
    const yAxis = [{ y: 5, label: "The average of them all" }];
    const usual = right(renderChart(spec("line"), rise(11), OPTS(728)).svg);
    const bins = rowsOf("x", Array.from({ length: 60 }, (_, i) => String(i % 12)));
    const hist = (extra: Record<string, unknown>): ChartSpec =>
      spec("histogram", { columns: { x: "x" }, histogram: { binWidth: 1, domain: [0, 12] }, yAxisPolicy: { min: 0, max: 8 }, annotations: { yAxis: [{ y: 3, label: "Average" }] }, ...extra });
    for (const w of [728, 430, 300]) {
      const line = renderChart(spec("line", { annotations: { yAxis } }), rise(11), OPTS(w)).svg;
      expect(marginOf(line)).toBe(margin(spec("line"), rise(11), w));
      expect(right(line)).toBe(usual);
      // Bins with a line over them take the two margins the bins take alone.
      const both = [{}, { overlays: [{ type: "function", fun: "3 + x / 4", label: "Trend" }] }].map((o) => renderChart(hist(o), bins, OPTS(w)).svg);
      expect(both.map((s) => [marginOf(s), right(s)])[1]).toEqual([marginOf(both[0]!), right(both[0]!)]);
      expect(both[1]!.querySelectorAll('[aria-label="line"]').length).toBeGreaterThan(both[0]!.querySelectorAll('[aria-label="line"]').length);
      for (const s of [line, ...both]) expect(w - marginOf(s) - right(s)).toBeGreaterThanOrEqual((w - 44 - usual) / 2 - 1);
      if (w === 728) {
        expect(marginOf(both[1]!)).toBeGreaterThan(44);
        expect(right(both[1]!)).toBeGreaterThan(usual);
      }
    }
  });
});
