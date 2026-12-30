// @vitest-environment jsdom
//
// A callout's `fontSize` and `halo`, and callouts on vertical grouped bars: everything that measures a callout
// uses its own size and halo, and each series' bar is a slot of its own. Live and in the PNG export.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutBoxesOf } from "../src/engine/callout-boxes";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { computeChartHeight } from "../src/engine/live/chart-body";
import { GROUPED_VALUES, isBarValue } from "../src/engine/grouped-values";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, boxesMeet, chartOf, labelBox, leaders, segMeetsBox, textBox, type Box } from "./helpers/callout-geometry";

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

type Spec = Record<string, unknown>;
const rowsOf = (keys: string[], ...rs: Array<Array<string | number>>): TidyRow[] =>
  rs.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i])]))) as unknown as TidyRow[];
const live = (spec: Spec, rows: TidyRow[], width = 728): SVGSVGElement => {
  const s = spec as unknown as ChartSpec;
  return renderChart(s, rows, { document, width, height: computeChartHeight(s, rows) }).svg;
};
const both = (spec: Spec, rows: TidyRow[]): Element[] => [chartOf(live(spec, rows)), chartOf(buildExportSvg(spec as unknown as ChartSpec, rows))];
/** Within the half px Plot shifts text by on a screen of one device px to the px. */
const near = (a: number, b: number, what = ""): void => expect(Math.abs(a - b), `${what} ${a} is not ${b}`).toBeLessThan(0.6);
const attr = (chart: Element, label: string, name: string): string | null =>
  [...chart.querySelectorAll("text")].find((t) => t.textContent === label)!.parentElement!.getAttribute(name);
const grown = (b: Box, by: number): Box => ({ x0: b.x0 - by, x1: b.x1 + by, y0: b.y0 - by, y1: b.y1 + by });

const CSV = ["c", "s", "v"];
const G = rowsOf(CSV, ["G1", "a", 4], ["G1", "b", 6], ["G1", "c", 1], ["G2", "a", 5], ["G2", "b", 3], ["G2", "c", 5.5]);
const grouped = (points: Spec[], extra: Spec = {}): Spec => ({ chartType: "bar", title: "t", xAxisType: "categorical", columns: { x: "c", series: "s", value: "v" }, annotations: { points }, ...extra });
const ONE = rowsOf(CSV, ["A", "S", 4], ["B", "S", 6], ["C", "S", 5]);
const bar = (points: Spec[], extra: Spec = {}): Spec => grouped(points, { columns: { x: "c", value: "v" }, ...extra });
const NUM = rowsOf(["x", "v"], [1, 3], [2, 6], [3, 4], [4, 8], [5, 5]);
const line = (points: Spec[], extra: Spec = {}): Spec => ({ chartType: "line", title: "t", xAxisType: "numeric", columns: { x: "x", value: "v" }, annotations: { points }, ...extra });

const FORMS: Array<[string, (k: Spec) => Spec, TidyRow[]]> = [
  ["bar", (k) => bar([{ x: "B", y: 6, label: "Label", ...k }, { x: "A", y: 4, label: "By hand", position: "right", connector: true, ...k }]), ONE],
  ["horizontal bar", (k) => bar([{ x: "B", y: 6, label: "Label", ...k }], { orientation: "horizontal" }), ONE],
  ["stacked", (k) => bar([{ x: "G1", y: 11, label: "Label", ...k }], { chartType: "stacked", columns: { x: "c", series: "s", value: "v" } }), G],
  ["grouped", (k) => grouped([{ x: "G1", series: "a", label: "Label", ...k }, { x: "G2", y: 3, label: "Group", ...k }]), G],
  ["line", (k) => line([{ x: "3", y: 4, label: "Label", ...k }, { x: "4", y: 8, label: "By hand", dx: 30, dy: 20, connector: true, ...k }]), NUM],
  ["scatter", (k) => line([{ x: "3", y: 4, label: "Label", ...k }, { x: "4", y: 8, label: "Side", position: "left", ...k }], { chartType: "scatter" }), NUM],
  ["waterfall", (k) => bar([{ x: "B", y: 6, label: "Label", ...k }], { chartType: "waterfall", valueLabels: { show: true } }), ONE],
  ["dumbbell", (k) => bar([{ x: "G1", series: "a", label: "Label", ...k }], { chartType: "dumbbell", columns: { category: "c", series: "s", value: "v" } }), G],
];

