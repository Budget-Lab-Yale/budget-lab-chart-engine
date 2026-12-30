// A horizontal chart's top value-axis marker labels (annotations.xAxis) that would print over one
// another, moved apart. The layout is the vertical chart's (annotation-paint.ts placeLabelCluster)
// turned over: a vertical chart's labels hang down beside their lines, a horizontal chart's stand
// above the rows, where the lines do not reach, so the rows count UP from the first bar and each
// stacked label is joined to its line by carrying the line up beside it. A label, or a whole stack, that
// would come within BAR_CLEAR px of a bar rises until it does not. Estimates only, no DOM, so the live
// chart and the PNG export agree.
import { annotationLabelWidth, edgeLabelWidth, labelSpan, placeLabelCluster, FRAME_LABEL_EDGE_PAD, MARKER_LABEL_LINE_GAP, type ClusterLabel, type MarkerLabelFit } from "./annotation-paint";
import { BAR_CLEAR, baselineUnder, type OverBars } from "./bar-clear";
import { CALLOUT_HALO_RIM, CAP_EM, DESCENDER_EM } from "./callout-placement";
import { TBL } from "./theme";

/** Line pitch inside a label, and row pitch between labels (the vertical stagger's 13). */
const LINE_H = TBL.size.annotation;
const ROW_H = 13;
/** Two labels in one row stand at least this far apart (the vertical stagger's). */
const GAP = 6;
/** Px kept between a carried line's painted edge and another label's glyphs: the text's halo. */
const STEM_AIR = CALLOUT_HALO_RIM;
/** The most labels whose sides are tried in every combination when a line crosses a text. */
const SIDES_MAX = 6;

/** Controller switch for the archive-wide change from collision-only to above-row placement. */
export const HORIZONTAL_TOP_LABELS_ABOVE_ROWS = true;

export interface StackLabel {
  marker: number;
  /** Where the label stands: labels over different rows (section blocks) never meet. */
  home: string;
  /** Its line's svg x. */
  px: number;
  text: string;
  anchor: "start" | "middle" | "end";
  dx: number;
  /** As it draws alone (fitMarkerLabel); absent: `text` at `anchor` and `dx`. */
  fit?: MarkerLabelFit;
  /** The author left the side and dx to the engine. */
  engineSide: boolean;
  /** The author's own nudge: the label is placed by hand and stays there. */
  labelDy?: number;
  /** An authored horizontal nudge suppresses the new default rise, but still takes part in the old stack. */
  labelDx?: number;
  /** A figure-wide first-baseline rise. Only an authored obstacle or a bar can raise it locally. */
  sharedRise?: number;
  /** A label from the middle or bottom of the rows, placed by hand too: how far its last baseline stands above
   *  a lone top label's. */
  foot?: number;
  /** Its line's painted width. Absent: 1px. */
  stroke?: number;
}

export interface MarkerStackMeasure {
  key: string;
  home: string;
  rise: number;
  lines: number;
  /** Pane-local horizontal ink plus carried line; only boxes in the same pane can collide. */
  pane: string;
  x: [number, number];
  ceiling?: number;
  allowance?: number;
  inGap?: boolean;
}

/** One stack per home, from the union of the panes' needs. Its order cannot reverse when a pane's
 *  values or label sides reverse. Each label reserves its largest line count in every pane. */
