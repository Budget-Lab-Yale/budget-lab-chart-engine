// The label of a horizontal reference line (`annotations.yAxis`) on a vertical chart with bars: along its line to
// where it is clear of them, or past the last bar in a right margin that grows for it. Px geometry, no DOM.
import { labelMovedToLegend } from "./annotation-legend";
import type { PxBox } from "./axes";
import { BAR_CLEAR } from "./bar-clear";
import { TBL_MARGIN_RIGHT } from "./theme";
import { keptValueLabels } from "./tick-room";
import type { RenderOptions } from "./pane";
import { resolveAnnotations } from "../spec/annotations";
import type { ChartSpec } from "../spec/types";

/** Px between the places tried along the line. */
const STEP = 4;
/** Px between the halo of a label past the last bar and the image's edge. */
const EDGE_AIR = 2;

/** What stands in the plot at a right margin: the bars as painted, the chart's other texts, and the svg x's a label
 *  that slides may span. */
export interface LineLabelPlot {
  bars: PxBox[];
  texts: PxBox[];
  left: number;
}

export interface LineLabelPlace {
  /** Px it moves across, + to the right. */
  shift: number;
  /** It is on a bar where it stands. */
  onBar: boolean;
  /** The right margin that would hold it past the last bar. */
  margin?: number;
}

const meets = (a: PxBox, b: PxBox, pad: number): boolean =>
  a.x0 < b.x1 + pad - 1e-6 && b.x0 < a.x1 + pad - 1e-6 && a.y0 < b.y1 + pad - 1e-6 && b.y0 < a.y1 + pad - 1e-6;
export const moveAcross = (b: PxBox, dx: number): PxBox => ({ ...b, x0: b.x0 + dx, x1: b.x1 + dx });

/** How far a label moves to stand at the end of its line. */
export const lineEndShift = (box: PxBox, width: number): number => width - EDGE_AIR - box.x1;

/** Where a label goes whose halo is `box` at its default place: there if that is BAR_CLEAR px off every bar, else at
 *  the end of its line, else the nearest clear place to the left. With none, it stays, and `margin` is the least
 *  right margin up to `limit` that would make room at the end. `others` are the labels already placed, where each stands at
 *  a right margin. */
export function placeLineLabel(box: PxBox, o: { width: number; margin: number; limit: number; at: (margin: number) => LineLabelPlot; others: Array<(margin: number) => PxBox> }): LineLabelPlace {
  const now = o.at(o.margin);
  const onBar = (b: PxBox, p: LineLabelPlot): boolean => p.bars.some((r) => meets(b, r, BAR_CLEAR));
  if (!onBar(box, now)) return { shift: 0, onBar: false };
  const clear = (b: PxBox, p: LineLabelPlot, margin: number): boolean => !onBar(b, p) && !p.texts.some((t) => meets(b, t, 0)) && !o.others.some((t) => meets(b, t(margin), 0));
  const end = lineEndShift(box, o.width);
  if (clear(moveAcross(box, end), now, o.margin)) return { shift: end, onBar: false };
  for (let dx = -STEP; box.x0 + dx >= now.left; dx -= STEP) {
    const b = moveAcross(box, dx);
    if (clear(b, now, o.margin)) return { shift: dx, onBar: false };
  }
  // The bars' own padding shrinks as the margin grows, so the margin is found by steps.
  for (let margin = Math.floor(o.margin) + 1; margin <= o.limit; margin++) {
    if (clear(moveAcross(box, end), o.at(margin), margin)) return { shift: 0, onBar: true, margin };
  }
  return { shift: 0, onBar: true };
}

/** What a chart or pane says of its right margin: its plot's width as drawn, and the margin a label of its needs. */
export interface LineLabelRoom {
  plot: number;
  margin?: number;
}

/** The most a right margin may grow to from `base`: the plot, `plot` px wide there, keeps half the width it had before
 *  the left margin took `lost` px of it (tick-room.ts). */
export const marginLimit = (base: number, plot: number, lost = 0): number => Math.floor(base + Math.max(0, plot - lost) / 2);

/** How often a layout may change under the margin it asked for. */
const PASSES = 3;

/** `render` at the right margin its horizontal reference lines' labels need: drawn once, and again only where the
 *  `roomsOf` what it drew ask for more. A figure's panes all take one margin, so their plots stay level. A hook may be
 *  called once for each thing it names, so a chart with hooks is measured first in layouts that call none but
 *  `valueLabel`, whose answers are kept: the label keeps off what it prints. */
export function withLineLabelRoom<T>(spec: ChartSpec, opts: RenderOptions, render: (opts: RenderOptions) => T, roomsOf: (drawn: T) => Array<LineLabelRoom | undefined>): T {
  const base = opts.marginRight ?? TBL_MARGIN_RIGHT;
  let own: RenderOptions = { ...opts, lineLabelMargin: base };
  const bars = spec.chartType === "bar" || spec.chartType === "stacked" || spec.chartType === "waterfall" || spec.chartType === "histogram";
  if (!bars || spec.orientation === "horizontal" || !resolveAnnotations(spec).yAxis.some((m) => m.label && !labelMovedToLegend(spec, m) && !placedByHand(m))) return render(own);
  const hooked = Object.values(opts.hooks ?? {}).some((h) => h != null);
  const hooks = keptValueLabels(opts.hooks);
  if (hooked) own = { ...own, hooks };
  let margin = base;
  for (let pass = 1; ; pass++) {
    // Notes are of the layout that is kept.
    const notes: string[] = [];
    const at = { ...own, ...(margin > base ? { marginRight: margin } : {}) };
    const drawn = render(hooked ? { ...at, hooks: hooks?.valueLabel ? { valueLabel: hooks.valueLabel } : undefined, measureOnly: () => {} } : opts.measureOnly ? { ...at, measureOnly: (w) => notes.push(w) } : at);
    const rooms = roomsOf(drawn).flatMap((r) => r ?? []);
    const limit = Math.min(...rooms.map((r) => marginLimit(base, r.plot + margin - base, opts.plotLost)));
    const need = Math.max(margin, ...rooms.flatMap((r) => (r.margin != null && r.margin <= limit ? [r.margin] : [])));
    if (need > margin && pass <= PASSES) {
      margin = need;
      continue;
    }
    if (hooked) return render(at);
    for (const w of notes) opts.measureOnly!(w);
    return drawn;
  }
}

/** Whether the author placed the label along or off its line. `labelSide` alone does not. */
export const placedByHand = (m: { labelPosition?: unknown; labelDx?: number; labelDy?: number }): boolean =>
  m.labelPosition != null || m.labelDx != null || m.labelDy != null;
