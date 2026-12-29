// Y-axis domain/tick computation + tick formatting. Pure; no DOM.
import { d3 } from "./vendor";
import type { ChartSpec, ChartType, ValueAffixes } from "../spec/types";
import type { PreparedRow } from "./marks/index";
import { applyValueAffixes, minMax } from "./util";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import { tickFractionDigits, tokenDecimals, valueLabelDecimals, type TokenOwner } from "./value-decimals";
import type { ValueAxisFormat } from "./number-words";

export interface YAxisResult {
  domain: [number, number];
  ticks: number[];
}

export interface ComputeYAxisOptions {
  includeZero?: boolean;
  tickCount?: number;
  /** Hard override: ignore yValues and lock to this exact domain (ticks computed
   * against it). Used to pin a chart family to a fixed range. */
  domain?: [number, number] | null;
}

/**
 * A y-domain's `[lower, upper]` NUMERIC bounds, whichever way round it runs.
 *
 * `yAxisPolicy: { min: 0, max: -3 }` is how a chart REVERSES its value axis (CFNAI and friends,
 * where more-negative is worse and belongs at the top). That resolves to a DESCENDING domain, which
 * is exactly what Plot wants — but it means `domain[0]` is the axis' visual BOTTOM, not its numeric
 * floor. Every comparison of a value against the domain must come through here; reading the pair as
 * `[lo, hi]` directly inverts silently on those charts (it clamped `shading` baselines to the far
 * edge, and dropped the zero rule from domains that straddle zero).
 */
export function domainBounds(domain: readonly [number, number]): [number, number] {
  return domain[0] <= domain[1] ? [domain[0], domain[1]] : [domain[1], domain[0]];
}

/** True when the value axis runs descending (a reversed axis, see `domainBounds`). A pixel offset
 *  meant to clear a mark's data-space end — a value label above a rising bar — has to point the
 *  OTHER way on such an axis, because "up in data space" is down in pixels. */
export function isReversedDomain(domain: readonly [number, number]): boolean {
  return domain[0] > domain[1];
}

/** The chart types whose marks span from a baseline (bars, bins, waterfall steps, areas). */
const BASELINE_TYPES: ReadonlySet<ChartType> = new Set<ChartType>(["bar", "stacked", "histogram", "waterfall", "area"]);

/** A value axis with no span (its two ends equal: every value zero, or `yAxisPolicy.min` equal to
 *  `max`) opened upward by 1, for the types drawn from a baseline; null when `domain` needs nothing.
 *  Plot draws a bar over the WHOLE frame on a scale whose ends are equal, whatever its value, so an
 *  all-zero waterfall or histogram painted full-height blocks. Opened, a zero draws at its true
 *  height, none, on a baseline at the foot of the plot. A type that draws positions (line, scatter,
 *  dot plot) keeps the collapsed axis: its points sit on their one value, mid-frame.
 *
 *  This is for the axis a chart DRAWS. A shared axis must be unioned from the unopened domains
 *  (PaneResult.yDomainCollapsed), or an all-zero pane would stretch its neighbours' axis to 1. */
export function openCollapsedDomain(domain: readonly [number, number], chartType: ChartType): [number, number] | null {
  if (domain[0] !== domain[1] || !BASELINE_TYPES.has(chartType)) return null;
  return [domain[0], loneOpenEnd(domain[0], 1, 1)];
}

export interface ResolveHardDomainOptions {
  /** `yAxisPolicy.min` — the axis' BOTTOM, which is its numeric ceiling when reversed. */
  min?: number;
  /** `yAxisPolicy.max` — the axis' TOP, which is its numeric floor when reversed. */
  max?: number;
  /** The chart type's own computed extent, always ascending (`computeBarYExtent` and friends). */
  auto?: { min: number; max: number };
  /** Values that must stay inside the frame — reference-marker levels, callout `y`s. */
  fold?: number[];
  /** `yAxisPolicy.tickCount` (default 5): sizes the step a lone bound's open end takes when the
   *  data leave nothing on the open side. */
  tickCount?: number;
  /** Called when a lone bound took the ascending fallback below, with the domain it replaced (the
   *  bound and fitted extent paired as they came: reversed or [b, b]). renderFigure's shared mode
   *  reads it (PaneResult.yDomainWithoutFallback) to decide the fallback on the figure's domain. */
  onLoneFallback?: (withoutFallback: [number, number]) => void;
}

