// @vitest-environment jsdom
//
// Hover openness (1.22.0): `onHover` fires on every chart type that hovers, with a `kind` naming the
// hover that produced it; `hooks.tooltip` reaches every floating card; and `hooks.tooltipHeader`
// rewrites a card's header as plain text. Every case asserts the payload or the card a reader would
// see, so a feature that did nothing fails here.
//
// Fixtures are the hover-surface-matrix shapes, at defaults apart from what a case names.
import { describe, it, expect, beforeEach } from "vitest";
import {
  mountHover, cardShown, hoverFirstMark, hoverPlotAt,
  BAR_MARK, HIST_MARK, DOT_MARK, PLOT_MIDDLE,
} from "./helpers/hover-harness";
import { CROSSHAIR_HIT_SELECTOR } from "../src/engine/crosshair";
import type { HoverCtx, TooltipHookCtx, TooltipHeaderHookCtx, RenderHooks } from "../src/spec/hooks";
import type { ChartSpec } from "../src/spec/types";
import type { TidyRow } from "../src/data/index";

beforeEach(() => {
  document.body.innerHTML = "";
});

const spec = (s: Record<string, unknown>): ChartSpec =>
  ({ title: "t", data: "inline", ...s }) as unknown as ChartSpec;
const sm = { small_multiples: { columns: 2, mode: "shared" } };

const catRows = (series: Array<[string, number, number]>, pane?: string): TidyRow[] =>
  series.flatMap(([s, a, b]) => [
    { ...(pane ? { pane } : {}), time: "A", series: s, value: String(a) },
    { ...(pane ? { pane } : {}), time: "B", series: s, value: String(b) },
  ]) as unknown as TidyRow[];

/** Month-spaced, two series that never share a value, so a payload names which one it read. */
const temporalRows = (pane?: string): TidyRow[] =>
  ["2020-01-01", "2020-02-01", "2020-03-01"].flatMap((t, i) => [
    { ...(pane ? { pane } : {}), time: t, series: "A", value: String(3 + i) },
    { ...(pane ? { pane } : {}), time: t, series: "B", value: String(10 + i) },
  ]) as unknown as TidyRow[];

const histRows = (): TidyRow[] =>
  Array.from({ length: 16 }, (_, v) => ({ amount: String(v) })) as unknown as TidyRow[];

const SCATTER_ROWS: TidyRow[] = [
  { time: "1", series: "A", value: "2", who: "Alpha" },
  { time: "2", series: "A", value: "4", who: "Beta" },
  { time: "3", series: "B", value: "9", who: "Gamma" },
] as unknown as TidyRow[];
const SCATTER = (extra: Record<string, unknown> = {}) =>
  spec({
    chartType: "scatter", xAxisType: "numeric", series_order: ["A", "B"],
    columns: { x: "time", value: "value", series: "series" }, ...extra,
  });

const TREEMAP = spec({
  chartType: "treemap", xAxisType: "categorical", data: "d.csv",
  columns: { x: "category", value: "amount", series: "group" },
});
const TREEMAP_ROWS = [
  { group: "Mandatory", category: "Social Security", amount: "1461" },
  { group: "Mandatory", category: "Medicare", amount: "874" },
  { group: "Discretionary", category: "Defense", amount: "850" },
  { group: "Discretionary", category: "Education", amount: "300" },
] as unknown as TidyRow[];

