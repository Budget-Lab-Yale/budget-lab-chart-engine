// The layout of a chart whose value ticks or value labels would run into something: the left margin that keeps a
// vertical chart's bars, lines, areas and dots clear of its ticks, and what becomes of its net totals and levels. The ticks are drawn from the svg's left
// edge, over the plot where they are wider than its margin.
import { measuredLabelWidth } from "./axes";
import { drawnBand } from "./drawn-band";
import { labelRoomWarning, onNamesWarning, type LabelRoom } from "./label-room";
import type { MarkLayers } from "./marks/index";
import { TBL } from "./theme";
import type { RenderOptions } from "./pane";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import type { ChartSpec } from "../spec/types";

/** Px from the svg's left edge to a tick's text, and past the text to the end of its plate, on a card that draws the
 *  ticks on plates (embed/styles.ts .figure-y-axis-overlay). */
export const PLATE_PAD_PX = 4;
/** Px left between a tick and the first bar or mark where the margin grows. */
export const AIR_PX = 4;

/** The left edge of the first bar, or of the first mark, of a plot that runs from `left` to `right`. */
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

/** What a chart or pane that draws value ticks needs to keep its bars or marks clear of them. */
export interface TickRoom {
  /** The px from the svg's left edge to the end of the widest tick, or of the widest that covers a mark. */
  end: number;
  /** The left margin it was drawn with. */
  margin: number;
  firstBar: FirstBarAt;
  /** Its plot's width at left margin `left`: a figure's columns can share a change of margin out between them. */
  plotAt: (left: number) => number;
  /** Whether a tick covers a mark (tick-marks.ts). Unset for bars, where the widest one reaching the first bar counts. */
  covers?: boolean;
  /** Set with it: whether a tick is long enough to cover a mark that stands where the plot starts. */
  near?: boolean;
}

/** The room of a chart or pane drawn at `margin` with a plot `plot` px wide, its outer width fixed. */
export function tickRoomOf(ticks: string[], firstBar: FirstBarAt, margin: number, plot: number, plates: boolean): TickRoom {
  const wide = Math.max(0, ...ticks.flatMap((t) => t.split("\n")).map((l) => measuredLabelWidth(l, TBL.size.axis)));
  return { end: wide + (plates ? PLATE_PAD_PX : 0), margin, firstBar, plotAt: (left) => plot - (left - margin) };
}

/** The one left margin at which the ticks of every chart or pane in `drawn` stand clear of its first bar or mark. Null where
 *  they all do as drawn, or where that would leave any of the plots under half the width it has. */
