// Stacked bar mark builder. Produces full-fidelity stacked bars per the Style-Guide
// `bar-stacked.md`: cumulative (all-positive) and diverging (mixed sign) stacks,
// categorical or monochromatic color, net-total markers (text-above for cumulative,
// black-stroked white dot + signed label for diverging), 100%-normalized stacks, and
// optional in-segment value labels with a pixel-height suppression rule. Vertical is the
// primary path; horizontal mirrors with barX/swapped channels.
//
// Unlike grouped bars (bar.ts), stacked bars use a SINGLE band x-scale with Plot's
// stacking (one bar per category, segmented by series) — NO `fx` faceting — so
// the A6.5 facet chrome does not apply. The exception is a SECTIONED horizontal stack
// (`columns.section`), which puts its category rows on `fy` like a sectioned bar (see
// category-band.ts and `rowChannels` below). The generic chrome (gridlines, y-labels, zero
// baseline, category x-labels) is added by assemblePlot; the adapter already labels the
// categories on `x`, so this builder leaves xAxisMarks undefined for the vertical path.
//
// Stack ORDER (top risk, verified empirically against Plot 0.6.16 — see task A7 report):
// Plot's DEFAULT stack order (no `order`/`reverse` option) places the FIRST-declared
// series at the bottom of the positive sub-stack (just above 0) and stacks subsequent
// series upward in declaration order; negatives stack downward from 0 in declaration
// order (first-declared negative just below 0). That is exactly the Style-Guide rule, so
// we pass NO order/reverse option and rely on data being supplied in declaration order.
// Gapped stacks use explicit endpoints from that same row-order accumulation, shared with ink.
import { Plot } from "../vendor";
import { markerInk } from "../marker-ink";
import { TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT, TBL_VALUE_LABEL } from "../theme";
import { CAP_EM, DESCENDER_EM } from "../callout-placement";
import { domainBounds, groupThousands, isReversedDomain } from "../scales";
import { valueLabelDecimals } from "../value-decimals";
import { valueAxisFormat, type ValueAxisFormat } from "../number-words";
import {
  tblBandYAxis,
  rowNames,
  SECTION_LABEL_INDENT,
  horizontalValueAxisMargins,
  measuredLabelWidth,
  valueTickExtraPx,
  FACETED_CAT_LABEL_PX,
  CAT_LABEL_CLASS,
} from "../axes";
import { monoScale } from "../palette";
import { inkOver } from "../callout-ink";
import { isHatchChar, resolveHatch } from "../hatch";
import { applyValueAffixes, resolveValueAffixes, applyValueLabelHook } from "../util";
import type { ValueAffixes } from "../../spec/types";
import type { ChartSpec } from "../../spec/types";
import { ownValue } from "../../spec/own-key";
import { resolveNetMode, drawsNetDots, stackedSegmentLabelsShown } from "../../spec/bar-stack";
import type { DrawnDot } from "./drawn-dots";
import type { ValueBar, ValueLabel, ValueLabelLayer } from "../label-ink";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";
import { BOLD, firstBaseline, joinLines, lineCount, sidewaysReach, verticalOffset, verticalReach, wrapLabel, type OuterLabel } from "./outer-label";
import { TOTAL_SERIES_KEY } from "../series-keys";
import { categoryBand, encounterCategories, fyCategoryBandLayer, bandGutter, HSTACK_BAND_PADDING, VBAND_PADDING_INNER, VBAND_PADDING_OUTER } from "./category-band";
import { rowEmissionOrder } from "./emission-order";
import { stackRank as stackRankOf } from "./stack-order";

// The one inner `y` slot of a sectioned stack's fy row (each category row holds one bar).
const SINGLE_SLOT = "_v";

// Plot className on the net-dot mark group, so a post-render `tagging` pass can find its
// <circle> elements and stamp them with TOTAL_SERIES_KEY.
export const NET_DOT_CLASS = "tbl-net-marker";

// Net-dot radius: standalone chart, and a smaller radius for (narrow) small-multiples panes.
export const NET_DOT_R = 8;
export const NET_DOT_PANE_R = 5.6;
export const NET_DOT_STROKE_W = 2;
/** The height a standalone chart's net dot takes on its row (px): its diameter plus its outline. The
 *  height model (figure.ts) floors a fitted row pitch on it. Row-sized charts are never panes. */
export const NET_DOT_ROW_PX = 2 * NET_DOT_R + NET_DOT_STROKE_W;

/** Whether any in-scope value is negative: the one data input to resolveNetMode. */
function hasNegativeValues(data: PreparedRow[]): boolean {
  return data.some((r) => Number.isFinite(r._y as number) && (r._y as number) < 0);
}

/** Whether a stack over `data` (its in-scope rows, as the builder receives them) draws net dots, given
 *  the chart's drawn series count. The builder decides with this, and so does the height model (via
 *  pane.ts singleChartDrawsNetDots), so a fitted row pitch is floored for exactly the dots drawn. */
export function netDotsDrawn(spec: ChartSpec, data: PreparedRow[], seriesCount: number): boolean {
  return drawsNetDots(resolveNetMode(spec, hasNegativeValues(data)), seriesCount);
}

// Below this pixel height a segment value-label can't fit cleanly — drop it
// (bar-stacked.md §7, slide half-scale 25px threshold).
const SEGMENT_LABEL_MIN_PX = 25;
const SEGMENT_LABEL_PX = 10;
/** Weight 600's width over measuredLabelWidth's 500. */
const SEMIBOLD = 1.04;

/** The part of a segment (data units, low to high) inside the axis' ends, empty when none is, or null when the
 *  axis does not cut it. */
