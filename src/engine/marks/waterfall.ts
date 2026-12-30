// Waterfall chart mark builder. A vertical, single-series categorical chart whose bars float on a
// running cumulative: each step spans from the running total entering it to the running total
// leaving it, `total` steps anchor at zero, and `skip` steps hold a category slot with no bar. The
// running math lives in scales.ts (computeWaterfallSteps), shared with the value-axis extent so the
// axis and bars agree. Small-multiples faceting comes for free through the per-pane orchestrator
// (figure.ts) — this builder only ever sees one pane's rows.
//
// Coloring is semantic by default (increase = blue, decrease = red, total = grey); overridable
// globally via spec.waterfall.colors and per bar via category_colors. Connectors are dotted rules
// pushed BEFORE the bars so the opaque bars over-paint the overlapping halves, leaving the connector
// visible only in the inter-bar gap (matching the house waterfall style) — no pixel math needed.
import { Plot } from "../vendor";
import { TBL, TBL_VALUE_LABEL } from "../theme";
import { labelColor, resolveColor } from "../palette";
import { ownValue } from "../../spec/own-key";
import { CAT_LABEL_CLASS } from "../axes";
import { VBAND_PADDING_INNER, VBAND_PADDING_OUTER } from "./category-band";
import { applyValueAffixes, resolveValueAffixes, applyValueLabelHook } from "../util";
import type { ValueAffixes } from "../../spec/types";
import { computeWaterfallSteps, groupThousands, waterfallValueDecimals, domainBounds, isReversedDomain } from "../scales";
import type { WaterfallStep } from "../scales";
import { valueAxisFormat, type ValueAxisFormat } from "../number-words";
import { SINGLE_SERIES_KEY } from "../../spec/columns";
import { hatchedFills } from "../hatch";
import { categoryLegendTagging } from "../category-legend";
import type { ChartSpec } from "../../spec/types";
import { BOLD, boldWidth, centredBelowOffset, firstBaseline, lineCount, verticalInk, verticalOffset, verticalReach, wrapLabel, type LevelLabel, type OuterLabel } from "./outer-label";
import type { ValueLabel } from "../label-ink";
import type { MarkContext, MarkLayers, PreparedRow } from "./index";

/** Class on the hollow branch box's group; assemble-plot relabels that group (see the mark). */
export const BRANCH_BOX_CLASS = "tbl-branch-box";

const DEFAULT_INCREASE = "blue";
const DEFAULT_DECREASE = "red";
// The palette token `grey` (tokens.structural.text_muted, #6D6D6D): the totals are the start and end
// stocks, so they read as neutral levels beside the coloured changes. A value label and hover pill take
// the bar's fill, and #6D6D6D keeps that text legible on white where the lighter grey ramp would not.
const DEFAULT_TOTAL = "grey";

/** Fixed-precision value-label formatter carrying the chart's value affixes. `decimals` is the
 *  shared waterfall precision (see waterfallValueDecimals), so labels and the hover delta agree;
 *  `group` (`thousands_separator`) groups both alike. */
function makeLevelFormatter(affixes: ValueAffixes, decimals: number, group: boolean, axis?: ValueAxisFormat): (v: number) => string {
  const maxFrac = decimals;
  // `axis_units` (number-words.ts valueAxisFormat): each total in the axis's unit, grouped.
  const grouped = group || axis?.group === true;
  return (v: number) => {
    if (!Number.isFinite(v)) return "";
    const s = (axis ? axis.scale(v) : v).toFixed(maxFrac);
    return applyValueAffixes(grouped ? groupThousands(s) : s, affixes);
  };
}

