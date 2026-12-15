// @vitest-environment jsdom
//
// `tooltip_pill_names`: hover pills say what they are (a horizontal bar's names its row, a
// multi-series bar's or stack's its series); a waterfall total gets a pill with its level;
// `no_hover_series` (listed series draw but are never hovered); and `tooltip_hide_empty`: a hover
// card with no rows is not shown (a blank break row under a dashed marker draws a card holding only
// its x header without it).
import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { mountHover, cardShown, cardText, cardHtml, coordShown, coordTexts, hoverPlotAt, BAR_MARK } from "./helpers/hover-harness";
import { TOTAL_SERIES_KEY } from "../src/engine/series-keys";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import { tipPillPlacement } from "../src/engine/crosshair/band";
import { addCoordAxisLabel } from "../src/engine/crosshair/coord-draw";
import { timelineTextWidth } from "../src/engine/timeline-text";
import { validateSpec, validateChartData } from "../src/spec/validate";
import { buildExportSvg } from "../src/embed/export-png";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  document.body.innerHTML = "";
});

// jsdom has no canvas: return null quietly; text measurement takes the same fallback either way.
const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
});

const spec = (s: Record<string, unknown>): ChartSpec => ({ title: "t", data: "inline", ...s }) as unknown as ChartSpec;
const rows = (r: Array<Record<string, string>>): TidyRow[] => r as unknown as TidyRow[];

/** The summed `translate(x, y)` of `el` and its ancestors up to `svg`. */
function translateOf(el: Element | null, svg: SVGSVGElement): [number, number] {
  let x = 0, y = 0;
  for (let cur = el; cur && cur !== svg; cur = cur.parentElement) {
    const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(cur.getAttribute("transform") ?? "");
    if (m) { x += +m[1]!; y += +m[2]!; }
  }
  return [x, y];
}

/** Hover the centre of the nth drawn bar through the chart's hit rect. */
function hoverBar(svg: SVGSVGElement, n: number): void {
  const mark = Array.from(svg.querySelectorAll<SVGGraphicsElement>(BAR_MARK))[n]!;
  const [tx, ty] = translateOf(mark.parentElement, svg);
  const num = (a: string): number => parseFloat(mark.getAttribute(a) ?? "0");
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: tx + num("x") + num("width") / 2, clientY: ty + num("y") + num("height") / 2, bubbles: true }),
  );
}

/** Hover a categorical chart at fraction `frac` of its plot width, through its hit rect. */
function hoverAtFrac(svg: SVGSVGElement, frac: number): void {
  const vb = svg.viewBox.baseVal;
  const ml = +(svg.dataset.marginLeft ?? "") || 0;
  const mr = +(svg.dataset.marginRight ?? "") || 0;
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: ml + frac * (vb.width - ml - mr), clientY: vb.height / 2, bubbles: true }),
  );
}

/** The value-pill texts the hover drew (not the category echo). */
const pillTexts = (svg: SVGSVGElement): string[] =>
  Array.from(svg.querySelectorAll("g.tbl-coord text.tbl-coord-pill-text")).map((t) => t.textContent ?? "");

const oneSeries = rows([
  { time: "Alpha", series: "S", value: "10" },
  { time: "Beta", series: "S", value: "20" },
]);
const twoSeries = rows([
  { time: "Alpha", series: "A", value: "10" },
  { time: "Alpha", series: "B", value: "12" },
  { time: "Beta", series: "A", value: "20" },
  { time: "Beta", series: "B", value: "22" },
]);
const LABELS = { series_labels: { A: "Apples" } };
const NAMES = { tooltip_pill_names: true };