function drawnPart([a, b]: [number, number], [lo, hi]: [number, number]): [number, number] | null {
  const eps = (hi - lo) * 1e-9;
  return a < lo - eps || b > hi + eps ? [Math.max(a, lo), Math.min(b, hi)] : null;
}

// Plot className on the in-segment value-label mark, so the post-render segmentGap pass can find
// those <text> elements — and only those — to re-centre them on the segments it shrinks. Matching
// them by position alone would also catch an annotation label that happened to land inside a bar.
const SEGMENT_LABEL_CLASS = "tbl-segment-label";

/** `names` split by the sign of each series' SUMMED value over `rows` (negative below 0, else
 *  positive), each half in `names` order. */
function splitBySign(names: string[], rows: readonly PreparedRow[]): { negs: string[]; poss: string[] } {
  const sumBySeries = new Map<string, number>();
  for (const r of rows) {
    const y = r._y;
    if (!Number.isFinite(y as number) || y == null) continue;
    sumBySeries.set(r.series, (sumBySeries.get(r.series) ?? 0) + (y as number));
  }
  const negative = (s: string): boolean => (sumBySeries.get(s) ?? 0) < 0;
  return { negs: names.filter(negative), poss: names.filter((s) => !negative(s)) };
}

/** A pure value-label formatter (no toLocaleString/locale, so goldens stay byte-stable): minimum
 *  decimal precision across the rendered values. `keepMinus` writes a negative value's "-" as
 *  formatValue (the hover card) and the waterfall labels do, outside any prefix ("-$15"); without
 *  it every value prints as its magnitude, which suits a segment label, whose side of zero already
 *  carries the sign. Exported for test/value-decimals.test.ts. */
export function makeValueFormatter(
  values: number[],
  affixes: ValueAffixes,
  keepMinus: boolean,
  decimals?: number,
  group = false,
  axis?: Pick<ValueAxisFormat, "scale" | "group">,
): (d: number) => string {
  if (axis) {
    // `axis_units` (number-words.ts valueAxisFormat): each label in the axis's unit, grouped, its
    // precision counted there. `axis_decimals` is the ticks', not the labels' (`valueLabels.decimals`).
    const frac = valueLabelDecimals(values.map(axis.scale), decimals);
    const grouped = group || axis.group;
    return (d: number) => {
      if (!Number.isFinite(d)) return "";
      const s = axis.scale(keepMinus ? d : Math.abs(d)).toFixed(frac);
      return applyValueAffixes(grouped ? groupThousands(s) : s, affixes);
    };
  }
  // Fixed precision when set; else the minimum the data needs, capped (value-decimals.ts).
  const maxFrac = valueLabelDecimals(values, decimals);
  return (d: number) => {
    if (!Number.isFinite(d)) return "";
    const s = (keepMinus ? d : Math.abs(d)).toFixed(maxFrac);
    return applyValueAffixes(group ? groupThousands(s) : s, affixes);
  };
}

/** The decimals a stack's printed labels take, segments and net totals together; undefined where it prints none. */
export function stackLabelDecimals(data: readonly PreparedRow[], spec: ChartSpec, pane: boolean): number | undefined {
  const netMode = resolveNetMode(spec, hasNegativeValues(data as PreparedRow[]));
  const segments = stackedSegmentLabelsShown(spec, netMode, pane);
  const nets = netMode === "text" && !pane;
  if (!segments && !nets) return undefined;
  const fixed = spec.valueLabels?.decimals;
  if (fixed != null) return fixed;
  const scale = valueAxisFormat(spec)?.scale ?? ((v: number) => v);
  const own: number[] = [];
  const netOf = new Map<string, number>();
  for (const r of data) {
    if (r._y == null || !Number.isFinite(r._y)) continue;
    own.push(scale(r._y));
    netOf.set(r._xc ?? "", (netOf.get(r._xc ?? "") ?? 0) + r._y);
  }
  // Each set counted alone, as its own formatter counts it.
  return Math.max(segments ? valueLabelDecimals(own) : 0, nets ? valueLabelDecimals([...netOf.values()].map(scale)) : 0);
}

