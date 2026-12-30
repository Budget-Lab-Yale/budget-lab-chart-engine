// @vitest-environment jsdom
// A label its author did not place keeps BAR_CLEAR px between its halo and every bar as painted, live and in the
// PNG export: marker and band labels, and callouts with their leaders.
import { describe, it, expect } from "vitest";
import { renderChart } from "../src/engine/index";
import { renderFigure } from "../src/engine/figure";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { BAR_CLEAR, paintedBar } from "../src/engine/bar-clear";
import { FRAME_LABEL_EDGE_PAD, edgeLabelWidth } from "../src/engine/annotation-paint";
import { stackMarkerLabels } from "../src/engine/marker-stack";
import { CALLOUT_HALO_RIM } from "../src/engine/callout-placement";
import { barRects, boxesMeet, labelBox, leaders, segMeetsBox, type Box } from "./helpers/callout-geometry";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

const RIM = CALLOUT_HALO_RIM + BAR_CLEAR;
const make = (chartType: string, annotations: unknown, extra: Record<string, unknown> = {}): ChartSpec =>
  ({ chartType, title: "t", xAxisType: "categorical", data: "d.csv", columns: { x: "c", value: "v" }, annotations, ...extra }) as unknown as ChartSpec;
const data = (o: Record<string, number>): TidyRow[] => Object.entries(o).map(([c, v]) => ({ c, v: String(v) })) as unknown as TidyRow[];

const live = (s: ChartSpec, rows: TidyRow[], width: number, height = 420): Element => renderChart(s, rows, { width, height, document }).svg;
const exported = (s: ChartSpec, rows: TidyRow[]): Element =>
  [...buildExportSvg(s, rows).querySelectorAll("svg")].find((x) => (x as SVGSVGElement).dataset.marginLeft)!;
const everywhere = (s: ChartSpec, rows: TidyRow[], height?: number): Array<[string, Element]> => [
  ["728", live(s, rows, 728, height)],
  ["430", live(s, rows, 430, height)],
  ["png", exported(s, rows)],
];