describe("without tooltip_pill_names a value pill is the value alone", () => {
  it("a horizontal bar's pill", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal" }), oneSeries);
    hoverBar(m.svgs[0]!, 1);
    expect(pillTexts(m.svgs[0]!)).toEqual(["20.00"]);
  });

  it("a multi-series bar's and stack's pills, standalone and on a horizontal chart", () => {
    for (const extra of [{ chartType: "bar" }, { chartType: "stacked" }, { chartType: "bar", orientation: "horizontal" }]) {
      document.body.innerHTML = "";
      const m = mountHover(spec({ xAxisType: "categorical", ...LABELS, ...extra }), twoSeries);
      hoverBar(m.svgs[0]!, 0);
      expect(pillTexts(m.svgs[0]!).sort(), JSON.stringify(extra)).toEqual(["10.00", "12.00"]);
    }
  });

  it("tooltip_pill_names: false is the default", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", tooltip_pill_names: false, ...LABELS }), twoSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!).sort()).toEqual(["10.00", "12.00"]);
  });
});

describe("tooltip_pill_names: value pills name what they are", () => {
  it("a single-series vertical bar's pill is the value alone", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...NAMES }), oneSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!)).toEqual(["10.00"]);
  });

  it("a horizontal bar's pill names its category", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", ...NAMES }), oneSeries);
    hoverBar(m.svgs[0]!, 1);
    expect(pillTexts(m.svgs[0]!)).toEqual(["Beta: 20.00"]);
  });

  describe("a named horizontal pill stays inside the frame", () => {
    const LONG = "Income-limited subsidy, deficit financed and phased in";
    /** Every pill rect's [left, right] and the svg width. */
    const pillBoxes = (svg: SVGSVGElement): { boxes: Array<[number, number]>; W: number } => ({
      boxes: Array.from(svg.querySelectorAll("g.tbl-coord rect.tbl-coord-pill")).map((r) => {
        const x = +r.getAttribute("x")!;
        return [x, x + +r.getAttribute("width")!] as [number, number];
      }),
      W: svg.viewBox.baseVal.width,
    });

    it("past a near-full bar's tip it flips inside the bar", () => {
      const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", ...NAMES }),
        rows([{ time: LONG, series: "S", value: "100" }, { time: "Short", series: "S", value: "40" }]));
      hoverBar(m.svgs[0]!, 0);
      expect(pillTexts(m.svgs[0]!)).toEqual([`${LONG}: 100.00`]);
      const { boxes, W } = pillBoxes(m.svgs[0]!);
      const bar = m.svgs[0]!.querySelectorAll(BAR_MARK)[0]!;
      const tip = +bar.getAttribute("x")! + +bar.getAttribute("width")!;
      expect(boxes[0]![0]).toBeGreaterThanOrEqual(0);
      expect(boxes[0]![1]).toBeLessThanOrEqual(W);
      expect(boxes[0]![1]).toBeLessThanOrEqual(tip);
    });

    it("left of a negative bar near the frame's left it flips inside the bar", () => {
      const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", ...NAMES }),
        rows([{ time: LONG, series: "S", value: "-100" }, { time: "Short", series: "S", value: "5" }]));
      hoverBar(m.svgs[0]!, 0);
      const { boxes, W } = pillBoxes(m.svgs[0]!);
      const tip = +m.svgs[0]!.querySelectorAll(BAR_MARK)[0]!.getAttribute("x")!;
      expect(boxes[0]![0]).toBeGreaterThanOrEqual(0);
      expect(boxes[0]![1]).toBeLessThanOrEqual(W);
      expect(boxes[0]![0]).toBeGreaterThanOrEqual(tip);
    });

    it("tipPillPlacement: past the tip where it fits, inside where not, clamped where neither", () => {
      // "start" at x draws [x - 4, x - 4 + w]; "end" at x draws [x + 4 - w, x + 4].
      expect(tipPillPlacement(100, true, 6, 50, 400)).toEqual({ x: 106, anchor: "start" });
      expect(tipPillPlacement(380, true, 6, 50, 400)).toEqual({ x: 374, anchor: "end" });
      expect(tipPillPlacement(100, false, 6, 50, 400)).toEqual({ x: 94, anchor: "end" });
      expect(tipPillPlacement(20, false, 6, 50, 400)).toEqual({ x: 26, anchor: "start" });
      // 300 wide in a 320 frame, tip at the middle: neither side holds it, so it is clamped in.
      expect(tipPillPlacement(160, true, 6, 300, 320)).toEqual({ x: 24, anchor: "start" });
    });
  });

  it("the name leads a value rounded by tooltip_units", () => {
    const big = rows([{ time: "Alpha", series: "S", value: "641732000000" }, { time: "Beta", series: "S", value: "1" }]);
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", value_prefix: "$", tooltip_units: "auto", ...NAMES }), big);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!)).toEqual(["Alpha: $641.7 billion"]);
  });

  it("a multi-series bar's pills name their series, through series_labels", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", ...LABELS, ...NAMES }), twoSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!).sort()).toEqual(["Apples: 10.00", "B: 12.00"]);
  });

  it("a horizontal multi-series bar's pills name the category, then the series", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", ...LABELS, ...NAMES }), twoSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!).sort()).toEqual(["Alpha, Apples: 10.00", "Alpha, B: 12.00"]);
  });

  it("a multi-series stack's segment pills name their series", () => {
    const m = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", ...LABELS, ...NAMES }), twoSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!).sort()).toEqual(["Apples: 10.00", "B: 12.00"]);
  });

  it("a coordinated small-multiples pane names the series too", () => {
    const paned = rows(["P1", "P2"].flatMap((pane) => twoSeries.map((r) => ({ ...(r as unknown as Record<string, string>), pane }))));
    const m = mountHover(spec({
      chartType: "bar", xAxisType: "categorical", data: "d.csv", ...LABELS, ...NAMES,
      columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 },
    }), paned, true);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[1]!).sort()).toEqual(["Apples: 10.00", "B: 12.00"]);
  });

  it("a waterfall's pills stay the value alone", () => {
    const wf = rows([{ time: "Start", value: "100", kind: "total" }, { time: "Up", value: "20", kind: "delta" }]);
    const m = mountHover(spec({ chartType: "waterfall", xAxisType: "categorical", columns: { x: "time", value: "value", kind: "kind" }, ...NAMES }), wf);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!)).toEqual(["100"]);
    hoverBar(m.svgs[0]!, 1);
    expect(pillTexts(m.svgs[0]!)).toEqual(["+20"]);
  });

  it("does nothing on a line chart's pane pills", () => {
    const paned = rows(["P1", "P2"].flatMap((pane) => ["A", "B"].flatMap((s, k) => ["2020-01-01", "2021-01-01"].map((t, i) => ({
      pane, time: t, series: s, value: String(10 * (k + 1) + i),
    })))));
    const S = { chartType: "line", xAxisType: "temporal", data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 } };
    const off = mountHover(spec(S), paned, true);
    hoverPlotAt(off.svgs[0]!, 0);
    const want = pillTexts(off.svgs[1]!);
    expect(want.sort()).toEqual(["10.00", "20.00"]);
    document.body.innerHTML = "";
    const on = mountHover(spec({ ...S, ...NAMES }), paned, true);
    hoverPlotAt(on.svgs[0]!, 0);
    expect(pillTexts(on.svgs[1]!).sort()).toEqual(want);
  });

  it("the legend-gesture pills stay the value alone", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", orientation: "horizontal", ...LABELS, ...NAMES }), twoSeries);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="A"]')!.dispatchEvent(new Event("pointerenter"));
    const hl = Array.from(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text")).map((t) => t.textContent);
    expect(hl.sort()).toEqual(["10.00", "20.00"]);
  });

  describe("waterfall", () => {
    const wf = rows([
      { time: "Start", value: "100", kind: "total" },
      { time: "Up", value: "20", kind: "delta" },
      { time: "Gap", value: "", kind: "skip" },
      { time: "End", value: "", kind: "total" },
    ]);
    const WF = { chartType: "waterfall", xAxisType: "categorical", columns: { x: "time", value: "value", kind: "kind" } };

    it("a total step's pill reads its level; a blank-valued total its running total", () => {
      const m = mountHover(spec(WF), wf);
      hoverBar(m.svgs[0]!, 0);
      expect(pillTexts(m.svgs[0]!)).toEqual(["100"]);
      hoverBar(m.svgs[0]!, 3);
      expect(pillTexts(m.svgs[0]!)).toEqual(["120"]);
    });

    it("a total's pill takes tooltip_units, and groups under thousands_separator", () => {
      const big = rows([
        { time: "Start", value: "1500000000", kind: "total" },
        { time: "Up", value: "20", kind: "delta" },
      ]);
      const words = mountHover(spec({ ...WF, tooltip_units: "auto" }), big);
      hoverBar(words.svgs[0]!, 0);
      expect(pillTexts(words.svgs[0]!)).toEqual(["1.5 billion"]);
      document.body.innerHTML = "";
      const grouped = mountHover(spec({ ...WF, thousands_separator: true }), rows([
        { time: "Start", value: "12345", kind: "total" },
        { time: "Up", value: "20", kind: "delta" },
      ]));
      hoverBar(grouped.svgs[0]!, 0);
      expect(pillTexts(grouped.svgs[0]!)).toEqual(["12,345"]);
    });

    it("a delta keeps its signed pill and a skip step stays without one", () => {
      const m = mountHover(spec(WF), wf);
      hoverBar(m.svgs[0]!, 1);
      expect(pillTexts(m.svgs[0]!)).toEqual(["+20"]);
      // The skip slot's rect is zero-height and unfilled; hover between its neighbours.
      hoverBar(m.svgs[0]!, 2);
      expect(coordTexts(m.svgs[0]!)).toEqual(["Gap"]);
    });
  });
});

