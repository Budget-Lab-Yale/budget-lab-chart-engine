// A horizontal chart's top value-axis marker labels (annotations.xAxis) that would print over one
// another, moved apart. The layout is the vertical chart's (annotation-paint.ts placeLabelCluster)
// turned over: a vertical chart's labels hang down beside their lines, a horizontal chart's stand
// above the rows, where the lines do not reach, so the rows count UP from the first bar and each
// stacked label is joined to its line by carrying the line up beside it. Estimates only, no DOM, so
// the live chart and the PNG export agree.
import { annotationLabelWidth, edgeLabelWidth, labelSpan, placeLabelCluster, FRAME_LABEL_EDGE_PAD, type ClusterLabel, type MarkerLabelFit } from "./annotation-paint";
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
 * The labels to move, by marker index: empty when no two overlap, so such a chart draws as it always
 * did. Labels that overlap, directly or through one another, are laid out as a set, clear of the
 * labels that stay. `base` is how far above a lone label's place a home's stack starts.
 */
export function stackMarkerLabels(
  labels: ReadonlyArray<StackLabel>,
  ctx: { left: number; svgWidth: number; base: (home: string) => number },
): Map<number, StackedLabel> {
  const moved = new Map<number, StackedLabel>();
  const at = labels.map(alone);
  const ink = labels.map((l, i) => {
    const f = at[i]!.fit;
    return labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
  });
  const parent = labels.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const hits = new Set<number>();
  labels.forEach((a, i) => {
    for (let j = i + 1; j < labels.length; j++) {
      const b = labels[j]!;
      if (a.home !== b.home || !meets(ink[i]!, ink[j]!, FRAME_LABEL_EDGE_PAD) || !meets(at[i]!.up, at[j]!.up)) continue;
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
    const base = ctx.base(home);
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
    for (const p of place(false) ?? place(true) ?? []) {
      const foot = base + p.row * ROW_H;
      moved.set(p.marker, { fit: p.fit, foot, rise: foot + (p.fit.lines - 1) * LINE_H });
    }
  }
  return moved;
}
