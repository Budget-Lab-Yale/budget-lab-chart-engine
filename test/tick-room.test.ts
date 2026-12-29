// @vitest-environment jsdom
//
// Value ticks wider than the left margin take room from the plot, so no bar is drawn under them.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { measuredLabelWidth } from "../src/engine/axes";
import { renderChart, renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";
import { chartOf } from "./helpers/callout-geometry";
import { translateOf } from "./helpers/geometry";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, value_suffix: " billion dollars", ...extra }) as unknown as ChartSpec;
const ROWS = rowsOf("c,v,s", "abcdefgh".split("").flatMap((c, i) => [`${c},${20 + i},A`, `${c},${10 + i},B`]));
const ONE = rowsOf("c,v", "abcdefgh".split("").map((c, i) => `${c},${20 + i}`));
const STEPS = rowsOf("c,v", ["a,30", "b,-10", "c,5", "d,4", "e,3", "f,2", "g,1", "h,1"]);
const HIST = rowsOf("v", Array.from({ length: 60 }, (_, i) => String(i % 12)));
const CHARTS: Array<[string, ChartSpec, TidyRow[]]> = [
  ["bar", spec("bar", { columns: { x: "c", value: "v" } }), ONE],
  ["grouped", spec("bar"), ROWS],
  ["stacked", spec("stacked"), ROWS],
  ["waterfall", spec("waterfall", { columns: { x: "c", value: "v" } }), STEPS],
  ["histogram", { chartType: "histogram", title: "t", xAxisType: "numeric", data: "d.csv", columns: { value: "v" }, value_suffix: " billion dollars" } as unknown as ChartSpec, HIST],
];
const marginOf = (svg: Element): number => Number((chartOf(svg) as SVGSVGElement).dataset.marginLeft);
/** The right edge of the widest tick, and the left edge of the first bar. */
const edges = (svg: Element): { tick: number; bar: number } => {
  const ticks = [...chartOf(svg).querySelectorAll("g.tbl-y-tick-label text")].flatMap((t) => { const l = [...t.querySelectorAll("tspan")]; return l.length ? l.map((x) => x.textContent!) : [t.textContent!]; });
  expect(ticks.length).toBeGreaterThan(1);
  return { tick: Math.max(...ticks.map((t) => measuredLabelWidth(t, 10.5))), bar: Math.min(...[...chartOf(svg).querySelectorAll('g[aria-label="bar"] rect, g[aria-label="rect"] rect')].filter((b) => Number(b.getAttribute("height")) > 0).map((b) => translateOf(b)[0] + Number(b.getAttribute("x")))) };
};