describe("fontSize and halo", () => {
  it("at their defaults draw what a callout without them draws, on every chart type", () => {
    for (const [name, spec, rows] of FORMS) {
      const [plain, keyed] = [both(spec({}), rows), both(spec({ fontSize: 11, halo: true }), rows)];
      plain.forEach((c, i) => expect(keyed[i]!.outerHTML === c.outerHTML, name).toBe(true));
    }
  });

  it("set the drawn size and drop the halo, on every chart type", () => {
    for (const [name, spec, rows] of FORMS) {
      for (const size of [6, 24]) {
        for (const chart of both(spec({ fontSize: size, halo: false }), rows)) {
          expect(attr(chart, "Label", "font-size"), name).toBe(String(size));
          expect(attr(chart, "Label", "stroke"), name).toBeNull();
        }
      }
    }
  });

  it("the hover's box is the label's own, at every size, with its halo or without", () => {
    for (const [name, spec, rows] of FORMS) {
      for (const k of [{ fontSize: 24 }, { fontSize: 7, halo: false }]) {
        const svg = live(spec(k), rows);
        const drawn = labelBox(svg, "Label");
        const rim = "halo" in k ? 0 : 1.5;
        // One laid out against its bar counts its halo more than once along its lines, and not across them; on a
        // horizontal chart it stands 0.77px under its row at every size, and Plot shifts text by half a px.
        const about = (b: Box): boolean => [drawn.x0 - b.x0, b.x1 - drawn.x1, drawn.y0 - b.y0, b.y1 - drawn.y1].every((d) => d > -1.4 && d < 3 * rim + 1.4);
        expect(calloutBoxesOf(svg).some(about), `${name} ${JSON.stringify(k)}`).toBe(true);
      }
    }
  });

  it("the value axis makes the room a large callout needs, and every label clears the bars by 4px", () => {
    const top = (chart: Element): number => barRects(chart)[0]!.y0;
    const at = (size: number, label = "Four words of it"): Element[] => both(bar([{ x: "B", y: 6, label, fontSize: size, maxWidth: 20 }], {}), ONE);
    at(24).forEach((big, i) => {
      expect(top(big)).toBeGreaterThan(top(at(11)[i]!));
    });
    for (const size of [6, 11, 24]) {
      for (const halo of [true, false]) {
        for (const chart of both(bar([{ x: "B", y: 6, label: "Six", fontSize: size, halo }]), ONE)) {
          const b = labelBox(chart, "Six");
          near(top(chart) - b.y1, 6);
          expect(barRects(chart).some((r) => boxesMeet(grown(b, 3.5), r))).toBe(false);
        }
      }
    }
  });

  it("a hand-placed label's near edge stays where an 11px one's is, whatever its size", () => {
    const gap = (k: Spec, y0: "y0" | "y1"): number => labelBox(live(line([{ x: "3", y: 4, label: "Label", dx: 0.001, ...k }]), NUM), "Label")[y0];
    for (const size of [6, 24]) expect(gap({ fontSize: size }, "y1")).toBeCloseTo(gap({}, "y1"), 1);
    for (const side of ["above", "below"] as const) {
      const edge = side === "above" ? "y1" : "y0";
      expect(gap({ dx: undefined, position: side, fontSize: 24 }, edge)).toBeCloseTo(gap({ dx: undefined, position: side }, edge), 1);
    }
  });

  it("a leader starts 2px off the label's own box", () => {
    for (const size of [6, 11, 24]) {
      const svg = live(line([{ x: "3", y: 4, label: "Label", dx: 0, dy: 60, connector: true, fontSize: size }]), NUM);
      const b = labelBox(svg, "Label");
      const mid = (b.y0 + b.y1) / 2;
      const [leader] = leaders(svg);
      // Half of the size plus 2 below the middle line, plus 2.
      expect(Math.min(leader!.y0, leader!.y1) - mid).toBeGreaterThan(size / 2);
      expect(Math.min(leader!.y0, leader!.y1) - mid).toBeLessThan(size / 2 + 5);
      expect(segMeetsBox(leader!, b)).toBe(false);
    }
  });

  it("a hand-placed label over a bar keeps its colour, and validate warns by the label's own box", () => {
    const at = (k: Spec): Spec => bar([{ x: "B", y: 6, label: "Six", position: "below", color: "#FFFFFF", ...k }], { bar_color: "#00356B" });
    for (const chart of both(at({ halo: false }), ONE)) {
      expect(attr(chart, "Six", "fill")).toBe("#FFFFFF");
      expect(attr(chart, "Six", "stroke")).toBeNull();
    }
    expect(calloutInkWarnings(at({ halo: false }) as unknown as ChartSpec, ONE)).toEqual([]);
    // Above the bar's end a small white label is on the card; a large one with a bar behind it is on both.
    const beside = (size: number): string[] => calloutInkWarnings(bar([{ x: "B", y: 6, label: "Six six six six six six", dx: 0, dy: 10, color: "#FFFFFF", halo: false, fontSize: size }], { bar_color: "#00356B" }) as unknown as ChartSpec, ONE);
    expect(beside(6)).toEqual([]);
    expect(beside(24)).toHaveLength(1);
  });

  it("a label put inside its bar is white or the heading colour and has no halo, with either halo setting", () => {
    for (const halo of [true, false]) {
      for (const [fill, ink] of [["#00356B", "#FFFFFF"], ["#F2D479", "#1A1A2E"]]) {
        for (const chart of both(bar([{ x: "B", y: 6, label: "Six", halo, color: "#B8302C" }], { bar_color: fill, yAxisPolicy: { min: 0, max: 6 } }), ONE)) {
          expect(attr(chart, "Six", "fill")).toBe(ink);
          expect(attr(chart, "Six", "stroke")).toBeNull();
        }
      }
    }
  });

  it("one half on a dark bar keeps its halo, unless halo is false; validate warns of it either way", () => {
    const at = (k: Spec): Spec => bar([{ x: "B", y: 6, label: "Longer than its own bar is wide by far", dx: 0, dy: -30, fontSize: 24, ...k }], { bar_color: "#00356B" });
    for (const [k, stroke] of [[{}, "#FFFFFF"], [{ halo: false }, null]] as Array<[Spec, string | null]>) {
      for (const chart of both(at(k), ONE)) expect(attr(chart, "Longer than its own bar is wide by far", "stroke")).toBe(stroke);
      expect(calloutInkWarnings(at(k) as unknown as ChartSpec, ONE)).toHaveLength(1);
    }
  });

  it("a size that is no number, on a spec that was not validated, draws the usual one", () => {
    const plain = both(grouped([{ x: "G1", series: "a", label: "Label" }]), G).map((c) => c.outerHTML);
    for (const fontSize of [NaN, Infinity, -Infinity, 0, -4, "big"]) {
      expect(both(grouped([{ x: "G1", series: "a", label: "Label", fontSize }]), G).map((c) => c.outerHTML), String(fontSize)).toEqual(plain);
    }
  });

  it("fontSize outside 6 to 24, or a halo that is not true or false, is refused", () => {
    const valid = (k: Spec): boolean => validateSpec({ ...bar([{ x: "B", y: 6, label: "Six", ...k }]), data: "d.csv" }).valid;
    for (const k of [{ fontSize: 6 }, { fontSize: 24 }, { halo: false }]) expect(valid(k), JSON.stringify(k)).toBe(true);
    for (const k of [{ fontSize: 5 }, { fontSize: 25 }, { fontSize: "11" }, { halo: "none" }]) expect(valid(k), JSON.stringify(k)).toBe(false);
  });
});

