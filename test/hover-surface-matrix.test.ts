// @vitest-environment jsdom
//
// THE HOVER SURFACE, MEASURED. Every chart type × {standalone, 2-pane}, at genuine defaults.
//
// Two tables, both at defaults: `EXPECTED` — what the pane UNDER THE CURSOR shows; `SIBLING_ECHO`
// — what a 2-pane figure's OTHER pane echoes, which is what the coordinated cursor exists for and
// what a claim about it is actually about.
//
// WHAT THIS FILE IS FOR
// --------------------
// This is the gate for every documented hover promise. `CONFIG-SPEC.md` is vendored verbatim by
// `budget-lab-charts` and gated in its CI, so a statement in it that the code does not honour is a
// defect shipped to figure authors. **Before writing a CONFIG-SPEC claim about hover behaviour,
// check it against the matrix below.** If the matrix does not say what you are about to write, the
// claim is not yet true — narrow it, or measure the case first.
//
// A cell that changes here means one of exactly two things, and the diff must say which:
//   1. a real behaviour change (fine, if intended — and then every claim keyed to that cell needs
//      re-reading), or
//   2. a claim that needs re-narrowing (the cell was always this and a doc said otherwise).
//
// WHY IT IS A MATRIX AND NOT A LIST OF CLAIMS
// -------------------------------------------
// Nine false hover claims had been found in CONFIG-SPEC.md by the time this file was written, one
// probe at a time — and more have been found since, which is the point: the count is not the sort of
// number to keep current here. Two earlier defences were not enough:
//   - "every claim must be test-backed" was already in force. The `overlays[].tooltip`
//     small-multiples claim WAS test-backed — by a test that set `coordinated_cursor: false`, a
//     non-default path. It shipped false anyway. Hence: **defaults only** in the matrix below.
//   - per-claim tests (`hover-card-reach.test.ts`, `hover-claims-defaults.test.ts`) cover the
//     claims that were FOUND. A new field with the same over-claim would still ship, because a
//     per-claim test cannot catch an unasked question. Hence: this file asserts what the surface
//     IS, cell by cell, so a future claim can be checked against it without anyone having thought
//     to ask about that field.
// The `card` column therefore overlaps `hover-card-reach.test.ts` on purpose: the matrix has to be
// readable as one artifact, and a matrix missing its most-cited column would not be. Per-claim
// assertions (including the reach of the released `x_labels` / `tooltip_x_format` fields, whose
// faceted gaps were closed in 1.12.0, and the one `GAP`-marked limit that remains — a coordinated
// pane's category echo shows the raw category) stay in those files; nothing here weakens them.
//
// WHY THE EXPECTED VALUES ARE INLINE AND NOT A SNAPSHOT
// ----------------------------------------------------
// A snapshot file re-recordable with a flag would reproduce exactly the failure mode this is meant
// to end. The expected matrix is a literal table below: a behaviour change shows up as an edited
// table row in the diff, which someone has to consciously approve.
//
// THE TWO MECHANISMS THAT DECIDE THE `card` COLUMN (see crosshair.ts, spec/bar-stack.ts):
//   1. `emitOnly` — a small-multiples pane wired `emitOnly` builds no card (`const tip = emitOnly ?
//      null : getSharedTooltip(...)`, then `if (emitOnly) return;`). Coordination alone does not
//      decide it: a `dumbbell` pane and a net-dot `stacked` pane coordinate WITHOUT `emitOnly`, so
//      they keep their cards (see those rows). Where the flag is set, the secondary cursor draws an
//      in-place guide/dot/pill/band echo instead. `coordinated_cursor` defaults to ON, so this is
//      the default for a multi-pane figure. Everything wired BELOW that `return` is invisible on a
//      default multi-pane figure; `onHover`, ten lines above it, fires either way — which is how
//      nine claims came to describe the wrong side of one early return.
//   2. `resolveHoverMode` returns "pills" whenever `netMode == null` — every plain/grouped bar and
//      every waterfall, in any configuration. Those never reach a card, standalone or not, and
//      `barStack.hover` cannot talk them into one.
// A stacked bar's card is therefore DATA-dependent, not dial-dependent: it appears only where the
// net resolves to a dot, i.e. where the stack has a genuine negative (a single-series stack draws no
// dot but still cards). Both stacked variants are below.
//
// WHAT JSDOM CAN AND CANNOT MEASURE HERE (read before trusting a cell)
// -------------------------------------------------------------------
// Faithful without layout: `card`, `cardRows`, `pills`, `guide`, `dot`, `region`. The card is real
// DOM; the coordinated cursor's guide/dot/pill/region come from `readLinearScale` (plot-scale.ts),
// which reads Plot's own scale accessor and returns plain numbers — no layout involved.
//
// `axisLabel` is the one column with a caveat, and it is a PRECONDITION caveat, not a fabricated
// result. `makeAxisRows` locates the x-axis tick-label rows via `getBoundingClientRect`, which is
// 0×0 for every SVG element in bare jsdom; the shared harness mocks text/circle rects from the
// elements' own coords so that precondition holds, exactly as it holds in a browser where tick
// labels have real width. So `axisLabel: true` means "the code drew an echo for the axis rows it
// found", which is the browser outcome too. NOT measured here, and not to be claimed from this
// file: the echo's GEOMETRY and layout mode (`detectBandLabelMode`'s single / wrap / rotate), which
// need real text metrics; and the documented carve-out that a line/area pane spanning less than a
// month draws no ticks and therefore no echo — every temporal row below is month-spaced, so it
// exercises the tick-bearing case only.
import { describe, it, expect, beforeEach } from "vitest";
import {
  mountHover, cardShown, hoverFirstMark,
  BAR_MARK, HIST_MARK, DOT_MARK, PLOT_MIDDLE,
} from "./helpers/hover-harness";
import type { ChartSpec } from "../src/spec/types";
import type { HoverCtx, HoverKind } from "../src/spec/hooks";
import type { TidyRow } from "../src/data/index";

