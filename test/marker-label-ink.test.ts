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

  it("a white bar is a filled one however its colour is written, and one in currentColor is the page's text colour", () => {
    for (const bar_color of ["#FFFFFF", "#fff", "white"]) expect(both(spec("bar", middle(), { bar_color }), BARS, "Mid"), bar_color).toEqual(DARK);
    // A callout there agrees with a label: placed by hand, and laid out (inside the bar, for want of room past it).
    const byHand = { points: [{ x: "B", y: 4, label: "Mid", dx: 0, dy: 0 }] };
    for (const a of [middle(), byHand]) expect(both(spec("bar", a, { bar_color: "currentColor" }), BARS, "Mid")).toEqual(WHITE);
    const inside = spec("bar", { points: [{ x: "B", y: 7, label: "Mid" }] }, { bar_color: "currentColor", yAxisPolicy: { min: 0, max: 7 } });
    expect(both(inside, BARS, "Mid")).toEqual(WHITE);
    const step = { chartType: "waterfall", title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "x", value: "v", kind: "k" }, category_colors: { C: "currentColor" }, annotations: { xAxis: [{ x: "C", label: "Mid", labelPosition: "middle" }] } } as unknown as ChartSpec;
    expect(both(step, rowsOf("x,v,k", ["A,8,total", "B,4,delta", "C,12,total"]), "Mid")).toEqual(WHITE);
  });

  it("a bar that paints nothing is the card: colour and halo kept", () => {
    for (const bar_color of ["none", "transparent"]) expect(both(spec("bar", middle(), { bar_color }), BARS, "Mid").halo, bar_color).toBe(true);
  });

  it("a textured bar in none or currentColor draws its texture over the series' colour, whatever text is on the chart", () => {
    const points = { points: [{ x: "B", y: 4, label: "Mid", dx: 0, dy: 0 }] };
    for (const bar_color of ["none", "currentColor"]) {
      const s = (annotations: unknown): ChartSpec => spec("bar", annotations, { bar_color, series_patterns: { One: "/" } });
      const drawn = (svg: Element): string[] => [...svg.querySelectorAll('g[aria-label="bar"] rect')].map((r) => (r as SVGElement).style.fill);
      const bare = drawn(renderChart(s(undefined), BARS, OPTS).svg);
      expect(bare).toHaveLength(3);
      expect(bare.every((f) => /tblhatch-fwd-0072B2/i.test(f))).toBe(true);
      // Beside the bars' middles, on one, and a callout on one.
      for (const a of [{ xAxis: [{ x: "B", label: "Mid" }] }, middle(), points]) {
        expect(drawn(renderChart(s(a), BARS, OPTS).svg)).toEqual(bare);
        expect(drawn(buildExportSvg(s(a), BARS))).toEqual(bare);
      }
      expect(both(s({ xAxis: [{ x: "B", label: "Mid" }] }), BARS, "Mid").halo).toBe(true);
      expect(both(s(middle()), BARS, "Mid")).toEqual(WHITE);
      expect(both(s(points), BARS, "Mid")).toEqual(WHITE);
    }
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

  it("over two bands no ink reads on: the best one, dark, with its halo, and a warning, as a held callout", () => {
    const callout = spec("area", at(8));
    expect(both(callout, AREA, "Here")).toEqual({ fill: "#000000", halo: true });
    expect(calloutInkWarnings(callout, AREA)).toEqual([expect.stringMatching(/^callout "Here" .* lies over .*: no text colour reaches/)]);
    const line = spec("area", { yAxis: [{ y: 8, label: "Mid", labelPosition: "middle", labelSide: "middle" }] });
    expect(both(line, AREA, "Mid")).toEqual({ fill: "#000000", halo: true });
    expect(calloutInkWarnings(line, AREA)).toEqual([expect.stringMatching(/^annotations\.yAxis "Mid" lies over .*: no text colour reaches/)]);
  });

  it("over two bands one ink reads on: that ink, no halo", () => {
    const s = (more: unknown): ChartSpec => spec("area", more, { series_colors: { One: "#0072B2", Two: "#1A1A2E" } });
    expect(both(s(at(8)), AREA, "Here")).toEqual(WHITE);
    expect(calloutInkWarnings(s(at(8)), AREA)).toEqual([]);
  });

  it("a white band is a filled one; the fade over the card is not", () => {
    const s = spec("area", at(4), { series_colors: { One: "#FFFFFF", Two: "amber" } });
    expect(both(s, AREA, "Here")).toEqual(DARK);
    const rows = AREA.map((r) => ({ ...r, p: "true" })) as unknown as TidyRow[];
    expect(both(spec("area", at(18), { projected_field: "p" }), rows, "Here").halo).toBe(true);
  });

  it("a band a fade hides is the card, in whole or under part of the text: colour and halo kept", () => {
    const flagged = (xs: string[]): TidyRow[] => AREA.map((r) => ({ ...r, p: xs.includes((r as unknown as { x: string }).x) ? "true" : "" })) as unknown as TidyRow[];
    const s = (more: unknown, fillOpacity: number): ChartSpec => spec("area", more, { projected_field: "p", projected_style: { fillOpacity } });
    const line = { xAxis: [{ x: "B", label: "Mid", labelPosition: "bottom" }] };
    const [all, tail] = [flagged(["A", "B", "C", "D"]), flagged(["C", "D"])];
    const plain = both(spec("area", at(18)), AREA, "Here");
    expect(both(s(at(4), 0), all, "Here")).toEqual(plain);
    expect(both(s(line, 0), all, "Mid")).toEqual(both(spec("area", { xAxis: [{ x: "B", label: "Mid" }] }), AREA, "Mid"));
    // The fade starts at B, the middle of the callout.
    expect(both(s(at(4), 0), tail, "Here").halo).toBe(true);
    // One that lets the band show through does not hide it.
    for (const label of [both(s(at(4), 0.2), all, "Here"), both(s(line, 0.2), all, "Mid")]) expect(label).toEqual(DARK);
  });

  it("a faded stretch counts as it paints", () => {
    const rows = AREA.map((r) => ({ ...r, p: ["A", "B"].includes((r as unknown as { x: string }).x) ? "true" : "" })) as unknown as TidyRow[];
    expect(both(spec("area", at(4), { projected_field: "p" }), rows, "Here")).toEqual(DARK);
  });

  it("a reference line's label on a band", () => {
    expect(both(spec("area", { xAxis: [{ x: "B", label: "Mid", labelPosition: "bottom" }] }), AREA, "Mid")).toEqual(WHITE);
  });
});