/** Every painted bar or step. */
const bars = (svg: Element): Box[] => {
  const steps = barRects(svg);
  if (steps.length) return steps;
  // A histogram's bins are a rect mark, drawn after any band's.
  return [...[...svg.querySelectorAll('g[aria-label="rect"]')].at(-1)!.querySelectorAll("rect")].map((r) => {
    const n = (k: string): number => Number(r.getAttribute(k));
    return { x0: n("x"), x1: n("x") + n("width"), y0: n("y"), y1: n("y") + n("height") };
  });
};
/** The box of the text that reads `label` once its line breaks are spaces. */
const boxOf = (svg: Element, label: string): Box => {
  const t = [...svg.querySelectorAll("text")].map((e) => [...e.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") || e.textContent!);
  return labelBox(svg, t.find((x) => x.replace(/\n/g, " ") === label)!);
};
/** Px between a label's glyphs and the nearest bar over or under it, or beside it within the clear gap. */
const onBar = (svg: Element, label: string): boolean => {
  const b = boxOf(svg, label);
  // The helper's widths run 3% over the engine's, so only up and down is held to the full gap.
  const slack = (b.x1 - b.x0) * 0.03 + 0.1;
  const grown = { x0: b.x0 - RIM + slack, x1: b.x1 + RIM - slack, y0: b.y0 - RIM + 0.1, y1: b.y1 + RIM - 0.1 };
  return bars(svg).some((r) => boxesMeet(grown, r));
};

describe("a waterfall's callouts", () => {
  const ROWS = data({ Start: 5, Up: 3, Down: -2, Fall: -9, Back: 2 });
  const NOTES = [
    { x: "Up", y: 8, label: "Over the peak of the year" },
    { x: "Down", y: 6, label: "A long note on the second step that runs over its neighbors" },
    { x: "Fall", y: -3, label: "Under the low" },
  ];
  for (const show of [true, false]) {
    it(`stand clear of every bar, levels ${show ? "printed" : "off"}`, () => {
      const s = make("waterfall", { points: NOTES }, { valueLabels: { show } });
      for (const [at, svg] of everywhere(s, ROWS)) {
        expect(bars(svg).length, at).toBeGreaterThanOrEqual(5);
        for (const n of NOTES) expect(onBar(svg, n.label), `${at}: ${n.label}`).toBe(false);
        for (const l of leaders(svg)) for (const b of bars(svg)) expect(segMeetsBox(l, b), at).toBe(false);
      }
      expect(calloutInkWarnings(s, ROWS)).toEqual([]);
    });
  }

  it("one at the low end of its step stays there, the axis running on for it", () => {
    const s = make("waterfall", { points: [NOTES[2]] }, { valueLabels: { show: true } });
    for (const [at, svg] of everywhere(s, ROWS)) {
      const low = Math.max(...bars(svg).map((b) => b.y1));
      expect(boxOf(svg, "Under the low").y0, at).toBeGreaterThan(low);
    }
  });

  it("a leader asked for ends at the bar's edge, not at the point inside it", () => {
    const s = make("waterfall", { points: [{ x: "Fall", y: 1, label: "Mid-bar", connector: true }] });
    for (const [at, svg] of everywhere(s, ROWS)) {
      const ls = leaders(svg);
      expect(ls, at).toHaveLength(1);
      for (const b of bars(svg)) expect(segMeetsBox(ls[0]!, b), at).toBe(false);
      expect(onBar(svg, "Mid-bar"), at).toBe(false);
    }
  });

  it("with no clear place it stays inside the frame, and one no wrapping fits keeps its own place", () => {
    const LONG = "A long label with many words to explain this particular step of the waterfall at the edge";
    const rows = data(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`C${i}`, i % 2 ? -10 : 10])));
    const s = make("waterfall", { points: [{ x: "C0", y: 5, label: LONG }] }, { yAxisPolicy: { min: 0, max: 10 } });
    for (const [at, svg, height] of [["live", live(s, rows, 430, 200), 200], ["png", exported(s, rows), 0]] as const) {
      const l = boxOf(svg, LONG);
      const inner = svg as SVGSVGElement;
      expect(l.y0, at).toBeGreaterThanOrEqual(Number(inner.dataset.marginTop));
      expect(l.y1, at).toBeLessThanOrEqual((height || Number(svg.getAttribute("height"))) - Number(inner.dataset.marginBottom));
    }
    expect(calloutInkWarnings(s, rows)).toHaveLength(1);
    // Too low a frame for either wrapping: drawn all the same, on one line at its point.
    expect(boxOf(live(s, rows, 430, 90), LONG).y1 - boxOf(live(s, rows, 430, 90), LONG).y0).toBeLessThan(12);
  });

  it("one placed by hand stays on its bar, and nothing warns", () => {
    const s = make("waterfall", { points: [{ x: "Fall", y: 1, label: "Placed", dx: 0, dy: 0, color: "#ffffff" }] });
    expect(onBar(live(s, ROWS, 728), "Placed")).toBe(true);
    expect(calloutInkWarnings(s, ROWS).filter((w) => w.includes("within 4px"))).toEqual([]);
  });
});

