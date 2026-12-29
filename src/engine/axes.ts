// Axis + gridline marks and Plot defaults. These encode the Style-Guide chart
// conventions (y-labels above each gridline at the left edge; no spines/ticks;
// two-line temporal x-axis). Marks are returned as opaque Plot mark objects.
import { Plot, d3 } from "./vendor";
import { TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT } from "./theme";
import { categoryText } from "../spec/section-key";
import { INDENT_STEP } from "../table/layout";
import { resolveValueAffixes } from "./util";
import type { ChartSpec } from "../spec/types";

type Mark = unknown;

export interface TblPlotDefaultsOptions {
  height?: number;
  marginLeft?: number;
  marginRight?: number;
  marginTop?: number;
  marginBottom?: number;
}

/** The size of a chart given none: Plot's own default width, and ours for the height. */
export const UNSIZED_WIDTH = 640;
export const UNSIZED_HEIGHT = 320;

export function tblPlotDefaults({
  height = UNSIZED_HEIGHT,
  marginLeft = TBL_MARGIN_LEFT,
  marginRight = TBL_MARGIN_RIGHT,
  marginTop = 18,
  // marginBottom only needs to fit the tick labels (caller overrides per chart type:
  // ~22 for single-line ticks, ~38 for two-line month/year).
  marginBottom = 24,
}: TblPlotDefaultsOptions = {}) {
  return {
    height,
    marginLeft,
    marginRight,
    marginTop,
    marginBottom,
    style: {
      background: "transparent",
      color: TBL.color.text,
      fontFamily: TBL.font,
      fontSize: `${TBL.size.axis}px`,
      overflow: "visible",
    },
    x: { label: null, axis: null },
    y: { label: null, axis: null, grid: false },
  };
}

// Gridlines (Plot.ruleY) + y-tick labels positioned in the left margin at svg x=0,
// above each gridline (FT/Economist convention). `insetLeft: -marginLeft` +
// `clip: false` extends gridlines through the label margin to the SVG's left edge.
export function gridAndYLabels(
  yTicks: number[],
  {
    yTickFormat = (d: number) => String(d),
    marginLeft = TBL_MARGIN_LEFT,
    marginRight = TBL_MARGIN_RIGHT,
    gridlineClassName,
    hideYLabels = false,
    tall = false,
  }: {
    yTickFormat?: (d: number) => string;
    marginLeft?: number;
    marginRight?: number;
    /** When set (faceted charts only), tags the gridline <g> so the facet-chrome collapse
     *  pass can find the per-facet copies. Left undefined for non-faceted charts so their
     *  output stays byte-identical (Plot omits the class attribute entirely). */
    gridlineClassName?: string;
    /** Shared-mode small multiples, non-leftmost columns: emit the gridlines (so the plot
     *  area stays aligned) but DROP the y-tick label text marks. The left margin is kept by
     *  the caller, so panes stay the same width and aligned. Default false → labels emitted. */
    hideYLabels?: boolean;
    /** The chart's prefix and suffix give its ticks several lines, for which pane.ts makes room (tickRoom). */
    tall?: boolean;
  } = {},
): Mark[] {
  // Skip y=0 from the light gridlines — the zero baseline is painted darker on top,
  // and stacking two 1px rules at the same y looks fuzzy. The "0" label still renders.
  const gridlineTicks = yTicks.filter((t) => t !== 0);
  const marks: Mark[] = [
    Plot.ruleY(gridlineTicks, {
      stroke: TBL.color.gridline,
      strokeWidth: 1,
      insetLeft: -marginLeft,
      insetRight: -marginRight,
      clip: false,
      ...(gridlineClassName ? { className: gridlineClassName } : {}),
    }),
  ];
  // className tags the wrapping <g> so the live renderer can find these labels
  // post-render and replace them with a sticky overlay during horizontal scroll.
  // Shared-mode non-leftmost panes pass hideYLabels → the label marks are skipped entirely
  // (gridlines above stay), so only the left column shows tick values.
  if (!hideYLabels) {
    // Ticks of several lines keep the last one where a one-line tick stands, just over its gridline, and the
    // rest go above it, into the top margin on the highest tick. Lines a `tickLabel` hook adds have no room there
    // and stay centred; finding them here would call the hook once more a tick.
    marks.push(
      Plot.text(yTicks, {
        y: (d: number) => d,
        text: yTickFormat,
        frameAnchor: "left",
        dx: -marginLeft,
        ...(tall ? { lineAnchor: "bottom" as const, dy: -6 + 0.32 * TBL.size.axis } : { dy: -6 }),
        textAnchor: "start",
        fill: TBL.color.axis,
        fontSize: TBL.size.axis,
        fontWeight: 500,
        className: "tbl-y-tick-label",
      }),
    );
  }
  return marks;
}

/** Where a row of tick labels along x must stay, in svg px. */
export interface TickRow {
  /** The least x a label may reach: the svg's edge, or, in a pane right of another, some of the gap between them
   *  (`tickSpill`). */
  left: number;
  right: number;
}

/** How far (px) the tick labels of a pane right of another may run into the `gap` between them and still clear the
 *  other's last label, taken to end as far from its pane's edge as this pane's own last label does from its (`inset`):
 *  panes side by side draw the same axis. */
export const tickSpill = (gap: number, inset = 0): number => Math.max(0, gap + Math.max(0, inset) - MIN_TICK_LABEL_GAP);

/** The px between a row's last label and the svg's right edge. */
export const tickRowInset = (labels: Array<{ x: number; w: number }>, right: number): number =>
  right - Math.max(...labels.map(({ x, w }) => Math.min(right, x + w / 2)));

/** A tick label's box: centred on its tick at `x`, or moved in by the least that keeps it in its row. */
function tickBox(x: number, w: number, { left, right }: TickRow): [number, number] {
  if (x + w / 2 > right) return [right - w, right];
  return x - w / 2 < left ? [left, left + w] : [x - w / 2, x + w / 2];
}

/** The ticks, by index, whose labels show: all of them where each `fits` beside the next, else every k-th for the
 *  smallest k at which they do, counted from zero whether or not zero is on the axis, so that the ones left are
 *  multiples of a step k times as long. Ticks that are not multiples of one step count from the first. */
export function everyKthTick(ticks: number[], fits: (shown: number[]) => boolean): number[] {
  const all = ticks.map((_, i) => i);
  if (ticks.length < 2 || fits(all)) return all;
  const step = ticks[1]! - ticks[0]!;
  const nth = ticks.map((t) => t / step);
  const even = nth.every((n, i) => Math.abs(n - Math.round(n)) < 1e-3 && (i === 0 || Math.round(n) - Math.round(nth[i - 1]!) === 1));
  for (let k = 2; k < ticks.length; k++) {
    const shown = all.filter((i) => (even ? Math.round(nth[i]!) : i) % k === 0);
    if (fits(shown)) return shown;
  }
  const zero = ticks.findIndex((t) => t === 0);
  return [Math.max(0, zero)];
}

/** Whether a row of tick labels clears wherever Plot draws it: it shifts its marks half a px on a 1x screen and not on
 *  a 2x one, and a label moved in from an edge ends there on both. */
export const tickRowClearDrawn = (labels: Array<{ x: number; w: number }>, row: TickRow): boolean =>
  tickRowClear(labels, row) && tickRowClear(labels.map(({ x, w }) => ({ x: x + 0.5, w })), row);