// The card is module-level singleton state (crosshair.ts's `activeTooltip`), reused across mounts
// while it stays attached to document.body — so card assertions are order-dependent unless the
// body is cleared between cells.
beforeEach(() => {
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// What a cell records: what a READER SEES, derived from real DOM classes, never from an internal
// flag. `region` is the shaded band/column echo (`tbl-coord-region`) — the substitute a bar-like
// pane draws where a line pane draws a guide, so it belongs beside `guide` rather than being
// folded into it.
// ---------------------------------------------------------------------------

type Cell = {
  /** A floating tooltip CARD is shown (`.tbl-tooltip` at opacity 1). */
  card: boolean;
  /** The card's row labels, in order, colon stripped. `[]` when no card — and also when a shown
   *  card's rows carry no label at all, which is EVERY single-series chart type that cards
   *  (histogram, categorical-x line, dot plot, temporal line, area): no series name ⇒ no label and
   *  no colon (crosshair.ts's `tooltipSeriesRowHtml`). Only the histogram row below measures that
   *  case — the other fixtures name two series each, so their labels are the series names. */
  cardRows: string[];
  /** Value pills — `.tbl-coord-pill` inside a shown coordinated-cursor group. */
  pills: boolean;
  /** The thin vertical guide line — `.tbl-coord-guide`. */
  guide: boolean;
  /** The per-series highlight ring on the point — `.tbl-coord-dot`. */
  dot: boolean;
  /** The shaded band / column echo — `.tbl-coord-region`. */
  region: boolean;
  /** The hovered x value echoed onto the axis — `.tbl-coord-axis-label` (see the jsdom note above). */
  axisLabel: boolean;
};

/** Only counts what is VISIBLE: the group is created up front and hidden at opacity 0, so presence
 *  alone is not enough. */
function drawn(svg: SVGSVGElement, sel: string): boolean {
  const g = svg.querySelector("g.tbl-coord");
  if (!g || g.getAttribute("opacity") !== "1") return false;
  return g.querySelectorAll(sel).length > 0;
}

function cardRowLabels(): string[] {
  if (!cardShown()) return [];
  const tip = document.body.querySelector<HTMLElement>(".tbl-tooltip")!;
  return Array.from(tip.querySelectorAll(".tbl-tooltip-row .tbl-tooltip-label"))
    .map((e) => (e.textContent ?? "").replace(/:$/, ""));
}

function observe(svg: SVGSVGElement): Cell {
  return {
    card: cardShown(),
    cardRows: cardRowLabels(),
    pills: drawn(svg, ".tbl-coord-pill"),
    guide: drawn(svg, ".tbl-coord-guide"),
    dot: drawn(svg, ".tbl-coord-dot"),
    region: drawn(svg, ".tbl-coord-region"),
    axisLabel: drawn(svg, ".tbl-coord-axis-label"),
  };
}

// ---------------------------------------------------------------------------
// Fixtures. DEFAULTS ONLY, in the sense that matters here: NO HOVER DIAL IS SET ANYWHERE BELOW.
// No `coordinated_cursor`, no `barStack.*`, no `chrome.*`, no `valueLabels`, no `tooltip_*`, no
// `series_labels`, no `x_labels`. The complete inventory of what the specs below DO set, so that
// "at defaults" can be checked rather than trusted:
//   - `chartType` + `xAxisType`, and `title` + `data`, which every spec must carry;
//   - `columns`, where the data's column names are not the defaults, and `columns.facet` +
//     `small_multiples` for a 2-pane variant — whose `coordinated_cursor` defaults to true, which is
//     the whole point of the second table. (`FACET_COLS` also spells out `x`/`value`/`series`, but
//     those three ARE the defaults `resolveColumns` would pick for this data; `facet` is the only
//     load-bearing entry in it.)
//   - `histogram.bins` + `histogram.domain` on the histogram fixture: both HAVE defaults (auto bin
//     count, data extent), and are pinned so the bin the hover lands on is a fixed one;
//   - `series_order`, on the nine fixtures whose data names two series (bar (grouped), both
//     stacked, categorical-x line, dotplot, dumbbell, temporal line, area, scatter), and on the two
//     sectioned stacks;
//   - `orientation: horizontal` + `columns.section` on the two sectioned stacks. Layout, not hover
//     dials: they decide where the rows are drawn (fy facets with header spacers), which is the
//     thing those rows measure the hover against. Their 2-pane variants are horizontal panes (1.22.0,
//     spec/facet-groups.ts), side by side in one row;
//   - `orientation: vertical` on the second dumbbell fixture, also layout: a horizontal dumbbell
//     (the default orientation) rejects columns.facet (spec/facet-groups.ts), so it has no 2-pane
//     cell, and the vertical dumbbell is the one that measures a dumbbell's panes.
// Adding anything outside that inventory breaks the file's premise.
//
// Why `series_order` is there: it PINS the row order the `cardRows` column asserts instead of
// leaning on data-encounter order, and it is order + inclusion filter (see spec/types.ts), never a
// hover setting — no hover surface reads it as anything but a row order. Measured, not assumed:
// deleting it from all nine fixtures leaves every cell of both tables below unchanged, because each
// fixture's rows are already in that order. It is kept for the case where that stops being true — a
// future edit to a fixture's rows must not be able to quietly rewrite which series `cardRows` names
// first.
// ---------------------------------------------------------------------------

const sm = { small_multiples: { columns: 2, mode: "shared" } };
const FACET_COLS = { columns: { x: "time", value: "value", series: "series", facet: "pane" } };
const spec = (s: Record<string, unknown>): ChartSpec =>
  ({ title: "t", data: "inline", ...s }) as unknown as ChartSpec;
/** The 2-pane suffix every categorical/temporal fixture shares. */
const paned = (f: boolean) => (f ? { data: "d.csv", ...FACET_COLS, ...sm } : {});

const catRows = (series: Array<[string, number, number]>, pane?: string): TidyRow[] =>
  series.flatMap(([s, a, b]) => [
    { ...(pane ? { pane } : {}), time: "A", series: s, value: String(a) },
    { ...(pane ? { pane } : {}), time: "B", series: s, value: String(b) },
  ]) as unknown as TidyRow[];

const twoPane = (series: Array<[string, number, number]>): TidyRow[] => [
  ...catRows(series, "P1"),
  ...catRows(series.map(([s, a, b]) => [s, a / 2, b / 2] as [string, number, number]), "P2"),
];

const cat = (f: boolean, series: Array<[string, number, number]>): TidyRow[] =>
  f ? twoPane(series) : catRows(series);

/** Month-spaced on purpose: the temporal axis ticks on whole months, and a pane spanning less than
 *  one draws no ticks — and then no axis-label echo either (see the jsdom note above). */
const TEMPORAL_ROWS: TidyRow[] = ["2020-01-01", "2020-02-01", "2020-03-01"].flatMap((t, i) =>
  ["A", "B"].flatMap((s) => [
    { pane: "P1", time: t, series: s, value: String(3 + i) },
    { pane: "P2", time: t, series: s, value: String(5 + i) },
  ]),
) as unknown as TidyRow[];

const SCATTER_ROWS: TidyRow[] = [1, 2, 3, 4].flatMap((x) => [
  { pane: "P1", time: String(x), series: "A", value: String(x * 2) },
  { pane: "P2", time: String(x), series: "B", value: String(x * 3) },
]) as unknown as TidyRow[];

const histRows = (f: boolean): TidyRow[] => {
  const out: TidyRow[] = [];
  for (const pane of f ? ["P1", "P2"] : [undefined]) {
    for (let v = 0; v < 16; v++) out.push({ ...(pane ? { pane } : {}), amount: String(v) } as unknown as TidyRow);
  }
  return out;
};

/** A waterfall carries a `kind` column (total / delta / skip) — that is its production shape, and
 *  it is what splits the two waterfall rows below: a delta step gets a signed value pill, a
 *  total step a pill with its level (a skip step shades only).
 *
 *  There is no `series` column here because a waterfall does not need one (it is single-series by
 *  construction). It used to also CHANGE the row: `buildRectsByCategory` reads each bar's
 *  `data-series`, which the waterfall's tagging layer stamps as "", so a waterfall whose data
 *  happened to carry a `series` column keyed its pills against a name no bar has and drew no value
 *  pill at all. `attachSecondaryBandCursor` now keys a waterfall's values by SINGLE_SERIES_KEY, the
 *  way its rects are keyed, so both data shapes give the rows below; the series-column shape is
 *  gated in hover-claims-defaults.test.ts rather than doubling the rows here. */
const wfRows = (f: boolean): TidyRow[] =>
  (f ? ["P1", "P2"] : [""]).flatMap((p) =>
    [["Start", "10", "total"], ["Up", "5", "delta"], ["Down", "-3", "delta"]].map(([t, v, k]) => ({
      ...(p ? { pane: p } : {}), time: t, value: v, kind: k,
    })),
  ) as unknown as TidyRow[];

const wfSpec = (f: boolean) =>
  spec({
    chartType: "waterfall", xAxisType: "categorical",
    columns: { x: "time", value: "value", kind: "kind", ...(f ? { facet: "pane" } : {}) },
    ...(f ? { data: "d.csv", ...sm } : {}),
  });

// ---------------------------------------------------------------------------
// Hovering. Three mechanisms, because the engine attaches three kinds of hit target: a band/plot
// hit rect (most types), and per-point listeners on the markers themselves (scatter, via
// `attachPointHover` — it adds no hit rect, so `hoverFirstMark` cannot reach it).
// ---------------------------------------------------------------------------

/** Hover the nth mark's horizontal centre through the band hit rect. */
function hoverNthBand(svg: SVGSVGElement, markSel: string, n: number): void {
  const vb = svg.viewBox.baseVal;
  const mark = Array.from(svg.querySelectorAll<SVGGraphicsElement>(markSel))[n]!;
  const cx = parseFloat(mark.getAttribute("x")!) + parseFloat(mark.getAttribute("width") ?? "0") / 2;
  svg.querySelector(".tbl-band-crosshair-hit")!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: cx, clientY: vb.height / 2, bubbles: true }),
  );
}