describe("vertical grouped bars", () => {
  const every = (k: Spec = {}): Spec[] => (G as unknown as Array<Record<string, string>>).map((r) => ({ x: r.c, series: r.s, label: `${r.c}${r.s}`, ...k }));
  /** Each bar's box by group and series, in the order of the rows. */
  const rects = (chart: Element): Map<string, Box> => {
    const sorted = barRects(chart).sort((a, b) => a.x0 - b.x0);
    return new Map(["G1a", "G1b", "G1c", "G2a", "G2b", "G2c"].map((k, i) => [k, sorted[i]!]));
  };

  it("a value on every bar stands centred 6px past its own bar and 4px clear of every other", () => {
    for (const chart of both(grouped(every()), G)) {
      const bars = rects(chart);
      for (const [key, own] of bars) {
        const b = labelBox(chart, key);
        near((b.x0 + b.x1) / 2, (own.x0 + own.x1) / 2, key);
        near(own.y0 - b.y1, 6, key);
        for (const r of bars.values()) expect(boxesMeet(grown(b, 3.5), r), key).toBe(false);
      }
    }
  });

  it("labels wider than their bars pass the neighbours they reach, and never overlap one another", () => {
    for (const width of [728, 430, 300]) {
      const chart = live(grouped(every({ label: undefined }).map((p) => ({ ...p, label: `${p.x as string} ${p.series as string} long` }))), G, width);
      const boxes = every().map((p) => labelBox(chart, `${p.x as string} ${p.series as string} long`));
      boxes.forEach((b, i) => {
        for (const r of barRects(chart)) expect(boxesMeet(b, r)).toBe(false);
        for (const o of boxes.slice(i + 1)) expect(boxesMeet(b, o)).toBe(false);
      });
    }
  });

  it("one without a series is centred on its group, past every bar it reaches and the labels there", () => {
    for (const chart of both(grouped([{ x: "G2", y: 3, label: "Over the whole group" }, ...every()]), G)) {
      const bars = rects(chart);
      const b = labelBox(chart, "Over the whole group");
      near((b.x0 + b.x1) / 2, (bars.get("G2a")!.x0 + bars.get("G2c")!.x1) / 2);
      for (const r of barRects(chart)) expect(boxesMeet(grown(b, 3.5), r)).toBe(false);
    }
    // At a width where the values take the room, they keep the places they have without it, and it goes past them.
    const [alone, chart] = [live(grouped(every()), G, 300), live(grouped([{ x: "G2", y: 3, label: "Over the whole group" }, ...every()]), G, 300)];
    const words = [...chart.querySelectorAll("text")].find((t) => /^Over/.test(t.textContent!))!;
    const b = textBox(words);
    for (const k of ["G2a", "G2b", "G2c"]) {
      expect(b.y1, k).toBeLessThan(labelBox(chart, k).y0);
      const over = (c: Element): number => Math.round(barRects(c)[0]!.y0 - labelBox(c, "G1b").y1);
      expect(over(chart)).toBe(over(alone));
    }
  });

  it("with no room past a pinned end it goes inside its own bar, in ink that reads there", () => {
    const spec = grouped([{ x: "G1", series: "b", label: "Six" }], { yAxisPolicy: { min: 0, max: 6 }, series_colors: { a: "#F2D479", b: "#00356B", c: "#F2D479" } });
    for (const chart of both(spec, G)) {
      const [b, own] = [labelBox(chart, "Six"), rects(chart).get("G1b")!];
      expect(b.x0 > own.x0 && b.x1 < own.x1 && b.y0 > own.y0 && b.y1 < own.y1).toBe(true);
      expect(attr(chart, "Six", "fill")).toBe("#FFFFFF");
    }
  });

  it("one placed by hand is placed from its own series' bar, or from the middle of the group", () => {
    for (const chart of both(grouped([{ x: "G1", series: "c", label: "Right", dx: 20, dy: 30, connector: true }, { x: "G2", y: 5, label: "Mid", position: "above" }]), G)) {
      const bars = rects(chart);
      const c = bars.get("G1c")!;
      near(labelBox(chart, "Right").x0, (c.x0 + c.x1) / 2 + 20);
      expect(leaders(chart)).toHaveLength(1);
      expect(Math.max(leaders(chart)[0]!.y0, leaders(chart)[0]!.y1) - c.y0).toBeLessThan(0.6);
      const m = labelBox(chart, "Mid");
      near((m.x0 + m.x1) / 2, (bars.get("G2a")!.x0 + bars.get("G2c")!.x1) / 2);
    }
  });

  it("small multiples: each pane lays its own out, on one shared axis or its own", () => {
    const rows = rowsOf([...CSV, "f"], ...["p", "q"].flatMap((f) => (G as unknown as Array<Record<string, string>>).map((r) => [r.c!, r.s!, r.v!, f])));
    for (const mode of ["shared", "per-pane"]) {
      const spec = grouped([{ x: "G1", series: "b", label: "Six", facet: "q" }], { columns: { x: "c", series: "s", value: "v", facet: "f" }, small_multiples: { mode, columns: 2 } });
      const { panes } = renderFigure(spec as unknown as ChartSpec, rows, { document, width: 350, height: 260 });
      const drawn = panes.map((p) => p.svg as Element);
      expect(drawn.map((c) => [...c.querySelectorAll("text")].filter((t) => t.textContent === "Six").length), mode).toEqual([0, 1]);
      const own = rects(drawn[1]!).get("G1b")!;
      near(own.y0 - labelBox(drawn[1]!, "Six").y1, 6, mode);
    }
  });

  it("a series with no value there draws nothing, and horizontal grouped bars still draw none", () => {
    const count = (c: Element): number => [...c.querySelectorAll("text")].filter((t) => t.textContent === "Six").length;
    for (const c of both(grouped([{ x: "G1", series: "b", label: "Six" }]), G.filter((_, i) => i !== 1))) expect(count(c)).toBe(0);
    for (const c of both(grouped([{ x: "G1", series: "b", label: "Six" }], { orientation: "horizontal" }), G)) expect(count(c)).toBe(0);
  });

  it("rows of one group and series stack, and the ink is judged against the whole bar", () => {
    const rows = rowsOf(CSV, ["G1", "a", 4], ["G1", "a", 4], ["G1", "b", 3], ["G2", "a", -4], ["G2", "a", -4], ["G2", "b", 3]);
    const extra = { series_colors: { a: "#00356B", b: "#F2D479" }, yAxisPolicy: { min: 0, max: 8 } };
    const ends = [
      grouped([{ x: "G1", series: "a", y: 8, label: "END" }], extra),
      grouped([{ x: "G2", series: "a", y: -8, label: "END" }], { ...extra, yAxisPolicy: { min: -8, max: 0 } }),
    ];
    for (const spec of ends) for (const chart of both(spec, rows)) {
      expect(attr(chart, "END", "fill")).toBe("#FFFFFF");
      expect(attr(chart, "END", "stroke")).toBeNull();
    }
    const hand = grouped([{ x: "G1", series: "a", y: 7, label: "HAND", dy: 0 }], extra);
    for (const chart of both(hand, rows)) expect(attr(chart, "HAND", "fill")).toBe("#FFFFFF");
    const own = grouped([{ x: "G1", series: "a", y: 7, label: "HAND", dy: 0, color: "#00356B" }], extra);
    expect(calloutInkWarnings(own as unknown as ChartSpec, rows).join()).toContain("HAND");
  });
});