/** The switch for the rule below: whether listed numeric ticks (`x_ticks`) whose labels would touch are thinned and
 *  warned of, and how. */
export const LISTED_TICKS: { thin: "off" | "even" | "ends" } = { thin: "off" };

/** The listed ticks, by index, whose labels show: `everyKthTick`'s, with the first and the last always among them
 *  while those two fit. `even`: a step counts only when all its ticks fit beside those two. `ends`: its ticks that
 *  touch either one are dropped, and the rest must fit. */
export function listedTicksShown(ticks: number[], fits: (shown: number[]) => boolean, rule: "even" | "ends"): number[] {
  const last = ticks.length - 1;
  const ends = (shown: number[]): number[] => {
    const inner = shown.filter((i) => i > 0 && i < last && (rule === "even" || (fits([0, i]) && fits([i, last]))));
    return [...new Set([0, ...inner, last])];
  };
  let found: number[] | undefined;
  everyKthTick(ticks, (shown) => {
    const kept = ends(shown);
    if (!fits(kept)) return false;
    found = kept;
    return true;
  });
  return found ?? (last > 0 && fits([0, last]) ? [0, last] : [0]);
}

export const listedTicksWarning = (dropped: string[], pane?: string): string =>
  `x_ticks: the label${dropped.length > 1 ? "s" : ""} ${dropped.map((t) => JSON.stringify(t)).join(", ")}${pane ? ` in pane ${JSON.stringify(pane)}` : ""} would touch the others: not drawn`;

/** Whether a row of tick labels, each `w` px wide on its tick at `x`, clears by MIN_TICK_LABEL_GAP. */
export function tickRowClear(labels: Array<{ x: number; w: number }>, row: TickRow): boolean {
  const boxes = labels.map(({ x, w }) => tickBox(x, w, row)).sort((a, b) => a[0] - b[0]);
  return boxes.every((b, i) => i === 0 || b[0] - boxes[i - 1]![1] >= MIN_TICK_LABEL_GAP);
}

/** A Plot `render` transform for a row of centred tick labels along x: a label whose estimated box
 *  (`measuredLabelWidth`, centred on its tick) crosses an edge of the svg anchors on that edge. Only the first and
 *  last ticks sit that close, so in practice only they move, and by the least that keeps them inside. The left edge
 *  of a pane right of another is interior (`paneGap`, the px between the two; Infinity where it is not known): a label
 *  may cross it by `tickSpill`. A pane cannot tell its interior RIGHT edge from the figure's, so a label
 *  crossing it moves in too. `thin`: labels that would then stand closer than MIN_TICK_LABEL_GAP are thinned
 *  (`everyKthTick`), for an axis whose ticks Plot chose, from the ticks' values and their places on the scale: Plot
 *  shifts what it draws by half a px on a 1x screen and not on a 2x one, and both keep the same ticks. Runs inside Plot's render, so the live chart and the PNG
 *  export (which re-renders the spec) both get it; a row that fits is left exactly as Plot drew it. */