describe("a bar chart's callouts", () => {
  const LABEL = "Beside a taller bar at its right";
  const s = make("bar", { points: [{ x: "West", y: 5, label: LABEL }] });
  // Px across from the label to the bar on its right, and px from the label down to West's end, over a run of widths.
  const across = (rest: number): Array<{ gap: number; rise: number }> => {
    const out: Array<{ gap: number; rise: number }> = [];
    for (let width = 700; width <= 780; width += 2) {
      const svg = live(s, data({ North: 12, South: 24.6, East: -9.6, West: 5, Rest: rest }), width, 380);
      const [west, last] = bars(svg).sort((a, b) => a.x0 - b.x0).slice(-2) as [Box, Box];
      const l = boxOf(svg, LABEL);
      out.push({ gap: last.x0 - l.x1, rise: west.y0 - l.y1 });
    }
    return out;
  };
  it("one whose end comes within 4px of a taller bar's side goes past that bar", () => {
    const all = across(9);
    // The helper's widths run up to 3% (5px) over the engine's, so a gap it puts at 1px is 3 or 4.
    expect(all.some((a) => a.gap > 1 && a.gap < RIM && a.rise > 20)).toBe(true);
    expect(all.some((a) => a.gap > RIM && a.rise < 7)).toBe(true);
    expect(all.some((a) => a.gap < RIM - 5 && a.rise < 7)).toBe(false);
  });

  it("but stays at its own bar's end where that would set it more than 40px further off", () => {
    for (const a of across(20)) if (a.gap > 1.5) expect(a.rise).toBeLessThan(7);
  });
});

describe("a vertical chart's marker labels", () => {
  const TWO_LINES = "The tallest bar\nof the three here";
  const LAW = "The tallest bar of the three here";
  const TALL = data({ A: 4, B: 11.4, C: 7 });
  it("the value axis runs on until the bars end below them", () => {
    const s = make("bar", { xAxis: [{ x: "B", label: TWO_LINES }] });
    for (const [at, svg] of everywhere(s, TALL)) expect(onBar(svg, LAW), at).toBe(false);
    expect(calloutInkWarnings(s, TALL)).toEqual([]);
  });

  it("over bins too, and for a band's label", () => {
    const rows = [0.5, 1.2, 1.7, 2.5, 3.5].map((v) => ({ v: String(v) })) as unknown as TidyRow[];
    const s = { ...make("histogram", { xAxis: [{ x: 1.5, label: "Left label", labelSide: "left" }], bands: [{ start: 1.1, end: 1.9, label: "Band" }] }, { xAxisType: "numeric", histogram: { binWidth: 1, domain: [0, 4] } }), columns: { x: "v" } } as unknown as ChartSpec;
    for (const [at, svg] of everywhere(s, rows)) {
      expect(bars(svg).length, at).toBeGreaterThan(2);
      for (const l of ["Left label", "Band"]) expect(onBar(svg, l), `${at}: ${l}`).toBe(false);
    }
  });

  it("a chart whose label is clear of the bars draws as it would without the rule", () => {
    const s = make("bar", { xAxis: [{ x: "A", label: "Low" }] });
    const ticks = (x: ChartSpec) => barRects(live(x, TALL, 728)).map((b) => b.y0);
    expect(ticks(s)).toEqual(ticks(make("bar", {})));
  });

  it("a pinned top end stays, and validate warns", () => {
    const pinned = { yAxisPolicy: { max: 12 } };
    const s = make("bar", { xAxis: [{ x: "B", label: TWO_LINES }] }, pinned);
    expect(barRects(live(s, TALL, 728))).toEqual(barRects(live(make("bar", {}, pinned), TALL, 728)));
    expect(calloutInkWarnings(s, TALL)).toEqual(['annotations.xAxis "The tallest bar of the three here" is on a bar or within 4px of one: no place for it is clear']);
  });

  it("a band's label warns too; one whose band draws nothing neither warns nor stops validate", () => {
    const rows = [1.2, 1.7, 2.5].map((v) => ({ v: String(v) })) as unknown as TidyRow[];
    const h = { ...make("histogram", { bands: [{ start: 1.1, end: 1.9, label: "Band" }] }, { xAxisType: "numeric", yAxisPolicy: { max: 2 }, histogram: { binWidth: 1, domain: [0, 4] } }), columns: { x: "v" } } as unknown as ChartSpec;
    expect(calloutInkWarnings(h, rows)).toEqual(['annotations.bands "Band" is on a bar or within 4px of one: no place for it is clear']);
    expect(calloutInkWarnings(make("bar", { bands: [{ start: "A", end: "B", label: "Band" }] }), TALL)).toEqual([]);
  });

  it("only what is painted of a bar counts: not one of no height or cut off whole", () => {
    const over = (x: string, label: string) => ({ xAxis: [{ x, label }] });
    const same = (type: string, x: string, rows: TidyRow[], extra: Record<string, unknown> = {}) => {
      expect(bars(live(make(type, over(x, "Zero"), extra), rows, 728))).toEqual(bars(live(make(type, {}, extra), rows, 728)));
      expect(bars(exported(make(type, over(x, "Zero"), extra), rows))).toEqual(bars(exported(make(type, {}, extra), rows)));
      expect(calloutInkWarnings(make(type, over(x, "Zero"), extra), rows)).toEqual([]);
    };
    for (const type of ["bar", "stacked"]) {
      same(type, "A", data({ A: 0, B: -10 }));
      same(type, "A", data({ A: 0, B: -10 }), { yAxisPolicy: { min: -10, max: 0 } });
    }
    same("waterfall", "B", data({ A: 10, B: 5 }), { yAxisPolicy: { min: 0, max: 5 } });
    // The bars a label is really on still count.
    expect(calloutInkWarnings(make("bar", over("A", "On it"), { yAxisPolicy: { max: 5 } }), data({ A: 9, B: 3 }))).toHaveLength(1);
    expect(paintedBar({ lo: 8, hi: 9 }, [0, 10], 0, 100)).toEqual([10, 20]);
    expect(paintedBar({ lo: 11, hi: 12 }, [0, 10], 0, 100)).toBeNull();
  });

  it("one with its own labelDy stays, and the axis with it", () => {
    const s = make("bar", { xAxis: [{ x: "B", label: TWO_LINES, labelDy: -4 }] });
    expect(barRects(live(s, TALL, 728))).toEqual(barRects(live(make("bar", {}), TALL, 728)));
  });
});