describe("callouts laid out against bars and the marker and band labels", () => {
  const meets = (a: Box, b: Box): boolean => boxesMeet(a, b);
  const top = { x: "G1", label: "MARK", labelSide: "middle" };
  const FORMS: Array<[string, Spec, TidyRow[], Spec]> = [
    ["grouped", grouped([], { yAxisPolicy: { min: 0, max: 8 } }), G, { x: "G1", y: 7.5, label: "CALL" }],
    ["plain", bar([], { yAxisPolicy: { min: 0, max: 8 } }), rowsOf(CSV, ["G1", "", 6], ["G2", "", 5]), { x: "G1", y: 7.5, label: "CALL" }],
    ["stacked", grouped([], { chartType: "stacked", yAxisPolicy: { min: 0, max: 13 } }), G, { x: "G1", y: 12.5, label: "CALL" }],
  ];

  it("keep apart at a pinned end and at a free one, for a label at the top, lifted or lowered to it", () => {
    for (const [name, spec, rows, point] of FORMS) for (const policy of [spec.yAxisPolicy, undefined]) for (const mark of [top, { ...top, labelPosition: "middle", labelDy: 150 }, { ...top, labelDy: -30 }]) {
      const s = { ...spec, yAxisPolicy: policy, annotations: { xAxis: [mark], points: [point] } };
      for (const chart of both(s, rows)) expect(meets(labelBox(chart, "CALL"), labelBox(chart, "MARK")), `${name} ${JSON.stringify([policy, mark])}`).toBe(false);
    }
  });

  it("the review's two markers, one lifted beside the other", () => {
    const s = grouped([{ x: "G1", y: 7.5, label: "CALL", fontSize: 20, halo: false }], { yAxisPolicy: { min: 0, max: 8 } });
    (s.annotations as Spec).xAxis = [{ x: "G1", label: "LIFTED", labelPosition: "middle", labelDy: 280, labelSide: "middle" }, { x: "G1", label: "TOP" }];
    for (const chart of both(s, G)) for (const l of ["LIFTED", "TOP"]) expect(meets(labelBox(chart, "CALL"), labelBox(chart, l)), l).toBe(false);
  });

  it("a free axis grows until the callout fits under the label", () => {
    const rows = rowsOf(CSV, ["G1", "", 9.8], ["G2", "", 5]);
    const s = bar([{ x: "G1", y: 9.8, label: "CALL" }], {});
    (s.annotations as Spec).xAxis = [top];
    for (const chart of both(s, rows)) {
      const [c, m] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
      expect(c.y0 - m.y1).toBeGreaterThan(3.4);
      near(barRects(chart)[0]!.y0 - c.y1, 6);
    }
  });

  it("a label out in the margin moves nothing: the room ends at the frame's edge, at either end", () => {
    for (const [sign, at] of [[1, { labelDy: 30 }], [-1, { labelPosition: "bottom", labelDy: -25 }]] as const) {
      const s = bar([{ x: "G1", y: 8 * sign, label: "CALL" }], { yAxisPolicy: sign > 0 ? { min: 0, max: 8 } : { min: -8, max: 0 } });
      const rows = rowsOf(CSV, ["G1", "", 4 * sign], ["G2", "", 6 * sign]);
      const marked = { ...s, annotations: { ...(s.annotations as Spec), xAxis: [{ ...top, ...at }] } };
      const without = both(s, rows);
      both(marked, rows).forEach((chart, i) => {
        const [c, m] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
        expect(sign > 0 ? m.y1 < c.y0 : m.y0 > c.y1, "MARK is in the margin").toBe(true);
        expect(c).toEqual(labelBox(without[i]!, "CALL"));
      });
    }
  });

  it("a chart whose callouts cover no label is laid out as without the rule, however near they stand", () => {
    // An ordinary top label over the first row: just above its callout, and covering none of it.
    const m = { x: "6.4", label: "MARK", labelSide: "middle" };
    const points = [{ x: "A", y: 6, label: "CALL" }];
    const rows = rowsOf(CSV, ["A", "S", 6], ["B", "S", 4]);
    const spec = (xAxis: Spec[]): Spec => ({ ...bar(points, { orientation: "horizontal", yAxisPolicy: { min: 0, max: 8 } }), annotations: { xAxis, points } });
    const without = both(spec([]), rows);
    both(spec([m]), rows).forEach((chart, i) => {
      const c = labelBox(chart, "CALL");
      expect(c).toEqual(labelBox(without[i]!, "CALL"));
      if (i === 0) expect(boxesMeet(grown(c, 4), labelBox(chart, "MARK"))).toBe(true);
    });
  });

  it("one passes a label that has room beyond it", () => {
    const s = bar([{ x: "G1", y: 4, label: "CALL" }], { yAxisPolicy: { min: 0, max: 10 } });
    (s.annotations as Spec).xAxis = [{ ...top, labelPosition: "middle", labelDy: -10 }];
    const chart = chartOf(live(s, rowsOf(CSV, ["G1", "", 4], ["G2", "", 9])));
    const [c, m] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
    expect(meets(c, m)).toBe(false);
  });

  // On its side the label stands at a value, so the callout moves past it.
  const side = (chartType: string, xAxis: Spec[], points: Spec[], extra: Spec = {}): Spec =>
    ({ ...bar(points, { orientation: "horizontal", chartType, ...extra }), annotations: { xAxis, points } });
  const EACH = [{ x: "A", y: 4, label: "Four" }, { x: "B", y: 6, label: "CALL" }, { x: "C", y: 5, label: "Five" }];
  const mk = (more: Spec = {}): Spec => ({ x: "6.3", label: "MARK", labelPosition: "middle", ...more });

  it("keep apart on a horizontal chart, the label staying where it was", () => {
    const marks = [mk(), mk({ labelSide: "middle", x: "6.6" }), mk({ labelPosition: "bottom", labelDy: 20 }), mk({ labelPosition: "top", labelDy: -34 })];
    for (const type of ["bar", "stacked"]) for (const policy of [undefined, { min: 0, max: 8 }]) for (const m of marks) {
      const s = side(type, [m], EACH, policy ? { yAxisPolicy: policy } : {});
      const alone = side(type, [m], EACH.filter((p) => p.label !== "CALL"), policy ? { yAxisPolicy: policy } : {});
      const without = both(alone, ONE);
      both(s, ONE).forEach((chart, i) => {
        const [c, k] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
        const what = JSON.stringify([type, policy, m, c, k]);
        if (i === 0) expect(c.y0 < k.y1 && k.y0 < c.y1, `same row ${what}`).toBe(true);
        expect(meets(c, k), what).toBe(false);
        if (policy) near(k.x0, labelBox(without[i]!, "MARK").x0, what);
      });
    }
  });

  it("a free horizontal axis grows for it; at a pinned end the callout goes inside its bar", () => {
    const m = mk({ x: "7.9", labelSide: "left" });
    const rows = rowsOf(CSV, ["A", "S", 4], ["B", "S", 7.4], ["C", "S", 5]);
    const at = [{ x: "B", y: 7.4, label: "CALL" }];
    for (const chart of both(side("bar", [m], at), rows)) expect(labelBox(chart, "CALL").x0 - labelBox(chart, "MARK").x1).toBeGreaterThan(3.4);
    for (const chart of both(side("bar", [m], at, { yAxisPolicy: { min: 0, max: 8 } }), rows)) {
      const [c, k, b] = [labelBox(chart, "CALL"), labelBox(chart, "MARK"), barRects(chart)[1]!];
      expect(meets(c, k)).toBe(false);
      expect(c.x1).toBeLessThan(b.x1);
    }
  });

  it("a label in another row moves nothing on a horizontal chart", () => {
    const pin = { yAxisPolicy: { min: 0, max: 8 } };
    const [one, none] = [side("bar", [mk({ labelPosition: "bottom" })], EACH.slice(0, 2), pin), side("bar", [], EACH.slice(0, 2), pin)].map((s) => both(s, ONE));
    one!.forEach((c, i) => expect(labelBox(c, "CALL")).toEqual(labelBox(none![i]!, "CALL")));
  });

  it("in horizontal panes and under section headers too", () => {
    const F = rowsOf([...CSV, "f"], ...["p", "q"].flatMap((f) => [["A", "S", 4, f], ["B", "S", 6, f], ["C", "S", 5, f]]));
    const panes = side("bar", [mk()], EACH, { columns: { x: "c", value: "v", facet: "f" } }) as unknown as ChartSpec;
    for (const p of renderFigure(panes, F, { document, width: 352, gridWidth: 728 }).panes) expect(meets(labelBox(p.svg!, "CALL"), labelBox(p.svg!, "MARK"))).toBe(false);
    const cut = side("bar", [mk()], EACH, { columns: { x: "c", value: "v", section: "f" } });
    const two = rowsOf([...CSV, "f"], ["A", "S", 4, "One"], ["B", "S", 6, "One"], ["C", "S", 5, "Two"]);
    for (const chart of both(cut, two)) expect(meets(labelBox(chart, "CALL"), labelBox(chart, "MARK"))).toBe(false);
  });
});

