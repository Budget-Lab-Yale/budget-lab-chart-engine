// @vitest-environment jsdom
// The room a label takes over bars, where another measure shares the layout: one value axis for several panes or a
// selector's every choice, the value ticks' left margin, and levels that are broken into lines or left out.
import { describe, it, expect } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { BAR_CLEAR } from "../src/engine/bar-clear";
import { CALLOUT_HALO_RIM } from "../src/engine/callout-placement";
import { TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT } from "../src/engine/theme";
import { barRects, boxesMeet, labelBox, textBox, type Box } from "./helpers/callout-geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const RIM = CALLOUT_HALO_RIM + BAR_CLEAR;
const make = (chartType: string, annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" }, annotations, ...extra }) as unknown as ChartSpec;
const csv = (keys: string, lines: string[]): TidyRow[] =>
  lines.map((l) => Object.fromEntries(keys.split(",").map((k, i) => [k, l.split(",")[i]]))) as unknown as TidyRow[];
const barsOf = (svg: Element): Box[] => {
  const steps = barRects(svg);
  if (steps.length) return steps;
  return [...[...svg.querySelectorAll('g[aria-label="rect"]')].at(-1)!.querySelectorAll("rect")].map((r) => {
    const n = (k: string): number => Number(r.getAttribute(k));
    return { x0: n("x"), x1: n("x") + n("width"), y0: n("y"), y1: n("y") + n("height") };
  });
};
const nearBar = (svg: Element, label: string): boolean => {
  const b = labelBox(svg, label);
  const slack = (b.x1 - b.x0) * 0.03 + 0.1;
  return barsOf(svg).some((r) => boxesMeet({ x0: b.x0 - RIM + slack, x1: b.x1 + RIM - slack, y0: b.y0 - RIM + 0.1, y1: b.y1 + RIM - 0.1 }, r));
};
const domainOf = (svg: Element): number[] => [...((svg as any).scale("y").domain as number[])];
const plots = (root: Element): Element[] => [...root.querySelectorAll("svg")].filter((x) => (x as SVGSVGElement).dataset.marginLeft != null);

const LAW = "The new law\ntakes effect";

describe("panes on one value axis", () => {
  const PANES = csv("c,v,f", ["A,4,One", "B,7,One", "C,11.4,One", "D,9,One", "A,3,Two", "B,4,Two", "C,5,Two", "D,6,Two"]);
  const figure = (annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
    make("bar", annotations, { columns: { x: "c", value: "v", facet: "f" }, small_multiples: { mode: "shared", columns: 2 }, ...extra });
  const drawn = (s: ChartSpec, rows: TidyRow[], gridWidth = 728): Element[] =>
    renderFigure(s, rows, { document, gridWidth, gridGap: 20, height: 300 }).panes.map((p) => p.svg!);

  it("the axis runs on in every pane until a marker's label is clear of the bars", () => {
    const s = figure({ xAxis: [{ x: "C", label: LAW }] });
    for (const [at, svgs] of [["728", drawn(s, PANES)], ["430", drawn(s, PANES, 430)], ["png", plots(buildExportSvg(s, PANES))]] as const) {
      expect(svgs.length, at).toBe(2);
      for (const svg of svgs) expect(nearBar(svg, LAW), at).toBe(false);
    }
    const [one, two] = drawn(s, PANES).map(domainOf);
    expect(one).toEqual(two);
    expect(one![1]).toBeGreaterThan(domainOf(drawn(figure({}), PANES)[0]!)[1]!);
    expect(calloutInkWarnings(s, PANES)).toEqual([]);
  });

  it("stays as it is where the label is clear on the joined axis, whatever a pane's own would need", () => {
    const rows = csv("c,v,f", ["A,1,One", "B,1,One", "C,2,One", "A,99,Two", "B,20,Two", "C,30,Two"]);
    const at = (a: unknown) => domainOf(drawn(figure(a), rows)[0]!);
    expect(at({ xAxis: [{ x: "C", label: LAW, facet: "One" }] })).toEqual(at({}));
  });

  it("nor what the label would need on a histogram pane's own bins, where it stands on the other side of its line", () => {
    const rows = csv("v,f", [...Array<string>(9).fill("3.5,One"), "0.5,One", "4.5,One", ...Array<string>(9).fill("0.5,Two"), "19.5,Two"]);
    const at = (a: unknown) => domainOf(drawn(figure(a, { chartType: "histogram", xAxisType: "numeric", columns: { x: "v", facet: "f" }, histogram: { binWidth: 1 } }), rows)[0]!);
    expect(at({ xAxis: [{ x: 4.6, label: LAW, facet: "One" }] })).toEqual(at({}));
  });

  it.each(["stacked", "waterfall", "histogram"])("%s panes too", (type) => {
    const hist = type === "histogram";
    const rows = hist
      ? csv("v,f", ["0.5,One", "1.2,One", "1.5,One", "1.7,One", "2.5,One", "3.5,One", "0.5,Two", "1.2,Two", "3.5,Two"])
      : PANES;
    const s = figure({ xAxis: [{ x: hist ? 1.5 : "C", label: LAW }] }, {
      chartType: type,
      columns: { x: hist ? "v" : "c", ...(hist ? {} : { value: "v" }), facet: "f" },
      ...(hist ? { xAxisType: "numeric", histogram: { binWidth: 1, domain: [0, 4] } } : {}),
    });
    for (const width of [728, 430]) {
      const svgs = drawn(s, rows, width);
      for (const svg of svgs) expect(nearBar(svg, LAW), String(width)).toBe(false);
      expect(domainOf(svgs[0]!)).toEqual(domainOf(svgs[1]!));
    }
  });
});

describe("a selector's choices on one value axis", () => {
  const ROWS = csv("g,c,v", ["a,A,4", "a,B,11.4", "a,C,7", "b,A,3", "b,B,2", "b,C,11.9"]);
  const pick = (annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
    make("bar", annotations, { title: "{g}", title_selectors: { g: { column: "g", options: [{ id: "a" }, { id: "b" }] } }, ...extra });
  const at = (s: ChartSpec, rows: TidyRow[], g: string, width: number, height: number): Element =>
    renderChart(s, rows, { document, width, height, selections: { g } }).svg;

  it("runs on for a label over any choice's bars, and is measured again at another size", () => {
    const s = pick({ xAxis: [{ x: "B", label: LAW }] });
    // One rows array, so an axis kept from one size would be drawn at the next.
    const kept = [[728, 600], [728, 200], [430, 300]].map(([w, h]) => {
      const svgs = ["a", "b"].map((g) => at(s, ROWS, g, w!, h!));
      for (const svg of svgs) expect(nearBar(svg, LAW), `${w}x${h}`).toBe(false);
      expect(domainOf(svgs[0]!)).toEqual(domainOf(svgs[1]!));
      expect(domainOf(svgs[0]!)).toEqual(domainOf(at(s, [...ROWS], "a", w!, h!)));
      return domainOf(svgs[0]!)[1]!;
    });
    expect(kept[1]).toBeGreaterThan(kept[0]!);
  });

  it("and in the layout a reference line's label takes its margin in", () => {
    // Clear of bar D in the usual margin, and not in the one the reference line's label takes.
    const label = "The law took effe";
    const s = pick({ xAxis: [{ x: "B", label }], yAxis: [{ y: 5, label: "Average of them all" }] });
    const rows = csv("g,c,v", ["a", "b"].flatMap((g) => ["A", "B", "C", "D", "E"].map((c) => `${g},${c},${g === "b" && c === "D" ? 19 : 12}`)));
    for (const width of [728, 430]) {
      const svg = at(s, rows, "b", width, 260);
      expect(Number((svg as SVGSVGElement).dataset.marginRight)).toBeGreaterThan(TBL_MARGIN_RIGHT);
      expect(nearBar(svg, label), String(width)).toBe(false);
      expect(nearBar(svg, "Average of them all"), String(width)).toBe(false);
    }
  });
});

describe("the margins for value ticks and for a reference line's label", () => {
  it("leave the plot half its width between them", () => {
    const rows = csv("c,v", ["A,12", "B,14", "C,13", "D,12"]);
    let both = 0;
    for (const type of ["bar", "stacked", "waterfall"]) for (const suffix of ["", " billion", " billion dollars", " billion inflation-adjusted dollars"]) {
      for (const label of ["Avg", "The average of the four", "The average of the four over all of the years"]) for (const width of [728, 430, 300]) {
        const s = make(type, { yAxis: [{ y: 5, label }] }, { value_suffix: suffix, ...(type === "waterfall" ? { valueLabels: { show: true } } : {}) });
        const svg = renderChart(s, rows, { document, width, height: 300 }).svg as SVGSVGElement;
        const [left, right] = [Number(svg.dataset.marginLeft), Number(svg.dataset.marginRight)];
        if (left > TBL_MARGIN_LEFT && right > TBL_MARGIN_RIGHT) both++;
        expect(width - left - right, `${type} ${suffix} ${label} ${width}`).toBeGreaterThanOrEqual((width - TBL_MARGIN_LEFT - TBL_MARGIN_RIGHT) / 2 - 1);
      }
    }
    expect(both).toBeGreaterThan(3);
  });
});

describe("a waterfall's callouts and its levels as drawn", () => {
  const ROWS = csv("c,v", ["Start,1200.5", "Up,340.25", "Down,-220.75", "Fall,-910.5", "Back,480.25", "End,120.5"]);
  const s = (suffix: string): ChartSpec =>
    make("waterfall", { points: [{ x: "Up", y: 1540.75, label: "The largest rise" }, { x: "Fall", y: 800, label: "The fall that followed it" }] }, { valueLabels: { show: true, decimals: 2 }, value_suffix: suffix });
  it("keep clear of a level broken into lines, and take its place where levels are left out", () => {
    const seen = new Set<string>();
    for (const suffix of ["", " billion", " billion dollars", " billion inflation-adjusted dollars"]) for (const width of [728, 430, 340]) {
      const svg = renderChart(s(suffix), ROWS, { document, width, height: 380 }).svg;
      // Levels are the chart's bold 12px texts.
      const levels = [...svg.querySelectorAll('g[aria-label="text"][font-size="12"]')].flatMap((g) => [...g.querySelectorAll("text")]).filter((t) => /^-?[\d,.]+/.test(t.textContent!) && Number(t.parentElement!.getAttribute("font-weight")) >= 600);
      seen.add(!levels.length ? "out" : levels.some((t) => t.querySelector("tspan")) ? "lines" : "whole");
      for (const l of ["The largest rise", "The fall that followed it"]) {
        const text = [...svg.querySelectorAll("text")].find((t) => ([...t.querySelectorAll("tspan")].map((x) => x.textContent).join(" ") || t.textContent) === l)!;
        expect(text, `${suffix} ${width} ${l}`).toBeTruthy();
        const b = textBox(text);
        for (const t of levels) expect(boxesMeet(b, textBox(t)), `${suffix} ${width}: ${l} on ${t.textContent}`).toBe(false);
      }
    }
    expect([...seen].sort()).toEqual(["lines", "out", "whole"]);
  });
});

/** Whether two drawn labels' glyphs overlap. */
const overprint = (svg: Element, a: string, b: string): boolean => boxesMeet(byWords(svg, a), byWords(svg, b));
const byWords = (svg: Element, label: string): Box =>
  textBox([...svg.querySelectorAll("text")].find((t) => ([...t.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") || t.textContent) === label)!);

describe("a reference line's label at the end of its line", () => {
  const FIVE = csv("c,v", ["A,14", "B,14", "C,14", "D,14", "E,14"]);
  const png = (s: ChartSpec): Element => plots(buildExportSvg(s, FIVE))[0]!;
  const live = (s: ChartSpec): Element => renderChart(s, FIVE, { document, width: 728, height: 420 }).svg;
  const lines = (yAxis: unknown[]): ChartSpec => make("bar", { yAxis }, { yAxisPolicy: { min: 0, max: 20 } });

  it("does not go there over a label its author placed, in the margin as it is or in a larger one", () => {
    const s = lines([{ y: 7, label: "Average" }, { y: 7.1, label: "Hi", labelDx: 12 }]);
    for (const [at, svg] of [["live", live(s)], ["png", png(s)]] as const) expect(overprint(svg, "Average", "Hi"), at).toBe(false);
  });

  it("goes there past one that the larger margin moves out of its way", () => {
    // "Mean" stands by the frame, which the margin for "Average" moves left with it.
    const s = lines([{ y: 7, label: "Average" }, { y: 7.1, label: "Mean", labelDx: -6 }]);
    const svg = live(s);
    expect(Number((svg as SVGSVGElement).dataset.marginRight)).toBeGreaterThan(TBL_MARGIN_RIGHT);
    expect(overprint(svg, "Average", "Mean")).toBe(false);
    expect(nearBar(svg, "Average")).toBe(false);
  });

  it("two of the engine's do not both go there: the second stays, and validate says so", () => {
    const s = lines([{ y: 7, label: "Average" }, { y: 7.3, label: "Median of all" }]);
    const svg = live(s);
    expect(nearBar(svg, "Average")).toBe(false);
    expect(nearBar(svg, "Median of all")).toBe(true);
    expect(calloutInkWarnings(s, FIVE).filter((w) => w.includes("Median of all"))).toHaveLength(1);
  });
});

describe("a waterfall callout moved off a bar", () => {
  it.each([
    ["a marker's label", { points: [{ x: "E", y: 7.4, label: "The callout on this" }], yAxis: [{ y: 7.2, label: "Reference line", labelDx: -6 }], xAxis: [{ x: "D", label: "Marker label" }] }, [6.3, 0.3, 0.2, -1.2, 3.6, -1.2]],
    ["a reference line's label placed by hand", { points: [{ x: "F", y: 7.8, label: "The callout on this" }], yAxis: [{ y: 9.3, label: "Reference line", labelDx: -6 }], xAxis: [{ x: "E", label: "Marker label" }] }, [9.7, 3.7, -2.1, -2.8, -2.4, 3.4]],
    ["a reference line's label at its usual place", { points: [{ x: "F", y: 3, label: "The callout on this" }], yAxis: [{ y: 5.1, label: "Reference line" }], xAxis: [{ x: "E", label: "Marker label" }] }, [5.4, -3.2, -1.0, 1.9, 1.8, -3.8]],
  ])("keeps off %s", (_name, annotations, values) => {
    const svg = renderChart(make("waterfall", annotations), csv("c,v", values.map((v, i) => `${"ABCDEF"[i]},${v}`)), { document, width: 728, height: 380 }).svg;
    for (const l of ["Reference line", "Marker label"]) expect(overprint(svg, "The callout on this", l), l).toBe(false);
  });
});
