// @vitest-environment jsdom
//
// A reference-line or band label, or an area's callout, that lies wholly on a filled mark prints in the ink that reads
// there, with no halo. One that lies partly on the card keeps its colour and its halo.
import { describe, expect, it } from "vitest";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { renderChart, renderFigure } from "../src/engine/index";
import type { TidyRow } from "../src/data/index";
import type { ChartSpec } from "../src/spec/types";

const OPTS = { document, width: 728, height: 400 };
const rowsOf = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i] ?? ""]))) as unknown as TidyRow[];
const spec = (chartType: string, annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "x", value: "v", series: "s" }, annotations, ...extra }) as unknown as ChartSpec;
/** The fill of a label and whether it has its halo, from its mark's group or itself. */
const inkOf = (svg: Element, label: string): { fill: string; halo: boolean } => {
  const el = [...svg.querySelectorAll("text")].find((t) => t.textContent === label)!;
  const of = (k: string): string | null => el.closest(`[${k}]`)?.getAttribute(k) ?? null;
  const g = el.parentElement!;
  return { fill: (el.getAttribute("fill") ?? g.getAttribute("fill"))!.toUpperCase(), halo: (el.getAttribute("stroke") ?? g.getAttribute("stroke") ?? "none") !== "none" && of("paint-order") === "stroke" };
};
/** The same on the page and in the PNG. */
const both = (s: ChartSpec, rows: TidyRow[], label: string): { fill: string; halo: boolean } => {
  const page = inkOf(renderChart(s, rows, OPTS).svg, label);
  expect(inkOf(buildExportSvg(s, rows), label)).toEqual(page);
  return page;
};
const WHITE = { fill: "#FFFFFF", halo: false };
const DARK = { fill: "#1A1A2E", halo: false };
const BARS = rowsOf("x,v,s", ["A,8,One", "B,9,One", "C,7,One"]);
const middle = (more = {}): unknown => ({ xAxis: [{ x: "B", label: "Mid", labelPosition: "middle", ...more }] });