describe("a horizontal chart's marker labels", () => {
  const ROWS = data({ North: 30, South: 12, East: 22 });
  const H = { orientation: "horizontal", yAxisPolicy: { min: 0, max: 40 } };
  it("one over the first bar goes up above the rows with its line", () => {
    const s = make("bar", { xAxis: [{ x: 10, label: "Average" }] }, H);
    for (const [at, svg] of everywhere(s, ROWS, 200)) {
      expect(onBar(svg, "Average"), at).toBe(false);
      expect(boxOf(svg, "Average").y0, at).toBeGreaterThan(0);
      expect(svg.querySelectorAll("g.tbl-marker-stem path"), at).toHaveLength(1);
    }
  });

  it("the line carried up to one that rises keeps off its neighbour's text", () => {
    const end = 104 + edgeLabelWidth("Median household");
    const at = (marker: number, px: number, text: string) => ({ marker, home: "", px, text, anchor: "start" as const, dx: 4, engineSide: true });
    let level = 0;
    for (let px = 150; px <= 230; px += 0.5) {
      const moved = stackMarkerLabels([at(0, 100, "Median household"), at(1, px, "Late")], {
        left: 100, svgWidth: 400, topDy: -6, base: () => 0, over: (_home, _x0, _x1, foot) => Math.max(0, 8 - foot),
      });
      if (moved.get(0)!.foot !== moved.get(1)!.foot) continue;
      level++;
      expect(px).toBeGreaterThanOrEqual(end + FRAME_LABEL_EDGE_PAD);
    }
    expect(level).toBeGreaterThan(0);
  });

  it("so does a stack, and one past the first bar's end rises above the rows with its line", () => {
    const close = make("stacked", { xAxis: [{ x: 10, label: "Median household" }, { x: 12, label: "National average" }] }, H);
    for (const [at, svg] of everywhere(close, ROWS, 200)) for (const l of ["Median household", "National average"]) expect(onBar(svg, l), `${at}: ${l}`).toBe(false);
    const past = make("bar", { xAxis: [{ x: 33, label: "Past" }] }, H);
    for (const [at, svg] of everywhere(past, ROWS, 200)) {
      const rowTop = Number((svg as SVGSVGElement).dataset.marginTop);
      const label = boxOf(svg, "Past");
      // A lone label over empty space rises 11px: baseline rowTop - 8.69,
      // with 7.81px cap height and 2.31px descender at the 11px font size.
      expect(label.y0, at).toBeCloseTo(rowTop - 16.5, 5);
      expect(label.y1, at).toBeCloseTo(rowTop - 6.38, 5);
      expect(onBar(svg, "Past"), at).toBe(false);
      const stems = svg.querySelectorAll("g.tbl-marker-stem path");
      expect(stems, at).toHaveLength(1);
      expect(stems[0]!.getAttribute("d"), at).toBe("M0,0L0,-17");
    }
  });
});