describe("a callout beside one that goes inside its bar", () => {
  it("stands above its own bar at every width, not over the bar's end", () => {
    const cats = ["Bottom 10%", "25th percentile", "Median", "90th percentile"];
    const v = [[7.4, 8.6, 1.2], [5.1, 5.9, 2.8], [3.2, 3.4, 2.6], [4.6, 4.1, 5.8]];
    const rows = rowsOf(CSV, ...cats.flatMap((c, i) => ["a", "b", "c"].map((s, k) => [c, s, v[i]![k]!])));
    const points = (rows as unknown as Array<Record<string, string>>).map((r) => ({ x: r.c, series: r.s, label: "{value}", value_format: { decimals: 1 } }));
    for (let w = 350; w <= 480; w += 5) {
      const chart = chartOf(live(grouped(points, { yAxisPolicy: { min: 0, max: 8 } }), rows, w));
      const [c, next, bar] = [labelBox(chart, "7.4"), labelBox(chart, "8.6"), barRects(chart).sort((a, b) => a.x0 - b.x0)[0]!];
      expect(bar.y0 - c.y1, `at ${w}px`).toBeGreaterThan(3.4);
      expect(boxesMeet(c, next), `at ${w}px`).toBe(false);
    }
  });
});

describe("callouts horizontal grouped bars do not draw", () => {
  const warned = (spec: Spec, rows: TidyRow[]): string[] => calloutInkWarnings(spec as unknown as ChartSpec, rows).filter((w) => w.includes("draw no callouts"));
  const side = { orientation: "horizontal" };
  const F = rowsOf([...CSV, "f"], ...["p", "q"].flatMap((f) => (G as unknown as Array<Record<string, string>>).map((r) => [r.c!, r.s!, r.v!, f])));
  const points = [{ x: "G1", series: "b", label: "Six" }, { x: "G2", y: 3, label: "Three" }];

  it("are named in one warning", () => {
    expect(warned(grouped(points, side), G)).toEqual(['annotations.points: horizontal grouped bars draw no callouts, so these are not drawn: "Six" at x "G1", "Three" at x "G2"']);
    expect(warned(grouped(points, { ...side, columns: { x: "c", series: "s", value: "v", facet: "f" } }), F)).toHaveLength(1);
  });

  it("of panes that fold on a narrow page are said to go missing there", () => {
    const panes = { ...side, columns: { x: "c", series: "s", value: "v", facet: "s" } };
    const at = [{ x: "G1", y: 6, label: "Six", facet: "b" }];
    expect(warned(grouped(at, panes), G)).toEqual([expect.stringMatching(/too narrow for the panes.*not drawn there: "Six" at x "G1"$/)]);
    expect(warned(grouped(at, { ...panes, chartType: "stacked" }), G)).toHaveLength(1);
    expect(warned(grouped(at, { ...panes, chartType: "stacked", barStack: { normalize: true } }), G)).toEqual([]);
  });

  it("count the series a title selector leaves", () => {
    const columns = { x: "c", series: "s", value: "v", facet: "f" };
    const one = { id: "a", label: "a" };
    const pick = (options: Spec[]): Spec => grouped([{ x: "G1", y: 4, label: "CALL" }], { ...side, columns, title: "Of {s}", title_selectors: { s: { column: "s", options } } });
    const spec = pick([one, { id: "b", label: "b" }]);
    const { panes } = renderFigure(spec as unknown as ChartSpec, F, { document, width: 728, gridWidth: 728 });
    for (const p of panes) expect([...p.svg!.querySelectorAll("text")].filter((t) => t.textContent === "CALL")).toHaveLength(1);
    expect(warned(spec, F)).toEqual([]);
    expect(warned(pick([{ id: "every", label: "every", all: true }, one]), F)).toHaveLength(1);
  });

  it("are not warned of where they are drawn", () => {
    expect(warned(grouped(points), G)).toEqual([]);
    expect(warned(bar([{ x: "B", y: 6, label: "Six" }], side), ONE)).toEqual([]);
    expect(warned(grouped([{ x: "G1", y: 11, label: "Six" }], { ...side, chartType: "stacked" }), G)).toEqual([]);
    expect(warned(grouped([], side), G)).toEqual([]);
  });
});