const BAR = spec({ chartType: "bar", xAxisType: "categorical" });
const BAR_ROWS = catRows([["S", 6, 4]]);
/** A stack with a negative hovers with the band CARD at defaults (its net resolves to a dot). */
const STACK_CARD = spec({ chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"] });
const STACK_CARD_ROWS = catRows([["Up", 6, 5], ["Down", -4, -2]]);
const CATLINE = spec({ chartType: "line", xAxisType: "categorical", series_order: ["A", "B"] });
const CATLINE_ROWS = catRows([["A", 10, 20], ["B", 12, 22]]);
const TEMPORAL = spec({ chartType: "line", xAxisType: "temporal", series_order: ["A", "B"] });
const HIST = spec({
  chartType: "histogram", xAxisType: "numeric", histogram: { bins: 4, domain: [0, 20] }, columns: { x: "amount" },
});

/** Every pointer hover the engine wires: a hit rect for the tracking kinds, the marker or tile for
 *  point and treemap. */
function enterPoint(svg: SVGSVGElement, n = 0): SVGElement {
  const dot = Array.from(svg.querySelectorAll<SVGElement>(DOT_MARK))[n]!;
  dot.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
  return dot;
}
function tile(svg: SVGSVGElement, name: string): SVGElement {
  return Array.from(svg.querySelectorAll<SVGRectElement>("rect.tbl-treemap-tile"))
    .find((r) => (r.parentElement!.getAttribute("aria-label") ?? "").includes(name))!.parentElement as unknown as SVGElement;
}
const enterTile = (svg: SVGSVGElement, name: string): SVGElement => {
  const g = tile(svg, name);
  g.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
  return g;
};
const leaveHit = (svg: SVGSVGElement): void => {
  svg.querySelector(CROSSHAIR_HIT_SELECTOR)!.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
};

function withHover(s: ChartSpec, rows: TidyRow[], faceted = false, hooks?: RenderHooks) {
  const seen: Array<HoverCtx | null> = [];
  const events: Array<HoverCtx | null> = [];
  const m = mountHover(s, rows, faceted, { onHover: (c) => { seen.push(c); }, ...(hooks ? { hooks } : {}) });
  m.container.addEventListener("tbl-hover", (e) => events.push((e as CustomEvent<HoverCtx | null>).detail));
  return { ...m, seen, events, last: () => seen[seen.length - 1] };
}

const TEARDOWN_CASES: Array<[string, ChartSpec, TidyRow[], (svg: SVGSVGElement) => void]> = [
  ["line", TEMPORAL, temporalRows(), (svg) => hoverPlotAt(svg, 0.5)],
  ["catline", CATLINE, CATLINE_ROWS, (svg) => hoverPlotAt(svg, 0.02)],
  ["histogram", HIST, histRows(), (svg) => hoverFirstMark(svg, HIST_MARK)],
  ["scatter", SCATTER(), SCATTER_ROWS, (svg) => { enterPoint(svg, 0); }],
  ["treemap", TREEMAP, TREEMAP_ROWS, (svg) => { enterTile(svg, "Defense"); }],
];

const tip = (): HTMLElement => document.body.querySelector<HTMLElement>(".tbl-tooltip")!;
const headText = (): string => tip().querySelector(".tbl-tooltip-head")?.textContent ?? "";

// ---------------------------------------------------------------------------
// onHover, per kind
// ---------------------------------------------------------------------------

describe("CONFIG-SPEC Events: onHover fires on every chart type that hovers, with its kind", () => {
  it("band: today's payload plus kind \"band\"; leave sends null", () => {
    const m = withHover(BAR, BAR_ROWS);
    hoverFirstMark(m.svgs[0]!, BAR_MARK);
    expect(m.last()).toEqual({ kind: "band", category: "A", series: ["S"], values: { S: 6 } });
    leaveHit(m.svgs[0]!);
    expect(m.last()).toBeNull();
  });

  it("catline (categorical-x line): category, series and values; leave sends null", () => {
    const m = withHover(CATLINE, CATLINE_ROWS);
    hoverPlotAt(m.svgs[0]!, 0.02);
    expect(m.last()).toEqual({ kind: "catline", category: "A", series: ["A", "B"], values: { A: 10, B: 12 } });
    leaveHit(m.svgs[0]!);
    expect(m.last()).toBeNull();
  });

  it("catline also covers the dot plot, the dumbbell and a categorical-x area", () => {
    for (const chartType of ["dotplot", "dumbbell", "area"]) {
      document.body.innerHTML = "";
      const m = withHover(spec({ chartType, xAxisType: "categorical", series_order: ["A", "B"] }), catRows([["A", 3, 4], ["B", 7, 9]]));
      hoverFirstMark(m.svgs[0]!, DOT_MARK);
      const ctx = m.last();
      expect(ctx, chartType).toMatchObject({ kind: "catline", series: ["A", "B"] });
      const c = ctx as Extract<HoverCtx, { kind: "catline" }>;
      expect(c.values, chartType).toEqual(c.category === "A" ? { A: 3, B: 7 } : { A: 4, B: 9 });
    }
  });

  it("crosshair on a temporal axis: x is the data's own x string", () => {
    const m = withHover(TEMPORAL, temporalRows());
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(m.last()).toEqual({ kind: "crosshair", x: "2020-02-01", series: ["A", "B"], values: { A: 4, B: 11 } });
    leaveHit(m.svgs[0]!);
    expect(m.last()).toBeNull();
  });

  it("crosshair on a numeric axis: x is the number", () => {
    const rows = [1, 2, 3].flatMap((x) => [
      { time: String(x), series: "A", value: String(x * 2) },
    ]) as unknown as TidyRow[];
    const m = withHover(spec({ chartType: "line", xAxisType: "numeric", columns: { x: "time", value: "value", series: "series" } }), rows);
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(m.last()).toEqual({ kind: "crosshair", x: 2, series: ["A"], values: { A: 4 } });
  });

  it("crosshair on a quarterly axis: x is the data's own x string", () => {
    const rows = ["2020Q1", "2020Q2", "2020Q3"].map((t, i) => ({ time: t, series: "A", value: String(i + 1) })) as unknown as TidyRow[];
    const m = withHover(spec({ chartType: "line", xAxisType: "quarterly" }), rows);
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(m.last()).toEqual({ kind: "crosshair", x: "2020Q2", series: ["A"], values: { A: 2 } });
  });

  it("crosshair on an area chart: the same payload shape (no total)", () => {
    const m = withHover(spec({ chartType: "area", xAxisType: "temporal", series_order: ["A", "B"] }), temporalRows());
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(m.last()).toEqual({ kind: "crosshair", x: "2020-02-01", series: ["A", "B"], values: { A: 4, B: 11 } });
  });

  it("crosshair in a coordinated small-multiples pane (no card): fires, with facet", () => {
    const m = withHover(
      spec({ chartType: "line", xAxisType: "temporal", series_order: ["A", "B"], data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "pane" }, ...sm }),
      [...temporalRows("P1"), ...temporalRows("P2")],
      true,
    );
    expect(m.svgs.length).toBe(2);
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(cardShown()).toBe(false);
    expect(m.last()).toEqual({ kind: "crosshair", x: "2020-02-01", series: ["A", "B"], values: { A: 4, B: 11 }, facet: "P1" });
  });

  it("histogram: the hovered bin's edges and per-series heights; leave sends null", () => {
    const m = withHover(HIST, histRows());
    hoverFirstMark(m.svgs[0]!, HIST_MARK);
    expect(m.last()).toEqual({ kind: "histogram", bin: [0, 5], values: { "": 5 } });
    leaveHit(m.svgs[0]!);
    expect(m.last()).toBeNull();
  });

  it("point (scatter): x, y and series; once per marker entered; leave sends null", () => {
    const m = withHover(SCATTER(), SCATTER_ROWS);
    const dot = enterPoint(m.svgs[0]!, 1);
    expect(m.last()).toEqual({ kind: "point", x: 2, y: 4, series: "A" });
    dot.dispatchEvent(new PointerEvent("pointermove", { clientX: 12, clientY: 12, bubbles: true }));
    expect(m.seen.length).toBe(1);
    dot.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    expect(m.last()).toBeNull();
  });

  it("point: point_label is the hovered point's columns.point_label cell", () => {
    const m = withHover(SCATTER({ columns: { x: "time", value: "value", series: "series", point_label: "who" } }), SCATTER_ROWS);
    enterPoint(m.svgs[0]!, 2);
    expect(m.last()).toEqual({ kind: "point", x: 3, y: 9, series: "B", point_label: "Gamma" });
  });

  it("point: fires under chrome.tooltip: false, where no card is drawn", () => {
    const m = withHover(SCATTER({ chrome: { tooltip: false } }), SCATTER_ROWS);
    enterPoint(m.svgs[0]!, 0);
    expect(cardShown()).toBe(false);
    expect(m.last()).toEqual({ kind: "point", x: 1, y: 2, series: "A" });
  });

  it("treemap: the tile's path (group, then name) and value; leave sends null", () => {
    const m = withHover(TREEMAP, TREEMAP_ROWS);
    const g = enterTile(m.svgs[0]!, "Medicare");
    expect(m.last()).toEqual({ kind: "treemap", path: ["Mandatory", "Medicare"], value: 874 });
    g.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    expect(m.last()).toBeNull();
  });

  it("treemap on flat data: the path is the tile's name alone", () => {
    const m = withHover(
      spec({ chartType: "treemap", xAxisType: "categorical", data: "d.csv", columns: { x: "category", value: "amount" } }),
      [{ category: "Food", amount: "3" }, { category: "Rent", amount: "5" }] as unknown as TidyRow[],
    );
    enterTile(m.svgs[0]!, "Rent");
    expect(m.last()).toEqual({ kind: "treemap", path: ["Rent"], value: 5 });
  });

  it("statemap: the state's abbreviation and value (null with no data); focus reports too; leave sends null", () => {
    const m = withHover(
      spec({ chartType: "statemap", data: "d.csv" }),
      [{ state: "California", value: "12" }, { state: "Texas", value: "" }] as unknown as TidyRow[],
    );
    const ca = m.svgs[0]!.querySelector<SVGGElement>('g[data-state="CA"]')!;
    ca.dispatchEvent(new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }));
    expect(m.last()).toEqual({ kind: "statemap", state: "CA", value: 12 });
    ca.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    expect(m.last()).toBeNull();
    m.svgs[0]!.querySelector<SVGGElement>('g[data-state="TX"]')!.focus();
    expect(m.last()).toEqual({ kind: "statemap", state: "TX", value: null });
    expect(m.events).toEqual(m.seen);
  });

  it("tbl-hover dispatches with no onHover callback passed", () => {
    const events: Array<HoverCtx | null> = [];
    const m = mountHover(TEMPORAL, temporalRows(), false);
    m.container.addEventListener("tbl-hover", (e) => events.push((e as CustomEvent<HoverCtx | null>).detail));
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(events.at(-1)).toMatchObject({ kind: "crosshair", x: "2020-02-01" });
  });

  it("the bubbling tbl-hover event carries the same detail, every kind", () => {
    const m = withHover(TEMPORAL, temporalRows());
    hoverPlotAt(m.svgs[0]!, 0.5);
    leaveHit(m.svgs[0]!);
    expect(m.events).toEqual(m.seen);
    expect(m.events.length).toBe(2);
  });

  it("point and treemap: a teardown under the pointer sends null", () => {
    const p = withHover(SCATTER(), SCATTER_ROWS);
    enterPoint(p.svgs[0]!, 0);
    p.teardown();
    expect(p.last()).toBeNull();
    expect(cardShown()).toBe(false);

    document.body.innerHTML = "";
    const t = withHover(TREEMAP, TREEMAP_ROWS);
    enterTile(t.svgs[0]!, "Defense");
    t.teardown();
    expect(t.last()).toBeNull();
  });

  it("a teardown from inside onHover stops the hover: no card is shown (line, histogram, scatter, treemap)", () => {
    for (const [name, s, rows, hover] of TEARDOWN_CASES) {
      document.body.innerHTML = "";
      let teardown: () => void = () => {};
      const m = mountHover(s, rows, false, { onHover: (c) => { if (c) teardown(); } });
      teardown = m.teardown;
      hover(m.svgs[0]!);
      expect(cardShown(), name).toBe(false);
    }
  });

  it("a teardown from inside hooks.tooltip stops the hover: no card is shown", () => {
    for (const [name, s, rows, hover] of TEARDOWN_CASES) {
      document.body.innerHTML = "";
      let teardown: () => void = () => {};
      const m = mountHover(s, rows, false, { hooks: { tooltip: () => { teardown(); return null; } } });
      teardown = m.teardown;
      hover(m.svgs[0]!);
      expect(cardShown(), name).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// hooks.tooltip reaches every card
// ---------------------------------------------------------------------------

describe("CONFIG-SPEC Hooks: hooks.tooltip reaches every floating card", () => {
  const capture = () => {
    const ctxs: TooltipHookCtx[] = [];
    return { ctxs, hooks: { tooltip: (c: TooltipHookCtx) => { ctxs.push(c); return `<i class="mine">${c.kind}</i>`; } } };
  };

  it("temporal line: kind crosshair, x, the header as category, the shown values; its return replaces the card", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(TEMPORAL, temporalRows(), false, hooks);
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(tip().innerHTML).toBe('<i class="mine">crosshair</i>');
    const c = ctxs.at(-1)!;
    expect(c).toMatchObject({ kind: "crosshair", x: "2020-02-01", category: "Feb 2020", series: ["A", "B"], values: { A: 4, B: 11 } });
    expect(c.total).toBeUndefined();
    expect(c.rendered).toContain('<div class="tbl-tooltip-head">Feb 2020</div>');
  });

  it("area: total where the card draws its Total row", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(spec({ chartType: "area", xAxisType: "temporal", series_order: ["A", "B"] }), temporalRows(), false, hooks);
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(ctxs.at(-1)!.total).toBe(15);
  });

  it("scatter: kind point, x, the series and its y", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(SCATTER(), SCATTER_ROWS, false, hooks);
    enterPoint(m.svgs[0]!, 1);
    expect(tip().innerHTML).toBe('<i class="mine">point</i>');
    expect(ctxs.at(-1)).toMatchObject({ kind: "point", x: 2, category: "A", series: ["A"], values: { A: 4 } });
  });

  it("histogram: kind histogram, the bin label as category, the bin's heights", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(HIST, histRows(), false, hooks);
    hoverFirstMark(m.svgs[0]!, HIST_MARK);
    expect(tip().innerHTML).toBe('<i class="mine">histogram</i>');
    const c = ctxs.at(-1)!;
    expect(c).toMatchObject({ kind: "histogram", series: [""], values: { "": 5 } });
    expect(c.category).toBe(c.rendered.match(/<div class="tbl-tooltip-head">([^<]*)<\/div>/)![1]);
  });

  it("treemap: kind treemap, the tile's name as category, its group and value", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(TREEMAP, TREEMAP_ROWS, false, hooks);
    enterTile(m.svgs[0]!, "Medicare");
    expect(tip().innerHTML).toBe('<i class="mine">treemap</i>');
    expect(ctxs.at(-1)).toMatchObject({ kind: "treemap", category: "Medicare", series: ["Mandatory"], values: { Mandatory: 874 } });
  });

  it("band and catline cards report their kind too", () => {
    const { ctxs, hooks } = capture();
    const m = withHover(STACK_CARD, STACK_CARD_ROWS, false, hooks);
    hoverFirstMark(m.svgs[0]!, BAR_MARK);
    expect(ctxs.at(-1)).toMatchObject({ kind: "band", category: "A", series: ["Up", "Down"], values: { Up: 6, Down: -4 }, total: 2 });

    document.body.innerHTML = "";
    const c2 = capture();
    const m2 = withHover(CATLINE, CATLINE_ROWS, false, c2.hooks);
    hoverPlotAt(m2.svgs[0]!, 0.02);
    expect(c2.ctxs.at(-1)).toMatchObject({ kind: "catline", category: "A" });
  });

  it("null keeps the engine's card", () => {
    const m = withHover(TEMPORAL, temporalRows(), false, { tooltip: () => null });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(headText()).toBe("Feb 2020");
  });
});

