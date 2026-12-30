// The clear space the engine keeps between a label it places and a bar, and where a horizontal chart's bars
// stand, for the marker labels above its rows (marker-stack.ts). Worked out before the render, no DOM.
import { labelMovedToLegend } from "./annotation-legend";
import type { PxBox } from "./axes";
import { CALLOUT_HALO_RIM, CAP_EM, DESCENDER_EM } from "./callout-placement";
import { drawnBand } from "./drawn-band";
import { horizontalRows } from "./horizontal-rows";
import type { MarkLayers } from "./marks/index";
import { TBL } from "./theme";
import { resolveAnnotations } from "../spec/annotations";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import type { ChartSpec } from "../spec/types";

/** Px kept clear between a label's halo and any bar as painted, for a label its author did not place. */
export const BAR_CLEAR = 4;

/** `tbl-chart validate`'s warning for a label no place clears of the bars. */
export const labelOnBarWarning = (at: string, label: string, x?: string, pane?: string): string =>
  `${at} ${JSON.stringify(label)}${x != null ? ` at x ${JSON.stringify(x)}` : ""}${pane ? ` in pane ${JSON.stringify(pane)}` : ""} is on a bar or within ${BAR_CLEAR}px of one: no place for it is clear`;

/** The same for a marker or band label whose letters are on a line or dot of the data. */
export const labelOnMarkWarning = (at: string, label: string, pane?: string): string =>
  `${at} ${JSON.stringify(label)}${pane ? ` in pane ${JSON.stringify(pane)}` : ""} is on a line or dot of the data: no place for it is clear`;

/** Whether a chart type draws lines or dots that a label at the top of a vertical plot may cover. */
export const drawsLinesOrDots = (type: ChartSpec["chartType"]): boolean =>
  type === "line" || type === "area" || type === "scatter" || type === "dotplot" || type === "dumbbell";

/** Whether a chart has a marker or band label the engine places at the top. */
export function hasTopLabels(spec: ChartSpec): boolean {
  const { xAxis, bands } = resolveAnnotations(spec);
  const drawn = (e: Parameters<typeof labelMovedToLegend>[1]): boolean => !!e.label && !labelMovedToLegend(spec, e);
  return xAxis.some((m) => drawn(m) && m.labelDy == null && (m.labelPosition ?? "top") === "top") || bands.some(drawn);
}

/** Whether a vertical chart with bars, lines or dots may have a marker or band label the engine places at the top of its plot, where its
 *  value axis may run on for it: for a chart with no size, which is not laid out (pane.ts). */
export function topLabelsOverMarks(spec: ChartSpec): boolean {
  if (valueAxisIsX(spec) || spec.yAxisPolicy?.max != null) return false;
  if (!drawsLinesOrDots(spec.chartType) && spec.chartType !== "bar" && spec.chartType !== "stacked" && spec.chartType !== "waterfall" && spec.chartType !== "histogram") return false;
  return hasTopLabels(spec);
}

/** A bar as the chart draws it: its category, its slot in a group, and the values it spans (a stack's whole
 *  side of zero is one). A histogram's bin has x values instead of a category. */
export interface ChartBar {
  cat?: string;
  slot?: string;
  x0?: number;
  x1?: number;
  lo: number;
  hi: number;
  /** A stack's net dot instead, at its category's middle and the value `lo` = `hi`: its px radius as painted. */
  r?: number;
}

/** The net dots a stack draws, for the labels that keep off its bars. */
export const netDotBars = (spec: ChartSpec, layers: MarkLayers): ChartBar[] =>
  spec.chartType !== "stacked" ? [] : (layers.dots ?? []).flatMap((d) => (d.r != null && typeof d.x === "string" ? [{ cat: d.x, lo: d.y, hi: d.y, r: d.r }] : []));

/** The part of a vertical chart's bar painted in a frame from `top` to `top` + `span`: its svg y's, or null where
 *  none is (no height, or wholly past an end of the axis). A net dot is painted whole, on the axis or not. */