describe("a horizontal reference line's label", () => {
  const LINE = "Average of the last ten years";
  const frameRight = (svg: Element): number => Number(svg.getAttribute("width")) - Number((svg as SVGSVGElement).dataset.marginRight);
  const line = (y: number, extra: object = {}) => ({ yAxis: [{ y, label: LINE, ...extra }] });
  // The last bars are tall, those in the middle low.
  const ROWS = data({ A: 3, B: 4, C: 3, D: 4, E: 3, F: 4, G: 12, H: 14 });

  it("slides left to where it is clear, on its own side of the line", () => {
    const grouped = ROWS.flatMap((r) => ["One", "Two"].map((s) => ({ ...r, s }))) as unknown as TidyRow[];
    for (const [type, rows, extra] of [
      ["bar", ROWS, {}], ["stacked", ROWS, {}], ["bar", grouped, { columns: { x: "c", value: "v", series: "s" } }],
    ] as Array<[string, TidyRow[], Record<string, unknown>]>) {
      for (const labelSide of ["top", "bottom"]) {
        const s = make(type, line(labelSide === "top" ? 7 : 9, { labelSide }), extra);
        for (const [at, svg] of everywhere(s, rows)) {
          expect(onBar(svg, LINE), `${type} ${labelSide} ${at}`).toBe(false);
          const b = boxOf(svg, LINE);
          const y = Number(svg.querySelector('g[class^="tbl-annotation-line-"] line')!.getAttribute("y1"));
          expect(labelSide === "top" ? b.y1 < y : b.y0 > y, at).toBe(true);
          expect((svg as SVGSVGElement).dataset.marginRight, at).toBe("16");
        }
        expect(calloutInkWarnings(s, rows)).toEqual([]);
      }
    }
  });

  it("stands past the last bar where the line has no clear stretch, in a right margin that grows for it", () => {
    const tall = data({ A: 12, B: 14, C: 13, D: 12, E: 14 });
    const s = make("bar", line(5));
    for (const [at, svg] of everywhere(s, tall)) {
      expect(onBar(svg, LINE), at).toBe(false);
      expect(boxOf(svg, LINE).x0, at).toBeGreaterThan(Math.max(...bars(svg).map((b) => b.x1)));
      expect(boxOf(svg, LINE).x1, at).toBeLessThanOrEqual(Number(svg.getAttribute("width")) + 5);
      expect(frameRight(svg), at).toBeLessThan(Number(svg.getAttribute("width")) - 100);
    }
    expect(calloutInkWarnings(s, tall)).toEqual([]);
  });

  it("on a waterfall and on a histogram", () => {
    const steps = data({ Start: 12, Up: 3, Down: -2, More: 3, End: 2 });
    const hist = make("histogram", line(2), { xAxisType: "numeric", columns: { x: "v" }, histogram: { binWidth: 1, domain: [0, 4] } });
    const values = [0.5, 0.6, 0.7, 1.5, 1.6, 1.7, 1.8, 2.2, 2.3, 2.4, 2.5, 3.2, 3.3, 3.4].map((v) => ({ v: String(v) })) as unknown as TidyRow[];
    for (const [s, rows] of [[make("waterfall", line(13)), steps], [hist, values]] as const) {
      for (const [at, svg] of everywhere(s, rows)) expect(onBar(svg, LINE), `${s.chartType} ${at}`).toBe(false);
    }
  });

  it("past half the plot the margin stays, and validate says the label is on a bar", () => {
    const long = `${LINE} with a good deal more to say about what it is an average of and where it comes from`;
    const tall = data({ A: 12, B: 14, C: 13, D: 12, E: 14 });
    const s = make("bar", { yAxis: [{ y: 5, label: long }] });
    expect((live(s, tall, 430) as SVGSVGElement).dataset.marginRight).toBe("16");
    expect(onBar(live(s, tall, 430), long)).toBe(true);
    const w = calloutInkWarnings(s, tall);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("annotations.yAxis");
  });

  it("stays where its author put it, and nothing warns", () => {
    const tall = data({ A: 12, B: 14, C: 13, D: 12, E: 14 });
    for (const by of [{ labelPosition: "right" }, { labelDx: -6 }, { labelDy: 2 }]) {
      const svg = live(make("bar", line(5, by)), tall, 728);
      expect(onBar(svg, LINE), JSON.stringify(by)).toBe(true);
      expect((svg as SVGSVGElement).dataset.marginRight).toBe("16");
      expect(calloutInkWarnings(make("bar", line(5, by)), tall)).toEqual([]);
    }
  });

  it("panes of a figure take one right margin", () => {
    const rows = [["P", 12], ["Q", 3]].flatMap(([p, v]) => ["A", "B", "C", "D"].map((c) => ({ p, c, v: String(v) }))) as unknown as TidyRow[];
    for (const mode of ["shared", "per-pane"]) {
      const s = make("bar", { yAxis: [{ y: 5, label: "Average" }] }, { columns: { x: "c", value: "v", facet: "p" }, small_multiples: { mode, columns: 2 } });
      const { panes } = renderFigure(s, rows, { gridWidth: 728, gridGap: 20, width: mode === "per-pane" ? 354 : undefined, height: 240, document });
      const right = panes.map((p) => Number(p.svg!.dataset.marginRight));
      expect(right[0], mode).toBeGreaterThan(16);
      expect(right[1], mode).toBe(right[0]);
      for (const p of panes) expect(onBar(p.svg!, "Average"), mode).toBe(false);
    }
  });

  it("two lines' labels keep off each other as they slide, and a hook is called once", () => {
    const calls: string[] = [];
    const s = make("bar", { yAxis: [{ y: 7, label: LINE }, { y: 7.4, label: "The other line" }] });
    const svg = renderChart(s, ROWS, { width: 728, height: 420, document, hooks: { afterRender: () => { calls.push("x"); } } }).svg;
    expect(calls).toEqual(["x"]);
    expect(onBar(svg, LINE) || onBar(svg, "The other line")).toBe(false);
    expect(boxesMeet(boxOf(svg, LINE), boxOf(svg, "The other line"))).toBe(false);
  });
});