// ---------------------------------------------------------------------------
// hooks.tooltipHeader
// ---------------------------------------------------------------------------

describe("CONFIG-SPEC Hooks: tooltipHeader rewrites the card header as plain text", () => {
  const month12 = { tooltipHeader: () => "Month 12" };

  it("line, scatter, band, catline, histogram and treemap: the header reads the returned text", () => {
    const cases: Array<[string, ChartSpec, TidyRow[], (svg: SVGSVGElement) => void]> = [
      ["line", TEMPORAL, temporalRows(), (svg) => hoverPlotAt(svg, 0.5)],
      ["scatter", SCATTER(), SCATTER_ROWS, (svg) => { enterPoint(svg, 0); }],
      ["band", STACK_CARD, STACK_CARD_ROWS, (svg) => hoverFirstMark(svg, BAR_MARK)],
      ["catline", CATLINE, CATLINE_ROWS, (svg) => hoverPlotAt(svg, 0.02)],
      ["histogram", HIST, histRows(), (svg) => hoverFirstMark(svg, HIST_MARK)],
      ["treemap", TREEMAP, TREEMAP_ROWS, (svg) => { enterTile(svg, "Medicare"); }],
    ];
    for (const [name, s, rows, hover] of cases) {
      document.body.innerHTML = "";
      const m = mountHover(s, rows, false, { hooks: month12 });
      hover(m.svgs[0]!);
      expect(cardShown(), name).toBe(true);
      expect(headText(), name).toBe("Month 12");
      // Only the header moved: the rows below it are still the engine's.
      expect(tip().querySelectorAll(".tbl-tooltip-row, .tbl-tooltip-note").length, name).toBeGreaterThan(0);
    }
  });

  it("the returned text is escaped: \"<b>\" renders as text, not an element", () => {
    const m = mountHover(TEMPORAL, temporalRows(), false, { hooks: { tooltipHeader: () => "<b>" } });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(headText()).toBe("<b>");
    expect(tip().querySelector(".tbl-tooltip-head b")).toBeNull();
  });

  it("a scatter header keeps its marker swatch", () => {
    const m = mountHover(SCATTER(), SCATTER_ROWS, false, { hooks: month12 });
    enterPoint(m.svgs[0]!, 0);
    expect(tip().querySelector(".tbl-tooltip-head .tbl-tooltip-swatch")).not.toBeNull();
  });

  it("ctx: kind, the default header text as rendered, and the hovered x / category / series", () => {
    const seen: TooltipHeaderHookCtx[] = [];
    const hooks = { tooltipHeader: (c: TooltipHeaderHookCtx) => { seen.push(c); return null; } };
    const run = (s: ChartSpec, rows: TidyRow[], hover: (svg: SVGSVGElement) => void): TooltipHeaderHookCtx => {
      document.body.innerHTML = "";
      const m = mountHover(s, rows, false, { hooks });
      hover(m.svgs[0]!);
      return seen.at(-1)!;
    };
    expect(run(TEMPORAL, temporalRows(), (svg) => hoverPlotAt(svg, 0.5))).toEqual({ kind: "crosshair", rendered: "Feb 2020", x: "2020-02-01" });
    expect(run(SCATTER(), SCATTER_ROWS, (svg) => { enterPoint(svg, 1); })).toEqual({ kind: "point", rendered: "A", x: 2, series: "A" });
    expect(run(STACK_CARD, STACK_CARD_ROWS, (svg) => hoverFirstMark(svg, BAR_MARK))).toEqual({ kind: "band", rendered: "A", category: "A" });
    expect(run(CATLINE, CATLINE_ROWS, (svg) => hoverPlotAt(svg, 0.02))).toEqual({ kind: "catline", rendered: "A", category: "A" });
    expect(run(TREEMAP, TREEMAP_ROWS, (svg) => { enterTile(svg, "Medicare"); })).toEqual({
      kind: "treemap", rendered: "Medicare · Mandatory", category: "Medicare", series: "Mandatory",
    });
    expect(run(
      spec({ chartType: "treemap", xAxisType: "categorical", data: "d.csv", columns: { x: "category", value: "amount" } }),
      [{ category: "Food", amount: "3" }, { category: "Rent", amount: "5" }] as unknown as TidyRow[],
      (svg) => { enterTile(svg, "Rent"); },
    )).toEqual({ kind: "treemap", rendered: "Rent", category: "Rent" });
    // The histogram's default header is its bin label, which the card (hook returned null) shows.
    const h = run(HIST, histRows(), (svg) => hoverFirstMark(svg, HIST_MARK));
    expect(h).toEqual({ kind: "histogram", rendered: headText() });
    expect(h.rendered).toMatch(/\d/);
  });

  it("ctx.facet: the pane's facet in a small-multiples pane", () => {
    const seen: TooltipHeaderHookCtx[] = [];
    const rows = [...SCATTER_ROWS.map((r) => ({ ...r, pane: "P1" })), ...SCATTER_ROWS.map((r) => ({ ...r, pane: "P2" }))] as unknown as TidyRow[];
    const m = mountHover(
      SCATTER({ data: "d.csv", columns: { x: "time", value: "value", series: "series", facet: "pane" }, ...sm }),
      rows,
      true,
      { hooks: { tooltipHeader: (c) => { seen.push(c); return null; } } },
    );
    expect(m.svgs.length).toBe(2);
    enterPoint(m.svgs[1]!, 0);
    expect(seen.at(-1)).toMatchObject({ kind: "point", facet: "P2" });
  });

  it("null keeps the default header, and hooks.tooltip's rendered carries a rewritten one", () => {
    const m = mountHover(TEMPORAL, temporalRows(), false, { hooks: { tooltipHeader: () => null } });
    hoverPlotAt(m.svgs[0]!, 0.5);
    expect(headText()).toBe("Feb 2020");

    document.body.innerHTML = "";
    let rendered = "";
    const m2 = mountHover(TEMPORAL, temporalRows(), false, {
      hooks: { tooltipHeader: () => "Month 12", tooltip: (c) => { rendered = c.rendered; return null; } },
    });
    hoverPlotAt(m2.svgs[0]!, 0.5);
    expect(rendered).toContain('<div class="tbl-tooltip-head">Month 12</div>');
  });
});