export function paintedBar(b: ChartBar, domain: [number, number], top: number, span: number): [number, number] | null {
  const px = (v: number): number => top + ((domain[1] - v) / (domain[1] - domain[0])) * span;
  if (b.r != null) return [px(b.lo) - b.r, px(b.lo) + b.r];
  const y0 = Math.max(top, Math.min(px(b.lo), px(b.hi)));
  const y1 = Math.min(top + span, Math.max(px(b.lo), px(b.hi)));
  return y1 > y0 ? [y0, y1] : null;
}

/** How far (whole px, 0 for none) a horizontal chart's top marker label must rise to stand BAR_CLEAR off every
 *  bar: `home` the row it stands over ("" for the first), its text from `x0` to `x1`, its last baseline `foot`
 *  px and its first `rise` px above where a lone label's stands. */
export type OverBars = (home: string, x0: number, x1: number, foot: number, rise: number) => number;

/** A lone top label's baseline below its row's top edge (px): Plot's first line, 0.71em below its anchor, at
 *  `topDy`, and the half px Plot shifts text by. */
export const baselineUnder = (topDy: number): number => topDy + 0.71 * TBL.size.annotation + 0.5;

/** `OverBars` for the rows as drawn at this size, or undefined on a chart whose rows have no px geometry. */
export function overHorizontalBars(o: {
  layers: MarkLayers;
  height: number;
  heightFromModel: boolean | undefined;
  marginBottom: number;
  bars: ReadonlyArray<ChartBar>;
  /** A value's svg x, and the frame's left and right edges, which cut a bar. */
  valuePx: (v: number) => number;
  frame: [number, number];
  topDy: number;
}): OverBars | undefined {
  const rows = horizontalRows(o.layers, o.height, o.heightFromModel, o.marginBottom, true);
  if (!rows) return undefined;
  const rank = new Map(rows.categories.map((c, i) => [c, i] as const));
  const slots = o.layers.yScaleOpts as { domain?: unknown[] };
  const grouped = o.layers.fyScaleOpts != null && (slots.domain?.length ?? 0) > 1;
  const boxes = o.bars.flatMap((b): Array<PxBox & { row: number }> => {
    const row = b.cat == null ? null : rows.row(b.cat);
    if (!row) return [];
    let [y0, y1] = row;
    if (grouped) {
      const inner = drawnBand(o.layers.yScaleOpts as Record<string, unknown>, [0, y1 - y0]);
      const at = inner.apply(b.slot);
      if (at == null || !Number.isFinite(at)) return [];
      [y0, y1] = [y0 + at, y0 + at + (inner.bandwidth ?? 0)];
    }
    const [a, z] = [o.valuePx(b.lo), o.valuePx(b.hi)];
    if (b.r != null) {
      const mid = (y0 + y1) / 2;
      return [{ x0: a - b.r, x1: a + b.r, y0: mid - b.r, y1: mid + b.r, row: rank.get(b.cat!)! }];
    }
    const x0 = Math.max(o.frame[0], Math.min(a, z));
    const x1 = Math.min(o.frame[1], Math.max(a, z));
    return x1 > x0 ? [{ x0, x1, y0, y1, row: rank.get(b.cat!)! }] : [];
  });
  const rim = CALLOUT_HALO_RIM + BAR_CLEAR;
  const size = TBL.size.annotation;
  return (home, x0, x1, foot, rise) => {
    const first = home === "" ? 0 : (rank.get(home) ?? 0);
    const y = (home === "" ? rows.top : (rows.row(home)?.[0] ?? rows.top)) + baselineUnder(o.topDy);
    // Rows above a section's own first row move away as its gap opens.
    const under = boxes.filter((b) => b.row >= first && b.x0 < x1 + rim && x0 - rim < b.x1);
    let up = 0;
    for (;;) {
      const y0 = y - up - rise - CAP_EM * size - rim;
      const y1 = y - up - foot + DESCENDER_EM * size + rim;
      const more = under.reduce((m, b) => (b.y0 < y1 - 1e-6 && y0 < b.y1 - 1e-6 ? Math.max(m, Math.ceil(y1 - b.y0 - 1e-6)) : m), 0);
      if (more === 0) return up;
      up += more;
    }
  };
}