describe("labels on a histogram", () => {
  const hist = (extra: Record<string, unknown>): ChartSpec =>
    make("histogram", {}, { xAxisType: "numeric", columns: { x: "v" }, histogram: { binWidth: 1, domain: [0, 8] }, ...extra });
  const COUNTS = [1, 3, 8, 14, 20, 9, 4, 2];
  const VALUES = COUNTS.flatMap((n, bin) => Array.from({ length: n }, () => ({ v: String(bin + 0.5) }))) as unknown as TidyRow[];

  it("reference line and band labels: the value axis runs on until the bins end below them", () => {
    for (const annotations of [
      { xAxis: [{ x: 3.5, label: "The median" }] },
      { bands: [{ start: 3, end: 5, label: "The middle" }] },
      { xAxis: [{ x: 4, label: "The mean of every value in the sample" }], bands: [{ start: 3, end: 6, label: "The middle" }] },
    ] as unknown as Array<Record<string, Array<{ label: string }>>>) {
      const s = hist({ annotations });
      for (const [at, svg] of everywhere(s, VALUES)) for (const a of Object.values(annotations).flat()) expect(onBar(svg, a.label), `${at}: ${a.label}`).toBe(false);
      expect(calloutInkWarnings(s, VALUES)).toEqual([]);
    }
  });

  const overlay = (extra: object, y: [number, number] = [2, 20]): ChartSpec =>
    hist({ overlays: [{ label: "The trend", slope: (y[1] - y[0]) / 8, intercept: y[0], ...extra }] });

  it("an overlay line's label moves along its line to where it is clear of the bins", () => {
    // The second line ends inside the tallest bin, so its label has far to go.
    for (const how of [{ labelPosition: "left" }, { slope: 1, intercept: 4, domain: [0, 5] }]) {
      const s = overlay(how);
      for (const [at, svg] of everywhere(s, VALUES)) expect(onBar(svg, "The trend"), `${JSON.stringify(how)} ${at}`).toBe(false);
      expect(calloutInkWarnings(s, VALUES)).toEqual([]);
    }
  });

  it("one with no clear place says so; one its author nudged stays and does not", () => {
    const flat = Array.from({ length: 8 }, (_, bin) => Array.from({ length: 10 }, () => ({ v: String(bin + 0.5) }))).flat() as unknown as TidyRow[];
    const s = overlay({}, [4, 4]);
    expect(onBar(live(s, flat, 728), "The trend")).toBe(true);
    const w = calloutInkWarnings(s, flat);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('overlays[0].label "The trend"');
    expect(calloutInkWarnings(overlay({ labelDx: 0 }, [4, 4]), flat)).toEqual([]);
  });
});