export function buildStackedMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const { xField, colors } = ctx;
  const catField = xField;
  const seriesNames = ctx.seriesNames ?? [];
  const horizontal = spec.orientation === "horizontal";
  // HORIZONTAL stacked bars use the same larger "faceted best practice" category-label font as
  // grouped/single bar.ts bars (task 17); vertical is unchanged (no faceted/standalone gap there).
  const catFont = horizontal ? FACETED_CAT_LABEL_PX : TBL.size.axis;
  const normalize = spec.barStack?.normalize === true;

  // Category domain in data-encounter order (declaration order is authoritative). Horizontal panes
  // take the figure's one row order instead (ctx.sharedRowOrder), so their rows align.
  const categories = ctx.sharedRowOrder ?? encounterCategories(data, catField);

  // Visual stack order override (barStack.stackOrder): Plot stacks positives upward from zero in
  // DATA order, so reordering the rows sets the bottom→top order. Stable-sort by the configured
  // rank (listed series first, the rest after in series_order); this drives ONLY the visual stack
  // + rect tagging (both read this `data`), leaving series_order to fix the legend order + colors.
  // Done after `categories` is built so the category encounter order is unaffected. The segment
  // labels walk the stack in this same rank; walked in series_order, they sat in segments they do
  // not name (A7).
  const stackOrderCfg = spec.barStack?.stackOrder;
  const stackRank = stackRankOf(seriesNames, stackOrderCfg);
  if (stackOrderCfg && stackOrderCfg.length) {
    data = data
      .map((r, i) => ({ r, i }))
      .sort((a, b) => ((stackRank.get(a.r.series) ?? 0) - (stackRank.get(b.r.series) ?? 0)) || (a.i - b.i))
      .map((x) => x.r);
  }

  // Sections (horizontal only): one bar per category, so a sectioned stack takes the single-series
  // sectioned bar's layout — the section-grouped category band (with its section gaps) on `fy`,
  // one inner `y` slot — and every mark placed on a category row binds to that fy row. Plot stacks
  // within each facet, so each row is still one stack. See category-band.ts.
  const band = categoryBand(data, catField, categories, spec, horizontal, ctx.sharedSectionOf);
  const sectioned = band.sectioned;
  /** Channels that put a mark on its category row; `field` names the category in the mark's data. */
  const rowChannels = (field: string): Record<string, unknown> =>
    sectioned ? { fy: field, y: () => SINGLE_SLOT } : { y: field };

  // --- Per-category aggregates (computed INDEPENDENTLY of the stack) ---
  // net (Σ _y), positive sum (visual top of positive stack), negative sum.
  const netByCat = new Map<string, number>();
  const posSumByCat = new Map<string, number>();
  for (const r of data) {
    const cat = (r as unknown as Record<string, unknown>)[catField] as string;
    const y = r._y;
    if (!Number.isFinite(y as number) || y == null) continue;
    netByCat.set(cat, (netByCat.get(cat) ?? 0) + y);
    if (y >= 0) posSumByCat.set(cat, (posSumByCat.get(cat) ?? 0) + y);
  }

  const hasNegatives = hasNegativeValues(data);

  // Net display mode (bar-stacked.md §6): "auto" → dot when any negative, else text.
  // Normalized stacks always top at 100% so a net callout is meaningless — suppress.
  // "none" explicitly suppresses all net markers and the Total legend entry.
  // Whitespace between segments. assemblePlot applies it post-render as geometry (see MarkLayers
  // .segmentGap for why it cannot be a Plot inset); the builder only declares the intent + target.
  // The label selector travels WITH the gap, in one literal: an in-segment label is placed at the
  // segment's data-space midpoint, so a gap that shrinks the rect underneath it leaves it gap/2 off
  // the visible centre (6px at the schema max, on a 10px font). The pass that moves the rect owns
  // that correction — see applySegmentGap. The fit threshold does NOT travel: it is a judgement
  // about the segment's share of the data, and applying it again to a rect the gap has narrowed
  // reads as a different, much harsher rule (that note lives on applySegmentGap too). Whether the label's
  // text fits the rect as drawn is another test, made on the final geometry (label-ink.ts).
  const segmentGap = spec.barStack?.segmentGap ?? 0;
  const segmentGapLayer =
    segmentGap > 0
      ? {
          segmentGap,
          segmentGapSelector: 'g[aria-label="bar"] rect',
          segmentLabelSelector: `g.${SEGMENT_LABEL_CLASS} text`,
        }
      : {};

  const netMode = resolveNetMode(spec, hasNegatives);
  // The dot and its legend row need a second series to net; see drawsNetDots. Counted over the whole
  // chart (a figure's panes can each hold fewer), so every pane and the figure legend agree.
  const netDots = netDotsDrawn(spec, data, ctx.chartSeriesCount ?? seriesNames.length);

  const affixes = resolveValueAffixes(spec);
  const allValues = data
    .map((r) => r._y)
    .filter((v): v is number => Number.isFinite(v as number));
  // The net text keeps a negative net's minus (only text mode prints it; the dot carries no label).
  const group = spec.thousands_separator === true;
  const axisFmt = valueAxisFormat(spec);
  const netFmt = makeValueFormatter([...netByCat.values()], affixes, true, spec.valueLabels?.decimals, group, axisFmt);
  const segFmt = makeValueFormatter(allValues, affixes, false, spec.valueLabels?.decimals, group, axisFmt);

  // --- Color: categorical (default) or monochromatic by stack position ---
  // For mono, segments are colored darkest-at-bottom → lightest-at-top by their VISUAL
  // stack rank (through 0 for diverging), NOT declaration order. We compute each series'
  // bottom→top rank within its (single-category) stack; since the stack order is the same
  // across categories (declaration order), one global ranking suffices.
  // Series sign classification (by SUMMED value across categories): a series is negative
  // if its total is < 0, positive otherwise. Edge case: a genuinely mixed-sign series is
  // classified by the sign of its sum, which can place it on the "wrong" visual side for
  // individual categories — acceptable, and the only well-defined single classification.
  //
  // The horizontal-panes "blocks" fallback (ctx.stackPaneOf) draws several panes' rows in one chart:
  // the legend order is then the first drawn pane's, as the figure legend reads its first pane's, and
  // where a net dot draws (`netDisplay: auto`) is each pane's, over its own rows.
  const paneOf = ctx.stackPaneOf
    ? (d: PreparedRow): string => ctx.stackPaneOf!(d._section ?? "")
    : null;
  const firstPane = paneOf && data.length ? paneOf(data[0]!) : null;
  const firstPaneData = paneOf ? data.filter((d) => paneOf(d) === firstPane) : data;
  const firstPaneSeries = paneOf ? seriesNames.filter((s) => firstPaneData.some((d) => d.series === s)) : seriesNames;
  const { negs, poss } = splitBySign(firstPaneSeries, firstPaneData);

  // Visual stack order, top→bottom (bar-stacked.md §8.2): positives stack up from 0 in
  // declaration order (first-declared just above 0) so visual top→bottom = positives
  // REVERSED; negatives stack down from 0 in declaration order so visual top→bottom =
  // negatives in declaration order. Full order = [positives reversed] ++ [negatives].
  const legendVisualOrder = [...poss.slice().reverse(), ...negs];

  const monoBase = spec.barStack?.mono?.base;
  // series → mono tier hex (darkest at bottom of the visual stack), or null when categorical.
  let monoTierForSeries: Map<string, string> | null = null;
  let fillChannel: string | ((d: PreparedRow) => string);
  // Ranked over more than the drawn rows where the caller says so (ctx.monoBasis), so a series keeps
  // its shade across panes, selections and left-out sections.
  const monoSeries = ctx.monoBasis?.seriesNames ?? seriesNames;
  if (monoBase) {
    // One ranking for the whole figure: every pane ranks over all the drawn panes' rows, and the
    // "blocks" fallback, which holds those rows, over its own.
    const split = splitBySign(monoSeries, ctx.monoBasis?.dataInScope ?? data);
    const tiers = monoScale(monoBase, monoSeries.length); // darkest-first
    // Bottom→top: bottommost negative first. Negatives stack downward in declaration
    // order, so the last-declared negative sits at the visual bottom → reverse them.
    const bottomToTop = [...split.negs.slice().reverse(), ...split.poss];
    const bySeries = new Map(bottomToTop.map((s, i) => [s, tiers[Math.min(i, tiers.length - 1)] as string]));
    monoTierForSeries = bySeries;
    fillChannel = (d: PreparedRow) => bySeries.get(d.series) ?? (tiers[0] as string);
  } else {
    // Categorical: literal accessor against the engine color map (matches the legend).
    fillChannel = (d: PreparedRow) => colors.get(d.series) || TBL.color.blue;
  }

  const rectFill = { of: (d: PreparedRow): string => (typeof fillChannel === "function" ? fillChannel(d) : fillChannel) };

  // Resolved series → fill color: the source of truth for the legend swatches. Mono uses
  // the tonal tier per series; categorical uses the engine color map.
  const seriesColors = new Map<string, string>();
  for (const s of seriesNames) {
    seriesColors.set(s, monoTierForSeries?.get(s) ?? colors.get(s) ?? TBL.color.blue);
  }

  // --- Stack mark ---
  // Plot stacks barY/barX automatically when rows share a category. We pass NO order/
  // reverse so the default (declaration-order-from-zero) ordering applies.
  //
  // 100%-normalized: rather than Plot's `offset:"normalize"` (which renormalizes to a
  // [0,1] range, conflicting with A4's [0,100] y-axis + "%" tick labels), we rescale each
  // value to its share-of-category-total × 100 up front. That keeps the engine's [0,100]
  // domain and tick formatting intact and stacks the shares normally. Normalize is a
  // share-of-total (all-positive) view; for diverging data shares are computed against the
  // positive sum (the brief scopes normalize to the cumulative case).
  let stackData = data;
  if (normalize) {
    const totalByCat = new Map<string, number>();
    for (const r of data) {
      const y = r._y;
      if (!Number.isFinite(y as number) || y == null || (y as number) < 0) continue;
      const cat = (r as unknown as Record<string, unknown>)[catField] as string;
      totalByCat.set(cat, (totalByCat.get(cat) ?? 0) + (y as number));
    }
    stackData = data.map((r) => {
      const y = r._y;
      if (!Number.isFinite(y as number) || y == null) return r;
      const cat = (r as unknown as Record<string, unknown>)[catField] as string;
      const total = totalByCat.get(cat) ?? 0;
      return { ...r, _y: total ? ((y as number) / total) * 100 : 0 };
    });
  }
  // Clip only the segments, as bar.ts does: the net dot and labels stay unclipped so a label is
  // never cut in half. Gated on ctx.clipMarks, so a stack that fits its domain is byte-identical.
  const clipOpt = ctx.clipMarks ? { clip: true as const } : {};
  // One set of extents for gapped marks AND ink. Compute after ordering and normalization;
  // zero rows belong at the current positive total, not at the baseline. Keep Plot's original
  // implicit stack for ungapped charts to preserve their serialized output exactly.
  const reached = new Map<string, [number, number]>();
  const spans = new Map<PreparedRow, [number, number]>();
  for (const r of stackData) {
    const y = r._y;
    if (y == null || !Number.isFinite(y)) continue;
    const cat = (r as unknown as Record<string, unknown>)[catField] as string;
    const at = reached.get(cat) ?? [0, 0];
    reached.set(cat, at);
    const side = y < 0 ? 0 : 1;
    const from = at[side];
    at[side] += y;
    spans.set(r, [Math.min(from, at[side]), Math.max(from, at[side])]);
  }
  const lo = (r: PreparedRow): number => spans.get(r)?.[0] ?? NaN;
  const hi = (r: PreparedRow): number => spans.get(r)?.[1] ?? NaN;
  const stackMark = horizontal
    ? Plot.barX(stackData, { ...rowChannels(catField), ...(segmentGap > 0 ? { x1: lo, x2: hi } : { x: "_y" }), fill: fillChannel, ...clipOpt })
    : Plot.barY(stackData, { x: catField, ...(segmentGap > 0 ? { y1: lo, y2: hi } : { y: "_y" }), fill: fillChannel, ...clipOpt });

  const overlay: unknown[] = [stackMark];

  // Small-multiples pane (§6): suppress the net TEXT (the value text above a cumulative stack
  // AND the signed label below the diverging dot) and in-segment labels — panes are small. The
  // diverging net DOT is KEPT (it still carries the net). Gated on ctx.pane so single-chart
  // (non-pane) output stays byte-identical.
  const pane = ctx.pane === true;

  // --- Net total markers ---
  const netRows = categories.map((cat) => ({
    _xc: cat,
    net: netByCat.get(cat) ?? 0,
    posTop: posSumByCat.get(cat) ?? 0,
  }));
  // The "blocks" fallback: under `netDisplay: auto` a pane draws its dots only when its own rows hold
  // a negative (an all-positive pane resolves to text, which a pane never draws), so only those
  // panes' blocks do here.
  let dotRows = netRows;
  let dots: DrawnDot[] = [];
  if (paneOf && netMode === "dot" && resolveNetMode(spec, false) !== "dot") {
    const negPanes = new Set(data.filter((d) => (d._y ?? 0) < 0).map(paneOf));
    const paneOfCat = new Map<string, string>();
    for (const d of data) {
      const cat = (d as unknown as Record<string, unknown>)[catField] as string;
      if (!paneOfCat.has(cat)) paneOfCat.set(cat, paneOf(d));
    }
    dotRows = netRows.filter((r) => negPanes.has(paneOfCat.get(r._xc) ?? ""));
  }

  let outerLabels: OuterLabel[] | undefined;
  // The value labels, and the segments they may run onto as Plot stacks them: away from zero in row order.
  const paintOf = (d: PreparedRow): string[] => {
    const fill = rectFill.of(d);
    const char = ownValue(spec.series_patterns ?? {}, d.series);
    return isHatchChar(char) ? [fill, resolveHatch(char, fill).stroke] : [fill];
  };
  const valueLabels: ValueLabel[] = [];
  let uniform: ValueLabelLayer["uniform"];
  const segmentBars = (): Array<ValueBar & { row: PreparedRow }> => {
    return stackData.flatMap((r, i) => {
      const cat = (r as unknown as Record<string, unknown>)[catField] as string;
      const span = spans.get(r);
      return span ? [{ cat, lo: span[0], hi: span[1], fills: paintOf(r), row: data[i]! }] : [];
    });
  };
  if (netMode === "text" && !pane && !ctx.labelsOut) {
    // Text above the stack top (= positive sum, since no negatives in this branch). 14pt
    // 700 text_heading, baseline 6px above the top.
    // Shared callout style (matches the per-bar value labels — see theme.ts TBL_VALUE_LABEL).
    const totals = netRows.map((d) => {
      // The net callout's series identity is the Total pseudo-series (TOTAL_SERIES_KEY), matching
      // the legendExtras/net-dot tagging below — it names the aggregate row, not a real series.
      const whole = applyValueLabelHook(netFmt(d.net), ctx.hooks, { series: TOTAL_SERIES_KEY, category: d._xc, value: d.net, facet: ctx.facet });
      return {
        ...d,
        ink: TBL.color.heading as string,
        whole: horizontal ? undefined : whole,
        text: horizontal ? whole : wrapLabel(whole, ctx.labelWrapPx, TBL_VALUE_LABEL.fontSize),
      };
    });
    const lines = Math.max(1, ...totals.map((d) => lineCount(d.text)));
    if (horizontal && ctx.joinNetLines) for (const d of totals) d.text = joinLines(d.text);
    const texts = totals.map((d) => d.text);
    const size = TBL_VALUE_LABEL.fontSize;
    const common = {
      text: "text",
      fill: TBL.color.heading,
      fontSize: TBL_VALUE_LABEL.fontSize,
      fontWeight: TBL_VALUE_LABEL.fontWeight,
    };
    // `posTop` is the stack's END in DATA space; dx/dy are PIXEL offsets. On a reversed value axis
    // that end is the stack's near side in pixels, so the offset (and the horizontal anchor) has to
    // point the other way or the total is painted over the stack it labels.
    const reversed = ctx.yDomain ? isReversedDomain(ctx.yDomain) : false;
    const side = reversed ? "below" : "above";
    const offset = verticalOffset(side, texts, size);
    if (lines > 1 || horizontal) {
      outerLabels = totals.map((d) => ({
        value: d.posTop,
        toward: "larger",
        lines,
        reach: horizontal ? sidewaysReach(d.text, size) : verticalReach(side, d.text, size, offset),
      }));
    }
    const netMark = (common: Record<string, unknown>): unknown =>
      horizontal
        ? Plot.text(totals, {
            ...common,
            ...rowChannels("_xc"),
            x: "posTop",
            textAnchor: reversed ? "end" : "start",
            dx: reversed ? -TBL_VALUE_LABEL.gap : TBL_VALUE_LABEL.gap,
          })
        : Plot.text(totals, {
            ...common,
            x: "_xc",
            y: "posTop",
            textAnchor: "middle",
            ...offset,
          });
    const mark = netMark(common);
    overlay.push(mark);
    uniform = { mark, inked: () => netMark({ ...common, fill: (d: { ink: string }) => d.ink }) };
    for (const d of [...totals]) {
      valueLabels.push({
        kind: "net", cat: d._xc, value: d.posTop, text: d.text, ...(d.whole != null ? { whole: d.whole } : {}), size, bold: BOLD, ink: d.ink, setInk: (ink) => { d.ink = ink; },
        omit: () => { if (totals.includes(d)) totals.splice(totals.indexOf(d), 1); },
        ...(horizontal
          ? { anchor: reversed ? "end" : "start", dx: reversed ? -TBL_VALUE_LABEL.gap : TBL_VALUE_LABEL.gap, baseline: firstBaseline(d.text, size, { dy: 0 }) }
          : { anchor: "middle", dx: 0, baseline: firstBaseline(d.text, size, offset) }),
      });
    }
  } else if (netDots) {
    // Black-stroked WHITE dot at the true net y (KEPT in panes). The white is this marker's own ink,
    // not an assumption about the ground: the dot sits ON its stack and has to occlude it. It comes
    // from marker-ink.ts so the legend's Total key is painted from the same description — keying it as
    // a hole instead was a real regression, and only a shared description prevents the next one.
    // The net value is shown on hover (the band tooltip's Total row), so no static label is drawn.
    const netDotR = pane ? NET_DOT_PANE_R : NET_DOT_R;
    const net = markerInk("net", "");
    dots = dotRows.map((d) => ({ x: d._xc, y: d.net, r: netDotR + NET_DOT_STROKE_W / 2 }));
    const netDot = horizontal
      ? Plot.dot(dotRows, { ...rowChannels("_xc"), x: "net", r: netDotR, fill: net.fill, stroke: net.stroke, strokeWidth: NET_DOT_STROKE_W, className: NET_DOT_CLASS })
      : Plot.dot(dotRows, { x: "_xc", y: "net", r: netDotR, fill: net.fill, stroke: net.stroke, strokeWidth: NET_DOT_STROKE_W, className: NET_DOT_CLASS });
    overlay.push(netDot);
  }

  // --- Segment labels ---
  // Suppressed entirely when net is a dot (diverging), and on a small-multiples pane. For cumulative
  // (text) they are OPTIONAL, default OFF — only when spec.valueLabels.show === true.
  //
  // The rule lives in spec/bar-stack.ts because the hover value pills DEFAULT off exactly when these
  // labels are painted, and the two must not be able to disagree about when that is. That agreement
  // has TWO halves: this per-chart gate, which both sides read from the shared helper, and the
  // per-SEGMENT fit threshold inside buildSegmentLabels, which only this builder can evaluate (it
  // needs the frame geometry). The builder therefore REPORTS the second half out as
  // `segmentLabelsDropped` rather than letting the pill side re-derive it.
  let segmentLabelsDropped = false;
  if (stackedSegmentLabelsShown(spec, netMode, pane)) {
    // Each label's ink is read off its own segment's paint: the fill, and the band of a hatched one.
    const inkOf = (d: PreparedRow): string => inkOver(paintOf(d)).ink;
    const segLabels = buildSegmentLabels(data, categories, {
      catField,
      rank: stackRank,
      posSumByCat,
      normalize,
      horizontal,
      plotHeight: ctx.plotHeight ?? 0,
      plotWidth: ctx.plotWidth ?? 0,
      // `plotWidth` allows for the default side margins; a cut segment is measured on the plot as drawn.
      ...(ctx.clipMarks && ctx.yDomain
        ? {
            axis: domainBounds(ctx.yDomain),
            axisPx: horizontal
              ? (ctx.plotWidth ?? 0) + TBL_MARGIN_LEFT + TBL_MARGIN_RIGHT
                - (ctx.marginLeft ?? bandGutter(categories, catFont, sectioned, ctx.categoryGutter)) - (ctx.marginRight ?? TBL_MARGIN_RIGHT)
              : (ctx.plotHeight ?? 0),
          }
        : {}),
      inkOf,
      fmt: segFmt,
      hooks: ctx.hooks,
      facet: ctx.facet,
      rowChannels,
    });
    overlay.push(...segLabels.marks);
    segmentLabelsDropped = segLabels.dropped;
    const own = new Map(segmentBars().map((b) => [b.row, (b.lo + b.hi) / 2]));
    for (const d of segLabels.rows) {
      const centre = own.get(d.row);
      valueLabels.push({
        kind: "segment", cat: d._xc, value: d.mid, text: d.text, size: SEGMENT_LABEL_PX, bold: SEMIBOLD, anchor: "middle", dx: 0,
        baseline: firstBaseline(d.text, SEGMENT_LABEL_PX, { dy: 0 }), ink: d.ink, setInk: (ink) => { d.ink = ink; },
        // The mark reads this array when it is drawn.
        drop: () => { segLabels.rows.splice(segLabels.rows.indexOf(d), 1); },
        ...(centre == null || Math.abs(centre - d.whole) > 1e-9 * Math.max(1, Math.abs(centre)) ? { outOfOrder: true } : {}),
      });
    }
  }
  const labelLayer: { valueLabels?: ValueLabelLayer } = valueLabels.length
    ? { valueLabels: { labels: valueLabels, bars: segmentBars(), ...(ctx.clipMarks && ctx.yDomain ? { clip: domainBounds(ctx.yDomain) } : {}), ...(uniform ? { uniform } : {}) } }
    : {};

  // --- Rect tagging order ---
  // Plot 0.6.16 stacked barY/barX emits one <rect> PER DATUM, in DATA-ROW order (the stack
  // transform computes y1/y2 but doesn't reorder the mark's data) — NOT category-major /
  // stack order. So the tag order must follow the data (which may be series-major, e.g. all
  // "Labor" rows then all "Capital"). Using a category-major order misaligns whenever the data
  // isn't grouped that way — the cause of the legend→segment highlight mismatch.
  // Sectioned (fy rows): Plot emits the rects facet by facet, in drawn (section-grouped) order, and in
  // data order within a facet — so the tags follow that, not the plain data order
  // (marks/emission-order.ts).
  const seriesSet = new Set(seriesNames);
  const catOf = (r: PreparedRow): string => (r as unknown as Record<string, unknown>)[catField] as string;
  const rectSeriesOrder: string[] = rowEmissionOrder(data, catOf, band.drawnOrder, sectioned)
    .filter((r) => seriesSet.has(r.series))
    .map((r) => r.series);

  // --- Legend extras: a stack that draws net dots adds a "Total" dot row (A8 renders it) ---
  // The row carries TOTAL_SERIES_KEY, shared with the net dot's data-series below, so the
  // legend row + net dots pin/hover/dim as one pseudo-series.
  const legendExtras =
    netDots
      ? [{ series: TOTAL_SERIES_KEY, label: "Total", markerShape: "dot" as const }]
      : undefined;

  // --- Net-marker tagging (dot mode only) ---
  // One net dot per category, so the selector matches `categories.length` elements in DOM order;
  // tag every one with TOTAL_SERIES_KEY so the existing pin/dim system treats them as the Total
  // pseudo-series.
  const netTagging =
    netDots
      ? [
          {
            selector: `g.${NET_DOT_CLASS} circle`,
            seriesOrder: Array(dotRows.length).fill(TOTAL_SERIES_KEY) as string[],
          },
        ]
      : [];

  if (horizontal) {
    // Responsive left gutter so the longest category label is not clipped (see bar.ts); sized to
    // the (now larger, faceted-matching) catFont so the wider glyphs still fit.
    // A horizontal pane takes its figure's gutter, and only the leftmost pane draws the labels.
    const gutter = bandGutter(categories, catFont, sectioned, ctx.categoryGutter);
    const hideLabels = ctx.hideCategoryLabels === true;
    const bandLayer = sectioned
      ? {
          // One inner slot per fy row, padding 0: the bar fills its row (the inter-row padding lives
          // on fy), as on a sectioned single-series bar.
          yScaleOpts: { type: "band", domain: [SINGLE_SLOT], padding: 0, axis: null },
          ...fyCategoryBandLayer(band, { gutter, catFont, xAxisTicks: spec.x_axis_ticks, tickExtra: valueTickExtraPx(spec), ...(hideLabels ? { hideLabels } : {}), headerWidth: ctx.sectionHeaderWidth }),
        }
      : {
          yScaleOpts: { type: "band", domain: categories, padding: HSTACK_BAND_PADDING, axis: null },
          xAxisMarks: hideLabels ? [] : tblBandYAxis(categories, gutter, catFont),
          marginLeft: gutter,
          // The value axis is at the bottom: a horizontal bar's margins, not the vertical category margin.
          ...horizontalValueAxisMargins(spec.x_axis_ticks, { tickExtra: valueTickExtraPx(spec) }),
        };
    return {
      underlay: [],
      overlay,
      ...(hideLabels ? {} : { rowNames: () => rowNames(categories, gutter, catFont, sectioned ? SECTION_LABEL_INDENT : 0) }),
      rectFill,
      stackSegments: segmentBars,
      dots,
      tagging: [
        { selector: 'g[aria-label="bar"] rect', seriesOrder: rectSeriesOrder, fill: true },
        ...netTagging,
        // Hover-accent hook (task 17): labels are drawn in drawn order (fy facet order when sectioned).
        ...(hideLabels ? [] : [{ selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [] as string[], categoryOrder: band.drawnOrder }]),
      ],
      dashedNames: new Set<string>(),
      ...(outerLabels ? { outerLabels } : {}),
    ...labelLayer,
      ...bandLayer,
      seriesColors,
      legendVisualOrder,
      netMode,
      segmentLabelsDropped,
      ...segmentGapLayer,
      ...(legendExtras ? { legendExtras } : {}),
    };
  }

  return {
    underlay: [],
    overlay,
    rectFill,
    stackSegments: segmentBars,
    dots,
    tagging: [
      { selector: 'g[aria-label="bar"] rect', seriesOrder: rectSeriesOrder, fill: true },
      ...netTagging,
      // Vertical: the adapter (x-adapter.ts) supplies the category label marks (xAxisMarks left
      // undefined below), tagged with CAT_LABEL_CLASS there — encounter order, matching `categories`.
      { selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [], categoryOrder: categories },
    ],
    dashedNames: new Set<string>(),
    // Single category band on `x`; refine outer pad like single-series bars. xScaleField
    // stays "x" → adapter's x labels are correct, no xAxisMarks override needed.
    xScaleOpts: { paddingInner: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER },
    ...(ctx.marginTop != null ? { marginTop: ctx.marginTop } : {}),
    ...(outerLabels ? { outerLabels } : {}),
    ...labelLayer,
    seriesColors,
    legendVisualOrder,
    netMode,
    segmentLabelsDropped,
    ...segmentGapLayer,
    ...(legendExtras ? { legendExtras } : {}),
  };
}

