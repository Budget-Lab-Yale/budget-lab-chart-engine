// @vitest-environment jsdom
//
// Callouts on bars: their ink on and off the bars, each series' bar of a group as a slot of its own, marker and band
// labels in the way, values left out where one has no room, and the hover of a printed value. Live and in the PNG export.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderChart, renderFigure } from "../src/engine/index";
import { buildExportSvg } from "../src/embed/export-png";
import { calloutInkWarnings } from "../src/engine/callout-ink-warnings";
import { computeChartHeight } from "../src/engine/live/chart-body";
import { isBarValue } from "../src/engine/grouped-values";
import { attachHighlightPills, attachSecondaryBandCursor } from "../src/engine/crosshair";
import { TOTAL_SERIES_KEY } from "../src/engine/series-keys";
import { mountChart } from "../src/engine/render-live";
import { cardInk } from "../src/engine/callout-ink";
import { cutBarWarnings, loneBoundWarnings } from "../src/engine/figure";
import { printsValue } from "../src/engine/printed-values";
import { validateSpec } from "../src/spec/validate";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";
import { barRects, boxesMeet, chartOf, labelBox, leaders, textBox, type Box } from "./helpers/callout-geometry";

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

describe("a callout's ink and halo", () => {
  const NAVY = "#00356B";
  const print = (chart: Element, label: string): [string | null, string | null] => [attr(chart, label, "fill"), attr(chart, label, "stroke")];

  it("has no size or halo of its own to set", () => {
    const errors = (k: Spec): string[] => validateSpec({ ...bar([{ x: "B", y: 6, label: "Six", ...k }]), data: "d.csv" }).errors ?? [];
    expect(errors({})).toEqual([]);
    for (const k of [{ fontSize: 11 }, { halo: false }, { nonsense: 1 }]) expect(errors(k).join(), JSON.stringify(k)).toContain(Object.keys(k)[0]);
    for (const [name, spec, rows] of FORMS) {
      const [plain, keyed] = [both(spec({}), rows), both(spec({ fontSize: 20, halo: false }), rows)];
      plain.forEach((c, i) => expect(keyed[i]!.outerHTML === c.outerHTML, name).toBe(true));
    }
  });

  it("over a bar has no halo, and keeps its author's colour only where that reads", () => {
    const at = (color: string | undefined, fill: string): Spec => bar([{ x: "B", y: 6, label: "Six", position: "below", ...(color ? { color } : {}) }], { bar_color: fill });
    for (const [color, fill, ink] of [
      ["#FFFFFF", NAVY, "#FFFFFF"],
      ["#FFC63D", NAVY, "#FFC63D"],
      ["#1A1A2E", NAVY, "#FFFFFF"],
      // Its darker shade reads on the bar where it does not itself.
      ["#E69F00", "#FFF3D0", "#985E00"],
      [undefined, NAVY, "#FFFFFF"],
    ] as const) for (const chart of both(at(color, fill), ONE)) expect(print(chart, "Six"), `${color} on ${fill}`).toEqual([ink, null]);
    expect(calloutInkWarnings(at("#FFFFFF", NAVY) as unknown as ChartSpec, ONE)).toEqual([]);
    expect(calloutInkWarnings(at("#1A1A2E", NAVY) as unknown as ChartSpec, ONE).join()).toContain("so it is drawn in #FFFFFF");
  });

  it("put inside its bar by the engine is white or the heading colour, with no halo", () => {
    for (const [fill, ink] of [[NAVY, "#FFFFFF"], ["#F2D479", "#1A1A2E"]] as const) {
      for (const chart of both(bar([{ x: "B", y: 6, label: "Six", color: "#B8302C" }], { bar_color: fill, yAxisPolicy: { min: 0, max: 6 } }), ONE)) expect(print(chart, "Six")).toEqual([ink, null]);
    }
  });

  it("off the bars, a light colour of its author's has no halo and a dark one keeps it", () => {
    for (const [color, stroke] of [["#FFFFFF", null], ["#E69F00", null], ["#B8302C", "#FFFFFF"]] as const) {
      for (const chart of both(line([{ x: "3", y: 4, label: "Label", color }]), NUM)) expect(print(chart, "Label")).toEqual([color, stroke]);
    }
  });

  it("off the bars, a series' colour that does not read on white takes its darker shade; the marks and the leader do not", () => {
    for (const [from, to] of [["#E69F00", "#985E00"], ["#0072B2", "#0072B2"], ["#8856BF", "#8856BF"], ["#2A8B3A", "#2A8B3A"], ["#B8302C", "#B8302C"], ["#CC79A7", "#CC79A7"], ["#7A5230", "#7A5230"], ["#63AAFF", "#0070AF"], ["#B9B9B9", "#666666"]]) expect(cardInk(from!), from).toBe(to);
    const spec = grouped([{ x: "G1", series: "b", label: "Six" }, { x: "G1", series: "a", label: "Four" }, { x: "G2", series: "b", label: "Hand", dy: 60, connector: true }], { series_colors: { a: "blue", b: "amber" } });
    for (const chart of both(spec, G)) {
      expect(print(chart, "Six")).toEqual(["#985E00", "#FFFFFF"]);
      expect(print(chart, "Four")).toEqual(["#0072B2", "#FFFFFF"]);
      expect(chart.querySelector('[aria-label="vector"] [stroke="#E69F00"]')).not.toBeNull();
      expect(chart.querySelector('rect[fill="#985E00"]')).toBeNull();
      expect(chart.querySelector('rect[fill="#E69F00"]')).not.toBeNull();
    }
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
    const s = grouped([{ x: "G1", y: 7.5, label: "CALL" }], { yAxisPolicy: { min: 0, max: 8 } });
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
    // The automatic label now rises above the rows. Pinning the old top position also checks
    // the original near-but-not-covering case; neither may change the callout.
    const m = { x: "6.4", label: "MARK", labelSide: "middle" };
    const points = [{ x: "A", y: 6, label: "CALL" }];
    const rows = rowsOf(CSV, ["A", "S", 6], ["B", "S", 4]);
    const spec = (xAxis: Spec[]): Spec => ({ ...bar(points, { orientation: "horizontal", yAxisPolicy: { min: 0, max: 8 } }), annotations: { xAxis, points } });
    const without = both(spec([]), rows);
    for (const marker of [m, { ...m, labelDy: 0 }]) both(spec([marker]), rows).forEach((chart, i) => {
      const c = labelBox(chart, "CALL");
      expect(c).toEqual(labelBox(without[i]!, "CALL"));
      if (i === 0) expect(boxesMeet(grown(c, 4), labelBox(chart, "MARK"))).toBe('labelDy' in marker);
    });
  });

  it("one passes a label that has room beyond it", () => {
    const s = bar([{ x: "G1", y: 4, label: "CALL" }], { yAxisPolicy: { min: 0, max: 10 } });
    (s.annotations as Spec).xAxis = [{ ...top, labelPosition: "middle", labelDy: -10 }];
    const chart = chartOf(live(s, rowsOf(CSV, ["G1", "", 4], ["G2", "", 9])));
    const [c, m] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
    expect(meets(c, m)).toBe(false);
  });

  it("one with a label in its place at a pinned end goes inside its bar, not past the label", () => {
    // Room for it above the label, which stands just over the bar's end.
    const s = bar([{ x: "G1", y: 4, label: "CALL" }], { yAxisPolicy: { min: 0, max: 10 } });
    const rows = rowsOf(CSV, ["G1", "", 4], ["G2", "", 9]);
    const without = both(s, rows);
    const place = labelBox(without[0]!, "CALL");
    const first = both({ ...s, annotations: { ...(s.annotations as Spec), xAxis: [{ ...top, labelPosition: "middle" }] } }, rows)[0]!;
    const lift = (labelBox(first, "MARK").y0 + labelBox(first, "MARK").y1 - place.y0 - place.y1) / 2;
    const chart = both({ ...s, annotations: { ...(s.annotations as Spec), xAxis: [{ ...top, labelPosition: "middle", labelDy: lift }] } }, rows)[0]!;
    const [c, own] = [labelBox(chart, "CALL"), barRects(chart).sort((a, b) => a.x0 - b.x0)[0]!];
    expect(labelBox(chart, "MARK").y1).toBeLessThan(own.y0);
    expect(c.y0 > own.y0 && c.y1 < own.y1).toBe(true);
  });

  // On its side the label stands at a value, so no axis makes room before it.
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

  it("on a horizontal chart the callout goes inside its bar, and past the label only from a bar too short", () => {
    const at = (label: string, v: number, x: string, extra: Spec = {}): Element[] =>
      both(side("bar", [mk({ x, labelSide: "left" })], [{ x: "B", y: v, label }], extra), rowsOf(CSV, ["A", "S", 4], ["B", "S", v], ["C", "S", 5]));
    for (const extra of [{}, { yAxisPolicy: { min: 0, max: 8 } }]) {
      for (const chart of at("CALL", 7, "7.6", extra)) {
        const [c, k, b] = [labelBox(chart, "CALL"), labelBox(chart, "MARK"), barRects(chart)[1]!];
        expect(meets(c, k)).toBe(false);
        expect(c.x0 > b.x0 && c.x1 < b.x1).toBe(true);
        expect(attr(chart, "CALL", "stroke")).toBeNull();
      }
    }
    // Too short a bar for the word: past the label.
    for (const chart of at("CALL", 0.2, "0.5")) {
      const [c, k] = [labelBox(chart, "CALL"), labelBox(chart, "MARK")];
      expect(c.x0 - k.x1).toBeGreaterThan(3.4);
    }
    // An 18px bar holds one line: a note longer than its bar stays whole, past the label.
    const words = "Several words of a note";
    for (const chart of at(words, 0.4, "0.7")) {
      const [c, k] = [labelBox(chart, words), labelBox(chart, "MARK")];
      expect(c.x0 - k.x1).toBeGreaterThan(3.4);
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
    const points = (rows as unknown as Array<Record<string, string>>).map((r) => ({ x: r.c, series: r.s, label: r.v!.replace(".", ":") }));
    // Words, since a chart leaves out values one of which has no such place.
    for (let w = 350; w <= 480; w += 5) {
      const chart = chartOf(live(grouped(points, { yAxisPolicy: { min: 0, max: 8 } }), rows, w));
      const [c, next, bar] = [labelBox(chart, "7:4"), labelBox(chart, "8:6"), barRects(chart).sort((a, b) => a.x0 - b.x0)[0]!];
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

describe("values with no room at their own bars", () => {
  const cats = ["G1", "G2", "G3", "G4", "G5", "G6"];
  const many = rowsOf(CSV, ...cats.flatMap((c, i) => ["a", "b", "c", "d", "e"].map((s, k) => [c, s, 10 + ((i * 7 + k * 5) % 9)])));
  const values = (rows: TidyRow[], more: Spec = {}): Spec[] => (rows as unknown as Array<Record<string, string>>).map((r) => ({ x: r.c, series: r.s, label: "{value}", value_format: { decimals: 1 }, ...more }));
  const texts = (c: Element, re: RegExp): number => [...c.querySelectorAll("text")].filter((t) => re.test(t.textContent ?? "")).length;
  const VALUE = /^\d+\.\d$/;

  it("are all left out where one has no room, says so once, and keeps no axis room for them", () => {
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

  it("are all drawn where each has its place, past its bar or inside it", () => {
    for (const extra of [{}, { yAxisPolicy: { min: 0, max: 6 } }]) {
      const spec = grouped(values(G), extra);
      for (const c of both(spec, G)) expect(texts(c, VALUE)).toBe(6);
      expect(calloutInkWarnings(spec as unknown as ChartSpec, G)).toEqual([]);
    }
  });

  it("left out, show as hover pills and never as callouts", () => {
    const svg = live(grouped(values(many)), many);
    hover(svg, many, "G2");
    expect(pills(svg)).toHaveLength(5);
    expect([...svg.querySelectorAll("text")].filter((x) => VALUE.test(x.textContent!) && !x.classList.contains("tbl-coord-pill-text"))).toEqual([]);
  });

  it("one pane without room empties them all; a hook is called for the drawn layout alone", () => {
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

const pills = (svg: Element): string[] => [...svg.querySelectorAll(".tbl-coord-pill-text")].map((x) => x.textContent!);
const hoverRows = (rows: TidyRow[]) => (rows as unknown as Array<Record<string, string>>).map((r) => ({ _xc: r.c!, series: r.s ?? "", _y: Number(r.v) }));
/** Puts the cursor on `cat`, as the live chart's coordinated cursor does, and returns the driver. */
const hover = (svg: SVGSVGElement, rows: TidyRow[], cat: string, more: Spec = {}) => {
  const of = hoverRows(rows);
  const drive = attachSecondaryBandCursor(svg, { rows: of, isFaceted: new Set(of.map((r) => r.series)).size > 1, categories: [...new Set(of.map((r) => r._xc))], ...more } as never);
  drive(cat, true);
  return drive;
};

describe("hovering a bar whose value is printed as a callout", () => {
  /** A callout's weight and fade, by its text. */
  const look = (svg: Element, label: string): [string | null, string | null, boolean] => {
    const g = [...svg.querySelectorAll("text")].find((x) => x.textContent === label && !x.classList.contains("tbl-coord-pill-text"))!.parentElement!;
    return [g.getAttribute("font-weight"), g.getAttribute("opacity"), g.classList.contains("tbl-dimmed")];
  };
  const AT_REST = ["600", null, false];
  const value = (c: string, s: string, more: Spec = {}): Spec => ({ x: c, series: s, label: "{value}", value_format: { decimals: 1 }, ...more });

  it("draws no pill for it, and emphasizes the callout until the hover ends", () => {
    const svg = live(grouped([value("G1", "a"), value("G1", "b"), value("G2", "b"), { x: "G1", series: "c", label: "Low" }]), G);
    const before = svg.outerHTML;
    const drive = hover(svg, G, "G1");
    // The bar with words alone keeps its pill.
    expect(pills(svg)).toEqual(["1"]);
    expect([look(svg, "4.0"), look(svg, "6.0")]).toEqual([["700", null, false], ["700", null, false]]);
    expect(look(svg, "3.0")).toEqual(["600", "0.45", false]);
    expect(look(svg, "Low")).toEqual(AT_REST);
    drive("G2");
    expect(pills(svg)).toEqual(["5", "5.5"]);
    expect([look(svg, "4.0")[0], look(svg, "3.0")[0]]).toEqual(["600", "700"]);
    drive(null);
    svg.querySelector(".tbl-coord")!.remove();
    expect(svg.outerHTML).toBe(before);
  });

  it("does so on a plain bar with no series named, on a horizontal one, and where pills are off", () => {
    for (const extra of [{}, { orientation: "horizontal" }]) {
      const svg = live(bar([{ x: "B", label: "6.0", y: 6 }, { x: "A", y: 4, label: "Four words" }], extra), rowsOf(["c", "v"], ["A", 4], ["B", 6], ["C", 5]));
      const rows = rowsOf(CSV, ["A", "", 4], ["B", "", 6], ["C", "", 5]);
      const more = { horizontal: "orientation" in extra };
      hover(svg, rows, "B", more);
      expect(pills(svg)).toEqual([]);
      expect(look(svg, "6.0")).toEqual(["700", null, false]);
      hover(svg, rows, "A", more);
      expect(pills(svg)).toEqual(["4"]);
      hover(svg, rows, "B", { ...more, showPills: false });
      expect(look(svg, "6.0")[0]).toBe("700");
    }
  });

  it("does so for a series picked in the legend, fading the other values as their bars fade", () => {
    const svg = live(grouped([value("G1", "a"), value("G2", "a"), value("G2", "b")]), G);
    const legend = attachHighlightPills(svg, { rows: hoverRows(G), chartType: "bar", isFaceted: true, categories: ["G1", "G2"] });
    legend.setActive(new Set(["a"]));
    expect(pills(svg)).toEqual([]);
    expect([look(svg, "4.0"), look(svg, "5.0"), look(svg, "3.0")]).toEqual([["700", null, false], ["700", null, false], ["600", null, true]]);
    legend.setActive(new Set(["b"]));
    expect(pills(svg)).toEqual(["6"]);
    legend.setActive(new Set());
    expect([look(svg, "4.0"), look(svg, "5.0"), look(svg, "3.0")]).toEqual([AT_REST, AT_REST, AT_REST]);
  });

  it("does so for a stack's printed total when Total is picked in the legend, on both orientations", () => {
    const rows = rowsOf(CSV, ["A", "a", 6], ["A", "b", -2], ["B", "a", 5.1], ["B", "b", -2.3], ["C", "a", 5], ["C", "b", -1]);
    for (const extra of [{}, { orientation: "horizontal" }]) {
      const svg = live(grouped([{ x: "A", y: 4, label: "4.0" }, { x: "B", y: 2.8, label: "2.8" }], { chartType: "stacked", ...extra }), rows);
      const legend = attachHighlightPills(svg, { rows: hoverRows(rows), chartType: "stacked", isStacked: true, hasNetDots: true, isFaceted: false, categories: ["A", "B", "C"], horizontal: "orientation" in extra } as never);
      legend.setActive(new Set([TOTAL_SERIES_KEY]));
      expect(pills(svg)).toEqual(["4"]);
      expect([look(svg, "4.0"), look(svg, "2.8")]).toEqual([["700", null, false], ["700", null, false]]);
      legend.setActive(new Set());
      expect([look(svg, "4.0"), look(svg, "2.8")]).toEqual([AT_REST, AT_REST]);
    }
  });

  describe("whatever else the hover draws", () => {
    const mount = (spec: Spec, rows: TidyRow[]) => {
      const el = document.body.appendChild(document.createElement("div"));
      const handle = mountChart(el, { spec: spec as unknown as ChartSpec, rows, width: 728, height: 400 });
      return { el, handle, svgs: () => [...el.querySelectorAll("svg")].filter((s) => s.querySelector("g[aria-label='bar']")) };
    };
    const pick = (el: Element, name: string): void => { (([...el.querySelectorAll(".tbl-legend-item, .tbl-legend button, [data-legend-key]")].find((x) => x.textContent === name)) as HTMLElement).click(); };
    const NET = rowsOf(CSV, ["A", "a", 6], ["A", "b", -2], ["B", "a", 5], ["B", "b", -3]);
    const netPoints = [value("A", "a"), value("B", "a"), { x: "A", y: 4, label: "Net {value}", value_format: { decimals: 0 } }];

    it("with pills off, under the cursor and for a series picked in the legend, and no pill group is added", () => {
      const { el, handle, svgs } = mount(grouped([value("G1", "a"), value("G2", "b")], { chrome: { valuePills: false } }), G);
      const rest = svgs()[0]!.outerHTML;
      handle.setHover("G1");
      expect([look(svgs()[0]!, "4.0"), look(svgs()[0]!, "3.0")]).toEqual([["700", null, false], ["600", "0.45", false]]);
      handle.setHover(null);
      expect([look(svgs()[0]!, "4.0"), look(svgs()[0]!, "3.0")]).toEqual([AT_REST, AT_REST]);
      expect(rest).not.toContain("tbl-hl-pills");
      pick(el, "a");
      expect([look(svgs()[0]!, "4.0"), look(svgs()[0]!, "3.0")]).toEqual([["700", null, false], ["600", null, true]]);
      expect(pills(el)).toEqual([]);
    });

    it("with a card, on a stack with net dots, its printed total included", () => {
      for (const extra of [{}, { orientation: "horizontal" }, { chrome: { tooltip: false } }]) {
        const { handle, svgs } = mount(grouped(netPoints, { chartType: "stacked", ...extra }), NET);
        handle.setHover("A");
        expect([look(svgs()[0]!, "6.0"), look(svgs()[0]!, "Net 4"), look(svgs()[0]!, "5.0")]).toEqual([["700", null, false], ["700", null, false], ["600", "0.45", false]]);
        handle.setHover("B");
        expect([look(svgs()[0]!, "6.0")[0], look(svgs()[0]!, "5.0")[0]]).toEqual(["600", "700"]);
        handle.setHover(null);
        expect([look(svgs()[0]!, "6.0"), look(svgs()[0]!, "Net 4"), look(svgs()[0]!, "5.0")]).toEqual([AT_REST, AT_REST, AT_REST]);
      }
    });

    it("in every pane that echoes the hover", () => {
      const rows = (NET as unknown as Array<Record<string, string>>).flatMap((r) => ["p", "q"].map((f) => ({ ...r, f }))) as unknown as TidyRow[];
      const { handle, svgs } = mount(grouped([value("A", "a"), value("B", "a")], { chartType: "stacked", columns: { x: "c", series: "s", value: "v", facet: "f" }, small_multiples: { mode: "shared", columns: 2 } }), rows);
      expect(svgs()).toHaveLength(2);
      handle.setHover("A");
      for (const s of svgs()) expect([look(s, "6.0")[0], look(s, "5.0")[1]]).toEqual(["700", "0.45"]);
      handle.setHover(null);
      for (const s of svgs()) expect([look(s, "6.0"), look(s, "5.0")]).toEqual([AT_REST, AT_REST]);
    });
  });

  it("counts a number typed in the axis's unit, or in the data's", () => {
    const rows = rowsOf(["c", "v"], ["A", 4.5e9], ["B", 6e9]);
    const of = rowsOf(CSV, ["A", "", 4.5e9], ["B", "", 6e9]);
    const at = (label: string, extra: Spec): string => {
      const svg = live(bar([{ x: "A", y: 4.5e9, label }], extra), rows);
      hover(svg, of, "A");
      expect(pills(svg), label).toHaveLength(look(svg, label)[0] === "700" ? 0 : 1);
      return look(svg, label)[0]!;
    };
    const unit = { axis_units: "billion" };
    expect([at("$4.5B", unit), at("4,500,000,000", unit), at("$4.6B", unit), at("$4.5B", {})]).toEqual(["700", "700", "600", "600"]);
  });

  it("a number typed without its bar's sign leaves the pill", () => {
    const rows = rowsOf(CSV, ["A", "", 4], ["B", "", -6]);
    for (const [label, left] of [["6.0", ["-6"]], ["-6.0", []], ["\u22126.0", []]] as const) {
      const svg = live(bar([{ x: "B", y: -6, label }]), rowsOf(["c", "v"], ["A", 4], ["B", -6]));
      hover(svg, rows, "B");
      expect(pills(svg).map((p) => p.replace("\u2212", "-")), label).toEqual(left);
      expect(look(svg, label)[0]).toBe(left.length ? "600" : "700");
    }
  });

  it("a callout at another value than its bar's leaves the pill", () => {
    const svg = live(grouped([value("G1", "a", { y: 5 })]), G);
    hover(svg, G, "G1");
    expect(pills(svg)).toEqual(["4", "6", "1"]);
    expect(look(svg, "5.0")).toEqual(AT_REST);
  });

  it("tells a printed value from words, to the decimals typed", () => {
    for (const [label, y, is] of [["{value}", 7.42, true], ["Up {value}", 7.42, true], ["7.4", 7.42, true], ["7.42%", 7.42, true], ["-1,200", -1200, true], ["-$1,200", -1200, true], ["\u22126.0", -6, true], ["(6.0)", -6, true], ["6.0", -6, false], ["-6.0", 6, false], ["0.0", -0.04, true], ["7.5", 7.42, false], ["Peak", 7.42, false], ["2024", 7.42, false]] as const) expect(printsValue(label, y), label).toBe(is);
  });
});

describe("the warning for bars cut by a pinned axis", () => {
  const warned = (s: Spec, rows: TidyRow[]): string[] => cutBarWarnings(s as unknown as ChartSpec, rows);
  const START = "the value axis is pinned (yAxisPolicy.";

  it("names the bar and the bound, at either end and on a reversed axis", () => {
    expect(warned(bar([], { yAxisPolicy: { min: 0, max: 5 } }), ONE)).toEqual([`${START}max: 5) short of the end of this bar, which is cut there: "B" (6)`]);
    expect(warned(grouped([], { yAxisPolicy: { max: 5 } }), G)).toEqual([`${START}max: 5) short of the end of these bars, which are cut there: "G1" of "b" (6), "G2" of "c" (5.5)`]);
    expect(warned(bar([], { yAxisPolicy: { min: 5, max: 0 } }), ONE)).toEqual([`${START}min: 5) short of the end of this bar, which is cut there: "B" (6)`]);
    expect(warned(bar([], { yAxisPolicy: { min: -3 } }), rowsOf(CSV, ["A", "S", -4], ["B", "S", 6]))).toEqual([`${START}min: -3) short of the end of this bar, which is cut there: "A" (-4)`]);
    expect(warned(grouped([], { chartType: "stacked", yAxisPolicy: { max: 12 } }), G)).toEqual([`${START}max: 12) short of the end of this bar, which is cut there: "G2" (13.5)`]);
  });

  it("names the pane, and three bars at most", () => {
    const rows = rowsOf([...CSV, "f"], ...["p", "q"].flatMap((f) => (G as unknown as Array<Record<string, string>>).map((r) => [r.c!, r.s!, r.v!, f])));
    const s = grouped([], { columns: { x: "c", series: "s", value: "v", facet: "f" }, small_multiples: { mode: "shared" }, yAxisPolicy: { max: 4.5 } });
    expect(warned(s, rows)).toEqual([`${START}max: 4.5) short of the end of these bars, which are cut there: "G1" of "b", pane "p" (6), "G2" of "a", pane "p" (5), "G2" of "c", pane "p" (5.5) and 3 more`]);
  });

  it("goes quiet only for the pane whose every value is past a lone bound", () => {
    const s = bar([], { columns: { x: "c", value: "v", facet: "f" }, small_multiples: { mode: "shared" }, yAxisPolicy: { max: 5 } });
    const rows = rowsOf(["c", "v", "f"], ["A", 6, "p"], ["B", 7, "p"], ["A", 4, "q"], ["B", 8, "q"]);
    expect(loneBoundWarnings(s as unknown as ChartSpec, rows)).toHaveLength(1);
    expect(warned(s, rows)).toEqual([`${START}max: 5) short of the end of this bar, which is cut there: "B", pane "q" (8)`]);
  });

  it("measures a normalized stack in percent, and an empty one as nothing", () => {
    const at = (yAxisPolicy: Spec): Spec => grouped([], { chartType: "stacked", barStack: { normalize: true }, yAxisPolicy });
    const rows = rowsOf(CSV, ["A", "a", 0], ["A", "b", 0], ["B", "a", 4], ["B", "b", 6]);
    expect(warned(at({ min: 0, max: 50 }), rows)).toEqual([`${START}max: 50) short of the end of this bar, which is cut there: "B" (100)`]);
    expect(warned(at({ min: 0, max: 100 }), rows)).toEqual([]);
    expect(warned(at({ min: -20, max: 100 }), rowsOf(CSV, ["A", "a", 10], ["A", "b", -5]))).toEqual([`${START}min: -20) short of the end of this bar, which is cut there: "A" (-50)`]);
  });

  it("says nothing of an end on the bound, one with room, a bar's own baseline, a line, or a bound past every value", () => {
    for (const s of [bar([], {}), bar([], { yAxisPolicy: { min: 0, max: 6 } }), bar([], { yAxisPolicy: { min: 2, max: 8 } }), bar([], { yAxisPolicy: { max: 3 } })]) expect(warned(s, ONE)).toEqual([]);
    expect(warned(line([], { yAxisPolicy: { min: 0, max: 5 } }), NUM)).toEqual([]);
  });
});
