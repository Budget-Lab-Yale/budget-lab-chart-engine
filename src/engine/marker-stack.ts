// A horizontal chart's top value-axis marker labels (annotations.xAxis) that would print over one
// another, moved apart. The layout is the vertical chart's (annotation-paint.ts placeLabelCluster)
// turned over: a vertical chart's labels hang down beside their lines, a horizontal chart's stand
// above the rows, where the lines do not reach, so the rows count UP from the first bar and each
// stacked label is joined to its line by carrying the line up beside it. A label, or a whole stack, that
// would come within BAR_CLEAR px of a bar rises until it does not. Estimates only, no DOM, so the live
// chart and the PNG export agree.
import { annotationLabelWidth, edgeLabelWidth, labelSpan, placeLabelCluster, FRAME_LABEL_EDGE_PAD, type ClusterLabel, type MarkerLabelFit } from "./annotation-paint";
import type { OverBars } from "./bar-clear";
import { TBL } from "./theme";

/** Line pitch inside a label, and row pitch between labels (the vertical stagger's 13). */
const LINE_H = TBL.size.annotation;
const ROW_H = 13;
/** Two labels in one row stand at least this far apart (the vertical stagger's). */
const GAP = 6;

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
}

export interface StackedLabel {
  fit: MarkerLabelFit;
  /** How far (px) its first line, and its last, stand above where a lone label's line does. */
  rise: number;
  foot: number;
}

type Iv = [number, number];

/** A label as it draws alone: its fit, and the px it takes above a lone label's foot. */
function alone(l: StackLabel): { fit: MarkerLabelFit; up: Iv } {
  const fit = l.fit ?? { text: l.text, lines: l.text.split("\n").length, anchor: l.anchor, dx: l.dx, width: annotationLabelWidth(l.text) };
  // A label the engine wrapped rises by its extra line; an author's own lines run down.
  const lo = (fit.text !== l.text ? 0 : -(fit.lines - 1) * LINE_H) + (l.labelDy ?? 0);
  return { fit, up: [lo, lo + fit.lines * LINE_H - 1] };
}

const meets = (a: Iv, b: Iv, gap = 0): boolean => a[0] < b[1] + gap && b[0] < a[1] + gap;

/**
 * The labels to move, by marker index: empty when no two overlap and none is near a bar, so such a chart
 * draws as it always did. Labels that overlap, directly or through one another, are laid out as a set,
 * clear of the labels that stay. `base` is how far above a lone label's place a home's stack starts, and
 * the least a lone label that rises does. `over` is how far one must rise for the bars; one placed by hand
 * never does.
 */
export function stackMarkerLabels(
  labels: ReadonlyArray<StackLabel>,
  ctx: { left: number; svgWidth: number; base: (home: string) => number; over?: OverBars | undefined },
): Map<number, StackedLabel> {
  const moved = new Map<number, StackedLabel>();
  const over = (l: StackLabel, f: MarkerLabelFit, foot: number): number => {
    if (!ctx.over) return 0;
    const [x0, x1] = labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
    return ctx.over(l.home, x0, x1, foot, foot + (f.lines - 1) * LINE_H);
  };
  // `place`: where it stands before it rises over the bars.
  const at = labels.map((l) => {
    const { fit, up: place } = alone(l);
    let more = l.labelDy != null ? 0 : over(l, fit, place[0]);
    // Over any value ticks above the rows too.
    if (more > 0 && place[0] + more < ctx.base(l.home)) {
      more = ctx.base(l.home) - place[0];
      more += over(l, fit, place[0] + more);
    }
    return { fit, place, raised: more > 0, up: [place[0] + more, place[1] + more] as Iv };
  });
  const ink = labels.map((l, i): Iv => {
    const f = at[i]!.fit;
    const [x0, x1] = labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
    // The line carried up to one that rises must clear its neighbour's text too.
    return at[i]!.raised ? [Math.min(x0, l.px), Math.max(x1, l.px)] : [x0, x1];
  });
  const parent = labels.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const hits = new Set<number>();
  labels.forEach((a, i) => {
    for (let j = i + 1; j < labels.length; j++) {
      const b = labels[j]!;
      if (a.home !== b.home || !meets(ink[i]!, ink[j]!, FRAME_LABEL_EDGE_PAD)) continue;
      // Two that meet before one rises are a set all the same: its line would be carried up through the other.
      if (!meets(at[i]!.up, at[j]!.up) && !meets(at[i]!.place, at[j]!.place)) continue;
      hits.add(i).add(j);
      // One placed by hand is something to clear, not a link between two others.
      if (a.labelDy == null && b.labelDy == null) parent[root(j)] = root(i);
    }
  });
  const groups = new Map<number, number[]>();
  for (const i of hits) if (labels[i]!.labelDy == null) groups.set(root(i), [...(groups.get(root(i)) ?? []), i]);

  for (const group of [...groups.values()].sort((a, b) => Math.min(...a) - Math.min(...b))) {
    group.sort((a, b) => labels[a]!.px - labels[b]!.px || a - b);
    const home = labels[group[0]!]!.home;
    let base = ctx.base(home);
    const others = labels.flatMap((l, i): Array<{ x: Iv; up: Iv }> => {
      if (l.home !== home || group.includes(i)) return [];
      const m = moved.get(l.marker);
      const f = m?.fit ?? at[i]!.fit;
      return [{ x: labelSpan(l.px, f.width, f.anchor, f.dx), up: m ? [m.foot, m.rise + LINE_H - 1] : at[i]!.up }];
    });
    const place = (held: boolean) =>
      placeLabelCluster(
        group.map((i): ClusterLabel => {
          const l = labels[i]!;
          // An author's side is kept: as it draws alone when that crosses an edge.
          const own = held || (!l.engineSide && l.fit) ? { fit: at[i]!.fit } : !l.engineSide ? { anchor: l.anchor, dx: l.dx } : undefined;
          return { marker: l.marker, px: l.px, text: l.text, ...(own ? { own } : {}) };
        }),
        {
          left: ctx.left,
          svgWidth: ctx.svgWidth,
          lines: [],
          up: true,
          free: (row, iv) => !others.some((o) => meets(o.x, iv, GAP) && meets(o.up, [base + row * ROW_H, base + row * ROW_H + LINE_H - 1])),
          hit: (a, b) => meets(a, b, GAP),
        },
      );
    // No layout inside the edges: every label keeps the text and side it has alone, and only rises.
    const lay = () => place(false) ?? place(true) ?? [];
    // Laid out again wherever the bars push it, since higher up a label can take another row or side.
    let placed = lay();
    for (;;) {
      const more = placed.reduce((m, p) => Math.max(m, over(labels.find((l) => l.marker === p.marker)!, p.fit, base + p.row * ROW_H)), 0);
      if (more === 0) break;
      base += more;
      placed = lay();
    }
    for (const p of placed) {
      const foot = base + p.row * ROW_H;
      moved.set(p.marker, { fit: p.fit, foot, rise: foot + (p.fit.lines - 1) * LINE_H });
    }
  }
  labels.forEach((l, i) => {
    const { fit, raised, up } = at[i]!;
    if (raised && !moved.has(l.marker)) moved.set(l.marker, { fit, foot: up[0], rise: up[0] + (fit.lines - 1) * LINE_H });
  });
  return moved;
}