// ---------------------------------------------------------------------------
// Opt-in: hooks that return null, and an onHover, draw the same card as neither.
// ---------------------------------------------------------------------------

describe("opt-in: null-returning hooks and an onHover leave every card byte-identical to neither", () => {
  const cases: Array<[string, ChartSpec, TidyRow[], (svg: SVGSVGElement) => void]> = [
    ["line", TEMPORAL, temporalRows(), (svg) => hoverPlotAt(svg, 0.5)],
    ["scatter", SCATTER(), SCATTER_ROWS, (svg) => { enterPoint(svg, 0); }],
    ["band", STACK_CARD, STACK_CARD_ROWS, (svg) => hoverFirstMark(svg, BAR_MARK)],
    ["catline", CATLINE, CATLINE_ROWS, (svg) => hoverFirstMark(svg, PLOT_MIDDLE)],
    ["histogram", HIST, histRows(), (svg) => hoverFirstMark(svg, HIST_MARK)],
    ["treemap", TREEMAP, TREEMAP_ROWS, (svg) => { enterTile(svg, "Medicare"); }],
  ];
  for (const [name, s, rows, hover] of cases) {
    it(name, () => {
      const html = (hooks: RenderHooks | undefined): string => {
        document.body.innerHTML = "";
        const m = hooks
          ? mountHover(s, rows, false, { hooks, onHover: () => {} })
          : mountHover(s, rows, false, { noHooks: true });
        hover(m.svgs[0]!);
        expect(cardShown()).toBe(true);
        return tip().innerHTML;
      };
      expect(html({ tooltip: () => null, tooltipHeader: () => null })).toBe(html(undefined));
    });
  }
});