describe("no_hover_series", () => {
  const lines = rows(["A", "B"].flatMap((s, k) => ["2020-01-01", "2021-01-01", "2022-01-01"].map((t, i) => ({
    time: t, series: s, value: String(10 * (k + 1) + i),
  }))));
  const LINE = { chartType: "line", xAxisType: "temporal", series_labels: { A: "Apples", B: "Bananas" } };

  it("a listed line draws but gets no card row", () => {
    const off = mountHover(spec(LINE), lines);
    hoverPlotAt(off.svgs[0]!, 0);
    expect(cardText()).toContain("Bananas");
    document.body.innerHTML = "";
    const m = mountHover(spec({ ...LINE, no_hover_series: ["B"] }), lines);
    expect(m.svgs[0]!.querySelectorAll('[data-series="B"]').length).toBeGreaterThan(0);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(cardText()).toContain("Apples");
    expect(cardText()).not.toContain("Bananas");
  });

  it("onHover does not report it", () => {
    let seen: string[] | null = null;
    const m = mountHover(spec({ ...LINE, no_hover_series: ["B"] }), lines, false, {
      onHover: (ctx) => { if (ctx?.kind === "crosshair") seen = ctx.series; },
    });
    hoverPlotAt(m.svgs[0]!, 0);
    expect(seen).toEqual(["A"]);
  });

  it("a coordinated pane draws no dot or pill for it", () => {
    const paned = rows(["P1", "P2"].flatMap((pane) => lines.map((r) => ({ ...(r as unknown as Record<string, string>), pane }))));
    const S = { ...LINE, data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "pane" }, small_multiples: { columns: 2 } };
    const off = mountHover(spec(S), paned, true);
    hoverPlotAt(off.svgs[0]!, 0);
    expect(off.svgs[1]!.querySelectorAll("g.tbl-coord .tbl-coord-dot").length).toBe(2);
    document.body.innerHTML = "";
    const m = mountHover(spec({ ...S, no_hover_series: ["B"] }), paned, true);
    hoverPlotAt(m.svgs[0]!, 0);
    expect(m.svgs[1]!.querySelectorAll("g.tbl-coord .tbl-coord-dot").length).toBe(1);
    expect(pillTexts(m.svgs[1]!)).toEqual(["10.00"]);
  });

  it("a listed bar series gets no pill", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", no_hover_series: ["B"], ...LABELS, ...NAMES }), twoSeries);
    hoverBar(m.svgs[0]!, 0);
    expect(pillTexts(m.svgs[0]!)).toEqual(["Apples: 10.00"]);
  });

  it("a listed scatter series' points take no hover", () => {
    const pts = rows([
      { time: "1", series: "A", value: "1" },
      { time: "2", series: "B", value: "2" },
    ]);
    const m = mountHover(spec({ chartType: "scatter", xAxisType: "numeric", no_hover_series: ["B"] }), pts);
    const dots = Array.from(m.svgs[0]!.querySelectorAll<SVGElement>('g[aria-label="dot"] circle'));
    expect(dots.length).toBe(2);
    dots[1]!.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    expect(cardShown()).toBe(false);
    dots[0]!.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    expect(cardShown()).toBe(true);
  });

  it("a listed series' legend-highlight pills are not drawn", () => {
    const m = mountHover(spec({ chartType: "bar", xAxisType: "categorical", no_hover_series: ["B"] }), twoSeries);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="A"]')!.dispatchEvent(new Event("pointerenter"));
    expect(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text").length).toBe(2);
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="A"]')!.dispatchEvent(new Event("pointerleave"));
    m.container.querySelector<HTMLElement>('.tbl-legend-item[data-series="B"]')!.dispatchEvent(new Event("pointerenter"));
    expect(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text").length).toBe(0);
  });

  it("a stacked area's Total row is the drawn stack's", () => {
    const three = rows(["A", "B", "C"].flatMap((s, k) => ["2020-01-01", "2021-01-01"].map((t) => ({
      time: t, series: s, value: String(k + 1),
    }))));
    const m = mountHover(spec({ chartType: "area", xAxisType: "temporal", no_hover_series: ["B", "C"] }), three);
    hoverPlotAt(m.svgs[0]!, 0);
    // One row (A) and the Total of all three drawn series.
    expect(cardHtml().match(/tbl-tooltip-label/g)!.length).toBe(2);
    expect(cardText()).toContain("Total:\u00a06.00");
  });

  it("a categorical stacked area's Total row is the drawn stack's", () => {
    const three = rows(["A", "B", "C"].flatMap((s, k) => ["Alpha", "Beta"].map((t) => ({ time: t, series: s, value: String(k + 1) }))));
    const m = mountHover(spec({ chartType: "area", xAxisType: "categorical", no_hover_series: ["C"] }), three);
    hoverAtFrac(m.svgs[0]!, 0.02);
    expect(cardText()).toContain("Total:\u00a06.00");
    expect(cardText()).not.toContain("3.00");
  });

  it("a stack's card Total, and the hook's total, are the drawn stack's", () => {
    const three = rows(["A", "B", "C"].map((s, k) => ({ time: "Alpha", series: s, value: String(k + 1) })));
    const totals: Array<number | undefined> = [];
    const m = mountHover(
      spec({ chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" }, no_hover_series: ["B", "C"] }),
      three, false, { hooks: { tooltip: (ctx) => { totals.push(ctx.total); return null; } } },
    );
    hoverBar(m.svgs[0]!, 0);
    expect(cardHtml().match(/tbl-tooltip-label/g)!.length).toBe(2);
    expect(cardText()).toMatch(/Total:\s6\.00/);
    expect(totals.at(-1)).toBe(6);
  });

  it("a net-dot stack's legend Total pill is the drawn stack's net", () => {
    const three = rows([
      { time: "Alpha", series: "A", value: "3" }, { time: "Alpha", series: "B", value: "-1" }, { time: "Alpha", series: "C", value: "2" },
    ]);
    const m = mountHover(spec({ chartType: "stacked", xAxisType: "categorical", no_hover_series: ["C"] }), three);
    m.container.querySelector<HTMLElement>(`.tbl-legend-item[data-series="${TOTAL_SERIES_KEY}"]`)!.dispatchEvent(new Event("pointerenter"));
    expect(Array.from(m.svgs[0]!.querySelectorAll("g.tbl-hl-pills text")).map((t) => t.textContent)).toEqual(["4.00"]);
  });

  it("a temporal line: an x whose values are all in listed series is hovered, with a header-only card (none under tooltip_hide_empty)", () => {
    // A has no row at all in 2021; B (listed) has one there.
    const gap = rows([
      { time: "2020-01-01", series: "A", value: "1" }, { time: "2020-01-01", series: "B", value: "5" },
      { time: "2021-01-01", series: "B", value: "6" },
      { time: "2022-01-01", series: "A", value: "3" }, { time: "2022-01-01", series: "B", value: "7" },
    ]);
    const S = { chartType: "line", xAxisType: "temporal", no_hover_series: ["B"] };
    let seenX: unknown = null;
    const m = mountHover(spec(S), gap, false, { onHover: (ctx) => { if (ctx?.kind === "crosshair") seenX = ctx.x; } });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(seenX).toBe("2021-01-01");
    expect(cardShown()).toBe(true);
    expect(cardText()).toBe("2021");
    document.body.innerHTML = "";
    const hidden = mountHover(spec({ ...S, tooltip_hide_empty: true }), gap);
    hoverPlotAt(hidden.svgs[0]!, 0.5);
    expect(cardShown()).toBe(false);
    expect(hidden.svgs[0]!.querySelector(".tbl-crosshair")!.getAttribute("opacity")).toBe("1");
  });

  it("a category whose values are all in listed series shows a header-only card (none under tooltip_hide_empty), and no shade or pill on a pills hover", () => {
    const onlyC = rows([
      { time: "Alpha", series: "A", value: "1" }, { time: "Alpha", series: "C", value: "2" },
      { time: "Beta", series: "A", value: "" }, { time: "Beta", series: "C", value: "4" },
    ]);
    const STACK = { chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" }, no_hover_series: ["C"] };
    const shown = mountHover(spec(STACK), onlyC);
    hoverAtFrac(shown.svgs[0]!, 0.75);
    expect(cardShown()).toBe(true);
    expect(cardHtml()).not.toContain("tbl-tooltip-row");
    document.body.innerHTML = "";
    const card = mountHover(spec({ ...STACK, tooltip_hide_empty: true }), onlyC);
    hoverAtFrac(card.svgs[0]!, 0.25);
    expect(cardShown()).toBe(true);
    hoverAtFrac(card.svgs[0]!, 0.75);
    expect(cardShown()).toBe(false);
    expect(card.svgs[0]!.querySelector(".tbl-band-crosshair-hl")!.getAttribute("opacity")).toBe("0.12");
    document.body.innerHTML = "";
    const pills = mountHover(spec({ chartType: "bar", xAxisType: "categorical", no_hover_series: ["C"] }), onlyC);
    hoverAtFrac(pills.svgs[0]!, 0.25);
    expect(coordShown(pills.svgs[0]!)).toBe(true);
    hoverAtFrac(pills.svgs[0]!, 0.75);
    expect(coordShown(pills.svgs[0]!)).toBe(false);
  });

  it("a listed waterfall series' total step gets no pill", () => {
    const wf = rows([
      { time: "Start", series: "S", value: "100", kind: "total" },
      { time: "Up", series: "S", value: "20", kind: "delta" },
    ]);
    const WFS = { chartType: "waterfall", xAxisType: "categorical", columns: { x: "time", value: "value", series: "series", kind: "kind" } };
    const off = mountHover(spec(WFS), wf);
    hoverBar(off.svgs[0]!, 0);
    expect(pillTexts(off.svgs[0]!)).toEqual(["100"]);
    document.body.innerHTML = "";
    // A waterfall is single-series, so listing its series leaves the hover no rows: it attaches
    // nothing to hover, and no step (a total included) ever draws a pill.
    const m = mountHover(spec({ ...WFS, no_hover_series: ["S"] }), wf);
    expect(m.svgs[0]!.querySelector(CROSSHAIR_HIT_SELECTOR)).toBeNull();
    (m.teardown as unknown as { setHover: (t: string) => void }).setHover("Start");
    expect(pillTexts(m.svgs[0]!)).toEqual([]);
  });

  it("is a validation error on a treemap and a timeline", () => {
    expect(validateSpec(spec({ chartType: "treemap", xAxisType: "categorical", no_hover_series: ["A"] })).valid).toBe(false);
    expect(validateSpec(spec({ chartType: "timeline", xAxisType: "temporal", no_hover_series: ["A"] })).valid).toBe(false);
  });

  it("each name must be a series in the data", () => {
    const s = spec({ ...LINE, no_hover_series: ["B", "Cherries"] });
    expect(validateSpec(s).valid).toBe(true);
    const res = validateChartData(s, lines);
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toContain(`no_hover_series names series ["Cherries"] not found in the data`);
    expect(validateChartData(spec({ ...LINE, no_hover_series: ["B"] }), lines).valid).toBe(true);
  });

  it("the PNG export is unchanged", () => {
    expect(buildExportSvg(spec({ ...LINE, no_hover_series: ["B"] }), lines).outerHTML).toBe(buildExportSvg(spec(LINE), lines).outerHTML);
  });
});

describe("tooltip_hide_empty: a hover card with no rows", () => {
  // The Data Book's break: a blank row on every series at 2008-07-01, under a dashed marker there.
  const broken = rows(["A", "B"].flatMap((s) => [
    { time: "2007-01-01", series: s, value: "1" },
    { time: "2008-01-01", series: s, value: "2" },
    { time: "2008-07-01", series: s, value: "" },
    { time: "2009-01-01", series: s, value: "3" },
    { time: "2010-01-01", series: s, value: "4" },
  ]));
  const BROKEN = {
    chartType: "line", xAxisType: "temporal",
    annotations: { xAxis: [{ x: "2008-07-01", label: "Break", style: "dashed" }] },
  };
  const HIDE = { tooltip_hide_empty: true };
  const at = (d: number): number => (d - Date.UTC(2007, 0, 1)) / (Date.UTC(2010, 0, 1) - Date.UTC(2007, 0, 1));
  const HEADER_ONLY = /^<div class="tbl-tooltip-head">[^<]*<\/div>$/;

  /** Hover a categorical chart's hit rect at fraction `frac` of the plot width. */
  const hoverCat = (svg: SVGSVGElement, frac: number): void => hoverAtFrac(svg, frac);

  it("line, by default: the dashed marker over a blank break row shows the guide and a card with the x header alone", () => {
    const m = mountHover(spec(BROKEN), broken);
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2008, 6, 1)));
    expect(cardShown()).toBe(true);
    expect(cardHtml()).toMatch(HEADER_ONLY);
    expect(cardText()).toBe("Jul 2008");
    expect(m.svgs[0]!.querySelector(".tbl-crosshair")!.getAttribute("opacity")).toBe("1");
  });

  it("line: with the flag, the guide and no card", () => {
    const m = mountHover(spec({ ...BROKEN, ...HIDE }), broken);
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2008, 6, 1)));
    expect(cardShown()).toBe(false);
    expect(m.svgs[0]!.querySelector(".tbl-crosshair")!.getAttribute("opacity")).toBe("1");
    expect(m.calls()).toBe(0); // no card, so no tooltip hook
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2009, 0, 1)));
    expect(cardText()).toContain("3.00");
  });

  it("line: with the flag, moving from a card onto the break row takes the card down", () => {
    const m = mountHover(spec({ ...BROKEN, ...HIDE }), broken);
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2008, 0, 1)));
    expect(cardShown()).toBe(true);
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2008, 6, 1)));
    expect(cardShown()).toBe(false);
  });

  it("categorical line: a category every series leaves blank shows a header-only card, none with the flag", () => {
    const cat = rows([
      { time: "Alpha", series: "A", value: "1" },
      { time: "Beta", series: "A", value: "" },
      { time: "Gamma", series: "A", value: "3" },
    ]);
    const off = mountHover(spec({ chartType: "line", xAxisType: "categorical" }), cat);
    hoverCat(off.svgs[0]!, 0.5);
    expect(cardShown()).toBe(true);
    expect(cardHtml()).toMatch(HEADER_ONLY);
    document.body.innerHTML = "";
    const m = mountHover(spec({ chartType: "line", xAxisType: "categorical", ...HIDE }), cat);
    const svg = m.svgs[0]!;
    hoverCat(svg, 0.5);
    expect(cardShown()).toBe(false);
    expect(svg.querySelector(".tbl-catline-guide")!.getAttribute("opacity")).toBe("1");
    expect(m.calls()).toBe(0);
    hoverCat(svg, 0.02);
    expect(cardText()).toContain("1.00");
  });

  it("band: a stack's category with every value blank shows a header-only card, none with the flag", () => {
    const stack = rows([
      { time: "Alpha", series: "A", value: "1" },
      { time: "Alpha", series: "B", value: "-2" },
      { time: "Beta", series: "A", value: "" },
      { time: "Beta", series: "B", value: "" },
    ]);
    const STACK = { chartType: "stacked", xAxisType: "categorical", barStack: { hover: "tooltip" } };
    const off = mountHover(spec(STACK), stack);
    hoverCat(off.svgs[0]!, 0.75);
    expect(cardShown()).toBe(true);
    expect(cardHtml()).toMatch(HEADER_ONLY);
    document.body.innerHTML = "";
    const m = mountHover(spec({ ...STACK, ...HIDE }), stack);
    // Alpha resolves on the left half, Beta on the right.
    const svg = m.svgs[0]!;
    hoverCat(svg, 0.25);
    expect(cardText()).toContain("Alpha");
    const before = m.calls();
    hoverCat(svg, 0.75);
    expect(cardShown()).toBe(false);
    expect(svg.querySelector(".tbl-band-crosshair-hl")!.getAttribute("opacity")).toBe("0.12");
    expect(m.calls()).toBe(before);
  });

  it("line: with the flag, an overlays[].tooltip row with a value at the break keeps the card", () => {
    const fitted = rows((broken as unknown as Array<Record<string, string>>).map((r) => ({ ...r, fit: "2" })));
    const m = mountHover(spec({ ...BROKEN, ...HIDE, overlays: [{ column: "fit", label: "Trend", tooltip: true }] }), fitted);
    hoverPlotAt(m.svgs[0]!, at(Date.UTC(2008, 6, 1)));
    expect(cardText()).toContain("Trend");
  });

  it("is a static no-op: the PNG export is unchanged", () => {
    expect(buildExportSvg(spec({ ...BROKEN, ...HIDE }), broken).outerHTML).toBe(buildExportSvg(spec(BROKEN), broken).outerHTML);
  });
});

describe("the coordinated cursor's axis echo pill", () => {
  it("is as wide as its widest line in Figtree (700) plus 4px each side, centred on its x", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g") as SVGGElement;
    svg.appendChild(g);
    const box = addCoordAxisLabel(g, document, 100, [{ text: "Jan", cy: 10 }, { text: "2008", cy: 22 }])!;
    const want = Math.max(timelineTextWidth("Jan", 10.5, 700), timelineTextWidth("2008", 10.5, 700)) + 8;
    const rect = g.querySelector("rect.tbl-coord-axis-label")!;
    expect(Number(rect.getAttribute("width"))).toBeCloseTo(want, 6);
    expect(box.right - box.left).toBeCloseTo(want, 6);
    expect((box.left + box.right) / 2).toBeCloseTo(100, 6);
  });
});