export function keepTickLabelsInside({ paneGap, thin = false }: { paneGap?: number; thin?: boolean } = {}) {
  const fontSize = TBL.size.axis;
  return function (
    this: unknown,
    index: ArrayLike<number>,
    scales: unknown,
    values: { text?: ArrayLike<unknown>; x?: ArrayLike<number>; channels?: { x?: { value?: ArrayLike<unknown> } } },
    dimensions: { width: number },
    context: unknown,
    next: (...args: unknown[]) => SVGGElement | null,
  ): SVGGElement | null {
    const g = next(index, scales, values, dimensions, context);
    if (!g) return g;
    const groupX = Number(/translate\(([-\d.e]+)/.exec(g.getAttribute("transform") ?? "")?.[1] ?? 0);
    let labels = Array.from(g.querySelectorAll("text")).flatMap((t, j) => {
      const m = /translate\(([-\d.e]+)/.exec(t.getAttribute("transform") ?? "");
      if (!m) return [];
      const i = index[j] as number;
      const text = values.text != null ? String(values.text[i] ?? "") : (t.textContent ?? "");
      return [{ t, i, at: m[0], x: Number(m[1]) + groupX, w: measuredLabelWidth(text, fontSize) }];
    });
    const right = dimensions.width;
    const rowOf = (of: Array<{ x: number; w: number }>): TickRow => ({ left: paneGap == null ? 0 : -tickSpill(paneGap, tickRowInset(of, right)), right });
    const [px, ticks] = [values.x, values.channels?.x?.value];
    const row = rowOf(labels);
    if (thin && px && ticks && labels.length > 1) {
      labels.sort((a, b) => a.x - b.x);
      const placed = labels.map(({ i, w }) => ({ x: px[i]!, w }));
      const within = rowOf(placed);
      const shown = new Set(everyKthTick(labels.map((l) => Number(ticks[l.i])), (some) => tickRowClearDrawn(some.map((i) => placed[i]!), within)));
      labels = labels.filter((l, i) => shown.has(i) || (l.t.remove(), false));
    }
    for (const { t, at, x, w } of labels) {
      const [x0, x1] = tickBox(x, w, row);
      if (x + w / 2 <= row.right && x - w / 2 >= row.left) continue;
      const last = x + w / 2 > row.right;
      t.setAttribute("text-anchor", last ? "end" : "start");
      t.setAttribute("transform", (t.getAttribute("transform") as string).replace(at, `translate(${(last ? x1 : x0) - groupX}`));
    }
    return g;
  };
}

/** An svg-px rectangle. */
export interface PxBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A category name as drawn, from the middle of its bar and the plot's foot, or on a horizontal chart from the plot's
 *  left edge and the middle of its row: its ink before any turn, and whether it is turned 45° about `turn`. */
export interface NameBox {
  cat: string;
  box: PxBox;
  turn?: { x: number; y: number };
}

/** The ink of `lines` whose first baseline is at `base`, from `x0`. */
const linesInk = (lines: string[], base: number, x0: number, w: number, size: number): PxBox =>
  ({ x0, x1: x0 + w, y0: base - 0.71 * size, y1: base + (lines.length - 1 + 0.21) * size });
/** Where Plot puts the first baseline of lines centred on their anchor. */
const centredBase = (lines: string[], size: number): number => (0.32 - (lines.length - 1) / 2) * size;

/** Whether a category name comes within `air` px of `box`, whose origin is the name's own. */
export function nameMeets({ box: n, turn }: NameBox, box: PxBox, air: number): boolean {
  const b = { x0: box.x0 - air, x1: box.x1 + air, y0: box.y0 - air, y1: box.y1 + air };
  const corners = (r: PxBox): Array<[number, number]> => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
  const at = turn ?? { x: 0, y: 0 };
  const name = corners(n).map(([x, y]): [number, number] =>
    turn ? [at.x + (x - at.x + y - at.y) * Math.SQRT1_2, at.y + (y - at.y - x + at.x) * Math.SQRT1_2] : [x, y]);
  const other = corners(b);
  // Two rectangles are apart where a side of either one parts them.
  const sides: Array<[number, number]> = turn ? [[1, 0], [0, 1], [1, 1], [1, -1]] : [[1, 0], [0, 1]];
  return sides.every(([p, q]) => {
    const [s, t] = [name, other].map((r) => r.map(([x, y]) => x * p + y * q)) as [number[], number[]];
    return Math.max(...s) > Math.min(...t) && Math.max(...t) > Math.min(...s);
  });
}

// X-axis tick labels (numeric): left-anchored at each tick, just below the bottom
// gridline. `ticks` is Plot's: the tick values, or a target count (`xAxisPolicy.tickCount`).
export function tblXAxis(
  { xTickFormat, ticks }: { xTickFormat?: (d: unknown) => string; ticks?: number[] | number } = {},
  /** Extra px to push the tick labels DOWN, away from the axis. The x-axis rug uses it to open a
   *  gap for its strip (the caller grows marginBottom by the same amount). Default 0. */
  labelDy = 0,
  /** `keepTickLabelsInside`'s, in a pane right of another. */
  paneGap?: number,
): Mark[] {
  return [
    Plot.axisX({
      anchor: "bottom",
      textAnchor: "middle",
      tickSize: 0,
      dy: 4 + labelDy,
      fontSize: TBL.size.axis,
      fill: TBL.color.axis,
      fontWeight: 500,
      tickFormat: xTickFormat,
      ...(ticks ? { ticks } : {}),
      render: keepTickLabelsInside({ paneGap, thin: !Array.isArray(ticks) }),
    }),
  ];
}

// Tick cadence for a temporal axis, aiming for ~8-12 ticks across the span.
export function pickTemporalCadence(xDomain: [Date, Date]): number {
  const months = (+xDomain[1] - +xDomain[0]) / (30.44 * 24 * 3600 * 1000);
  if (months <= 36) return 3; // quarterly
  if (months <= 72) return 6; // semi-annual
  if (months <= 144) return 12; // yearly
  if (months <= 288) return 24; // every 2 years
  if (months <= 600) return 60; // every 5 years
  return 120; // every 10 years
}

// Cadences (months) a crowded axis steps up through; past the last, `nextCadence` continues in
// 1-2-5 steps of years.
const TEMPORAL_CADENCES = [3, 6, 12, 24, 60, 120, 240, 600];
// Minimum clear space (px) between two adjacent tick labels.
export const MIN_TICK_LABEL_GAP = 8;

function nextCadence(months: number): number {
  const listed = TEMPORAL_CADENCES.find((c) => c > months);
  if (listed != null) return listed;
  const years = months / 12;
  const p = 10 ** Math.floor(Math.log10(years));
  const m = years / p;
  return 12 * (m < 2 ? 2 * p : m < 5 ? 5 * p : 10 * p);
}

/** Ticks for a temporal axis, placed over the data's span `xDomain`. The cadence comes from that
 *  span (`pickTemporalCadence`); given the plot's data width, it then steps up (`nextCadence`) until
 *  adjacent labels clear each other, so a narrow plot — a small-multiples pane, a phone-width card —
 *  thins instead of overprinting, down to a single tick if need be. Without a width the span alone
 *  decides. `scaleDomain` (epoch ms) is the range the plot is DRAWN over when that is wider than the
 *  data (a marker or band past it, a shared small-multiples range): the labels sit closer together
 *  there, so spacing is measured against it. */
export function temporalXTicks(xDomain: [Date, Date], dataWidth?: number, scaleDomain?: [number, number]): Date[] {
  let cadence = pickTemporalCadence(xDomain);
  let ticks = ticksAtCadence(xDomain, cadence);
  if (!(dataWidth! > 0)) return ticks;
  const span = scaleDomain ? scaleDomain[1] - scaleDomain[0] : +xDomain[1] - +xDomain[0];
  while (!tickLabelsFit(ticks, span, dataWidth!)) {
    cadence = nextCadence(cadence);
    const coarser = ticksAtCadence(xDomain, cadence);
    // A coarser cadence can miss the span entirely (no multiple of 50 years inside 2015–2045):
    // keep one label rather than none.
    if (!coarser.length) return ticks.slice(0, 1);
    ticks = coarser;
  }
  return ticks;
}

/** Whether every pair of adjacent tick labels, as `tblTemporalXAxis` draws them, has
 *  MIN_TICK_LABEL_GAP between them at this data width. */
function tickLabelsFit(ticks: Date[], span: number, dataWidth: number): boolean {
  if (ticks.length < 2 || !(span > 0)) return true;
  const allJanuary = ticks.every((d) => d.getMonth() === 0);
  const formatYear = d3.timeFormat("%Y");
  const formatMonth = d3.timeFormat("%b");
  const width = (d: Date): number => {
    const year = measuredLabelWidth(formatYear(d));
    if (allJanuary) return year;
    const month = measuredLabelWidth(formatMonth(d));
    return d.getMonth() === 0 ? Math.max(month, year) : month;
  };
  const t0 = +ticks[0]!;
  return labelsClear(
    ticks.length,
    (i) => ((+ticks[i]! - t0) / span) * dataWidth,
    (i) => width(ticks[i]!),
  );
}

/** Whether `count` labels, the i-th centred at `px(i)` and `width(i)` wide, each have
 *  MIN_TICK_LABEL_GAP to the next. Stops measuring at the first collision. */
export function labelsClear(count: number, px: (i: number) => number, width: (i: number) => number): boolean {
  let prev = count ? width(0) : 0;
  for (let i = 1; i < count; i++) {
    const w = width(i);
    if ((prev + w) / 2 + MIN_TICK_LABEL_GAP > px(i) - px(i - 1)) return false;
    prev = w;
  }
  return true;
}

/** The most labels at least `narrowest` px wide that can clear each other across `dataWidth`. */
export function maxClearLabels(dataWidth: number, narrowest: number): number {
  return Math.floor(dataWidth / (narrowest + MIN_TICK_LABEL_GAP)) + 1;
}

/** `x_ticks`: every k-th of `values`, counting from the first, for the smallest k whose labels
 *  `fit`, so a thinned axis still lands on the data's (or the listed) values. One value at worst.
 *  `maxCount` (see `maxClearLabels`) skips the strides that leave more labels than could ever fit. */
export function everyKthThatFits<T>(values: T[], fits: (subset: T[]) => boolean, maxCount = values.length): T[] {
  for (let k = Math.max(1, Math.ceil(values.length / Math.max(1, maxCount))); k <= values.length; k++) {
    // Stride, not a filter over every value: a long daily series in a narrow pane tries thousands of k.
    const subset: T[] = [];
    for (let i = 0; i < values.length; i += k) subset.push(values[i] as T);
    if (fits(subset)) return subset;
  }
  return values.slice(0, 1);
}

/** `x_ticks` on a date axis: the candidate ticks thinned to fit `dataWidth` over a drawn `span` (ms). */
export function thinTemporalTicks(candidates: Date[], dataWidth: number | undefined, span: number): Date[] {
  if (!(dataWidth! > 0)) return candidates;
  return everyKthThatFits(
    candidates,
    (subset) => tickLabelsFit(subset, span, dataWidth!),
    // The bound holds only while the span places every candidate inside the width.
    span > 0 ? maxClearLabels(dataWidth!, narrowestDateLabel()) : undefined,
  );
}

/** The most bins a date-axis histogram labels every edge of: a year of months. */
const MAX_EDGE_LABELLED_BINS = 12;

/** A date-axis histogram's ticks when they are its bin edges, or null for the axis' own cadence.
 *  Every edge is a tick when all of these hold: at most MAX_EDGE_LABELLED_BINS bins; the bins tile
 *  the drawn `span` with no hole and no overlap (one series' bins may not cut across another's);
 *  every edge is the first of a month (a tick's label names a month or a year and no day, so any
 *  other edge would read as a date it is not); no month repeats without a January between (only a
 *  January tick prints a year, so 1 July of three years would read "Jul Jul Jul"); and every label clears the
 *  next at `dataWidth`, by the measure the cadence is thinned by. All the edges or none: a partly
 *  labelled set would read as wider bins. */
export function binEdgeTicks(bins: Array<{ _x0?: number; _x1?: number }>, span: [number, number], dataWidth: number | undefined): Date[] | null {
  // Series and stacked rows repeat a bin, so bins are counted by their left edge. Pre-binned series may
  // give one start different ends: there is then no one set of bins to label.
  const right = new Map<number, number>();
  for (const { _x0, _x1 } of bins) {
    if (_x0 == null || _x1 == null) continue;
    if ((right.get(_x0) ?? _x1) !== _x1) return null;
    right.set(_x0, _x1);
  }
  if (!right.size || right.size > MAX_EDGE_LABELLED_BINS) return null;
  const starts = [...right.keys()].sort((a, b) => a - b);
  const edges = [...starts, span[1]];
  if (edges[0] !== span[0] || starts.some((s, i) => right.get(s) !== edges[i + 1])) return null;
  const ticks = edges.map((e) => new Date(e));
  if (ticks.some((d) => d.getDate() !== 1)) return null;
  const sinceJanuary = new Set<number>();
  for (const d of ticks) {
    const month = d.getMonth();
    if (month === 0) sinceJanuary.clear();
    else if (sinceJanuary.has(month)) return null;
    else sinceJanuary.add(month);
  }
  return dataWidth! > 0 && !tickLabelsFit(ticks, span[1] - span[0], dataWidth!) ? null : ticks;
}

/** The narrowest label a date tick can draw: a month name, or a four-digit year. */
function narrowestDateLabel(): number {
  const formatMonth = d3.timeFormat("%b");
  return Math.min(
    measuredLabelWidth("1111"),
    ...Array.from({ length: 12 }, (_, m) => measuredLabelWidth(formatMonth(new Date(2000, m, 1)))),
  );
}

function ticksAtCadence(xDomain: [Date, Date], cadence: number): Date[] {
  const [start, end] = xDomain;

  if (cadence < 12) {
    // Sub-yearly cadence: snap ticks to month boundaries aligned to January.
    let t = d3.timeMonth.floor(start) as Date;
    const ticks: Date[] = [];
    const monthOffset = t.getMonth() % cadence;
    if (monthOffset !== 0) t = d3.timeMonth.offset(t, cadence - monthOffset) as Date;
    while (t <= end) {
      if (t >= start) ticks.push(new Date(t));
      t = d3.timeMonth.offset(t, cadence) as Date;
    }
    return ticks;
  }

  // Yearly+ cadence: ticks at January of each Nth year.
  const years = cadence / 12;
  const startYear = Math.ceil(start.getFullYear() / years) * years;
  const ticks: Date[] = [];
  for (let y = startYear; new Date(y, 0, 1) <= end; y += years) {
    const t = new Date(y, 0, 1);
    if (t >= start) ticks.push(t);
  }
  return ticks;
}

// Two-line temporal x-axis: month name on top, year below (January only). When every
// tick lands on January (yearly+ cadence) the "Jan" line is redundant, so just the
// year renders at the top-line position.
export function tblTemporalXAxis(
  xDomain: [Date, Date],
  /** The plot's data width (px), so crowded ticks thin — see `temporalXTicks`. */
  dataWidth?: number,
  /** Extra px to push the tick labels DOWN (see tblXAxis). Default 0. */
  labelDy = 0,
  /** The drawn range when wider than the data — see `temporalXTicks`. */
  scaleDomain?: [number, number],
  /** Ticks already chosen by the caller (`x_ticks`); absent → `temporalXTicks` picks them. */
  chosen?: Date[],
): Mark[] {
  const ticks = chosen ?? temporalXTicks(xDomain, dataWidth, scaleDomain);
  const yearTicks = ticks.filter((d) => d.getMonth() === 0);
  const allJanuary = ticks.length > 0 && yearTicks.length === ticks.length;

  if (allJanuary) {
    return [
      Plot.text(ticks, {
        x: (d: Date) => d,
        text: (d: Date) => d3.timeFormat("%Y")(d),
        frameAnchor: "bottom",
        dy: 12 + labelDy,
        textAnchor: "middle",
        dx: 0,
        fill: TBL.color.axis,
        fontSize: TBL.size.axis,
        fontWeight: 500,
      }),
    ];
  }

  return [
    // Month name (top line)
    Plot.text(ticks, {
      x: (d: Date) => d,
      text: (d: Date) => d3.timeFormat("%b")(d),
      frameAnchor: "bottom",
      dy: 12 + labelDy,
      textAnchor: "middle",
      dx: 0,
      fill: TBL.color.axis,
      fontSize: TBL.size.axis,
      fontWeight: 500,
    }),
    // Year (bottom line, January only)
    Plot.text(yearTicks, {
      x: (d: Date) => d,
      text: (d: Date) => d3.timeFormat("%Y")(d),
      frameAnchor: "bottom",
      dy: 24 + labelDy,
      textAnchor: "middle",
      dx: 0,
      fill: TBL.color.axis,
      fontSize: TBL.size.axis,
      fontWeight: 500,
    }),
  ];
}

// Band (categorical) x-axis: one label per category, CENTERED under each bar / group, per
// the stakeholder's second visual pass. No tick marks. Centering is Plot's NATURAL band
// behavior — a band text mark is positioned at the band CENTER — so both the single-band
// (`x`) and grouped (`fx`) cases just anchor at the band/facet center via `frameAnchor`
// + `textAnchor:"middle"`. No initializer / `dx` machinery is needed.
//
// (This reverses the earlier left-edge experiment; see git history. The horizontal-bar left
// gutter, which still uses `estimateLabelWidth`, is unaffected.)
//
// `scaleField`: "x" for single-series bars (categories ARE the x band); "fx" for grouped
// bars (categories are the facet groups; `x` carries the inner series).
/** How categorical band labels are laid out to avoid collision, in escalating order:
 *  - "single": one horizontal line (default);
 *  - "wrap":   multi-WORD labels break onto two lines (single-word labels stay one line);
 *  - "rotate": labels turn 45° (last resort, when even wrapped labels would overlap).
 *  A year axis (`isYearAxis`) never takes "rotate" from `bandLabelMode`, and draws flat if a figure
 *  forces it on one: its crowding is resolved when it is drawn (`thinYearLabels`). */
export type BandLabelMode = "single" | "wrap" | "rotate";

/** A category that names a year: a bare `YYYY` or a fiscal `FYYYYY`. */
const YEAR_CATEGORY = /^(?:FY)?\d{4}$/;
/** Clear space (px) a year label needs to the next one shown. */
const YEAR_LABEL_GAP = 4;

/** Whether every category on the axis is a year (`YEAR_CATEGORY`). Such an axis is thinned, never
 *  tilted, when its labels crowd. */
export function isYearAxis(categories: string[]): boolean {
  return categories.length > 0 && categories.every((c) => YEAR_CATEGORY.test(c));
}

/** Which labels a year axis shows at `pitch` px between adjacent categories: all of them while the
 *  widest estimated label plus YEAR_LABEL_GAP fits the pitch; otherwise every k-th from the first, k
 *  the smallest step at which the shown labels clear by YEAR_LABEL_GAP, and the last label too. The
 *  last replaces the stride label before it, which it would meet; it never replaces the first. A
 *  pitch that is not a positive number shows every label. */
export function yearLabelsShown(categories: string[], pitch: number): boolean[] {
  const n = categories.length;
  const shown = new Array<boolean>(n).fill(true);
  if (!(pitch > 0) || n < 2) return shown;
  const k = Math.max(1, Math.ceil((maxBandLabelWidth(categories) + YEAR_LABEL_GAP) / pitch));
  if (k === 1) return shown;
  for (let i = 0; i < n; i++) shown[i] = i % k === 0;
  const last = n - 1;
  if (!shown[last]) {
    const before = last - (last % k);
    if (before > 0) {
      shown[before] = false;
      shown[last] = true;
    }
  }
  return shown;
}

/** A Plot `render` transform for a year axis' labels: hides (`fill-opacity` 0) the ones
 *  `yearLabelsShown` skips at the pitch the axis is actually DRAWN at, the step of its `x` or `fx`
 *  scale. That is a band step on bars, a point step on a categorical line (wider: its points span the
 *  axis), and the pane's own width in a figure column. Hidden, not dropped: every category keeps its
 *  <text>, because the hover tagging stamps data-category by index and the categorical-line crosshair
 *  reads each category's centre off its label. The mark's data is one datum per category, in
 *  `categories` order, so a datum's index is its category's. Runs inside Plot's render, so the live
 *  chart and the PNG export both get it; an axis that fits is left exactly as Plot drew it. */
function thinYearLabels(categories: string[], scaleField: "x" | "fx") {
  return function (
    this: unknown,
    index: ArrayLike<number>,
    scales: Record<string, { step?: () => number } | undefined>,
    values: unknown,
    dimensions: unknown,
    context: unknown,
    next: (...args: unknown[]) => SVGGElement | null,
  ): SVGGElement | null {
    const g = next(index, scales, values, dimensions, context);
    if (!g) return g;
    const shown = yearLabelsShown(categories, scales[scaleField]?.step?.() ?? NaN);
    Array.from(g.querySelectorAll("text")).forEach((t, j) => {
      if (shown[index[j] as number] === false) t.setAttribute("fill-opacity", "0");
    });
    return g;
  };
}

/** Px from the plot's foot to the anchor of a category name, and of one wrapped to two lines. */
const NAME_DY = 12;
const WRAPPED_NAME_DY = 9;

/** Where `tblBandXAxis` draws each category's name at a band step of `pitch` px. */
export function bandXNames(categories: string[], mode: BandLabelMode, room: BandRoom | undefined, pitch: number): NameBox[] {
  const size = TBL.size.axis;
  const drawn = bandAxisLines(categories, mode, room);
  const years = isYearAxis(categories);
  const shown = years ? yearLabelsShown(categories, pitch) : null;
  const turned = mode === "rotate" && !years;
  return categories.flatMap((cat, i): NameBox[] => {
    if (shown?.[i] === false) return [];
    const lines = drawn[i]!;
    const w = measuredLabelWidth(lines.join("\n"), size);
    const dy = turned ? rotatedLabelDy(categories, drawn) : 0;
    // A name anchored to the frame's foot has its last baseline on its anchor, unless it hangs from its first line.
    const base = turned ? dy - (lines.length - 1) * size : mode === "wrap" ? WRAPPED_NAME_DY + 0.71 * size : NAME_DY;
    return [{ cat, box: linesInk(lines, base, -w / 2, w, size), ...(turned ? { turn: { x: 0, y: dy } } : {}) }];
  });
}

export function tblBandXAxis(
  categories: string[],
  scaleField: "x" | "fx" = "x",
  mode: BandLabelMode = "single",
  /** Stamp the hover-accent hook class (CAT_LABEL_CLASS). Explicit opt-in because this function
   *  is shared infrastructure across every categorical chart type (bar, stacked, categorical-x
   *  line, dot plot) via x-adapter.ts's single-band "x" path — only bar/stacked callers pass true,
   *  so line/dotplot output (out of this task's scope) stays byte-identical. */
  tagCategoryLabels = false,
  /** The room the labels have across, for `bandAxisLines`. */
  room?: BandRoom,
): Mark[] {
  const cls = { className: tagCategoryLabels ? CAT_LABEL_CLASS : undefined };
  const drawn = bandAxisLines(categories, mode, room);
  const lineOf = new Map(categories.map((c, i) => [c, drawn[i]!.join("\n")]));
  const textOf = (s: string): string => lineOf.get(s) ?? s;
  const years = isYearAxis(categories);
  const thin = years ? { render: thinYearLabels(categories, scaleField) } : {};
  // Per-mode layout props. Rotated labels are CENTER-anchored and turned 45° (counter-clockwise,
  // reading bottom-left → top-right): center-anchoring keeps each label's bounding-box center on
  // its tick — so the categorical-line crosshair, which reads label centers, stays accurate —
  // while the turn shrinks the horizontal footprint to avoid collisions. Wrapped labels stack
  // two lines downward from the axis (lineAnchor "top"). `dy` clears the axis in each case.
  const modeProps =
    mode === "rotate" && !years
      ? { rotate: -45, textAnchor: "middle" as const, dy: rotatedLabelDy(categories, drawn) }
      : mode === "wrap"
        ? { textAnchor: "middle" as const, lineAnchor: "top" as const, dy: WRAPPED_NAME_DY }
        : maxLines(drawn) > 1
          ? // Broken by its author: hung from its first line, which stands where a one-line label does (Plot
            // sets a bottom-anchored baseline on the anchor, a top-anchored one 0.71em below).
            { textAnchor: "middle" as const, lineAnchor: "top" as const, dy: NAME_DY - 0.71 * TBL.size.axis }
          : { textAnchor: "middle" as const, dy: NAME_DY };

  if (scaleField === "fx") {
    // GROUPED: each category is its own FACET frame. Facet the text mark on `fx` (one label
    // per facet) and anchor it to the facet frame's BOTTOM CENTER, so the label centers under
    // the cluster. `frameAnchor:"bottom"` resolves per-facet.
    const rows = categories.map((c) => ({ c }));
    return [
      Plot.text(rows, {
        fx: (d: { c: string }) => d.c,
        text: (d: { c: string }) => textOf(d.c),
        frameAnchor: "bottom",
        fill: TBL.color.axis,
        fontSize: TBL.size.axis,
        fontWeight: 500,
        ...modeProps,
        ...thin,
        ...cls,
      }),
    ];
  }

  // SINGLE BAND: categories live on the `x` band scale (no faceting). `frameAnchor:"bottom"`
  // anchors the label at the plot's bottom edge; the band `x` channel centers it under each
  // bar (Plot positions a band text mark at the band center). `textAnchor:"middle"` keeps
  // the glyphs centered on that point.
  return [
    Plot.text(categories, {
      x: (d: string) => d,
      text: (d: string) => textOf(d),
      frameAnchor: "bottom",
      fill: TBL.color.axis,
      fontSize: TBL.size.axis,
      fontWeight: 500,
      ...modeProps,
      ...thin,
      ...cls,
    }),
  ];
}

/** A line break its author wrote in a category, as Plot reads one. */
const HARD_BREAK = /\r\n?|\n/;

/** The lines a band label is drawn on. One with its author's own breaks keeps them, unless the axis wraps
 *  and one of those lines is wider than `slot` (the px each category has): then it is split in two like any
 *  other label. A tilted axis may yet put one on one line (`bandAxisLines`). */
export function bandLabelLines(label: string, mode: BandLabelMode, slot = Infinity): string[] {
  const own = label.split(HARD_BREAK);
  if (own.length > 1) {
    if (mode !== "wrap" || Math.max(...own.map((l) => estimateLabelWidth(l))) <= slot) return own;
  }
  return mode === "wrap" ? wrapBandLabel(label).split("\n") : [label];
}

/** The room a categorical axis has across: the px each category has, and the margins beside the plot. */
export type BandRoom = { slot: number; left: number; right: number };

const maxLines = (lines: string[][]): number => Math.max(1, ...lines.map((l) => l.length));

/** The most room a tilted axis reserves below itself (`bandLabelMarginBottom`). */
const ROTATED_MARGIN_MAX = 120;
/** Half a drawn line's height, turned 45°. */
const HALF_LINE_45 = (TBL.size.axis / 2) * Math.SQRT1_2;

/** The length a tilted label's offset and margin are sized from. A label its author broke is measured in
 *  Figtree, as its lines are drawn, each line after the first adding its height: turned 45°, a line's height
 *  reaches as far as the same length. Any other label keeps the estimate. */
function rotatedLength(label: string, lines: string[]): number {
  if (!HARD_BREAK.test(label)) return estimateLabelWidth(label);
  return Math.max(...lines.map((l) => measuredLabelWidth(l))) + (lines.length - 1) * TBL.size.axis;
}

/** The lines every category's label is drawn on, in order. On a tilted axis a label its author broke keeps its
 *  lines, unless they would run into the next label's and it fits on one, each break a space: above the end of
 *  the most room the axis reserves, and between the svg's two sides. */
export function bandAxisLines(categories: string[], mode: BandLabelMode, room?: BandRoom): string[][] {
  const lines = categories.map((c) => bandLabelLines(c, mode, room?.slot));
  if (mode !== "rotate" || !room) return lines;
  const longest = Math.max(0, ...categories.map((c, i) => rotatedLength(c, lines[i]!)));
  return lines.map((own, i) => {
    // Turned 45°, neighbouring labels are slot / √2 apart.
    if (own.length * TBL.size.axis <= room.slot * Math.SQRT1_2) return own;
    if (own.length === 1) return own;
    const one = [own.join(" ")];
    const length = rotatedLength(categories[i]!, one);
    const half = (length / 2) * Math.SQRT1_2 + HALF_LINE_45;
    const fits =
      rotatedDy(Math.max(longest, length)) + half <= ROTATED_MARGIN_MAX &&
      half <= room.left + room.slot * (i + 0.5) &&
      half <= room.right + room.slot * (categories.length - i - 0.5);
    return fits ? one : own;
  });
}

/** Longest estimated category-label width (axis font), used for the layout decision. */
function maxBandLabelWidth(categories: string[]): number {
  return categories.reduce((w, c) => Math.max(w, estimateLabelWidth(c)), 0);
}

/** Width of a label as written: its widest line, where its author broke it. */
const ownWidth = (label: string): number => Math.max(...label.split(HARD_BREAK).map((l) => estimateLabelWidth(l)));

/** Width of a label after an optional two-line wrap: for a multi-WORD label, the narrower of the
 *  balanced two-line splits (max of the two line widths); single-word labels (no spaces — hyphens
 *  do NOT count) keep their full width. */
function wrappedLabelWidth(label: string): number {
  const words = label.split(/\s+/);
  if (words.length < 2) return estimateLabelWidth(label);
  let best = ownWidth(label);
  for (let i = 1; i < words.length; i++) {
    const a = estimateLabelWidth(words.slice(0, i).join(" "));
    const b = estimateLabelWidth(words.slice(i).join(" "));
    best = Math.min(best, Math.max(a, b));
  }
  return best;
}

/** Insert a single newline at the balanced split point of a multi-word label (so it renders on
 *  two lines). Single-word labels are returned unchanged. Hyphens are never broken. */
export function wrapBandLabel(label: string): string {
  const words = label.split(/\s+/);
  if (words.length < 2) return label;
  let best = Infinity;
  let bestI = 1;
  for (let i = 1; i < words.length; i++) {
    const w = Math.max(
      estimateLabelWidth(words.slice(0, i).join(" ")),
      estimateLabelWidth(words.slice(i).join(" ")),
    );
    if (w < best) { best = w; bestI = i; }
  }
  return `${words.slice(0, bestI).join(" ")}\n${words.slice(bestI).join(" ")}`;
}

/** Choose the band-label layout for the available width. Labels are centered on their ticks, so
 *  adjacent labels collide when a label is wider than its per-category slot (`plotWidth / n`).
 *  When that happens, prefer wrapping multi-word labels to two lines; only rotate if even the
 *  wrapped labels would overlap. A year axis (`isYearAxis`) is always "single": it neither wraps
 *  nor tilts, and thins its labels when drawn instead (`thinYearLabels`). <2 categories or
 *  non-positive width → "single". */
export function bandLabelMode(categories: string[], plotWidth: number): BandLabelMode {
  if (categories.length < 2 || !(plotWidth > 0) || isYearAxis(categories)) return "single";
  const step = plotWidth / categories.length;
  if (Math.max(...categories.map(ownWidth)) <= step) return "single";
  const wrappedMax = Math.max(...categories.map(wrappedLabelWidth));
  return wrappedMax <= step ? "wrap" : "rotate";
}

/** Center y-offset (dy) for a rotated band label so the whole 45° label clears the axis. */
const rotatedDy = (length: number): number => Math.round(length * 0.355 + 12);

function rotatedLabelDy(categories: string[], drawn: string[][]): number {
  const length = Math.max(0, ...categories.map((c, i) => rotatedLength(c, drawn[i]!)));
  // Past the most room there is, a broken label's real length would only push it further out.
  return rotatedDy(rotatedMargin(length) > ROTATED_MARGIN_MAX ? Math.min(length, maxBandLabelWidth(categories)) : length);
}

const rotatedMargin = (length: number): number => 18 + length * 0.71;

/** Bottom margin to fit each band-label layout (vs the ~22px single-line default). A year axis in
 *  "rotate" mode draws flat (see tblBandXAxis), so it takes the single-line margin. */
export function bandLabelMarginBottom(categories: string[], mode: BandLabelMode, room?: BandRoom): number {
  const drawn = bandAxisLines(categories, mode, room);
  // A 45° label drops by ~sin(45)·width below the axis; reserve that (plus a little padding) so it
  // isn't clipped by the frame. Cap high enough for realistic long labels (~24 chars) — beyond that
  // the author should shorten the category or rely on pane titles rather than have a giant margin.
  if (mode === "rotate" && !isYearAxis(categories)) {
    return Math.round(Math.min(ROTATED_MARGIN_MAX, rotatedMargin(Math.max(0, ...categories.map((c, i) => rotatedLength(c, drawn[i]!))))));
  }
  const lines = maxLines(drawn);
  // Room for a second line, and for each more an author's own breaks make.
  if (mode === "wrap") return 36 + Math.ceil(Math.max(0, lines - 2) * TBL.size.axis);
  return 22 + Math.ceil((lines - 1) * TBL.size.axis);
}

// Approximate the rendered px width of a string at the axis font size. No canvas/DOM
// measurement (jsdom has none, and we need byte-stable headless output), so we use a
// per-character average-advance heuristic for Figtree: ~0.55em per character is a good
// fit for mixed-case label text at this size. Deterministic by construction.
const AVG_CHAR_EM = 0.55;
export function estimateLabelWidth(text: string, fontSize: number = TBL.size.axis): number {
  return text.length * fontSize * AVG_CHAR_EM;
}

/** Figtree's advance width (1/1000 em) at the category-label weight (500) for each printable ASCII
 *  character, U+0020 to U+007E, measured in Chromium with the embedded font. */
const FIGTREE_500_ADVANCE = [
  244, 302, 345, 629, 561, 793, 645, 212, 360, 360, 483, 626, 235, 414, 219, 401,
  643, 416, 564, 547, 624, 576, 569, 542, 614, 569, 266, 271, 626, 626, 626, 506,
  990, 687, 611, 722, 691, 591, 546, 756, 751, 276, 525, 625, 524, 849, 774, 779,
  586, 782, 631, 612, 561, 706, 701, 967, 632, 616, 638, 329, 401, 329, 559, 437,
  233, 516, 589, 542, 588, 548, 376, 591, 561, 240, 275, 500, 227, 857, 561, 580,
  594, 581, 349, 466, 384, 561, 530, 798, 492, 540, 488, 388, 257, 388, 595,
];
/** A category label's rendered width (px): Figtree's advances summed, kerning ignored; a character
 *  outside printable ASCII counts AVG_CHAR_EM. The widest line of a label with hard breaks. */
export function measuredLabelWidth(text: string, fontSize: number = TBL.size.axis): number {
  let widest = 0;
  for (const line of text.split("\n")) {
    let em = 0;
    for (const ch of line) {
      const code = ch.codePointAt(0) as number;
      em += code >= 32 && code < 127 ? (FIGTREE_500_ADVANCE[code - 32] as number) / 1000 : AVG_CHAR_EM;
    }
    widest = Math.max(widest, em * fontSize);
  }
  return widest;
}

/** Greedily word-wrap a label into as many lines as needed so each line's estimated width is
 *  ≤ `maxPx` (a single over-long word still gets its own line). Returns the lines joined by "\n"
 *  (Plot renders that as multi-line text). A label that already fits returns unchanged (no "\n"),
 *  so callers that only sometimes wrap stay byte-identical for the labels that don't.
 *
 *  An explicit "\n" in `label` is a HARD break: each line wraps on its own and the breaks are
 *  rejoined. The single /\s+/ split treated a newline as one more space, so a point-callout label
 *  authored with "\n" kept its breaks only while `maxWidth` was unset and silently lost them the
 *  moment it was set. A label with no "\n" never enters that branch, which is what keeps every
 *  other caller (category axis labels, the left gutter) byte-identical. */
export function wrapToWidth(
  label: string,
  maxPx: number,
  fontSize: number = TBL.size.axis,
): string {
  if (label.includes("\n")) {
    return label.split("\n").map((seg) => wrapToWidth(seg, maxPx, fontSize)).join("\n");
  }
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return label;
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (!cur || estimateLabelWidth(trial, fontSize) <= maxPx) cur = trial;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.join("\n");
}

/** Number of lines `label` wraps to at `maxPx` (≥ 1). */
export function labelLineCount(label: string, maxPx: number, fontSize: number = TBL.size.axis): number {
  return wrapToWidth(label, maxPx, fontSize).split("\n").length;
}

/** Padding (px) reserved between the wrapped category label and the bars in the left gutter. */
export const GUTTER_TEXT_PAD = 8;

/** Indent (px) of a sectioned chart's category labels under their flush-left section header: the
 *  table's member-row indent, so a sectioned chart reads like a table's row groups. The gutter grows
 *  by it (horizontalLeftGutter `indent`), so the label text keeps its unsectioned width and wrapping. */
export const SECTION_LABEL_INDENT = INDENT_STEP;

// Responsive LEFT GUTTER for horizontal bars: the y-axis category labels live in the left
// margin (left-justified at svg x=0), so the margin must be wide enough for the LONGEST
// label or it clips into the plot. Derived from the longest category at the axis font size
// (not a fixed constant), clamped to a sensible range so a single very long label doesn't
// swallow the whole canvas. `pad` reserves a small gap between the label and the bars.
export function horizontalLeftGutter(
  categories: string[],
  {
    pad = 10,
    min = TBL_MARGIN_LEFT,
    max = 240,
    fontSize = TBL.size.axis,
    indent = 0,
  }: { pad?: number; min?: number; max?: number; fontSize?: number; indent?: number } = {},
): number {
  const longest = categories.reduce((w, c) => Math.max(w, estimateLabelWidth(categoryText(c), fontSize)), 0);
  const estimated = Math.max(min, Math.min(max, longest + pad));
  // The estimate runs short on a short label of wide glyphs ("Gamma" is 45.5px at 13px, estimated
  // 35.75), so the label reached the plot. Floor the gutter at each one-line label's glyph-measured
  // width plus GUTTER_TEXT_PAD. A label that already had that room leaves the gutter unchanged; a
  // label the estimate wraps (it reaches `max`) is left to the wrap.
  const measured = categories.reduce((w, c) => {
    const text = categoryText(c);
    return estimateLabelWidth(text, fontSize) + pad > max ? w : Math.max(w, measuredLabelWidth(text, fontSize));
  }, 0);
  return Math.round(Math.max(estimated, Math.min(max, measured + GUTTER_TEXT_PAD)) + indent);
}

/** What the lines past the first of a chart's value ticks add to their row, or above a vertical chart's plot (px, whole so the
 *  frame stays on the pixel grid): 1em each. Every tick prints the chart's one prefix and suffix, so the
 *  height model and the builders both read it off the spec. */
export function valueTickExtraPx(spec: Pick<ChartSpec, "value_prefix" | "value_suffix">): number {
  const { prefix, suffix } = resolveValueAffixes(spec as ChartSpec);
  return tickLinesPx(`${prefix}${suffix}`);
}
/** The same for one tick's text. */
export const tickLinesPx = (text: string): number => Math.ceil((text.split("\n").length - 1) * TBL.size.axis);

const HVALUE_TICK_PX = 18; // one value-tick row (top)
/** Clear space between a section header's line and the rows around it (sectionGapPx/sectionHeaderLift). */
export const SECTION_HEADER_GAP = 10;
const HMARGIN_BOTTOM_TICKS = 26;
const HMARGIN_BOTTOM_BARE = 8;

/** Top/bottom margins for a horizontal bar-family chart (bar, stacked). The category axis is on the
 *  LEFT, so the bottom only fits the value-tick row — never the vertical chart's category-label
 *  margin, which is sized for rotated labels and leaves an empty band under the axis. The top fits
 *  the optional top tick row and, when sectioned, the first section header: `topHeaderLift` (set
 *  only when a first-section header is drawn) floors the margin so that header is never clipped.
 *  `tickExtra` (valueTickExtraPx) is added wherever a tick row stands. */
export function horizontalValueAxisMargins(
  xAxisTicks: "bottom" | "top" | "both" | undefined,
  { sectioned = false, topHeaderLift, tickExtra = 0 }: { sectioned?: boolean; topHeaderLift?: number; tickExtra?: number } = {},
): { marginTop: number; marginBottom: number } {
  const mode = xAxisTicks ?? "bottom";
  const topTicks = mode === "top" || mode === "both";
  return {
    marginTop: Math.max(
      (topTicks ? HVALUE_TICK_PX : 0) + SECTION_HEADER_GAP + (sectioned ? 12 : 8),
      topHeaderLift != null ? topHeaderLift + SECTION_HEADER_GAP : 0,
    ) + (topTicks ? tickExtra : 0),
    marginBottom: mode !== "top" ? HMARGIN_BOTTOM_TICKS + tickExtra : HMARGIN_BOTTOM_BARE,
  };
}

/** Category-label font size (px) for FACETED horizontal bars. Larger than the single-chart axis
 *  size so the labels read at the same prominence they would in a standalone chart (the faceted
 *  figure is much taller, which makes the default 10.5px look small). */
export const FACETED_CAT_LABEL_PX = 13;

/** Class stamped on every category-axis label mark (bar/stacked, both orientations, faceted and
 *  standalone alike) — a hook the live layer uses to find + accent the hovered category's label
 *  (bolding it) without matching on textContent (which can collide with a tick string). */
export const CAT_LABEL_CLASS = "tbl-cat-label";

// Band (categorical) y-axis for HORIZONTAL bars: one label per category at the band's
// left edge in the label margin (svg x=0), vertically centered on its band. No ticks.
// `marginLeft` is the (responsive) left gutter width; the label is pushed left by that
// amount so its `textAnchor:"start"` origin lands at svg x=0, flush with the title above.
export function tblBandYAxis(
  categories: string[],
  marginLeft: number = TBL_MARGIN_LEFT,
  fontSize: number = TBL.size.axis,
): Mark[] {
  // Wrap labels that would overflow the gutter onto multiple lines (prevents collision with the
  // bars). Labels that fit return unchanged (no "\n"), so non-wrapping output stays byte-identical.
  const maxPx = marginLeft - GUTTER_TEXT_PAD;
  const anyMultiline = categories.some((c) => wrapToWidth(c, maxPx, fontSize).includes("\n"));
  return [
    Plot.text(categories, {
      y: (d: string) => d,
      text: (d: string) => wrapToWidth(d, maxPx, fontSize),
      frameAnchor: "left",
      dx: -marginLeft,
      textAnchor: "start",
      fill: TBL.color.axis,
      fontSize,
      fontWeight: 500,
      className: CAT_LABEL_CLASS,
      // Center the wrapped block on the band only when multi-line (keeps single-line byte-identical).
      ...(anyMultiline ? { lineAnchor: "middle" as const } : {}),
    }),
  ];
}

/** Where `tblBandYAxis` or, `indent`ed in sections, `tblFacetGroupYAxis` draws each row's name. */
export function rowNames(categories: string[], marginLeft: number, fontSize: number, indent = 0): NameBox[] {
  return categories.map((cat) => {
    const lines = wrapToWidth(categoryText(cat), marginLeft - GUTTER_TEXT_PAD - indent, fontSize).split("\n");
    return { cat, box: linesInk(lines, centredBase(lines, fontSize), indent - marginLeft, measuredLabelWidth(lines.join("\n"), fontSize), fontSize) };
  });
}

// Group (category) labels for HORIZONTAL GROUPED bars: categories are the `fy` ROW FACETS
// (analog of tblBandXAxis(.., "fx") for vertical grouped, swapping fx→fy / bottom→left).
// Facet the text mark on `fy` (one label per row facet) and anchor it to the facet frame's
// LEFT edge, vertically CENTERED on the cluster (matches the vertical grouped convention:
// group labels are centered on their band). The label is pushed left by `marginLeft` so its
// `textAnchor:"start"` origin lands at svg x=0, flush with the title above.
export function tblFacetGroupYAxis(
  categories: string[],
  marginLeft: number = TBL_MARGIN_LEFT,
  fontSize: number = TBL.size.axis,
  /** SECTION_LABEL_INDENT on a sectioned chart (the gutter already includes it), else 0. */
  indent = 0,
): Mark[] {
  const rows = categories.map((c) => ({ c }));
  const maxPx = marginLeft - GUTTER_TEXT_PAD - indent;
  // `fy` is the row's key; the label is its display text (spec/section-key.ts).
  const anyMultiline = categories.some((c) => wrapToWidth(categoryText(c), maxPx, fontSize).includes("\n"));
  return [
    Plot.text(rows, {
      fy: (d: { c: string }) => d.c,
      text: (d: { c: string }) => wrapToWidth(categoryText(d.c), maxPx, fontSize),
      frameAnchor: "left",
      dx: -marginLeft + indent,
      textAnchor: "start",
      fill: TBL.color.axis,
      fontSize,
      fontWeight: 500,
      className: CAT_LABEL_CLASS,
      ...(anyMultiline ? { lineAnchor: "middle" as const } : {}),
    }),
  ];
}

// --- Sectioned horizontal category axis ---------------------------------------------------
// A sectioned category axis (columns.section) groups categories into contiguous sections along the
// `fy` band. The band itself holds only the categories; each non-first section is then moved down by
// a FIXED `sectionGapPx` after Plot renders (facet-chrome.ts spreadSections), so the gap holds the
// section's bold header and does not grow with the row pitch, as a run of empty band slots did. Every
// section header (first section included) is drawn via the single `tblSectionTopHeader` mark below,
// lifted `sectionHeaderLift` px above its section's first row.

/** Px a section break adds between the last row slot of one section and the first row slot of the
 *  next: one header line at the category font with SECTION_HEADER_GAP clear above and below it. */
export function sectionGapPx(catFont: number = FACETED_CAT_LABEL_PX): number {
  return 2 * SECTION_HEADER_GAP + catFont;
}
/** The section gap actually opened in a chart of a given plot height (its height less the top and
 *  bottom margins): `px`, unless the `nBreaks` gaps together would take more than half the plot —
 *  then they share that half equally, so the rows always keep at least half. Applied only to a
 *  HOST-supplied height (assemblePlot skips it under RenderOptions.heightFromModel); the engine's
 *  own height model always gives the rows at least as much as the gaps. */
export function fittedSectionGapPx(px: number, nBreaks: number, plotPx: number): number {
  return nBreaks > 0 ? Math.min(px, Math.max(0, plotPx) / (2 * nBreaks)) : px;
}
/** How far a section header's em-box top sits above its section's first row: the header line plus
 *  SECTION_HEADER_GAP clear below it. */
export function sectionHeaderLift(catFont: number): number {
  return SECTION_HEADER_GAP + catFont;
}

// A section header is faceted on its section's FIRST CATEGORY and lifted above that row via a
// negative dy: into the section gap, or for the first section into the (enlarged) top margin.
export function tblSectionTopHeader(
  header: { category: string; label: string },
  marginLeft: number = TBL_MARGIN_LEFT,
  lift = 14,
  fontSize: number = TBL.size.axis,
): Mark[] {
  return [
    Plot.text([header], {
      fy: (d: { category: string }) => d.category,
      text: (d: { label: string }) => d.label,
      frameAnchor: "top-left",
      dx: -marginLeft,
      dy: -lift,
      textAnchor: "start",
      fill: TBL.color.heading,
      fontSize,
      fontWeight: 700,
    }),
  ];
}

/** Make a Plot-produced SVG responsive: swap fixed width/height for a viewBox so it
 * scales to its container. (Used by the live, non-overflowing render path.) */
export function makeResponsive(svg: SVGSVGElement): SVGSVGElement {
  const w = +(svg.getAttribute("width") ?? "") || 720;
  const h = +(svg.getAttribute("height") ?? "") || 320;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("width", "100%");
  svg.removeAttribute("height");
  svg.style.maxWidth = "100%";
  svg.style.height = "auto";
  return svg;
}