export function sharedMarkerRises(
  measurements: ReadonlyArray<MarkerStackMeasure>,
): Record<string, number> {
  const union = new Map<string, MarkerStackMeasure>();
  for (const m of measurements) {
    const prev = union.get(m.key);
    union.set(m.key, { ...m, rise: Math.max(m.rise, prev?.rise ?? 0), lines: Math.max(m.lines, prev?.lines ?? 1) });
  }
  const rises: Record<string, number> = {};
  const placed: MarkerStackMeasure[] = [];
  const floors = new Map<string, number>();
  for (const m of union.values()) floors.set(m.home, Math.max(floors.get(m.home) ?? 0, m.rise - (m.lines - 1) * LINE_H));
  for (const m of [...union.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) {
    const boxes = measurements.filter((b) => b.key === m.key);
    const conflicts = placed.filter((p) => p.home === m.home && boxes.some((b) =>
      measurements.some((a) => a.key === p.key && a.pane === b.pane && meets(a.x, b.x, GAP))));
    let rise = Math.max(m.rise, floors.get(m.home)! + (m.lines - 1) * LINE_H);
    // Each conflict can be crossed only once: rise is monotone and the occupied intervals
    // are fixed. Disjoint boxes can reuse the lowest tier in every pane.
    for (const p of conflicts.sort((a, b) => rises[a.key]! - rises[b.key]!)) {
      const other = rises[p.key]!;
      if (rise - (m.lines - 1) * LINE_H < other + ROW_H && other - (p.lines - 1) * LINE_H < rise + ROW_H) {
        rise = other + ROW_H + (m.lines - 1) * LINE_H;
      }
    }
    rises[m.key] = rise;
    placed.push(m);
  }
  return rises;
}

export interface StackedLabel {
  fit: MarkerLabelFit;
  /** How far (px) its first line, and its last, stand above where a lone label's line does. */
  rise: number;
  foot: number;
  /** The pieces its line is carried up in, in px above the row's top edge: one, unless it would run through
   *  another label's text. */
  stem: Iv[];
}

type Iv = [number, number];
/** A label's glyphs, and the line carried up to it: svg x's, and px above the row's top edge. */
interface Text { x: Iv; up: Iv }
interface Stem { px: number; half: number; top: number }

/** How far above the row's top edge a stacked label's line is carried: to the label's top, or to the foot of one
 *  centred on it. */
const stemTop = (fit: MarkerLabelFit, foot: number, rise: number, topDy: number): number => Math.max(0, fit.anchor === "middle" ? foot + topDy : rise - topDy);

/** Whether a carried line's painted edge comes within STEM_AIR px of a text. */
const crosses = (s: Stem, t: Text): boolean =>
  s.top > 0 && s.px + s.half + STEM_AIR > t.x[0] && s.px - s.half - STEM_AIR < t.x[1] && t.up[1] + STEM_AIR > 0 && t.up[0] - STEM_AIR < s.top;

/** A label as it draws alone: its fit, and the px it takes above a lone label's foot. */
function alone(l: StackLabel): { fit: MarkerLabelFit; up: Iv } {
  const fit = l.fit ?? { text: l.text, lines: l.text.split("\n").length, anchor: l.anchor, dx: l.dx, width: annotationLabelWidth(l.text) };
  if (l.foot != null) return { fit, up: [l.foot, l.foot + fit.lines * LINE_H - 1] };
  // A label the engine wrapped rises by its extra line; an author's own lines run down.
  const lo = (fit.text !== l.text ? 0 : -(fit.lines - 1) * LINE_H) + (l.labelDy ?? 0);
  return { fit, up: [lo, lo + fit.lines * LINE_H - 1] };
}

/** Whether a label `lines` high, its last baseline `foot` px above a lone top label's, reaches up to where top labels
 *  stand: a lone one's lowest ink and all above it. */
export const reachesStack = (foot: number, lines: number): boolean => foot + lines * LINE_H - 1 > 0;

const meets = (a: Iv, b: Iv, gap = 0): boolean => a[0] < b[1] + gap && b[0] < a[1] + gap;

/**
 * The labels to move, by marker index. Automatic top labels start above the rows; authored offsets
 * keep their historical treatment. Labels that overlap, directly or through one another, are laid out as a set,
 * clear of the labels that stay. `base` is how far above a lone label's place a home's stack starts, and
 * the least a lone label that rises does. `over` is how far one must rise for the bars; one placed by hand
 * never does. `topDy` is a lone label's place below the row's top edge.
 *
 * A line carried up keeps off the other labels' texts, those placed by hand included: a set whose layout has
 * one crossing a text is laid out again with every choice of the sides left to the engine, and the fewest texts
 * crossed wins, then the lowest top. A line that still crosses one is cut round it.
 */
export function stackMarkerLabels(
  labels: ReadonlyArray<StackLabel>,
  ctx: { left: number; svgWidth: number; topDy: number; base: (home: string) => number; over?: OverBars | undefined; aboveRows?: boolean },
): Map<number, StackedLabel> {
  const moved = new Map<number, StackedLabel>();
  // Last baseline: at least halo + 4px + descender above the row, rounded up in px like the bar lift.
  const defaultAbove = ctx.aboveRows ?? HORIZONTAL_TOP_LABELS_ABOVE_ROWS;
  const above = defaultAbove ? Math.ceil(baselineUnder(ctx.topDy) + DESCENDER_EM * LINE_H + CALLOUT_HALO_RIM + BAR_CLEAR) : 0;
  const baseOf = (home: string): number => ctx.base(home);
  // Keep the historical bar-clearance lift when its halo is already above the row. The
  // painted first bar can start a pixel below the row origin; imposing the new 11px
  // floor on an already-clear 10px lift would move the entire chart by one pixel.
  const needsDefault = (l: StackLabel, foot: number): boolean => defaultAbove &&
    l.labelDy == null && l.labelDx == null && foot < baselineUnder(ctx.topDy) + DESCENDER_EM * LINE_H + CALLOUT_HALO_RIM;
  const over = (l: StackLabel, f: MarkerLabelFit, foot: number): number => {
    const [x0, x1] = labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
    return ctx.over?.(l.home, x0, x1, foot, foot + (f.lines - 1) * LINE_H) ?? 0;
  };
  const halfOf = (l: StackLabel): number => (l.stroke != null && l.stroke > 0 ? l.stroke : 1) / 2;
  // Plot shifts the line by the same half px as the text.
  const under = baselineUnder(ctx.topDy) - 0.5;
  const textOf = (l: StackLabel, f: MarkerLabelFit, foot: number): Text => ({
    x: labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx),
    up: [foot - under - DESCENDER_EM * LINE_H, foot - under + (f.lines - 1 + CAP_EM) * LINE_H],
  });
  const stemOf = (l: StackLabel, f: MarkerLabelFit, foot: number): Stem => ({ px: l.px, half: halfOf(l), top: stemTop(f, foot, foot + (f.lines - 1) * LINE_H, ctx.topDy) });
  // `place`: where it stands before it rises over the bars.
  const at = labels.map((l) => {
    const { fit, up: place } = alone(l);
    if (l.sharedRise != null) {
      const foot = l.sharedRise - (fit.lines - 1) * LINE_H;
      // The figure already solved the union. A local re-lift would break identity/alignment
      // and turn the finite packing problem back into cross-pane feedback.
      return { fit, place, raised: true, up: [foot, foot + fit.lines * LINE_H - 1] as Iv };
    }
    let more = l.labelDy != null ? 0 : over(l, fit, place[0]);
    if (needsDefault(l, place[0] + more)) more = Math.max(more, baseOf(l.home) + above - place[0]);
    // Over any value ticks above the rows too.
    if (more > 0 && place[0] + more < baseOf(l.home)) {
      more = baseOf(l.home) - place[0];
      more += over(l, fit, place[0] + more);
    }
    return { fit, place, raised: more > 0, up: [place[0] + more, place[1] + more] as Iv };
  });
  const ink = labels.map((l, i): Iv => {
    const f = at[i]!.fit;
    const [x0, x1] = labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
    // The line carried up to one that rises must clear its neighbour's text too.
    const wide = Math.max(0, halfOf(l) - 0.5);
    return at[i]!.raised ? [Math.min(x0, l.px - wide), Math.max(x1, l.px + wide)] : [x0, x1];
  });
  const drawn = labels.map((l, i) => ({ text: textOf(l, at[i]!.fit, at[i]!.up[0]), stem: at[i]!.raised ? stemOf(l, at[i]!.fit, at[i]!.up[0]) : null }));
  const through = (i: number, j: number): boolean => drawn[i]!.stem != null && crosses(drawn[i]!.stem!, drawn[j]!.text);
  const parent = labels.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const hits = new Set<number>();
  labels.forEach((a, i) => {
    for (let j = i + 1; j < labels.length; j++) {
      const b = labels[j]!;
      if (a.home !== b.home) continue;
      // Two that meet before one rises are a set all the same: its line would be carried up through the other.
      const met = meets(ink[i]!, ink[j]!, FRAME_LABEL_EDGE_PAD) && (meets(at[i]!.up, at[j]!.up) || meets(at[i]!.place, at[j]!.place));
      if (!met && !through(i, j) && !through(j, i)) continue;
      hits.add(i).add(j);
      // One placed by hand is something to clear, not a link between two others.
      if (a.labelDy == null && a.sharedRise == null && b.labelDy == null && b.sharedRise == null) parent[root(j)] = root(i);
    }
  });
  const groups = new Map<number, number[]>();
  for (const i of hits) if (labels[i]!.labelDy == null && labels[i]!.sharedRise == null) groups.set(root(i), [...(groups.get(root(i)) ?? []), i]);

  for (const group of [...groups.values()].sort((a, b) => Math.min(...a) - Math.min(...b))) {
    group.sort((a, b) => labels[a]!.px - labels[b]!.px || a - b);
    const home = labels[group[0]!]!.home;
    const others = labels.flatMap((l, i): Array<{ x: Iv; up: Iv }> => {
      if (l.home !== home || group.includes(i)) return [];
      const m = moved.get(l.marker);
      const f = m?.fit ?? at[i]!.fit;
      return [{ x: labelSpan(l.px, f.width, f.anchor, f.dx), up: m ? [m.foot, m.rise + LINE_H - 1] : at[i]!.up }];
    });
    // The rest of the home's labels as they stand, and the lines carried up to them.
    const rest = labels.flatMap((l, i) => {
      if (l.home !== home || group.includes(i)) return [];
      const m = moved.get(l.marker);
      if (m) return [{ text: textOf(l, m.fit, m.foot), stem: stemOf(l, m.fit, m.foot) }];
      return [{ text: drawn[i]!.text, stem: hits.has(i) ? null : drawn[i]!.stem }];
    });
    const stems = rest.flatMap((r) => r.stem ?? []);
    /** `sides`: the side of each label whose side is the engine's, else the usual choice. `clear`: no text on a line
     *  carried up to a label outside the set. */
    const place = (held: boolean, base: number, sides: Array<"start" | "end"> | null, clear: boolean) =>
      placeLabelCluster(
        group.map((i): ClusterLabel => {
          const l = labels[i]!;
          // An author's side is kept: as it draws alone when that crosses an edge.
          const side = l.engineSide ? sides?.[free.indexOf(i)] : undefined;
          const own = held || (!l.engineSide && l.fit) ? { fit: at[i]!.fit }
            : !l.engineSide ? { anchor: l.anchor, dx: l.dx }
            : side ? { anchor: side, dx: side === "end" ? -MARKER_LABEL_LINE_GAP : MARKER_LABEL_LINE_GAP }
            : undefined;
          return { marker: l.marker, px: l.px, text: l.text, ...(own ? { own } : {}) };
        }),
        {
          left: ctx.left,
          svgWidth: ctx.svgWidth,
          lines: [],
          up: true,
          free: (row, iv) => {
            const foot = base + row * ROW_H;
            return !others.some((o) => meets(o.x, iv, GAP) && meets(o.up, [foot, foot + LINE_H - 1])) &&
              !(clear && stems.some((s) => crosses(s, { x: iv, up: [foot - under - DESCENDER_EM * LINE_H, foot - under + CAP_EM * LINE_H] })));
          },
          hit: (a, b) => meets(a, b, GAP),
        },
      );
    const free = group.filter((i) => labels[i]!.engineSide);
    const byMarker = new Map(group.map((i) => [labels[i]!.marker, labels[i]!]));
    /** The set laid out at the height the bars leave it, and how many texts its lines and the others' cross. */
    const settle = (sides: Array<"start" | "end"> | null, clear: boolean): { set: Array<{ l: StackLabel; fit: MarkerLabelFit; foot: number }>; crossed: number; top: number } | null => {
      const start = baseOf(home);
      let base = start;
      for (;;) {
        // No layout inside the edges: every label keeps the text and side it has alone, and only rises.
        const placed = place(false, base, sides, clear) ?? (sides ? null : place(true, base, null, clear) ?? []);
        if (!placed) return null;
        const set = placed.map((p) => ({ l: byMarker.get(p.marker)!, fit: p.fit, foot: base + p.row * ROW_H }));
        // Laid out again wherever the bars push it, since higher up a label can take another row or side.
        const more = set.reduce((m, p) => Math.max(m, over(p.l, p.fit, p.foot)), 0);
        if (more > 0) {
          base += more;
          continue;
        }
        // First honour the existing collision/bar lift. Apply the new default only if
        // that layout still leaves an automatic label at or inside its row.
        const defaultRise = set.reduce((m, p) => needsDefault(p.l, p.foot) ? Math.max(m, start + above - p.foot) : m, 0);
        if (defaultRise > 0) {
          base += defaultRise;
          continue;
        }
        const own = set.map((p) => ({ text: textOf(p.l, p.fit, p.foot), stem: stemOf(p.l, p.fit, p.foot) }));
        let crossed = 0;
        own.forEach((a, i) => {
          own.forEach((b, j) => { if (i !== j && crosses(a.stem, b.text)) crossed++; });
          for (const r of rest) crossed += (crosses(a.stem, r.text) ? 1 : 0) + (r.stem && crosses(r.stem, a.text) ? 1 : 0);
        });
        return { set, crossed, top: Math.max(...set.map((p) => p.foot + p.fit.lines * LINE_H)) };
      }
    };
    let best = settle(null, false)!;
    if (best.crossed > 0) {
      const n = free.length;
      const combos: Array<Array<"start" | "end">> = n === 0 ? [] : n > SIDES_MAX
        ? [free.map(() => "start" as const), free.map(() => "end" as const)]
        : Array.from({ length: 1 << n }, (_, mask) => free.map((_, i) => ((mask >> i) & 1 ? "end" as const : "start" as const)));
      const tried = [null, ...combos].flatMap((sides) => settle(sides, true) ?? []);
      best = tried.reduce((a, b) => (b.crossed < a.crossed || (b.crossed === a.crossed && b.top < a.top) ? b : a));
    }
    for (const { l, fit, foot } of best.set) moved.set(l.marker, { fit, foot, rise: foot + (fit.lines - 1) * LINE_H, stem: [] });
  }
  labels.forEach((l, i) => {
    const { fit, raised, up } = at[i]!;
    if (raised && !moved.has(l.marker)) moved.set(l.marker, { fit, foot: up[0], rise: up[0] + (fit.lines - 1) * LINE_H, stem: [] });
  });
  const texts = labels.map((l, i) => ({ l, text: textOf(l, moved.get(l.marker)?.fit ?? at[i]!.fit, moved.get(l.marker)?.foot ?? at[i]!.up[0]) }));
  for (const l of labels) {
    const m = moved.get(l.marker);
    if (!m) continue;
    const stem = stemOf(l, m.fit, m.foot);
    const cuts = texts.flatMap((t): Iv[] => (t.l !== l && t.l.home === l.home && crosses(stem, t.text) ? [[t.text.up[0] - STEM_AIR, t.text.up[1] + STEM_AIR]] : []));
    let from = 0;
    for (const [lo, hi] of cuts.sort((a, b) => a[0] - b[0])) {
      if (lo > from) m.stem.push([from, lo]);
      from = Math.max(from, hi);
    }
    if (stem.top > from) m.stem.push([from, stem.top]);
  }
  return moved;
}
