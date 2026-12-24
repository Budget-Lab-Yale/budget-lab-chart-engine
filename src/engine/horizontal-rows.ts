// Where a horizontal chart's rows are drawn, in svg px, worked out before the render from what the
// mark layer hands Plot, so a callout can be placed against its row (pane.ts, assemble-plot.ts).
import { Plot } from "./vendor";
import { fittedSectionGapPx } from "./axes";
import { TBL_MARGIN_TOP } from "./theme";
import type { MarkLayers } from "./marks/index";

export interface HorizontalRows {
  /** The plot frame's top and bottom. */
  top: number;
  bottom: number;
  /** The rows' categories, top to bottom. */
  categories: string[];
  /** The px extent of a category's row, or null for one the chart does not draw. */
  row: (category: string) => [number, number] | null;
}

/** The section gaps the finished chart opens: a host's explicit height too small for the rows plus
 *  full gaps shrinks the gaps (fittedSectionGapPx) rather than squeezing the rows to nothing. A height
 *  the engine's own model chose never does. Undefined on a chart without sections. */
export function drawnSectionGaps(
  layers: MarkLayers,
  height: number | undefined,
  heightFromModel: boolean | undefined,
  marginBottom: number | undefined,
): MarkLayers["sectionGaps"] {
  const requested = layers.fyScaleOpts && layers.sectionGaps?.before.length ? layers.sectionGaps : undefined;
  if (!requested || height == null || heightFromModel) return requested;
  return {
    ...requested,
    px: fittedSectionGapPx(requested.px, requested.before.length, height - (layers.marginTop ?? TBL_MARGIN_TOP) - (layers.marginBottom ?? marginBottom ?? 24)),
  };
}

/** Null on a chart that is not horizontal, and on horizontal grouped bars (several bars to a row). */
export function horizontalRows(
  layers: MarkLayers,
  height: number,
  heightFromModel: boolean | undefined,
  marginBottom: number,
): HorizontalRows | null {
  if (!layers.yScaleOpts) return null;
  if (layers.fyScaleOpts && ((layers.yScaleOpts as { domain?: unknown[] }).domain?.length ?? 0) > 1) return null;
  const { axis: _axis, ...opts } = (layers.fyScaleOpts ?? layers.yScaleOpts) as Record<string, unknown>;
  const categories = (opts.domain as string[] | undefined) ?? [];
  if (!categories.length) return null;
  const gaps = drawnSectionGaps(layers, height, heightFromModel, marginBottom);
  const gapTotal = gaps ? gaps.before.length * gaps.px : 0;
  const top = layers.marginTop ?? TBL_MARGIN_TOP;
  const bottom = height - (layers.marginBottom ?? marginBottom);
  const range = [top, bottom - gapTotal] as const;
  if (!(range[1] > range[0])) return null;
  const scaleAt = (round: boolean) =>
    Plot.scale({ y: { type: "band", ...opts, ...(round ? { round: true } : {}), range } }) as {
      apply: (v: unknown) => number | undefined;
      bandwidth?: number;
      step?: number;
    };
  // Plot rounds a band to whole px when flooring its step loses at most 30px over the band
  // (its autoScaleRound).
  const plain = scaleAt(false);
  const step = plain.step ?? 0;
  const inner = Number(opts.paddingInner ?? opts.padding ?? 0);
  const rounds = (step - Math.floor(step)) * (categories.length - inner) <= 30;
  const scale = rounds ? scaleAt(true) : plain;
  const rank = new Map(categories.map((c, i) => [c, i] as const));
  const starts = (gaps?.before ?? []).map((c) => rank.get(c) ?? Infinity);
  return {
    top,
    bottom,
    categories,
    row: (c) => {
      const i = rank.get(c);
      const y = i == null ? undefined : scale.apply(c);
      if (i == null || y == null || !Number.isFinite(y)) return null;
      const y0 = y + starts.filter((s) => s <= i).length * (gaps?.px ?? 0);
      return [y0, y0 + (scale.bandwidth ?? 0)];
    },
  };
}