function marginForTicks(drawn: TickRoom[]): number | null {
  const barAt = (r: TickRoom, left: number): number => r.firstBar(left, left + r.plotAt(left));
  const rooms = drawn.filter((r) => Number.isFinite(barAt(r, r.margin)));
  if (!rooms.some((r) => r.covers ?? r.end > barAt(r, r.margin))) return null;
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

/** Whether a chart's value ticks stand on its left, where its bars or marks can run under them. */
export const drawsOverTicks = (spec: ChartSpec): boolean =>
  !valueAxisIsX(spec) && ["bar", "histogram", "stacked", "waterfall", "line", "area", "scatter", "dotplot", "dumbbell"].includes(spec.chartType);

/** Layouts tried before net totals and levels are given up on. Each one moves the margin or adds a line, so few are. */
const TRIES = 12;

/** What a chart, or each of a figure's panes, says of its layout. */
export interface DrawnRooms {
  ticks: TickRoom[];
  labels: LabelRoom[];
}

/** `render` at the left margin its value ticks need, and with its net totals or levels in a form that runs into
 *  nothing (label-room.ts): drawn once, and again only where the `readRooms` of what it drew ask for more. A label that
 *  touches another, a bar beside its own, a tick or the chart's edge has every one broken to its band step, the margin then growing until
 *  they clear the ticks; where that is not enough they are all left out and `warn` is told. Totals asked for by name
 *  stay as broken. A hook may be called once for each thing it names, so a chart with hooks is measured first in
 *  layouts that draw nothing and call none but `valueLabel`, whose answers are kept; one with a `tickLabel` hook,
 *  whose ticks cannot be measured so, keeps its margin, and no label of it counts as on a tick.
 *  `elsewhere` gives the rooms of the title selectors' options: the marks of every one count, so that a change of
 *  option does not move the plot. */
export function withTickRoom<T>(spec: ChartSpec, opts: RenderOptions, render: (opts: RenderOptions) => T, readRooms: (drawn: T) => DrawnRooms, warn: (w: string) => void, elsewhere?: (opts: RenderOptions) => TickRoom[]): T {
  const horizontal = spec.orientation === "horizontal";
  const labelled = spec.chartType === "stacked" || (spec.chartType === "waterfall" && spec.valueLabels?.show === true);
  const moves = drawsOverTicks(spec) && opts.marginLeft == null && !opts.hooks?.tickLabel;
  if (opts.measuresTicks || !(moves || labelled)) return render(opts);
  const hooks = labelled ? keptValueLabels(opts.hooks) : opts.hooks;
  const own = { ...opts, measuresTicks: true, ...(hooks ? { hooks } : {}) };
  const hooked = Object.values(hooks ?? {}).some((h) => h != null);
  // The measured ticks are the engine's own text, not what a `tickLabel` hook writes.
  const roomsOf = (drawn: T): DrawnRooms => {
    const { ticks, labels } = readRooms(drawn);
    return { ticks, labels: opts.hooks?.tickLabel ? labels.map((l) => ({ ...l, faults: l.faults.filter((f) => f.why !== "tick"), tickShort: 0 })) : labels };
  };
  // Notes are of the layout that is kept.
  let notes: string[] = [];
  type At = Pick<RenderOptions, "marginLeft" | "labelPlan">;
  const measure = (at: At): T => {
    const into: string[] = (notes = []);
    const o = { ...own, ...at };
    if (hooked) return render({ ...o, hooks: labelled && hooks?.valueLabel ? { valueLabel: hooks.valueLabel } : undefined, measureOnly: (w) => into.push(w) });
    return render(opts.measureOnly ? { ...o, measureOnly: (w) => into.push(w) } : o);
  };
  const keep = (drawn: T, at: At): T => {
    const low = labelled ? onNamesWarning(roomsOf(drawn).labels) : null;
    if (low) warn(low);
    if (hooked) return render({ ...own, ...at });
    for (const w of notes) opts.measureOnly?.(w);
    return drawn;
  };
  let at: At = {};
  let drawn = measure(at);
  const drawnFirst = moves ? roomsOf(drawn).ticks : [];
  const first = drawnFirst.some((r) => r.near) ? [...drawnFirst, ...(elsewhere?.(own) ?? [])] : drawnFirst;
  const margin = marginForTicks(first);
  if (margin != null) {
    at = { marginLeft: margin };
    drawn = measure(at);
    // Marks a wider margin moved up or down, under other x labels or a callout's axis, may lie under other ticks.
    for (let k = 0, all = first; k < TRIES; k++) {
      const now = roomsOf(drawn).ticks;
      if (!now.some((r) => r.covers)) break;
      all = all.map((r, i) => (now[i]?.covers ? { ...r, covers: true, end: Math.max(r.end, now[i]!.end), firstBar: now[i]!.firstBar } : r));
      const left = marginForTicks(all);
      if (left == null || left <= at.marginLeft!) break;
      drawn = measure((at = { marginLeft: left }));
    }
  }
  const faulty = (d: T): boolean => roomsOf(d).labels.some((l) => l.faults.length > 0);
  if (!labelled || !faulty(drawn)) return keep(drawn, at);
  const usual = at;
  for (let k = 0, lines = 1; k < TRIES; k++) {
    drawn = measure(at = { ...at, labelPlan: { kind: "wrap", lines } });
    const { ticks, labels } = roomsOf(drawn);
    const most = Math.max(lines, ...labels.map((l) => l.lines));
    const now = at.marginLeft ?? Math.max(0, ...first.map((r) => r.margin));
    const left = Math.max(marginForTicks(ticks) ?? now, now + Math.ceil(Math.max(0, ...labels.map((l) => l.tickShort))));
    const grows = first.length > 0 && left > now && first.every((r) => r.plotAt(left) >= r.plotAt(r.margin) / 2);
    if (most === lines && !grows) break;
    lines = most;
    if (grows) at = { ...at, marginLeft: left };
  }
  const { labels } = roomsOf(drawn);
  if (!labels.some((l) => l.faults.length)) return keep(drawn, at);
  const asked = spec.chartType === "stacked" && spec.barStack?.netDisplay === "text";
  warn(labelRoomWarning(labels, horizontal, asked));
  if (asked) return keep(drawn, at);
  at = { ...usual, labelPlan: { kind: "out" } };
  return keep(measure(at), at);
}

/** `hooks` with a `valueLabel` that is called once for each label, however often the chart is laid out. */
function keptValueLabels(hooks: RenderOptions["hooks"]): RenderOptions["hooks"] {
  const hook = hooks?.valueLabel;
  if (!hook) return hooks;
  const kept = new Map<string, string | null>();
  return {
    ...hooks,
    valueLabel: (ctx) => {
      const key = JSON.stringify([ctx.facet ?? null, ctx.series, ctx.category, ctx.value, ctx.rendered]);
      if (!kept.has(key)) kept.set(key, hook(ctx));
      return kept.get(key)!;
    },
  };
}