/**
 * The hard value-axis domain for a chart: the author's pinned bounds, an auto extent for whichever
 * end they left open, and fold values widening it so a reference marker stays visible. Returns null
 * when nothing pins or fits the axis, which is the caller's signal to auto-fit from the data.
 *
 * Reversal (`min > max`) is preserved: the arithmetic runs on the domain's NUMERIC bounds and
 * re-orients at the end, so a fold value can widen a reversed domain but never flip or collapse it.
 * The per-type copies of this logic all did `Math.max(policy.max, ...folds)`, which read -0.7 as
 * above -4 and painted bars off the top of the canvas.
 *
 * The floor/ceiling asymmetry below is pre-existing behavior, kept exactly: a fold beyond the pinned
 * CEILING widens it, a pinned FLOOR is authoritative. It keeps ascending output byte-identical.
 *
 * A LONE bound (`min` or `max`, the other unset) is always read as ascending (CONFIG-SPEC: "`min`
 * alone, or `max` alone, is read as ascending"). When nothing fitted (the data, any 0 base or label
 * headroom the chart type folds into `auto`, the fold values) lies on the open side of it, the open
 * end is placed one step past the bound (`loneOpenEnd`): d3's tick step at `tickCount` across the
 * span from the fitted extent to the bound, or 1 if that span is empty. Without this the pin and the
 * data's far end were paired as they came and a bound past all of the data reversed the axis. Only
 * that case changes: a both-bound or no-bound domain, and a lone bound with anything fitted on its
 * open side, resolve exactly as before. CONFIG-SPEC promises only "ascending, pinned end at the
 * bound, open end past it", so the step itself is free to change.
 */
export function resolveHardDomain({
  min,
  max,
  auto,
  fold,
  tickCount = 5,
  onLoneFallback,
}: ResolveHardDomainOptions): [number, number] | null {
  const reversed = min != null && max != null && min > max;
  const pinnedLo = reversed ? max : min;
  const pinnedHi = reversed ? min : max;
  const folds = (fold ?? []).filter(Number.isFinite);

  const lo = pinnedLo ?? (auto ? Math.min(auto.min, ...folds) : null);
  const hiBase = pinnedHi ?? auto?.max;
  if (lo == null || hiBase == null) return null;
  const hi = Math.max(hiBase, ...folds);

  const lone = (min == null) !== (max == null);
  if (lone && auto && !(lo < hi)) {
    // The bound and the fitted extent it would have replaced, as one span.
    const bound = min ?? hi;
    const spanLo = Math.min(bound, auto.min, ...folds);
    const spanHi = Math.max(bound, auto.max, ...folds);
    const step = spanHi > spanLo ? d3.tickStep(spanLo, spanHi, tickCount) : 1;
    onLoneFallback?.([lo, hi]);
    return min != null ? [lo, loneOpenEnd(lo, 1, step)] : [loneOpenEnd(hi, -1, step), hi];
  }

  return reversed ? [hi, lo] : [lo, hi];
}

/** The open end `step` past a lone `bound` (`dir` +1 above a min, -1 below a max), made to move and
 *  to stay finite (Ruling 74). A step that does not move the end by four ulps of the bound (0 from
 *  d3 at subnormal magnitudes, 1 lost to rounding at 1e20) becomes the larger of 1 and those four
 *  ulps; an end past ±Number.MAX_VALUE (the span overflowed, so the step is Infinity) is clamped to
 *  it. The schema keeps a bound within ±1e300, so the clamped end is always past it. */
function loneOpenEnd(bound: number, dir: 1 | -1, step: number): number {
  const minMove = 4 * Math.max(Number.MIN_VALUE, Math.abs(bound) * Number.EPSILON);
  let open = bound + dir * step;
  if (!(Math.abs(open - bound) >= minMove)) open = bound + dir * Math.max(1, minMove);
  return Number.isFinite(open) ? open : dir * Number.MAX_VALUE;
}

/** The y extent `computeYAxis` fits when it is given no domain: the finite values' [min, max],
 *  widened to 0 under `includeZero`. Null when nothing is finite. Shared with the lone-bound path in
 *  renderPane, whose open end must be fitted exactly as an unpinned axis is. */
