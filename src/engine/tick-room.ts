// The left margin that keeps a vertical chart's bars clear of its value ticks. The ticks are drawn from the svg's left
// edge, over the plot where they are wider than its margin.
import { measuredLabelWidth } from "./axes";
import { drawnBand } from "./drawn-band";
import type { MarkLayers } from "./marks/index";
import { TBL } from "./theme";
import type { RenderOptions } from "./pane";
import type { ChartSpec } from "../spec/types";

/** Px from the svg's left edge to a tick's text, and past the text to the end of its plate, on a card that draws the
 *  ticks on plates (embed/styles.ts .figure-y-axis-overlay). */
const PLATE_PAD_PX = 4;
/** Px left between a tick and the first bar where the margin grows. */
const AIR_PX = 4;

/** The left edge of the first bar at left margin `left`. */
export type FirstBarAt = (left: number) => number;

/** The first bar's left edge on a band axis, or on the group and series scales of grouped bars; null without one. */
export function firstBarOnBands(layers: MarkLayers, xOpts: Record<string, unknown>, right: number): FirstBarAt | null {
  const grouped = layers.xScaleField === "fx";
  const { axis: _axis, label: _label, ...opts } = (grouped ? (layers.fxScaleOpts ?? {}) : { ...xOpts, ...(layers.xScaleOpts ?? {}) }) as Record<string, unknown>;
  const first = Array.isArray(opts.domain) ? (opts.domain as string[])[0] : undefined;
  if (first == null) return null;
  return (left) => {
    const scale = drawnBand(opts, [left, right]);
    const at = scale.apply(first) ?? NaN;
    if (!grouped) return at;
    const { axis: _a, label: _l, ...inner } = (layers.xScaleOpts ?? {}) as Record<string, unknown>;
    const series = Array.isArray(inner.domain) ? (inner.domain as string[])[0] : undefined;
    return series == null ? at : at + (drawnBand(inner, [0, scale.bandwidth ?? 0]).apply(series) ?? 0);
  };
}

/** The left margin at which every tick stands clear of the first bar, or null where they do at `margin`, or where that
 *  would leave the plot under half the width it has. */
export function marginForTicks(ticks: string[], firstBar: FirstBarAt, margin: number, plot: number, plates: boolean): number | null {
  const wide = Math.max(0, ...ticks.flatMap((t) => t.split("\n")).map((l) => measuredLabelWidth(l, TBL.size.axis)));
  const end = wide + (plates ? PLATE_PAD_PX : 0);
  if (!(end > firstBar(margin))) return null;
  // The bars' own padding shrinks as the margin grows, so the margin is found by steps.
  let left = margin;
  for (let i = 0; i < 20; i++) {
    const short = end + AIR_PX - firstBar(left);
    if (short <= 0) break;
    left += Math.max(1, Math.ceil(short));
  }
  return left <= margin + plot / 2 ? left : null;
}

/** `render` at the left margin its value ticks need: drawn once, and again only where `marginsOf` what it drew asks for
 *  more. A hook may be called once for each thing it names, so a chart with hooks is measured first in a layout that
 *  draws nothing and calls none; one with a `tickLabel` hook, whose ticks cannot be measured so, keeps its margin. */
export function withTickRoom<T>(spec: ChartSpec, opts: RenderOptions, render: (opts: RenderOptions) => T, marginsOf: (drawn: T) => Array<number | undefined>): T {
  const bars = spec.chartType === "bar" || spec.chartType === "stacked" || spec.chartType === "waterfall" || spec.chartType === "histogram";
  if (!bars || spec.orientation === "horizontal" || opts.marginLeft != null || opts.measuresTicks || opts.hooks?.tickLabel) {
    return render(opts);
  }
  const own = { ...opts, measuresTicks: true };
  const hooked = Object.values(opts.hooks ?? {}).some((h) => h != null);
  // Notes are of the layout that is kept.
  const notes: string[] = [];
  const first = render(hooked ? { ...own, hooks: undefined, measureOnly: () => {} } : opts.measureOnly ? { ...own, measureOnly: (w) => notes.push(w) } : own);
  const margins = marginsOf(first).flatMap((m) => m ?? []);
  if (margins.length) return render({ ...own, marginLeft: Math.max(...margins) });
  if (hooked) return render(own);
  for (const w of notes) opts.measureOnly!(w);
  return first;
}