describe("the switch that leaves out values with no room at their own bars", () => {
  afterEach(() => { GROUPED_VALUES.leaveOut = false; });
  const cats = ["G1", "G2", "G3", "G4", "G5", "G6"];
  const many = rowsOf(CSV, ...cats.flatMap((c, i) => ["a", "b", "c", "d", "e"].map((s, k) => [c, s, 10 + ((i * 7 + k * 5) % 9)])));
  const values = (rows: TidyRow[], more: Spec = {}): Spec[] => (rows as unknown as Array<Record<string, string>>).map((r) => ({ x: r.c, series: r.s, label: "{value}", value_format: { decimals: 1 }, ...more }));
  const texts = (c: Element, re: RegExp): number => [...c.querySelectorAll("text")].filter((t) => re.test(t.textContent ?? "")).length;
  const VALUE = /^\d+\.\d$/;

  it("is off, and then nothing is left out or said", () => {
    expect(GROUPED_VALUES.leaveOut).toBe(false);
    for (const c of both(grouped(values(many)), many)) expect(texts(c, VALUE)).toBe(30);
    expect(calloutInkWarnings(grouped(values(many)) as unknown as ChartSpec, many)).toEqual([]);
  });

  it("on, leaves out every value where one has no room, says so once, and keeps no axis room for them", () => {
    GROUPED_VALUES.leaveOut = true;
    const spec = grouped([...values(many), { x: "G2", y: 20, label: "A note" }, { x: "G1", series: "a", label: "By hand", dy: 40 }]);
    const bare = grouped([{ x: "G2", y: 20, label: "A note" }, { x: "G1", series: "a", label: "By hand", dy: 40 }]);
    const [on, without] = [both(spec, many), both(bare, many)];
    expect(on.map((c) => c.outerHTML)).toEqual(without.map((c) => c.outerHTML));
    expect(texts(on[0]!, /A note|By hand/)).toBe(2);
    const said = calloutInkWarnings(spec as unknown as ChartSpec, many);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("leaves out all the values on its bars");
    expect(renderChart(spec as unknown as ChartSpec, many, { document, width: 728, height: 400 }).labelWarnings).toEqual(said);
  });

  it("on, draws what it did where every value has its place, past its bar or inside it", () => {
    for (const extra of [{}, { yAxisPolicy: { min: 0, max: 6 } }]) {
      const spec = grouped(values(G), extra);
      GROUPED_VALUES.leaveOut = false;
      const off = both(spec, G).map((c) => c.outerHTML);
      GROUPED_VALUES.leaveOut = true;
      expect(both(spec, G).map((c) => c.outerHTML)).toEqual(off);
      expect(calloutInkWarnings(spec as unknown as ChartSpec, G)).toEqual([]);
    }
  });

  it("on, one pane without room empties them all; a hook is called for the drawn layout alone", () => {
    GROUPED_VALUES.leaveOut = true;
    const rows = [...(G as unknown as Array<Record<string, string>>).map((r) => ({ ...r, f: "p" })), ...(many as unknown as Array<Record<string, string>>).map((r) => ({ ...r, f: "q" }))] as unknown as TidyRow[];
    const s = grouped([...values(G, { facet: "p" }), ...values(many, { facet: "q" })], { columns: { x: "c", series: "s", value: "v", facet: "f" }, small_multiples: { mode: "shared", columns: 2 } }) as unknown as ChartSpec;
    let calls = 0;
    const fig = renderFigure(s, rows, { document, width: 350, height: 260, hooks: { afterRender: () => { calls++; } } });
    for (const p of fig.panes) expect(texts(p.svg as Element, VALUE)).toBe(0);
    expect(fig.labelWarnings).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("counts a number or {value} as a value, and words, a group's or a hand-placed one as not", () => {
    const is = (label: string, more: Spec = {}): boolean => isBarValue({ x: "G1", series: "a", label, ...more } as never);
    for (const l of ["{value}", "7.4", "+7.4%", "-1,200", "\u22123", "$4.5B", "Up {value}"]) expect(is(l), l).toBe(true);
    for (const l of ["Peak", "In 2024 it fell", "3 firms"]) expect(is(l), l).toBe(false);
    expect(is("7.4", { series: undefined }) || is("7.4", { dy: 3 }) || is("7.4", { position: "above" })).toBe(false);
  });
});
