// The left margin that keeps a vertical chart's bars clear of its value ticks. The ticks are drawn from the svg's left
// edge, over the plot where they are wider than its margin.
import { measuredLabelWidth } from "./axes";
import { drawnBand } from "./drawn-band";
import type { MarkLayers } from "./marks/index";
import { TBL } from "./theme";
import type { RenderOptions } from "./pane";
import { hasPaneFormats } from "../spec/pane-formats";
import type { ChartSpec } from "../spec/types";

/** Px from the svg's left edge to a tick's text, and past the text to the end of its plate, on a card that draws the
 *  ticks on plates (embed/styles.ts .figure-y-axis-overlay). */
const PLATE_PAD_PX = 4;
/** Px left between a tick and the first bar where the margin grows. */
const AIR_PX = 4;

/** The left edge of the first bar of a plot that runs from `left` to `right`. */
export type FirstBarAt = (left: number, right: number) => number;

/** The first bar's left edge on a band axis, or on the group and series scales of grouped bars; null without one. */
export function firstBarOnBands(layers: MarkLayers, xOpts: Record<string, unknown>): FirstBarAt | null {
  const grouped = layers.xScaleField === "fx";
  const { axis: _axis, label: _label, ...opts } = (grouped ? (layers.fxScaleOpts ?? {}) : { ...xOpts, ...(layers.xScaleOpts ?? {}) }) as Record<string, unknown>;
  const first = Array.isArray(opts.domain) ? (opts.domain as string[])[0] : undefined;
  if (first == null) return null;
  return (left, right) => {
    const scale = drawnBand(opts, [left, right]);
    const at = scale.apply(first) ?? NaN;
    if (!grouped) return at;
    const { axis: _a, label: _l, ...inner } = (layers.xScaleOpts ?? {}) as Record<string, unknown>;
    const series = Array.isArray(inner.domain) ? (inner.domain as string[])[0] : undefined;
    return series == null ? at : at + (drawnBand(inner, [0, scale.bandwidth ?? 0]).apply(series) ?? 0);
  };
}

/** What a chart or pane that draws value ticks needs to keep its bars clear of them. */
export interface TickRoom {
  /** The px from the svg's left edge to the end of the widest tick. */
  end: number;
  /** The left margin it was drawn with. */
  margin: number;
  firstBar: FirstBarAt;
  /** Its plot's width at left margin `left`: a figure's columns can share a change of margin out between them. */
  plotAt: (left: number) => number;
}

/** The room of a chart or pane drawn at `margin` with a plot `plot` px wide, its outer width fixed. */
export function tickRoomOf(ticks: string[], firstBar: FirstBarAt, margin: number, plot: number, plates: boolean): TickRoom {
  const wide = Math.max(0, ...ticks.flatMap((t) => t.split("\n")).map((l) => measuredLabelWidth(l, TBL.size.axis)));
  return { end: wide + (plates ? PLATE_PAD_PX : 0), margin, firstBar, plotAt: (left) => plot - (left - margin) };
}

/** The one left margin at which the ticks of every chart or pane in `drawn` stand clear of its first bar. Null where
 *  they all do as drawn, or where that would leave any of the plots under half the width it has. */
function marginForTicks(drawn: TickRoom[]): number | null {
  const barAt = (r: TickRoom, left: number): number => r.firstBar(left, left + r.plotAt(left));
  const rooms = drawn.filter((r) => Number.isFinite(barAt(r, r.margin)));
  if (!rooms.some((r) => r.end > barAt(r, r.margin))) return null;
  // The bars' own padding shrinks as the margin grows, so the margin is found by steps. It ends at the limit: each step
  // is a px or more, and every plot narrows.
  let left = Math.max(...rooms.map((r) => r.margin));
  while (rooms.every((r) => r.plotAt(left) >= r.plotAt(r.margin) / 2)) {
    const short = Math.max(...rooms.map((r) => r.end + AIR_PX - barAt(r, left)));
    if (!(short > 0)) return left;
    left += Math.max(1, Math.ceil(short));
  }
  return null;
}

/** PRIVATE, for one review (pp18): set on `globalThis` to "own", each pane of a figure with `pane_formats` takes the left
 *  margin its own ticks need. Unset, every pane takes one margin. One of the two goes once it is chosen. */
const PANE_MARGINS = "__tblPaneMargins";
export const ownPaneMargins = (spec: ChartSpec): boolean =>
  (globalThis as Record<string, unknown>)[PANE_MARGINS] === "own" && hasPaneFormats(spec);

/** The least left margin at which a pane's ticks stand clear of its plot, its outer width fixed: narrower than the one
 *  it was drawn at where its ticks are, wider only for bars, as `marginForTicks`, and by the same limit. */
function marginOfOwn(r: TickRoom, bars: boolean): number {
  const plotAt = (left: number): number => r.plotAt(r.margin) - (left - r.margin);
  const most = bars ? r.margin + r.plotAt(r.margin) / 2 : r.margin;
  for (let left = 0; left <= most;) {
    const short = r.end + AIR_PX - r.firstBar(left, left + plotAt(left));
    if (!(short > 0)) return left;
    left += Math.max(1, Math.ceil(short));
  }
  return r.margin;
}

/** `render` with each pane at its own margin (ownPaneMargins), read off a layout that draws nothing and calls no hook. */
export function withOwnTickRoom<T>(spec: ChartSpec, opts: RenderOptions, render: (opts: RenderOptions) => T, roomsOf: (drawn: T) => Array<[string, TickRoom | undefined]>): T {
  const own = { ...opts, measuresTicks: true };
  const drawn = render({ ...own, hooks: undefined, measureOnly: () => {} });
  const paneMargins = new Map(roomsOf(drawn).flatMap(([pane, room]): Array<[string, number]> => (room ? [[pane, marginOfOwn(room, GROWS.has(spec.chartType))]] : [])));
  return render({ ...own, paneMargins });
}

/** The chart types whose left margin grows for their ticks. */
const GROWS: ReadonlySet<string> = new Set(["bar", "stacked", "waterfall", "histogram"]);

/** `render` at the left margin its value ticks need: drawn once, and again only where the `roomsOf` what it drew ask for
 *  more. A hook may be called once for each thing it names, so a chart with hooks is measured first in a layout that
 *  draws nothing and calls none; one with a `tickLabel` hook, whose ticks cannot be measured so, keeps its margin. */
export function withTickRoom<T>(spec: ChartSpec, opts: RenderOptions, render: (opts: RenderOptions) => T, roomsOf: (drawn: T) => Array<TickRoom | undefined>): T {
  if (!GROWS.has(spec.chartType) || spec.orientation === "horizontal" || opts.marginLeft != null || opts.measuresTicks || opts.hooks?.tickLabel) {
    return render(opts);
  }
  const own = { ...opts, measuresTicks: true };
  const hooked = Object.values(opts.hooks ?? {}).some((h) => h != null);
  // Notes are of the layout that is kept.
  const notes: string[] = [];
  const first = render(hooked ? { ...own, hooks: undefined, measureOnly: () => {} } : opts.measureOnly ? { ...own, measureOnly: (w) => notes.push(w) } : own);
  const margin = marginForTicks(roomsOf(first).flatMap((r) => r ?? []));
  if (margin != null) return render({ ...own, marginLeft: margin });
  if (hooked) return render(own);
  for (const w of notes) opts.measureOnly!(w);
  return first;
}