export function buildWaterfallMarks(
  data: PreparedRow[],
  spec: ChartSpec,
  ctx: MarkContext,
): MarkLayers {
  const clipOpt = ctx.clipMarks ? { clip: true as const } : {};
  const steps = computeWaterfallSteps(data);
  const categories = steps.map((s) => s.cat); // band domain: declaration order, INCLUDING skips
  const barSteps = steps.filter((s) => s.kind !== "skip");

  // --- Colors (semantic default; global + per-category overrides). ---
  const wf = spec.waterfall ?? {};
  const incColor = resolveColor(wf.colors?.increase) ?? (resolveColor(DEFAULT_INCREASE) as string);
  const decColor = resolveColor(wf.colors?.decrease) ?? (resolveColor(DEFAULT_DECREASE) as string);
  const totColor = resolveColor(wf.colors?.total) ?? (resolveColor(DEFAULT_TOTAL) as string);
  const categoryColorMap: Record<string, string> | null = spec.category_colors
    ? Object.fromEntries(
        Object.entries(spec.category_colors).map(([k, v]) => [k, resolveColor(v) as string]),
      )
    : null;
  const fillFor = (s: WaterfallStep): string => {
    const byCat = ownValue(categoryColorMap, s.cat);
    if (byCat != null) return byCat;
    if (s.kind === "total") return totColor;
    return s.rise ? incColor : decColor;
  };

  // --- Bars: one rect per step (base → top), per-datum fill (a color-string channel Plot uses
  //     literally) so the live layer's value pill color-matches the bar. A `skip` step renders as a
  //     zero-height, fill:none rect: invisible, but it KEEPS a rect in the category slot so the live
  //     layer's rect-index→category mapping stays 1:1 (robust hover) — the running total is
  //     unchanged across it (base === top). ---
  const barRows = steps.map((s) => ({
    _xc: s.cat,
    _base: s.base,
    _top: s.top,
    _fill: s.kind === "skip" ? "none" : fillFor(s),
  }));
  const overlay: unknown[] = [];

  // --- Connectors (dotted): link each bar's outgoing level to the next non-skip bar's slot, at the
  //     shared level; bridges across skip slots. Pushed first → bars over-paint all but the gap. ---
  const connectors = wf.connectors !== false;
  if (connectors && barSteps.length > 1) {
    const connColor = resolveColor(wf.connectorColor) ?? TBL.color.annotationDim;
    const connRows: Array<{ x1: string; x2: string; y: number }> = [];
    for (let i = 0; i < barSteps.length - 1; i++) {
      // A branch bar does not advance the running total, so the connector leaves at the level
      // entering the next bar rather than at the branch's own level.
      const a = barSteps[i]!, b = barSteps[i + 1]!;
      connRows.push({ x1: a.cat, x2: b.cat, y: a.kind === "branch" ? b.before : a.level });
    }
    overlay.push(
      Plot.link(connRows, {
        x1: "x1",
        x2: "x2",
        y1: "y",
        y2: "y",
        stroke: connColor,
        strokeWidth: 1,
        strokeDasharray: "1 3",
        // A connector sits at its step's cumulative level, so it goes off-frame with the bar it
        // leaves; clip it alongside the bars (the value labels stay unclipped by design).
        ...clipOpt,
      }),
    );
  }

  overlay.push(
    Plot.barY(barRows, { x: "_xc", y1: "_base", y2: "_top", fill: (d: { _fill: string }) => d._fill, ...clipOpt }),
  );

  // A branch step's bar floats on the running total; an unfilled box from zero to its level shows
  // the cumulative it reaches. Drawn after the bars, so it is not tagged for the live layer.
  const hollow = barSteps.filter((s) => s.kind === "branch").map((s) => ({ _xc: s.cat, _top: s.level }));
  if (hollow.length) {
    overlay.push(
      Plot.barY(hollow, { x: "_xc", y1: 0, y2: "_top", fill: "none", stroke: TBL.color.annotationDim, strokeWidth: 1,
        // Plot labels this group "bar", and the hover cursor reads every `g[aria-label="bar"] rect` as
        // bar geometry, so the box would draw a second value pill on its category. assemble-plot
        // relabels `g.tbl-branch-box` (BRANCH_BOX_CLASS) to keep it out of that selector.
        className: BRANCH_BOX_CLASS, ...clipOpt }),
    );
  }

  // --- Always-on running-total labels (opt-in): the cumulative level AFTER each step, above a
  //     rising bar / below a falling one. Color-matched to the bar and drawn at ONE uniform
  //     size + weight for totals and deltas alike (pane-aware — smaller in small-multiples). ---
  const outerLabels: OuterLabel[] = [];
  const levels: LevelLabel[] = [];
  const valueLabels: ValueLabel[] = [];
  if (spec.valueLabels?.show === true && !ctx.labelsOut) {
    const axisFmt = valueAxisFormat(spec);
    const fmt = makeLevelFormatter(
      resolveValueAffixes(spec),
      waterfallValueDecimals(data, spec.valueLabels?.decimals, axisFmt?.scale),
      spec.thousands_separator === true,
      axisFmt,
    );
    const labelSize = ctx.pane ? 10.5 : TBL_VALUE_LABEL.fontSize;
    // `rising` is a DATA-space property (delta >= 0) while `dy` is a PIXEL offset, so a reversed
    // value axis — where a rising bar grows downward — needs the offset flipped, or the label is
    // painted inside the bar instead of clear of its end.
    const reversed = ctx.yDomain ? isReversedDomain(ctx.yDomain) : false;
    const pushLabels = (rising: boolean): void => {
      const rows = barSteps
        .filter((s) => s.rise === rising)
        .map((s) => {
          const whole = applyValueLabelHook(fmt(s.level), ctx.hooks, { series: s.row.series, category: s.cat, value: s.level, facet: ctx.facet });
          return { _xc: s.cat, level: s.level, fill: fillFor(s), whole, text: wrapLabel(whole, ctx.labelWrapPx, labelSize) };
        });
      if (!rows.length) return;
      const texts = rows.map((r) => r.text);
      // Above a bar the lines past the first grow away from it; below one, three lines clear it as they are.
      const side = rising !== reversed ? "above" : "below";
      const offset = side === "above" ? verticalOffset(side, texts, labelSize) : centredBelowOffset(texts, labelSize);
      if (texts.some((t) => lineCount(t) > 1)) {
        for (const r of rows) outerLabels.push({ value: r.level, toward: rising ? "larger" : "smaller", lines: lineCount(r.text), reach: verticalReach(side, r.text, labelSize, offset) });
      }
      for (const r of [...rows]) {
        levels.push({ cat: r._xc, value: r.level, side, toward: rising ? "larger" : "smaller", w: Math.max(...r.text.split("\n").map((l) => boldWidth(l, labelSize))), ...verticalInk(r.text, labelSize, offset) });
        valueLabels.push({
          kind: "level", cat: r._xc, value: r.level, text: r.text, whole: r.whole, size: labelSize, bold: BOLD, anchor: "middle", dx: 0,
          baseline: firstBaseline(r.text, labelSize, offset), ink: r.fill, shade: labelColor(r.fill), setInk: (ink) => { r.fill = ink; },
          omit: () => { if (rows.includes(r)) rows.splice(rows.indexOf(r), 1); },
        });
      }
      overlay.push(
        Plot.text(rows, {
          x: "_xc",
          y: "level",
          text: (d: { text: string }) => d.text,
          textAnchor: "middle",
          ...offset,
          fontSize: labelSize,
          fontWeight: TBL_VALUE_LABEL.fontWeight,
          fill: (d: { fill: string }) => d.fill,
        }),
      );
    };
    pushLabels(true);
    pushLabels(false);
  }

  // A `skip` step draws no bar and no text — it only reserves the category slot (zero-height rect,
  // above) so faceted panes stay aligned. Label the gap with a point annotation (annotations.points),
  // which now resolves a categorical x to the bar center and supports maxWidth wrapping.

  return {
    underlay: [],
    overlay,
    tagging: [
      // One rect per non-skip step, in barRows (= declaration) order; tag them the single-series
      // key so the live layer treats the whole chart as one series (per-bar fill is read off the
      // rendered rect). Category labels (adapter-drawn on `x`) tagged in full band-domain order.
      // `category_legend`: a drawn step's rect also carries its category's key (a skip's does not).
      {
        selector: 'g[aria-label="bar"] rect',
        seriesOrder: barRows.map(() => SINGLE_SERIES_KEY),
        fill: true,
        categoryPainted: barRows.map((r) => ownValue(categoryColorMap, r._xc) != null),
        ...categoryLegendTagging(spec, barRows.map((r) => (r._fill === "none" ? undefined : r._xc))),
      },
      { selector: `g.${CAT_LABEL_CLASS} text`, seriesOrder: [], categoryOrder: categories },
    ],
    dashedNames: new Set<string>(),
    painted: barSteps.map((s) => ({ cat: s.cat, lo: Math.min(s.base, s.top), hi: Math.max(s.base, s.top), fills: hatchedFills(undefined, SINGLE_SERIES_KEY, fillFor(s), undefined) })),
    ...(ctx.marginTop != null ? { marginTop: ctx.marginTop } : {}),
    ...(outerLabels.length ? { outerLabels } : {}),
    ...(levels.length ? { levels } : {}),
    ...(valueLabels.length
      ? {
          valueLabels: {
            labels: valueLabels,
            bars: barSteps.map((s) => ({ cat: s.cat, lo: Math.min(s.base, s.top), hi: Math.max(s.base, s.top), fills: [fillFor(s)] })),
            ...(ctx.clipMarks && ctx.yDomain ? { clip: domainBounds(ctx.yDomain) } : {}),
          },
        }
      : {}),
    // Explicit band domain (declaration order, incl. skip slots) so a skipped step still reserves
    // its axis position; padding matches single-series bars.
    xScaleOpts: { domain: categories, paddingInner: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER },
  };
}