describe("a reference-line label on a bar", () => {
  it("white on blue, dark on amber, no halo; its line keeps its colour", () => {
    expect(both(spec("bar", middle()), BARS, "Mid")).toEqual(WHITE);
    expect(both(spec("bar", middle(), { bar_color: "amber" }), BARS, "Mid")).toEqual(DARK);
  });

  it("on a stack's segment, a group's bar, a waterfall's step and a histogram's bins", () => {
    const two = rowsOf("x,v,s", ["A,8,One", "A,2,Two", "B,9,One", "B,1,Two", "C,7,One", "C,3,Two"]);
    expect(both(spec("stacked", middle(), { barStack: { netDisplay: "none" } }), two, "Mid").halo).toBe(false);
    expect(both(spec("bar", middle({ labelSide: "left" })), two, "Mid")).toEqual(WHITE);
    const steps = rowsOf("x,v,k", ["A,8,total", "B,4,delta", "C,12,total"]);
    const wf = spec("waterfall", { xAxis: [{ x: "C", label: "Mid", labelPosition: "middle" }] }, { columns: { x: "x", value: "v", kind: "k" } });
    expect(both(wf, steps, "Mid")).toEqual(WHITE);
    const bins = rowsOf("x,v", Array.from({ length: 40 }, (_, i) => `${i / 4},1`));
    const h = { chartType: "histogram", title: "t", xAxisType: "numeric", data: "d.csv", columns: { x: "x" }, annotations: { xAxis: [{ x: 4, label: "Mid", labelPosition: "middle" }] } } as unknown as ChartSpec;
    expect(both(h, bins, "Mid")).toEqual(DARK);
  });

  it("on a horizontal bar", () => {
    const s = spec("bar", { xAxis: [{ x: 3, label: "Mid", labelPosition: "middle" }] }, { orientation: "horizontal" });
    expect(both(s, BARS, "Mid")).toEqual(WHITE);
  });

  it("of a horizontal line its author placed on a bar, and of a band held on one by a pinned axis", () => {
    const wide = rowsOf("x,v,s", ["A,9,One"]);
    expect(both(spec("bar", { yAxis: [{ y: 5, label: "Mid", labelPosition: "middle" }] }), wide, "Mid")).toEqual(WHITE);
    expect(both(spec("bar", { bands: [{ start: "B", end: "C", label: "Bd" }] }, { yAxisPolicy: { min: 0, max: 6 } }), BARS, "Bd")).toEqual(WHITE);
  });

  it("partly on the bar, it keeps its colour and halo", () => {
    const label = "A label a good deal wider than the bar it is on";
    const s = spec("bar", { xAxis: [{ x: "C", label, labelPosition: "middle", labelSide: "middle", color: "#B8302C" }] });
    const many = rowsOf("x,v,s", ["A,8,One", "B,1,One", "C,7,One", "D,1,One", "E,1,One", "F,1,One"]);
    const svg = renderChart(s, many, OPTS).svg;
    const g = [...svg.querySelectorAll("text")].find((t) => /A label/.test(t.textContent!))!;
    expect((g.getAttribute("fill") ?? g.parentElement!.getAttribute("fill"))!.toUpperCase()).toBe("#B8302C");
    expect(g.closest("[paint-order]")).not.toBeNull();
    expect(calloutInkWarnings(s, many)).toEqual([]);
  });

  it("its own colour stays where it reads; where it does not, validate says what it is drawn in", () => {
    expect(both(spec("bar", middle({ color: "#FFE9A8" })), BARS, "Mid")).toEqual({ fill: "#FFE9A8", halo: false });
    const s = spec("bar", middle({ color: "#B8302C" }));
    expect(both(s, BARS, "Mid")).toEqual(WHITE);
    expect(calloutInkWarnings(s, BARS)).toEqual([expect.stringMatching(/^annotations\.xAxis "Mid" is #B8302C over #0072B2: .* so it is drawn in #FFFFFF$/)]);
  });

  it("in panes, each by its own bars", () => {
    const rows = rowsOf("x,v,s,f", ["A,8,One,P", "B,9,One,P", "A,8,One,Q", "B,1,One,Q"]);
    const s = spec("bar", middle(), { columns: { x: "x", value: "v", series: "s", facet: "f" }, small_multiples: { columns: 2 } });
    const [p, q] = renderFigure(s, rows, OPTS).panes.map((x) => inkOf(x.svg!, "Mid"));
    expect(p).toEqual(WHITE);
    expect(q!.halo).toBe(true);
  });
});

describe("text on an area", () => {
  const AREA = rowsOf("x,v,s", ["A,8,One", "B,8,One", "C,8,One", "D,8,One", "A,8,Two", "B,8,Two", "C,8,Two", "D,8,Two"]);
  const at = (y: number, more = {}): unknown => ({ points: [{ x: "B", y, label: "Here", dx: 0, dy: 0, ...more }] });

  it("a callout takes the ink of the band it is on, and none of it off the bands", () => {
    expect(both(spec("area", at(4)), AREA, "Here")).toEqual(WHITE);
    expect(both(spec("area", at(12)), AREA, "Here")).toEqual(DARK);
    expect(both(spec("area", at(16)), AREA, "Here").halo).toBe(true);
    expect(both(spec("area", at(18)), AREA, "Here").halo).toBe(true);
  });

  it("a faded stretch counts as it paints", () => {
    const rows = AREA.map((r) => ({ ...r, p: ["A", "B"].includes((r as unknown as { x: string }).x) ? "true" : "" })) as unknown as TidyRow[];
    expect(both(spec("area", at(4), { projected_field: "p" }), rows, "Here")).toEqual(DARK);
  });

  it("a reference line's label on a band", () => {
    expect(both(spec("area", { xAxis: [{ x: "B", label: "Mid", labelPosition: "bottom" }] }), AREA, "Mid")).toEqual(WHITE);
  });
});