/** Hover a single POINT — `attachPointHover` listens on the marker element, not a hit rect. */
function hoverPoint(svg: SVGSVGElement, markSel: string): void {
  svg.querySelector<SVGElement>(markSel)!.dispatchEvent(
    new PointerEvent("pointerenter", { clientX: 10, clientY: 10, bubbles: true }),
  );
}

/** Hover the centre of the LAST bar row. On a sectioned stack that row sits below the header
 *  spacer, so a hover that resolved rows by index without skipping the spacer lands elsewhere. */
function hoverLastBarRow(svg: SVGSVGElement): void {
  const rects = Array.from(svg.querySelectorAll<SVGRectElement>(BAR_MARK));
  const rect = rects[rects.length - 1]!;
  let x = parseFloat(rect.getAttribute("x")!) + parseFloat(rect.getAttribute("width")!) / 2;
  let y = parseFloat(rect.getAttribute("y")!) + parseFloat(rect.getAttribute("height")!) / 2;
  for (let g: Element | null = rect.parentElement; g && g !== svg; g = g.parentElement) {
    const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(g.getAttribute("transform") ?? "");
    if (m) { x += +m[1]!; y += +m[2]!; }
  }
  svg.querySelector(".tbl-band-crosshair-hit")!.dispatchEvent(
    new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true }),
  );
}