describe("value ticks wider than the left margin", () => {
  for (const [name, s, r] of CHARTS) {
    it(`${name}: the first bar starts just past the widest tick, at each width and in the PNG`, () => {
      for (const [where, svg] of [728, 430].map((width): [string, Element] => [String(width), renderChart(s, r, { document, width, height: 400 }).svg]).concat([["png", buildExportSvg(s, r)]])) {
        const { tick, bar } = edges(svg);
        expect(marginOf(svg), where).toBeGreaterThan(44);
        expect(bar - tick, where).toBeGreaterThanOrEqual(3.9);
        // The totals and levels keep clear of the ticks too, and are wider than their bars.
        expect(bar - tick, where).toBeLessThan(name === "stacked" ? 12 : 9);
      }
    });
    it(`${name}: ticks that clear the first bar change nothing`, () => {
      const short = { ...s, value_suffix: "" } as ChartSpec;
      for (const svg of [renderChart(short, r, { document, width: 430, height: 400 }).svg, buildExportSvg(short, r)]) expect(marginOf(svg)).toBe(44);
    });
  }
  it("the live card counts the plate its ticks are drawn on", () => {
    const [, s, r] = CHARTS[2]!;
    const plain = renderChart(s, r, { document, width: 430, height: 400 }).svg;
    const plates = renderChart(s, r, { document, width: 430, height: 400, tickPlates: true }).svg;
    expect(edges(plates).bar - edges(plates).tick).toBeGreaterThanOrEqual(7.9);
    expect(marginOf(plates)).toBeGreaterThan(marginOf(plain));
    const host = document.createElement("div");
    mountChart(host, { spec: s, rows: r, width: 430 });
    expect(marginOf(host.querySelector("svg.tblchart, .figure-canvas svg")!)).toBe(marginOf(plates));
  });
  it("a chart given no size takes the margin of the 640px it is drawn at", () => {
    const [, s, r] = CHARTS[2]!;
    const bare = marginOf(renderChart(s, r, { document }).svg);
    expect(bare).toBeGreaterThan(44);
    expect(bare).toBe(marginOf(renderChart(s, r, { document, width: 640, height: 320 }).svg));
  });
  it("ticks of several lines take the room of the widest", () => {
    const s = spec("stacked", { value_suffix: "\nbillion inflation-adjusted\ndollars" });
    const { tick, bar } = edges(renderChart(s, ROWS, { document, width: 728, height: 400 }).svg);
    expect(bar).toBeGreaterThan(tick);
  });
  it("where they would leave the plot under half its width, they stay over the bars", () => {
    const s = spec("stacked", { value_suffix: " billion inflation-adjusted dollars of federal revenue" });
    expect(marginOf(renderChart(s, ROWS, { document, width: 430, height: 400 }).svg)).toBe(44);
    expect(marginOf(renderChart(s, ROWS, { document, width: 920, height: 400 }).svg)).toBeGreaterThan(44);
  });
  it("lines, horizontal bars and a chart whose ticks a hook writes keep their margin; each hook is called as often as without it", () => {
    const line = spec("line");
    expect(marginOf(renderChart(line, ROWS, { document, width: 430, height: 400 }).svg)).toBe(44);
    const calls: string[] = [];
    const tickLabel = (_: unknown, ctx: { default?: string }) => { calls.push("t"); return ctx?.default ?? "x"; };
    expect(marginOf(renderChart(spec("stacked"), ROWS, { document, width: 430, height: 400, hooks: { tickLabel } as never }).svg)).toBe(44);
    let labels = 0;
    const count = (width: number, value_suffix: string): number => {
      labels = 0;
      renderChart(spec("stacked", { value_suffix }), ROWS, { document, width, height: 400, hooks: { valueLabel: () => { labels++; return "1"; } } as never });
      return labels;
    };
    expect(count(430, " billion dollars")).toBe(count(430, ""));
  });
  it("a callout's warning is of the layout that is kept, once", () => {
    const s = spec("bar", { columns: { x: "c", value: "v" }, yAxisPolicy: { min: 0, max: 20 }, annotations: { points: [{ x: "b", y: 20, label: "Unbreakablelongword" }] } });
    const notes: string[] = [];
    renderChart(s, ONE, { width: 430, height: 400, measureOnly: (w) => notes.push(w) });
    const kept: string[] = [];
    const svg = renderChart(s, ONE, { document, width: 430, height: 400 }).svg;
    renderChart(s, ONE, { width: 430, height: 400, marginLeft: marginOf(svg), measureOnly: (w) => kept.push(w) });
    expect(marginOf(svg)).toBeGreaterThan(44);
    expect(kept.length).toBeGreaterThan(0);
    expect(notes).toEqual(kept);
  });
  describe("panes of unequal width", () => {
    const rows = ["One", "Two"].flatMap((g) => ONE.map((x) => ({ ...x, g }))) as unknown as TidyRow[];
    const drawn = (value_suffix: string, mode: string, pane_widths: number[], data = rows) =>
      renderFigure(spec("bar", { columns: { x: "c", value: "v", facet: "g" }, value_suffix, small_multiples: { mode, columns: 2, pane_widths } }), data, { document, gridWidth: 920, gridGap: 20, height: 320 }).panes.map((p) => p.svg!);
    const plot = (svg: Element): number => { const d = chartOf(svg) as SVGSVGElement; return Number(d.getAttribute("width")) - Number(d.dataset.marginLeft) - Number(d.dataset.marginRight); };
    const LONG = " billion inflation-adjusted dollars", LONGER = " billion inflation-adjusted dollars of federal revenue";
    for (const widths of [[1, 4], [4, 1], [1, 1.5]]) {
      it(`per-pane, ${widths.join(":")}: every pane's bars start past its ticks, or no margin moves`, () => {
        const plain = drawn("", "per-pane", widths).map(plot);
        for (const suffix of [" billion dollars", LONG, LONGER]) {
          const panes = drawn(suffix, "per-pane", widths);
          const margins = panes.map(marginOf);
          expect(margins[1], suffix).toBe(margins[0]);
          panes.forEach((p, i) => expect(plot(p) / plain[i]!, suffix).toBeGreaterThanOrEqual(0.5));
          if (margins[0]! > 44) for (const p of panes) expect(edges(p).bar - edges(p).tick, suffix).toBeGreaterThanOrEqual(3.9);
        }
        expect(marginOf(drawn(" billion dollars", "per-pane", widths)[0]!)).toBeGreaterThan(44);
      });
    }
    it("per-pane, 1:4: long ticks still get room, and longer ones than half a plot allows get none", () => {
      expect(drawn(LONG, "per-pane", [1, 4]).map(marginOf).every((m) => m > 160)).toBe(true);
      expect(drawn(LONGER, "per-pane", [1, 4]).map(marginOf)).toEqual([44, 44]);
    });
    it("shared, 1:4: a narrow first pane gives up only its share, so its ticks get the room", () => {
      const panes = drawn(LONGER, "shared", [1, 4]);
      const { tick, bar } = edges(panes[0]!);
      expect(bar - tick).toBeGreaterThanOrEqual(3.9);
      expect(bar - tick).toBeLessThan(9);
      expect(plot(panes[0]!) / plot(drawn("", "shared", [1, 4])[0]!)).toBeGreaterThan(0.5);
    });
    it("a pane whose ticks cannot be given room keeps the others' margins too", () => {
      const wild = rows.map((r) => ({ ...r, v: (r as unknown as { g: string }).g === "Two" ? String(Number((r as unknown as { v: string }).v) * 1e12) : (r as unknown as { v: string }).v })) as unknown as TidyRow[];
      const s = spec("bar", { columns: { x: "c", value: "v", facet: "g" }, value_suffix: " billion inflation-adjusted", small_multiples: { mode: "per-pane", columns: 2 } });
      const margins = (data: TidyRow[]) => renderFigure(s, data, { document, gridWidth: 480, gridGap: 20, width: 270, height: 320 }).panes.map((p) => marginOf(p.svg!));
      expect(margins(rows)[0]).toBeGreaterThan(44);
      expect(margins(wild)).toEqual([44, 44]);
    });
  });
  it("panes: the ones that draw ticks take the room any of them needs", () => {
    const rows = ["One", "Two", "Three", "Four"].flatMap((g) => ROWS.map((x) => ({ ...x, g }))) as unknown as TidyRow[];
    for (const mode of ["shared", "per-pane"]) {
      const s = spec("stacked", { columns: { x: "c", value: "v", series: "s", facet: "g" }, small_multiples: { mode, columns: 2 } });
      const { panes } = renderFigure(s, rows, { document, gridWidth: 920, gridGap: 20, width: 450, height: 320 });
      const margins = panes.map((p) => marginOf(p.svg!));
      expect(margins[0], mode).toBeGreaterThan(44);
      expect(margins, mode).toEqual(mode === "shared" ? [margins[0], 2, margins[0], 2] : Array(4).fill(margins[0]));
      const { tick, bar } = edges(panes[0]!.svg!);
      expect(bar - tick, mode).toBeGreaterThanOrEqual(3.9);
      // Every plot is as wide as the others.
      const plots = panes.map((p) => { const d = (chartOf(p.svg!) as SVGSVGElement); return Number(d.getAttribute("width")) - Number(d.dataset.marginLeft) - Number(d.dataset.marginRight); });
      expect(Math.max(...plots) - Math.min(...plots), mode).toBeLessThan(0.01);
    }
  });
});