export function fittedExtent(
  yValues: Array<number | null | undefined>,
  includeZero: boolean,
): { min: number; max: number } | null {
  const nums = yValues.map((v) => +(v as number)).filter(Number.isFinite);
  if (!nums.length) return null;
  let [lo, hi] = d3.extent(nums) as [number, number];
  if (includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  return { min: lo, max: hi };
}

/** `domain` nice'd outward at `tickCount` exactly as computeYAxis nices a supplied domain, without
 *  computing ticks (d3 cannot tick some domains a lone bound's fallback replaces, e.g. subnormal). */
export function niceDomain(domain: [number, number], tickCount: number): [number, number] {
  return d3.scaleLinear().domain(domain).nice(tickCount).domain() as [number, number];
}

/** A value axis with room inside the plot for labels past the bars' ends (marks/outer-label.ts), or null when it
 *  has it already or neither end may move. Only a free end moves (`can`), and the low one only below zero:
 *  running on under its zero baseline lifts every bar, which only a label marked `belowZero`, that would stand on the
 *  category names, is worth. A label takes at most half the axis. */
export function roomForOuterLabels(
  domain: [number, number],
  labels: ReadonlyArray<{ value: number; toward: "larger" | "smaller"; reach: number; belowZero?: boolean }>,
  spanPx: number,
  can: { raise: boolean; lower: boolean },
  tickCount: number,
): { domain: [number, number]; ticks: number[] } | null {
  if (!(domain[0] < domain[1]) || !(spanPx > 0)) return null;
  let [lo, hi] = domain;
  for (let k = 0; k < 6; k++) {
    let [needLo, needHi] = [lo, hi];
    for (const { value, toward, reach, belowZero } of labels) {
      const share = Math.min(reach / spanPx, 0.5);
      if (toward === "larger" && can.raise) needHi = Math.max(needHi, (value - lo * share) / (1 - share));
      if (toward === "smaller" && can.lower && (lo < 0 || belowZero)) needLo = Math.min(needLo, (value - hi * share) / (1 - share));
    }
    const eps = (hi - lo) * 1e-9;
    if (needHi <= hi + eps && needLo >= lo - eps) break;
    const step = d3.tickStep(needLo, needHi, tickCount);
    if (needHi > hi + eps) hi = Math.ceil(needHi / step - 1e-9) * step;
    if (needLo < lo - eps) lo = Math.floor(needLo / step + 1e-9) * step;
  }
  if (lo === domain[0] && hi === domain[1]) return null;
  return { domain: [lo, hi], ticks: d3.scaleLinear().domain([lo, hi]).ticks(tickCount) };
}

/** Compute a "nice" y-domain + tick array up front so gridlines and labels can be
 * rendered as explicit marks with full positioning control. */
export function computeYAxis(
  yValues: Array<number | null | undefined>,
  { includeZero = false, tickCount = 5, domain = null }: ComputeYAxisOptions = {},
): YAxisResult {
  if (domain) {
    const scale = d3.scaleLinear().domain(domain).nice(tickCount);
    return { domain: scale.domain(), ticks: scale.ticks(tickCount) };
  }
  const fitted = fittedExtent(yValues, includeZero);
  if (!fitted) return { domain: [0, 1], ticks: [0, 1] };
  const scale = d3.scaleLinear().domain([fitted.min, fitted.max]).nice(tickCount);
  return { domain: scale.domain(), ticks: scale.ticks(tickCount) };
}

/** Headroom factor: extra vertical clearance above the tallest bar so value labels clear.
 *  1.08 when a stacked chart draws a net total as text above the bars (stacked, no negatives,
 *  netDisplay resolves to "text"). 1.05 otherwise. */
const HEADROOM_DEFAULT = 1.05;
const HEADROOM_NET_TEXT = 1.08;

/** Guard a bar/stacked value extent against the degenerate all-zero case: when every in-scope
 *  value is 0 the raw extent collapses to [0, 0], which makes the value scale singular and paints
 *  full-height bars (bars are sized from real _y=0, but a [0,0] domain has no baseline to sit on).
 *  Floor the axis RANGE to [0, 1] so the scale is finite and a flat 0 line renders; bars stay
 *  zero-height because Plot draws them from their real _y (0), independent of this floor. */
function floorDegenerateExtent(ext: { min: number; max: number }): { min: number; max: number } {
  return ext.min === 0 && ext.max === 0 ? { min: 0, max: 1 } : ext;
}

/**
 * Compute the y-domain extent for bar/stacked charts.
 *
 * Returns `{ min, max }` ready to pass as `domain` to `computeYAxis`. Guarantees zero is
 * within range (mandatory baseline). Applies value-label headroom to the positive side only.
 *
 * @param data   Prepared rows (the engine's in-memory shape after parseX).
 * @param spec   Full chart spec (reads `barStack` options).
 * @param chartType  "bar" or "stacked".
 */
export function computeBarYExtent(
  data: PreparedRow[],
  spec: ChartSpec,
  chartType: ChartType,
): { min: number; max: number } {
  // Guard: empty data → safe default.
  const nums = data.map((r) => r._y).filter((v): v is number => Number.isFinite(v as number));
  if (!nums.length) return { min: 0, max: 1 };

  if (chartType === "bar") {
    // Grouped bar: bars rise/fall from zero; extent over raw _y values.
    const [numsMin, numsMax] = minMax(nums);
    const dataMax = Math.max(0, numsMax);
    const dataMin = Math.min(0, numsMin);
    return floorDegenerateExtent({ min: dataMin, max: dataMax * HEADROOM_DEFAULT });
  }

  // chartType === "stacked"

  // 100%-normalized: all bars fill 0–100 %, no dynamic extent needed.
  if (spec.barStack?.normalize === true) {
    return { min: 0, max: 100 };
  }

  // Stacked: compute, per category (_xc), the positive sum and negative sum of _y
  // across all series in that category.
  const posSumByCategory = new Map<string, number>();
  const negSumByCategory = new Map<string, number>();

  for (const row of data) {
    const cat = row._xc ?? "";
    const y = row._y;
    if (!Number.isFinite(y as number) || y == null) continue;
    if (y >= 0) {
      posSumByCategory.set(cat, (posSumByCategory.get(cat) ?? 0) + y);
    } else {
      negSumByCategory.set(cat, (negSumByCategory.get(cat) ?? 0) + y);
    }
  }

  const posMax = posSumByCategory.size
    ? Math.max(0, minMax(posSumByCategory.values())[1])
    : 0;
  const negMin = negSumByCategory.size
    ? Math.min(0, minMax(negSumByCategory.values())[0])
    : 0;

  const hasNegatives = negMin < 0;

  // Determine headroom: 1.08 when a net total is displayed as text above the stack
  // (stacked, no negatives, netDisplay resolves to "text" — either explicit "text" or
  // "auto" which defaults to "text" when all values are non-negative).
  // A THIRD derivation of "does the net render as text", alongside src/spec/bar-stack.ts's
  // resolveNetMode (and scales.ts's own historical shape here, predating that module). It
  // deliberately does NOT call resolveNetMode: that function forces "none" whenever
  // `barStack.normalize` is set, so a normalized all-positive stack would lose its 1.08 headroom —
  // but this exact combination is already baked into published goldens. Unifying the two would move
  // them. Left diverging on purpose; do not "fix" by swapping in resolveNetMode.
  const netDisplay = spec.barStack?.netDisplay ?? "auto";
  const netIsText =
    !hasNegatives &&
    (netDisplay === "text" || netDisplay === "auto");
  const headroom = netIsText ? HEADROOM_NET_TEXT : HEADROOM_DEFAULT;

  return floorDegenerateExtent({
    min: Math.min(0, negMin),
    max: posMax * headroom,
  });
}

/** Fraction of the data span added as breathing room on each side of a dumbbell's value axis, so
 *  the extreme dots don't sit flush against the frame. */
const DUMBBELL_PAD_FRACTION = 0.05;

/**
 * Value-axis extent for a dumbbell (connected dot plot). Unlike bars, dots are POSITIONS not
 * magnitudes-from-zero, so the axis fits the data extent and does NOT force zero in — a 2%..35%
 * rate view keeps its useful range. Zero is included only when the data genuinely crosses it
 * (some dots negative, some positive), which the padded [min, max] span already covers; the mark
 * draws a zero rule in that case. Padded on both sides for breathing room; a zero-span set
 * (all dots equal, including all-zero) still returns a finite, non-degenerate range.
 */
export function computeDumbbellValueExtent(
  values: Array<number | null | undefined>,
): { min: number; max: number } {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return { min: 0, max: 1 };
  const [lo, hi] = minMax(nums);
  const span = hi - lo;
  // Zero-span (all dots equal): pad off the value's magnitude so the axis is finite, or ±1 at 0.
  const pad = span > 0 ? span * DUMBBELL_PAD_FRACTION : Math.abs(hi) * DUMBBELL_PAD_FRACTION || 1;
  return { min: lo - pad, max: hi + pad };
}

export type WaterfallKind = "delta" | "total" | "skip" | "branch";

/** One resolved waterfall step, in DATA (= category declaration) order. `base`/`top` are the
 *  bar's value-axis extent (bottom/top); `level` is the running cumulative AFTER this step (the
 *  value the running-total label and the outgoing connector sit at); `before` is the running
 *  value entering the step. Skip steps carry no bar (`base === top === before`). */
export interface WaterfallStep {
  row: PreparedRow;
  cat: string;
  kind: WaterfallKind;
  /** The step's own value: the signed delta (delta, branch), the absolute level (total), 0 (skip). */
  delta: number;
  base: number;
  top: number;
  level: number;
  before: number;
  /** True when the bar grows in the positive direction (delta ≥ 0, or a non-negative total) —
   *  drives label placement (above) vs a falling bar (below). */
  rise: boolean;
}

/** Reads the `_kind` field set from `columns.kind` (delta/total/skip/branch; empty ⇒ delta). */
function kindOf(row: PreparedRow): WaterfallKind {
  const k = ((row._kind as string | undefined) ?? "").trim();
  return k === "total" || k === "skip" || k === "branch" ? k : "delta";
}

/**
 * Walk a waterfall's rows in order, accumulating the running cumulative into per-step geometry.
 * PURE. Shared by the value-axis extent (`computeWaterfallYExtent`) and the mark builder so the
 * axis and the bars agree exactly.
 *
 * - delta: bar spans `running → running + value`; `running += value`.
 * - total: an explicit value rebases (`running := value`, bar `0 → value`); a blank value draws
 *   the auto running total (bar `0 → running`) and leaves `running` unchanged.
 * - skip: no bar; `running` unchanged (a downstream connector bridges the slot).
 * - branch: a bar `running → running + value` like a delta, but `running` is NOT advanced, so the
 *   next step builds from the same total (a side path off the main walk).
 */
export function computeWaterfallSteps(data: PreparedRow[]): WaterfallStep[] {
  let running = 0;
  const steps: WaterfallStep[] = [];
  for (const row of data) {
    const cat = (row._xc ?? row.time ?? "") as string;
    const kind = kindOf(row);
    if (kind === "skip") {
      steps.push({ row, cat, kind, delta: 0, base: running, top: running, level: running, before: running, rise: true });
      continue;
    }
    const before = running;
    if (kind === "total") {
      const v = row._y;
      const level = v == null || !Number.isFinite(v) ? running : (v as number);
      running = level;
      steps.push({ row, cat, kind, delta: level, base: Math.min(0, level), top: Math.max(0, level), level, before, rise: level >= 0 });
      continue;
    }
    const v = Number.isFinite(row._y as number) ? (row._y as number) : 0;
    const after = before + v;
    if (kind !== "branch") running = after;
    steps.push({ row, cat, kind, delta: v, base: Math.min(before, after), top: Math.max(before, after), level: after, before, rise: v >= 0 });
  }
  return steps;
}

/** Value-axis extent for a waterfall: spans the whole cumulative PATH (every bar's base/top,
 *  including total bars) plus zero, with label headroom on whichever side(s) carry data. */
export function computeWaterfallYExtent(data: PreparedRow[]): { min: number; max: number } {
  const vals: number[] = [0];
  for (const s of computeWaterfallSteps(data)) {
    if (s.kind === "skip") continue;
    vals.push(s.base, s.top);
  }
  const [lo, hi] = minMax(vals);
  return {
    min: lo < 0 ? lo * HEADROOM_NET_TEXT : lo,
    max: hi > 0 ? hi * HEADROOM_NET_TEXT : hi,
  };
}

/**
 * Value-axis extent of the geometry a chart type actually PAINTS — no label headroom, no breathing
 * pad. The `compute*Extent` helpers above answer "how big should the axis be?", so they add padding;
 * this answers "what will overflow the frame if the axis is narrower than the data?", which must be
 * padding-free or the clip gate (see assemblePaneResult) would fire on charts whose data fits and only their
 * headroom doesn't — churning the DOM (Plot's `clip` wraps the mark in an extra <g>) for no visual gain.
 *
 * Every chart type is covered. A new one needs a case here plus `...clipOpt` on its marks, or it
 * silently stops clipping — returning null is how a type opts out, not a default.
 */
/** Cumulative stack tops/bottoms per x — positives stack up from zero, negatives down — with zero
 *  always included because the stack is drawn from it. Shared by stacked bars and areas, which
 *  differ only in how an x is keyed. An area's axis (renderPane) and its clip gate (below) both
 *  read it, keyed by `areaStackKey`, so the two cannot disagree about one stack. */
export function stackedExtent(
  data: PreparedRow[],
  keyOf: (r: PreparedRow) => string,
): { min: number; max: number } | null {
  const posSum = new Map<string, number>();
  const negSum = new Map<string, number>();
  for (const r of data) {
    if (!Number.isFinite(r._y as number)) continue;
    const key = keyOf(r);
    const y = r._y as number;
    const into = y >= 0 ? posSum : negSum;
    into.set(key, (into.get(key) ?? 0) + y);
  }
  if (!posSum.size && !negSum.size) return null;
  return {
    min: negSum.size ? Math.min(0, minMax(negSum.values())[0]) : 0,
    max: posSum.size ? Math.max(0, minMax(posSum.values())[1]) : 0,
  };
}

/** The x an area stacks a row at: its PARSED coordinate (one of `_xd`/`_xn`/`_xc`, whichever the
 *  x-adapter set), which is what Plot's stack transform groups on. Keying by the raw cell split one
 *  numeric x spelled "1" and "1.0" into two stacks, so the axis missed the drawn stack's extent. */
export function areaStackKey(r: PreparedRow): string {
  if (r._xd instanceof Date) return `d${r._xd.getTime()}`;
  if (r._xn != null) return `n${r._xn}`;
  return `c${r._xc ?? ""}`;
}

export function computeDrawnValueExtent(
  data: PreparedRow[],
  spec: ChartSpec,
  chartType: ChartType,
): { min: number; max: number } | null {
  const finite = (v: unknown): v is number => Number.isFinite(v as number);

  if (chartType === "line" || chartType === "scatter" || chartType === "dotplot") {
    // Positions, not magnitudes: no zero baseline, no padding. CI band bounds count as painted
    // geometry on a line; the point types have no bands, so those fields are simply absent.
    const vals: number[] = [];
    for (const r of data) {
      if (finite(r._y)) vals.push(r._y as number);
      if (finite(r._lo)) vals.push(r._lo as number);
      if (finite(r._hi)) vals.push(r._hi as number);
    }
    if (!vals.length) return null;
    const [min, max] = minMax(vals);
    return { min, max };
  }

  if (chartType === "histogram") {
    // Bin heights, drawn from zero. `_y` is already the (possibly normalized) height.
    const vals = data.map((r) => r._y).filter(finite);
    if (!vals.length) return null;
    const [lo, hi] = minMax(vals);
    return { min: Math.min(0, lo), max: Math.max(0, hi) };
  }

  if (chartType === "bar") {
    // Every bar spans 0 → value, so zero is always painted.
    const vals = data.map((r) => r._y).filter(finite);
    if (!vals.length) return null;
    const [lo, hi] = minMax(vals);
    return { min: Math.min(0, lo), max: Math.max(0, hi) };
  }

  if (chartType === "stacked") {
    if (spec.barStack?.normalize === true) return { min: 0, max: 100 };
    // Stacked bars key on the category band. Mirrors computeBarYExtent's stacking, minus headroom.
    return stackedExtent(data, (r) => r._xc ?? "");
  }

  if (chartType === "area") {
    // Same cumulative-top geometry as a stacked bar, keyed on the x Plot stacks an area on.
    return stackedExtent(data, areaStackKey);
  }

  if (chartType === "dumbbell") {
    // Dots are POSITIONS, not magnitudes from zero, so zero is not part of the painted geometry
    // (see computeDumbbellValueExtent) — and no padding here, unlike that one.
    const vals = data.map((r) => r._y).filter(finite);
    if (!vals.length) return null;
    const [min, max] = minMax(vals);
    return { min, max };
  }

  if (chartType === "waterfall") {
    // The painted geometry is every bar's base/top along the cumulative path, plus the zero baseline.
    const vals: number[] = [0];
    for (const s of computeWaterfallSteps(data)) {
      if (s.kind === "skip") continue;
      vals.push(s.base, s.top);
    }
    const [min, max] = minMax(vals);
    return { min, max };
  }

  return null;
}

/** Decimal places for a waterfall's value text: an explicit `valueLabels.decimals` wins; else the
 *  minimum precision the data needs (capped at 2), computed across BOTH the step deltas AND the
 *  running totals so the hover delta and the always-on running-total label always agree. */
export function waterfallValueDecimals(data: PreparedRow[], explicit?: number, scale?: (v: number) => number): number {
  if (explicit != null) return explicit;
  const vals: number[] = [];
  for (const s of computeWaterfallSteps(data)) {
    if (s.kind === "skip") continue;
    // `scale`: the labels print in `axis_units` (number-words.ts valueAxisFormat), so their
    // precision is counted in it.
    vals.push(scale ? scale(s.delta) : s.delta, scale ? scale(s.level) : s.level);
  }
  return valueLabelDecimals(vals);
}

/** A tick formatter that uses the minimum decimal precision needed across the whole
 * tick array — no ".0" when every tick is an integer; one decimal when ticks step by
 * 0.5; etc. Wraps each tick in the chart's value affixes (e.g. "%", "$"). `group` (the spec's
 * `thousands_separator`) puts a comma between each three integer digits: `2,000`, not `2000`.
 * `axis` (number-words.ts valueAxisFormat: `axis_units`, `axis_decimals`) prints each tick in the
 * axis's unit, counts the precision there, at least `axis_decimals` places, grouped under
 * `axis_units`; absent, the formatter is as it was. */
export function makeTickFormatter(
  ticks: number[],
  affixes: ValueAffixes = { prefix: "", suffix: "" },
  group = false,
  axis?: ValueAxisFormat,
): (d: number) => string {
  if (axis) {
    const frac = Math.max(axis.minDecimals, tickFractionDigits(ticks.map(axis.scale)));
    const grouped = group || axis.group;
    return (d: number) => {
      if (!Number.isFinite(d)) return "";
      const s = axis.scale(d).toFixed(frac);
      return applyValueAffixes(grouped ? groupThousands(s) : s, affixes);
    };
  }
  const maxFrac = tickFractionDigits(ticks);
  return (d: number) => {
    if (!Number.isFinite(d)) return "";
    const s = d.toFixed(maxFrac);
    return applyValueAffixes(group ? groupThousands(s) : s, affixes);
  };
}

/** What an annotation's `{value}` prints with no `value_format`: the ticks' affixes, unit and grouping, at its own
 *  decimals (tokenDecimals), so a value finer than the ticks is not rounded to them. */
export function makeValueTokenFormatter(
  owner: TokenOwner,
  ticks: number[],
  affixes: ValueAffixes,
  group: boolean,
  axis: ValueAxisFormat | undefined,
  labelDecimals: number | undefined,
): (d: number) => string {
  const scale = axis?.scale ?? ((v: number) => v);
  const tickDecimals = Math.max(axis?.minDecimals ?? 0, tickFractionDigits(ticks.map(scale)));
  const grouped = group || axis?.group === true;
  return (d: number) => {
    if (!Number.isFinite(d)) return "";
    const v = scale(d);
    const s = v.toFixed(tokenDecimals(v, owner, tickDecimals, labelDecimals));
    return applyValueAffixes(grouped ? groupThousands(s) : s, affixes);
  };
}

/** `"-12345.6"` → `"-12,345.6"`: commas in the integer digits of a `toFixed` string. Pure string
 *  work, not `toLocaleString`, so the output never depends on the host's locale. */
export function groupThousands(fixed: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(fixed);
  if (!m) return fixed;
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}

/** The grouping an annotation `{value}` takes where the tick formatter does not print it
 *  (spec/annotations.ts): `groupThousands` under `thousands_separator`, else none. `"y"` is a
 *  `yAxis` or `points` value through its `value_format`; `"x"` an `xAxis` marker's (its `value_format` number and, with none,
 *  its raw `x`), grouped only where x is the value axis (a horizontal bar, stack or dumbbell). A
 *  numeric x is not a value. */
export function annotationValueGrouping(
  spec: ChartSpec,
  axis: "x" | "y",
): ((fixed: string) => string) | undefined {
  if (spec.thousands_separator !== true) return undefined;
  return axis === "y" || valueAxisIsX(spec) ? groupThousands : undefined;
}