/** Horizontal stack with two sections (A, C in "S1"; B in "S2"), interleaved in data order. */
const sectionedStack = (f: boolean, series: Array<[string, number, number, number]>): Mount => ({
  spec: spec({
    chartType: "stacked", xAxisType: "categorical", orientation: "horizontal",
    series_order: series.map(([s]) => s),
    columns: { x: "time", value: "value", series: "series", section: "sec", ...(f ? { facet: "pane" } : {}) },
    ...(f ? { data: "d.csv", ...sm } : {}),
  }),
  rows: (f ? ["P1", "P2"] : [""]).flatMap((p) =>
    series.flatMap(([s, a, b, c]) =>
      ([["A", "S1", a], ["B", "S2", b], ["C", "S1", c]] as Array<[string, string, number]>).map(([time, sec, v]) => ({
        ...(p ? { pane: p } : {}), time, sec, series: s, value: String(v),
      })),
    ),
  ) as unknown as TidyRow[],
  hover: hoverLastBarRow,
});

type Mount = { spec: ChartSpec; rows: TidyRow[]; hover: (svg: SVGSVGElement) => void };

/** `panes: false`: a horizontal dumbbell, which rejects columns.facet, so it has no 2-pane cell. */
const TYPES: Array<{ name: string; mount: (f: boolean) => Mount; panes?: false }> = [
  {
    name: "bar (plain)",
    mount: (f) => ({
      spec: spec({ chartType: "bar", xAxisType: "categorical", ...paned(f) }),
      rows: cat(f, [["S", 6, 4]]),
      hover: (svg) => hoverFirstMark(svg, BAR_MARK),
    }),
  },
  {
    name: "bar (grouped)",
    mount: (f) => ({
      spec: spec({ chartType: "bar", xAxisType: "categorical", series_order: ["Up", "Down"], ...paned(f) }),
      rows: cat(f, [["Up", 6, 5], ["Down", 4, 2]]),
      hover: (svg) => hoverFirstMark(svg, BAR_MARK),
    }),
  },
  {
    name: "waterfall (total step)",
    mount: (f) => ({ spec: wfSpec(f), rows: wfRows(f), hover: (svg) => hoverNthBand(svg, BAR_MARK, 0) }),
  },
  {
    name: "waterfall (delta step)",
    mount: (f) => ({ spec: wfSpec(f), rows: wfRows(f), hover: (svg) => hoverNthBand(svg, BAR_MARK, 1) }),
  },
  {
    name: "stacked (all positive)",
    mount: (f) => ({
      spec: spec({ chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"], ...paned(f) }),
      rows: cat(f, [["Up", 6, 5], ["Down", 4, 2]]),
      hover: (svg) => hoverFirstMark(svg, BAR_MARK),
    }),
  },
  {
    name: "stacked (with a negative)",
    mount: (f) => ({
      spec: spec({ chartType: "stacked", xAxisType: "categorical", series_order: ["Up", "Down"], ...paned(f) }),
      rows: cat(f, [["Up", 6, 5], ["Down", -4, -2]]),
      hover: (svg) => hoverFirstMark(svg, BAR_MARK),
    }),
  },
  {
    name: "stacked (horizontal, sectioned, all positive)",
    mount: (f) => sectionedStack(f, [["Up", 6, 5, 3], ["Down", 4, 2, 1]]),
  },
  {
    name: "stacked (horizontal, sectioned, with a negative)",
    mount: (f) => sectionedStack(f, [["Up", 6, 5, 3], ["Down", -4, -2, -1]]),
  },
  {
    name: "line (categorical x)",
    mount: (f) => ({
      spec: spec({ chartType: "line", xAxisType: "categorical", series_order: ["A", "B"], ...paned(f) }),
      rows: cat(f, [["A", 10, 20], ["B", 12, 22]]),
      hover: (svg) => hoverFirstMark(svg, PLOT_MIDDLE),
    }),
  },
  {
    name: "dotplot",
    mount: (f) => ({
      spec: spec({ chartType: "dotplot", xAxisType: "categorical", series_order: ["A", "B"], ...paned(f) }),
      rows: cat(f, [["A", 10, 20], ["B", 12, 22]]),
      hover: (svg) => hoverFirstMark(svg, DOT_MARK),
    }),
  },
  {
    name: "dumbbell",
    mount: (f) => ({
      spec: spec({ chartType: "dumbbell", xAxisType: "categorical", series_order: ["A", "B"], ...paned(f) }),
      rows: cat(f, [["A", 3, 4], ["B", 7, 9]]),
      hover: (svg) => hoverFirstMark(svg, DOT_MARK),
    }),
    panes: false,
  },
  {
    name: "dumbbell (vertical)",
    mount: (f) => ({
      spec: spec({ chartType: "dumbbell", orientation: "vertical", xAxisType: "categorical", series_order: ["A", "B"], ...paned(f) }),
      rows: cat(f, [["A", 3, 4], ["B", 7, 9]]),
      hover: (svg) => hoverFirstMark(svg, DOT_MARK),
    }),
  },
  {
    name: "line (temporal)",
    mount: (f) => ({
      spec: spec({ chartType: "line", xAxisType: "temporal", series_order: ["A", "B"], ...paned(f) }),
      rows: TEMPORAL_ROWS,
      hover: (svg) => hoverFirstMark(svg, PLOT_MIDDLE),
    }),
  },
  {
    name: "area (temporal)",
    mount: (f) => ({
      spec: spec({ chartType: "area", xAxisType: "temporal", series_order: ["A", "B"], ...paned(f) }),
      rows: TEMPORAL_ROWS,
      hover: (svg) => hoverFirstMark(svg, PLOT_MIDDLE),
    }),
  },
  {
    name: "histogram",
    mount: (f) => ({
      spec: spec({
        chartType: "histogram", xAxisType: "numeric", histogram: { bins: 4, domain: [0, 20] },
        columns: { x: "amount", ...(f ? { facet: "pane" } : {}) },
        ...(f ? { data: "d.csv", ...sm } : {}),
      }),
      rows: histRows(f),
      hover: (svg) => hoverFirstMark(svg, HIST_MARK),
    }),
  },
  {
    name: "scatter",
    mount: (f) => ({
      spec: spec({
        chartType: "scatter", xAxisType: "numeric", series_order: ["A", "B"],
        columns: { x: "time", value: "value", series: "series", ...(f ? { facet: "pane" } : {}) },
        ...(f ? { data: "d.csv", ...sm } : {}),
      }),
      rows: SCATTER_ROWS,
      hover: (svg) => hoverPoint(svg, DOT_MARK),
    }),
  },
];

// ===========================================================================
// THE MATRIX. First measured 2026-08-20 against aa84548; cells have been edited since (the
// histogram's `cardRows` in c502add), so the table reads as of the last commit that touched it, not
// of that sha. Edit a row here only with a behaviour change you meant, and re-read every
// CONFIG-SPEC claim keyed to it in the same commit.
//
//                                            card    cardRows                      pills  guide  dot    region axisLabel
// ---------------------------------------------------------------------------------------------------------------------
const EXPECTED: Record<string, Cell> = {
  // Plain/grouped bar and waterfall: NO card in any configuration (`resolveHoverMode` → "pills").
  "bar (plain) · standalone":             { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "bar (plain) · 2-pane":                 { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "bar (grouped) · standalone":           { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "bar (grouped) · 2-pane":               { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  // Waterfall: a pill on a delta step (signed) and on a total step (its level).
  "waterfall (total step) · standalone":  { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "waterfall (total step) · 2-pane":      { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "waterfall (delta step) · standalone":  { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "waterfall (delta step) · 2-pane":      { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  // Stacked: DATA-dependent. No net dot → pills; a genuine negative → a card, faceted or not.
  "stacked (all positive) · standalone":  { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "stacked (all positive) · 2-pane":      { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  "stacked (with a negative) · standalone": { card: true, cardRows: ["Up", "Down", "Total"],  pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "stacked (with a negative) · 2-pane":   { card: true,  cardRows: ["Up", "Down", "Total"],   pills: false, guide: false, dot: false, region: false, axisLabel: false },
  // Horizontal sectioned stacks, hovered on the row below the section header: the same surface as a
  // vertical stack except the axis-label echo — a horizontal bar-like chart bolds the hovered row's
  // label instead of echoing it. Measured equal to the same stacks without sections.
  "stacked (horizontal, sectioned, all positive) · standalone":    { card: false, cardRows: [], pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "stacked (horizontal, sectioned, with a negative) · standalone": { card: true,  cardRows: ["Up", "Down", "Total"], pills: false, guide: false, dot: false, region: false, axisLabel: false },
  // Their 2-pane cells are horizontal panes (1.22.0): each pane hovers as the standalone stack does.
  "stacked (horizontal, sectioned, all positive) · 2-pane":        { card: false, cardRows: [], pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "stacked (horizontal, sectioned, with a negative) · 2-pane":     { card: true,  cardRows: ["Up", "Down", "Total"], pills: false, guide: false, dot: false, region: false, axisLabel: false },
  // Categorical-x line and dot plot: a card standalone, replaced by the in-place echo in a pane.
  // The two panes differ in their echo — the line pane draws a GUIDE, the dot pane shades the BAND.
  "line (categorical x) · standalone":    { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "line (categorical x) · 2-pane":        { card: false, cardRows: [],                        pills: true,  guide: true,  dot: true,  region: false, axisLabel: true  },
  "dotplot · standalone":                 { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "dotplot · 2-pane":                     { card: false, cardRows: [],                        pills: true,  guide: false, dot: true,  region: true,  axisLabel: true  },
  // Dumbbell: coordinated in a default pane and STILL carrying its card — render-live passes
  // `onResolve` without `emitOnly`, so the card survives and the pane still drives the others —
  // which makes its coordinated cursor a pure cross-pane band echo with no pills of its own. Since
  // issue #32 it shares that treatment with the `stacked (with a negative)` rows above, so it is
  // no longer the only type that does; those two are the whole of the exception, and both of their
  // rows in the sibling-echo table below say so.
  "dumbbell · standalone":                { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "dumbbell (vertical) · standalone":     { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "dumbbell (vertical) · 2-pane":         { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  // Temporal line / area / histogram: a card standalone, none in a default pane. (These card
  // builders do not call hooks.tooltip — that carve-out is pinned in hover-card-reach.test.ts.)
  "line (temporal) · standalone":         { card: true,  cardRows: ["A", "B"],                pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "line (temporal) · 2-pane":             { card: false, cardRows: [],                        pills: true,  guide: true,  dot: true,  region: false, axisLabel: true  },
  "area (temporal) · standalone":         { card: true,  cardRows: ["A", "B", "Total"],       pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "area (temporal) · 2-pane":             { card: false, cardRows: [],                        pills: true,  guide: true,  dot: true,  region: false, axisLabel: true  },
  // Histogram's single row is labelled by its SERIES, and a single-series histogram has no series
  // name — so that row carries NO label and no colon, just the value (it used to read ": 5.00").
  // `cardRows: []` beside `card: true` therefore means "a card whose row has no label", NOT "no
  // card" — the `card` column is what distinguishes them.
  // This is the one row here that measures the unnamed-series case, because the histogram fixture is
  // single-series by construction while every other fixture above names two series. The same rule
  // now governs a single-series categorical-x line, dot plot, temporal line and area — one shared
  // row builder — and test/single-series-card-label.test.ts is the per-type gate for all five.
  "histogram · standalone":               { card: true,  cardRows: [],                        pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "histogram · 2-pane":                   { card: false, cardRows: [],                        pills: true,  guide: false, dot: false, region: true,  axisLabel: true  },
  // Scatter: per-POINT hover (`attachPointHover`), never emitOnly — a card in both, and no
  // coordinated cursor in either. Its rows are the axis titles, not series names.
  "scatter · standalone":                 { card: true,  cardRows: ["x", "Value"],            pills: false, guide: false, dot: false, region: false, axisLabel: false },
  "scatter · 2-pane":                     { card: true,  cardRows: ["x", "Value"],            pills: false, guide: false, dot: false, region: false, axisLabel: false },
};
// ===========================================================================

describe("the hover surface at defaults — every chart type, standalone and 2-pane", () => {
  for (const t of TYPES) {
    for (const faceted of t.panes === false ? [false] : [false, true]) {
      const key = `${t.name} · ${faceted ? "2-pane" : "standalone"}`;
      it(key, () => {
        const { spec: s, rows, hover } = t.mount(faceted);
        const m = mountHover(s, rows, faceted);
        expect(m.svgs.length, `${key}: expected ${faceted ? 2 : 1} pane(s)`).toBe(faceted ? 2 : 1);
        hover(m.svgs[0]!);
        // One assertion per cell, so a behaviour change reports as a whole edited row.
        expect(observe(m.svgs[0]!), key).toEqual(EXPECTED[key]);
      });
    }
  }

  it("the matrix has no stale rows — every EXPECTED key is a cell that is actually mounted", () => {
    const mounted = TYPES.flatMap((t) => [`${t.name} · standalone`, ...(t.panes === false ? [] : [`${t.name} · 2-pane`])]);
    expect(Object.keys(EXPECTED).sort()).toEqual(mounted.sort());
  });

  it("every cell shows SOMETHING — a hover that resolved nothing must not read as 'no feature'", () => {
    // The failure mode this guards: a cell recorded as all-false because the hover never landed on
    // a mark (a fixture problem) rather than because the engine draws nothing (a behaviour fact).
    for (const [key, cell] of Object.entries(EXPECTED)) {
      const any = cell.card || cell.pills || cell.guide || cell.dot || cell.region || cell.axisLabel;
      expect(any, `${key}: every column is false, so this cell measures nothing`).toBe(true);
    }
  });
});

// ===========================================================================
// THE SAME DEFAULTS, MEASURED ON THE PANE THAT IS *NOT* UNDER THE CURSOR.
//
// Still the default matrix — no dial is set here either. It is a second table because the
// coordinated cursor exists FOR these panes: a claim about "the coordinated cursor" is a claim
// about what a sibling pane echoes, which the table above cannot answer at all.
//
// `card` / `cardRows` are ABSENT from this table on purpose, not overlooked. The floating card is
// one document-level singleton (`activeTooltip`, positioned at the pointer), so querying it "for
// pane 2" returns the same element as pane 1 — a per-pane card column would be a knowingly wrong
// cell, and this file would rather have a gap than a cell someone can cite.
// ===========================================================================

type PaneEcho = Pick<Cell, "pills" | "guide" | "dot" | "region" | "axisLabel">;

const paneEcho = (svg: SVGSVGElement): PaneEcho => {
  const { pills, guide, dot, region, axisLabel } = observe(svg);
  return { pills, guide, dot, region, axisLabel };
};

//                                        pills  guide  dot    region axisLabel
// -----------------------------------------------------------------------------
const SIBLING_ECHO: Record<string, PaneEcho> = {
  "bar (plain)":              { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "bar (grouped)":            { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "waterfall (total step)":   { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "waterfall (delta step)":   { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "stacked (all positive)":   { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  // A net-dot stack hovers with the card and STILL coordinates (issue #32): the sibling echo is a
  // pure band shade, no pills — the card is that pane's read-out, so a pill would double it up.
  // The same split as the dumbbell row below.
  "stacked (with a negative)": { pills: false, guide: false, dot: false, region: true,  axisLabel: false },
  // Horizontal panes: the other pane strips the hovered row (the shade runs under the label column).
  "stacked (horizontal, sectioned, all positive)":    { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  "stacked (horizontal, sectioned, with a negative)": { pills: false, guide: false, dot: false, region: true,  axisLabel: false },
  "line (categorical x)":     { pills: true,  guide: true,  dot: true,  region: false, axisLabel: false },
  "dotplot":                  { pills: true,  guide: false, dot: true,  region: true,  axisLabel: false },
  // Dumbbell keeps its per-pane card AND coordinates: the sibling echo is a pure band shade, with
  // no pills and no dot. This is the row the hovered-pane table above cannot show.
  "dumbbell (vertical)":      { pills: false, guide: false, dot: false, region: true,  axisLabel: false },
  "line (temporal)":          { pills: true,  guide: true,  dot: true,  region: false, axisLabel: false },
  "area (temporal)":          { pills: true,  guide: true,  dot: true,  region: false, axisLabel: false },
  "histogram":                { pills: true,  guide: false, dot: false, region: true,  axisLabel: false },
  // Scatter's per-point hover is not coordinated at all — no echo anywhere.
  "scatter":                  { pills: false, guide: false, dot: false, region: false, axisLabel: false },
};

const PANED = TYPES.filter((t) => t.panes !== false);

describe("what a 2-pane figure's OTHER pane echoes, at defaults", () => {
  for (const t of PANED) {
    it(t.name, () => {
      const { spec: s, rows, hover } = t.mount(true);
      const m = mountHover(s, rows, true);
      expect(m.svgs.length).toBe(2);
      hover(m.svgs[0]!);
      expect(paneEcho(m.svgs[1]!), `${t.name}: sibling pane`).toEqual(SIBLING_ECHO[t.name]);
    });
  }

  it("no stale rows — every SIBLING_ECHO key is a chart type that is actually mounted", () => {
    expect(Object.keys(SIBLING_ECHO).sort()).toEqual(PANED.map((t) => t.name).sort());
  });

  it("the axis-label echo is the ACTIVE pane's alone, on every type that draws one", () => {
    // A documented condition (`tbl-coord-axis-label`: "the actively-hovered pane only") that only
    // this table can check. Asserted as an invariant over the table so a new type cannot be added
    // with a sibling axis label and no one notice.
    for (const [name, echo] of Object.entries(SIBLING_ECHO)) {
      expect(echo.axisLabel, `${name}: a non-hovered pane must not echo the x value`).toBe(false);
    }
  });
});

// ===========================================================================
// THE SAME DEFAULTS: WHICH `onHover` KIND THE HOVERED PANE REPORTS.
//
// Still no dial: `onHover` is a mount option, not a spec field, and passing it changes nothing
// drawn (hover-onhover-all.test.ts gates that the card is byte-identical with and without it).
// Every cell fires, with or without a card, because each primary hover reports what it resolved
// ahead of the `emitOnly` and `chrome.tooltip` gates. `null` would mean "the hover reported nothing".
// ===========================================================================

const ON_HOVER_KIND: Record<string, HoverKind | null> = {
  "bar (plain) · standalone": "band",
  "bar (plain) · 2-pane": "band",
  "bar (grouped) · standalone": "band",
  "bar (grouped) · 2-pane": "band",
  "waterfall (total step) · standalone": "band",
  "waterfall (total step) · 2-pane": "band",
  "waterfall (delta step) · standalone": "band",
  "waterfall (delta step) · 2-pane": "band",
  "stacked (all positive) · standalone": "band",
  "stacked (all positive) · 2-pane": "band",
  "stacked (with a negative) · standalone": "band",
  "stacked (with a negative) · 2-pane": "band",
  "stacked (horizontal, sectioned, all positive) · standalone": "band",
  "stacked (horizontal, sectioned, all positive) · 2-pane": "band",
  "stacked (horizontal, sectioned, with a negative) · standalone": "band",
  "stacked (horizontal, sectioned, with a negative) · 2-pane": "band",
  "line (categorical x) · standalone": "catline",
  "line (categorical x) · 2-pane": "catline",
  "dotplot · standalone": "catline",
  "dotplot · 2-pane": "catline",
  "dumbbell · standalone": "catline",
  "dumbbell (vertical) · standalone": "catline",
  "dumbbell (vertical) · 2-pane": "catline",
  "line (temporal) · standalone": "crosshair",
  "line (temporal) · 2-pane": "crosshair",
  "area (temporal) · standalone": "crosshair",
  "area (temporal) · 2-pane": "crosshair",
  "histogram · standalone": "histogram",
  "histogram · 2-pane": "histogram",
  "scatter · standalone": "point",
  "scatter · 2-pane": "point",
};

describe("the onHover kind the hovered pane reports, at defaults", () => {
  for (const t of TYPES) {
    for (const faceted of t.panes === false ? [false] : [false, true]) {
      const key = `${t.name} · ${faceted ? "2-pane" : "standalone"}`;
      it(key, () => {
        const { spec: s, rows, hover } = t.mount(faceted);
        const seen: Array<HoverCtx | null> = [];
        const m = mountHover(s, rows, faceted, { onHover: (c) => { seen.push(c); } });
        hover(m.svgs[0]!);
        const last = seen.filter((c): c is HoverCtx => c != null).at(-1);
        expect(last?.kind ?? null, key).toBe(ON_HOVER_KIND[key]);
        // A pane reports its own facet; a standalone chart has none to report.
        if (last && last.kind !== "treemap" && last.kind !== "statemap") expect(last.facet, key).toBe(faceted ? "P1" : undefined);
      });
    }
  }

  it("no stale rows — the onHover table names exactly the cells of the hover-surface table", () => {
    expect(Object.keys(ON_HOVER_KIND).sort()).toEqual(Object.keys(EXPECTED).sort());
  });
});