it("validate says a callout is held over a bar, and nothing of one inside its own bar", () => {
  const LONG = "A long note on the South that wants a good deal more room than its row has past the bar";
  const rows = data({ North: 9.8, South: 9.6, East: 9.9 });
  const s = make("bar", { points: [{ x: "South", y: 9.6, label: LONG }] }, { orientation: "horizontal", yAxisPolicy: { min: 0, max: 10 } });
  const w = calloutInkWarnings(s, rows).filter((x) => x.includes("within 4px"));
  const drawn = exported(s, rows);
  expect(bars(drawn).some((b) => boxesMeet(boxOf(drawn, LONG), b))).toBe(true);
  expect(w).toEqual([expect.stringContaining(`annotations.points ${JSON.stringify(LONG)} at x "South"`)]);
  const short = make("bar", { points: [{ x: "South", y: 9.6, label: "A note" }] }, { orientation: "horizontal", yAxisPolicy: { min: 0, max: 10 } });
  expect(calloutInkWarnings(short, rows).filter((x) => x.includes("within 4px"))).toEqual([]);
});

it("a reference line's label counts the half px Plot shifts its text by", () => {
  // The line's height over the last bar, by tenths of a px, through the place where 4px is just short.
  for (let k = 0; k < 40; k++) {
    const y = 10 + k / 200;
    const svg = live(make("bar", { yAxis: [{ y, label: "Average", labelSide: "top" }] }, { yAxisPolicy: { min: 0, max: 20 } }), data({ A: 2, B: 2, C: 2, D: 9.8 }), 728);
    const b = boxOf(svg, "Average");
    for (const r of bars(svg)) if (r.x1 > b.x0 && r.x0 < b.x1) expect(r.y0 - b.y1, String(y)).toBeGreaterThanOrEqual(RIM - 1e-6);
  }
});
