// @vitest-environment jsdom
//
// A net total or waterfall level that would cross the svg's edge at a value axis end its author pinned is not drawn,
// live or in the PNG, and each is warned of once. One that fits, or on an axis nobody pinned, is as it was.
import { describe, expect, it, vi } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import { mountChart } from "../src/engine/render-live";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v", series: "s" }, ...extra }) as unknown as ChartSpec;
const STACK = rowsOf("c,v,s", ["P,5,A", "P,4,B", "Q,9,A", "Q,7,B", "R,30,A", "R,12,B"]);
const LEVELS = (yAxisPolicy: object, extra: object = {}): ChartSpec =>
  spec("waterfall", { columns: { x: "c", value: "v", kind: "k" }, valueLabels: { show: true }, yAxisPolicy, ...extra });
const STEPS = rowsOf("c,v,k", ["Start,8,total", "Up,26,", "Down,-60,", "End,4,total"]);
const texts = (root: Element): string[] => [...root.querySelectorAll('g[aria-label="text"][font-weight="700"] text')].map((t) => t.textContent!);
const past = (w: string[]): string[] => w.filter((x) => x.includes("pinned end"));
const says = (what: string, bound: string): string => `${what} does not fit inside the chart at the pinned end of the value axis (yAxisPolicy.${bound}): it is not drawn`;

const everywhere = (s: ChartSpec, rows: TidyRow[], drawn: string[], warned: string[]): void => {
  for (const width of [728, 430]) {
    const d = renderChart(s, rows, { document, width, height: 400 });
    expect(texts(d.svg), String(width)).toEqual(drawn);
    expect(past(d.labelWarnings ?? []), String(width)).toEqual(warned);
  }
  expect(texts(buildExportSvg(s, rows)), "png").toEqual(drawn);
  expect(past(calloutInkWarnings(s, rows)), "validate").toEqual(warned);
};

describe("labels past a pinned end of the value axis", () => {
  const NET = [says('net total "16" of category "Q"', "max: 10"), says('net total "42" of category "R"', "max: 10")];
  it.each([["vertical", { x: "c" }], ["horizontal", { category: "c" }]])("a %s stack's net totals", (orientation, x) => {
    everywhere(spec("stacked", { orientation, columns: { ...x, value: "v", series: "s" }, yAxisPolicy: { min: 0, max: 10 } }), STACK, ["9"], NET);
  });

  it("totals asked for by name too", () => {
    everywhere(spec("stacked", { barStack: { netDisplay: "text" }, yAxisPolicy: { min: 0, max: 10 } }), STACK, ["9"], NET);
  });

  it("a reversed axis names the bound at the end they pass", () => {
    everywhere(spec("stacked", { yAxisPolicy: { min: 10, max: 0 } }), STACK, ["9"], NET.map((w) => w.replace("max: 10", "min: 10")));
  });

  it("a waterfall's levels, at both ends", () => {
    everywhere(LEVELS({ min: -10, max: 10 }), STEPS, ["8", "4"], [says('level label "34" of category "Up"', "max: 10"), says('level label "-26" of category "Down"', "min: -10")]);
  });

  it("one just past the end that fits the margin stays, and so does everything on an axis nobody pinned", () => {
    everywhere(spec("stacked", { yAxisPolicy: { min: 0, max: 10 } }), rowsOf("c,v,s", ["P,10,A", "Q,10.02,A"]), ["10.00", "10.02"], []);
    everywhere(spec("stacked", { yAxisPolicy: { min: 0, max: 42 } }), STACK, ["9", "16", "42"], []);
    everywhere(spec("stacked"), STACK, ["9", "16", "42"], []);
    everywhere(LEVELS({}), STEPS, ["8", "34", "4", "-26"], []);
  });

  it("a hook's text too tall for the top margin", () => {
    const s = spec("stacked", { yAxisPolicy: { min: 0, max: 10 } });
    const d = renderChart(s, rowsOf("c,v,s", ["P,5,A", "Q,10,A"]), { document, width: 728, height: 400, hooks: { valueLabel: ({ rendered }) => `${rendered}\na\nb\nc\nd` } });
    expect(texts(d.svg)).toHaveLength(1);
    expect(past(d.labelWarnings ?? [])).toEqual([says('net total "10\\na\\nb\\nc\\nd" of category "Q"', "max: 10")]);
  });

  it("labels left out with their own warning get no second one", () => {
    const nine = rowsOf("c,v,s", Array.from({ length: 20 }, (_, i) => `${2005 + i},${i === 3 ? 9900000 : 2200000},A`));
    const s = spec("stacked", { value_prefix: "$", thousands_separator: true, yAxisPolicy: { min: 0, max: 3000000 } });
    const w = renderChart(s, nine, { document, width: 430, height: 400 }).labelWarnings ?? [];
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/leaves all of them out/);
  });

  const PANES = rowsOf("c,v,k,p", ["Start,5,total,One", "End,8,total,One", "Start,5,total,Two", "End,35,total,Two"]);
  it.each(["shared", "per-pane"])("%s panes name the pane", (mode) => {
    const s = LEVELS({ min: 0, max: 10 }, { columns: { x: "c", value: "v", kind: "k", facet: "p" }, small_multiples: { mode } });
    const warned = [says('level label "35" of category "End" in pane "Two"', "max: 10")];
    const f = renderFigure(s, PANES, { document, height: 320, width: 356, gridWidth: 728, gridGap: 16 });
    expect(f.panes.map((p) => texts(p.svg!))).toEqual([["5", "8"], ["5"]]);
    expect(past(f.labelWarnings ?? [])).toEqual(warned);
    expect(past(calloutInkWarnings(s, PANES))).toEqual(warned);
    expect(texts(buildExportSvg(s, PANES))).toEqual(["5", "8", "5"]);
  });

  it("the console is told once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = document.body.appendChild(document.createElement("div"));
    mountChart(el, { spec: spec("stacked", { yAxisPolicy: { min: 0, max: 10 } }), rows: STACK });
    expect(past(warn.mock.calls.map((c) => String(c[0])))).toEqual(NET);
    warn.mockRestore();
  });
});