/** A segment label: `mid` where it stands, `whole` the middle of its segment as its labels are walked, `row` its data. */
interface SegmentLabelRow { _xc: string; mid: number; whole: number; text: string; ink: string; row: PreparedRow }

/** In-segment value labels, centered on each segment's midpoint. We compute the cumulative
 *  offsets ourselves (positive segments stack up from 0 in declaration order; negatives
 *  down from 0) so each label gets an explicit y (vertical) or x (horizontal) at the
 *  segment midpoint; a segment a pinned axis cuts has it at the middle of the part drawn. For normalized stacks the offsets/values are share-of-total fractions
 *  (×100 to match the 0–100 axis). A segment whose pixel height/width is below the 25px
 *  threshold is suppressed.
 *
 *  Both numbers are PRE-GAP: `barStack.segmentGap` shrinks the rects post-render, after these
 *  positions are fixed. The gap pass re-centres the labels it moves (see applySegmentGap) — do not
 *  try to anticipate the gap here, which would mean converting px to data units against a scale
 *  this builder cannot see. The threshold is deliberately NOT re-run against the gapped rect: this
 *  is the only place that decides whether a segment earns a label, and it decides it on the
 *  segment's share of the data, not on a few px of separator. */
function buildSegmentLabels(
  data: PreparedRow[],
  categories: string[],
  opts: {
    catField: string;
    rank: Map<string, number>;
    posSumByCat: Map<string, number>;
    normalize: boolean;
    horizontal: boolean;
    plotHeight: number;
    plotWidth: number;
    /** When marks are clipped to the plot: the value axis' [low, high] ends and its length in px. */
    axis?: [number, number];
    axisPx?: number;
    /** The text colour that reads on a row's segment. */
    inkOf: (d: PreparedRow) => string;
    fmt: (d: number) => string;
    hooks: MarkContext["hooks"];
    facet: string | undefined;
    /** Horizontal: the channels that put a label on its category's row. */
    rowChannels: (field: string) => Record<string, unknown>;
  },
): { marks: unknown[]; dropped: boolean; rows: SegmentLabelRow[] } {
  const {
    catField, rank, posSumByCat, normalize,
    horizontal, plotHeight, plotWidth, axis, axisPx = 0, inkOf, fmt, hooks, facet, rowChannels,
  } = opts;

  // Per-category totals (sum of |value| on each side) for normalization shares.
  const posSumAbsByCat = posSumByCat; // positive sum already
  const negSumAbsByCat = new Map<string, number>();
  for (const r of data) {
    const y = r._y;
    if (!Number.isFinite(y as number) || y == null || (y as number) >= 0) continue;
    const cat = (r as unknown as Record<string, unknown>)[catField] as string;
    negSumAbsByCat.set(cat, (negSumAbsByCat.get(cat) ?? 0) - (y as number));
  }
  // Value-axis span in data units, for px-height estimation. Normalized → 0..100.
  const valueSpan = normalize
    ? 100
    : (() => {
        let max = 0;
        for (const c of categories) max = Math.max(max, posSumByCat.get(c) ?? 0);
        let minNeg = 0;
        for (const [, v] of negSumAbsByCat) minNeg = Math.max(minNeg, v);
        return (max + minNeg) || 1;
      })();
  const valueAxisPx = (horizontal ? plotWidth : plotHeight) || 0;

  // Compute label rows: for each category, walk positives up from 0 and negatives down,
  // in declaration order, tracking cumulative offsets.
  const rows: SegmentLabelRow[] = [];
  // Did any segment that HAS a label-worthy value get its label refused below?
  let dropped = false;
  for (const cat of categories) {
    const catRows = data.filter(
      (r) =>
        ((r as unknown as Record<string, unknown>)[catField] as string) === cat &&
        Number.isFinite(r._y as number) &&
        r._y != null,
    );
    // Order within the category by stack rank (the order the rows were sorted into for Plot), split
    // by sign.
    const ordered = catRows
      .slice()
      .sort((a, b) => (rank.get(a.series) ?? 0) - (rank.get(b.series) ?? 0));
    const posTotal = posSumAbsByCat.get(cat) ?? 0;
    let posCum = 0;
    let negCum = 0;
    for (const r of ordered) {
      const y = r._y as number;
      let segValue: number; // signed data-units height of the segment on the axis
      let mid: number; // axis position of the segment midpoint (data units)
      let labelNum: number; // number shown
      if (y >= 0) {
        segValue = normalize ? (posTotal ? (y / posTotal) * 100 : 0) : y;
        mid = posCum + segValue / 2;
        posCum += segValue;
        labelNum = segValue;
      } else {
        // Both signs use the positive total, exactly as stackData does above.
        segValue = normalize ? (posTotal ? (Math.abs(y) / posTotal) * 100 : 0) : Math.abs(y);
        mid = -(negCum + segValue / 2);
        negCum += segValue;
        labelNum = normalize ? segValue : y;
      }
      // Suppress when the segment's pixel size is below the threshold.
      //
      // Every refusal is COUNTED, because the hover value pills default off only when the labels
      // cover the whole chart (spec/bar-stack.ts resolveValuePills). This loop is the sole authority
      // on which segments earn a label, so it REPORTS what it did rather than letting the pill side
      // re-derive it against a copy of this arithmetic -- the drift that would reintroduce the very
      // gap the pill default opened. Do not move the threshold itself: it predates 1.12.0 and every
      // published figure's labels are placed by it.
      const label = (): string => applyValueLabelHook(fmt(labelNum), hooks, { series: r.series, category: cat, value: labelNum, facet });
      let text: string;
      const whole = mid;
      const drawn = axis ? drawnPart([mid - segValue / 2, mid + segValue / 2], axis) : null;
      if (drawn && axis) {
        // Cut by the end of a pinned axis: the label belongs to the part that is drawn, and has to fit it.
        text = label();
        const partPx = axisPx > 0 ? ((drawn[1] - drawn[0]) / (axis[1] - axis[0])) * axisPx : Infinity;
        const need = horizontal ? measuredLabelWidth(text, SEGMENT_LABEL_PX) * SEMIBOLD : (lineCount(text) - 1 + CAP_EM + DESCENDER_EM) * SEGMENT_LABEL_PX;
        if (!(drawn[1] > drawn[0]) || partPx < Math.max(SEGMENT_LABEL_MIN_PX, need)) {
          dropped = true;
          continue;
        }
        mid = (drawn[0] + drawn[1]) / 2;
      } else {
        const segPx = valueAxisPx > 0 ? (segValue / valueSpan) * valueAxisPx : Infinity;
        if (Number.isFinite(segPx) && segPx < SEGMENT_LABEL_MIN_PX) {
          dropped = true;
          continue;
        }
        text = label();
      }
      rows.push({ _xc: cat, mid, text, ink: inkOf(r), whole, row: r });
    }
  }

  if (!rows.length) return { marks: [], dropped, rows };
  const common = {
    className: SEGMENT_LABEL_CLASS,
    text: (d: SegmentLabelRow) => d.text,
    fill: (d: SegmentLabelRow) => d.ink,
    fontSize: SEGMENT_LABEL_PX,
    fontWeight: 600,
  };
  return {
    marks: [
      horizontal
        ? Plot.text(rows, { ...common, ...rowChannels("_xc"), x: "mid", textAnchor: "middle" })
        : Plot.text(rows, { ...common, x: "_xc", y: "mid", textAnchor: "middle" }),
    ],
    dropped,
    rows,
  };
}
