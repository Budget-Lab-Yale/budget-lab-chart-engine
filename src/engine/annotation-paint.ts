// How annotations paint, in one place, for every reader that must agree with the paint: the marks
// (assemble-plot.ts bands and rug, marks/line.ts shading) and the legend chips that key them
// (annotation-legend.ts, which flattens each fill over white at the same opacity). A value restated
// as a literal on one side would silently mis-key the swatch. The shading default also lives in
// spec/defaults.ts, because validate.ts reads it and spec/ must not import engine/.
import { TBL } from "./theme";
import { resolveColor } from "./palette";
import { rugTrackColor } from "../spec/rug";
import { measuredLabelWidth, type PxBox } from "./axes";

export { SHADE_FILL_OPACITY } from "../spec/defaults";

/** Fill opacity of an `annotations.bands` rect. */
export const BAND_FILL_OPACITY = 0.1;

/** A rug block's colour: its own `color`, else its source series' colour, else the annotation
 *  neutral. The strip (assemble-plot.ts) and the chip keying a rug-flagged fill
 *  (annotation-legend.ts) both resolve through here, so a block and its key cannot disagree. */
export function rugBlockColor(
  track: { color?: string | undefined; series?: string | undefined },
  colors: ReadonlyMap<string, string>,
): string {
  return rugTrackColor(track, (s) => colors.get(s), resolveColor, TBL.color.annotationDim);
}

// ---------------------------------------------------------------------------------------------
// Frame-label fitting for xAxis markers and bands (O16, D4). Estimates only — no DOM — so the live
// chart, the PNG export and SSR place a label identically. Every function returns "untouched" for a
// label that is short enough and already inside the svg, which is what keeps such charts
// byte-identical: they never reach a changed code path.
// ---------------------------------------------------------------------------------------------

/** The per-character advance the annotation stagger has always assumed (assemble-plot.ts
 *  LABEL_CHAR_PX). Restated here because the fit below must agree with it on every label it leaves
 *  alone. */
const ANNOTATION_CHAR_PX = 6.2;

/** A marker label estimated wider than this wraps, to at most two lines. */
export const X_MARKER_LABEL_WRAP_PX = 120;

/** How far inside the svg's edge a fitted label must end, by edgeLabelWidth. The table is
 *  Figtree's 500 weight and these labels draw at 600: measured in Chromium at 11px, the drawn ink
 *  of fourteen labels up to 143 px ran 0.3 to 2.9 px past the table's width ("American Rescue Plan
 *  Act": 130.1 table, 133.0 ink). */
export const FRAME_LABEL_EDGE_PAD = 3;

/** A frame annotation label's estimated drawn width (px): the stagger's 6.2 px a character, or
 *  Figtree's own advances at the annotation size when those are wider (capitals and digits run
 *  wider than 6.2), whichever is larger. Conservative on purpose: an over-estimate only pulls a
 *  label a little further inside. A multi-line label's widest line. */
export function annotationLabelWidth(text: string): number {
  let widest = 0;
  for (const line of text.split("\n")) {
    widest = Math.max(widest, line.length * ANNOTATION_CHAR_PX, measuredLabelWidth(line, TBL.size.annotation));
  }
  return widest;
}

/** A frame label's width for the EDGE test (px): Figtree's advances at the annotation size, the
 *  table axes.ts measures category labels with, widest line. Not the conservative
 *  annotationLabelWidth: a label whose glyphs fit must not be moved, since every move changes a
 *  published figure. Live and the PNG export read the same table. */
export function edgeLabelWidth(text: string): number {
  return Math.max(...text.split("\n").map((line) => measuredLabelWidth(line, TBL.size.annotation)));
}

/** `text` in at most two lines: the first filled word by word up to X_MARKER_LABEL_WRAP_PX, the
 *  rest on the second (which may run longer — two lines is the cap, not the width). A label that
 *  fits, or a single word, comes back as one line. So does a label with an author's own "\n": its
 *  breaks are the author's, and it is not re-wrapped. */
export function wrapMarkerLabel(text: string): string[] {
  if (text.includes("\n") || annotationLabelWidth(text) <= X_MARKER_LABEL_WRAP_PX) return [text];
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [text];
  let n = 1;
  while (n < words.length - 1 && annotationLabelWidth(words.slice(0, n + 1).join(" ")) <= X_MARKER_LABEL_WRAP_PX) n++;
  return [words.slice(0, n).join(" "), words.slice(n).join(" ")];
}

/** Where a fitted xAxis marker label draws. `text` joins the lines with "\n" (Plot draws one tspan
 *  a line); `lines` is their count, for the stagger's row reservation. */
export interface MarkerLabelFit {
  text: string;
  lines: number;
  anchor: "start" | "middle" | "end";
  dx: number;
  /** Estimated width of the widest line. */
  width: number;
}

/** The svg-x span of a label `width` wide drawn at `px` with `anchor` and `dx`. */
function labelSpan(px: number, width: number, anchor: "start" | "middle" | "end", dx: number): [number, number] {
  return anchor === "end" ? [px + dx - width, px + dx] : anchor === "middle" ? [px + dx - width / 2, px + dx + width / 2] : [px + dx, px + dx + width];
}

function insideSvg([l, r]: [number, number], svgWidth: number): boolean {
  return l >= FRAME_LABEL_EDGE_PAD && r <= svgWidth - FRAME_LABEL_EDGE_PAD;
}

/**
 * Fit an xAxis marker label drawn at svg x `px` (the line) with the author's `anchor` and `dx`.
 * A label that fits on one line inside the svg (by edgeLabelWidth, less FRAME_LABEL_EDGE_PAD)
 * returns `null`, so the caller draws exactly what it always drew. One that would cross an svg edge on one line wraps (when it is wider than
 * X_MARKER_LABEL_WRAP_PX and has a word break), and moves to the side of the line that has room
 * (`end`, left of the line, before the right edge; `start` before the left). A label too wide for
 * either side is pinned inside the edge it crossed (the right one when it crosses both).
 */
export function fitMarkerLabel(
  text: string,
  px: number,
  anchor: "start" | "middle" | "end",
  dx: number,
  svgWidth: number,
): MarkerLabelFit | null {
  if (insideSvg(labelSpan(px, edgeLabelWidth(text), anchor, dx), svgWidth)) return null;
  const lines = wrapMarkerLabel(text);
  // `lines` counts the wrap's lines only; an author's "\n" label is one unit (see wrapMarkerLabel).
  // `edge` decides placement against the svg; `width` (conservative) is what the stagger reserves.
  const edge = Math.max(...lines.map(edgeLabelWidth));
  const width = Math.max(...lines.map(annotationLabelWidth));
  const inside = (a: "start" | "middle" | "end", d: number): boolean => insideSvg(labelSpan(px, edge, a, d), svgWidth);
  let a = anchor;
  let d = dx;
  if (!inside(a, d)) {
    const gap = Math.abs(dx) || 4;
    const right = labelSpan(px, edge, a, d)[1] > svgWidth - FRAME_LABEL_EDGE_PAD;
    // The side away from the edge it crosses first, then the other; neither: pinned to the edge.
    const tries: Array<["start" | "end", number]> = right ? [["end", -gap], ["start", gap]] : [["start", gap], ["end", -gap]];
    const ok = tries.find(([ta, td]) => inside(ta, td));
    if (ok) [a, d] = ok;
    else if (right) [a, d] = ["end", svgWidth - FRAME_LABEL_EDGE_PAD - px];
    else [a, d] = ["start", FRAME_LABEL_EDGE_PAD - px];
  }
  return { text: lines.join("\n"), lines: lines.length, anchor: a, dx: d, width };
}

/**
 * The two-line form of a label that fits on one line, on the author's side: what the top-label
 * stagger tries when the one-line label would collide with another (assemble-plot.ts). `null` when
 * the label does not wrap (X_MARKER_LABEL_WRAP_PX or narrower, one word, or an author's "\n").
 */
export function wrappedMarkerLabel(text: string, anchor: "start" | "middle" | "end", dx: number): MarkerLabelFit | null {
  const lines = wrapMarkerLabel(text);
  if (lines.length < 2) return null;
  return { text: lines.join("\n"), lines: 2, anchor, dx, width: Math.max(...lines.map(annotationLabelWidth)) };
}

// ---------------------------------------------------------------------------------------------
// Joint placement of nearby xAxis labels (R6). Labels whose lines are close enough to interact are
// laid out as a set, the way timeline and event-annotation charts stack theirs: one side of the
// lines for the whole set, rows in the order of the lines, so the reader meets the labels in the
// order the lines run. The layout is chosen by a cost over the set's candidate layouts (each side,
// each label on one line or wrapped), in the spirit of d3-labeler's cost minimisation but
// exhaustive, since the sets are small. Every label stays at its own line (dx ±4): a label moved
// off its line could only be matched to it by a leader line, which these labels do not draw.
// ---------------------------------------------------------------------------------------------

/** The gap (px) between an xAxis label and its line: `dx` 4 right of it, -4 left of it. */
export const MARKER_LABEL_LINE_GAP = 4;

/** A label of a cluster: its marker's index in the chart's xAxis list, its line's svg x, its text
 *  (`{value}` already substituted). */
export interface ClusterLabel {
  marker: number;
  px: number;
  text: string;
}

/** Where a cluster label draws: its fit (text, side, dx) and the stagger row of its first line. */
export interface ClusterLabelPlacement {
  marker: number;
  fit: MarkerLabelFit;
  row: number;
}

export interface ClusterContext {
  /** A label's ink starts no further left than this: the plot frame's left edge. */
  left: number;
  /** The svg's width: a label's ink ends FRAME_LABEL_EDGE_PAD inside it. */
  svgWidth: number;
  /** The svg x of every drawn xAxis marker line, by marker index. */
  lines: ReadonlyArray<{ marker: number; px: number }>;
  /** Whether stagger row `row` is free over `iv` of everything placed before the cluster. */
  free: (row: number, iv: [number, number]) => boolean;
  /** Whether two label spans in one row collide (the stagger's gap included). */
  hit: (a: [number, number], b: [number, number]) => boolean;
}

/** Above this many labels a cluster is not enumerated label by label (see placeLabelCluster). */
const CLUSTER_ENUMERATION_MAX = 6;

/** Cost weights. A row is the dearest (a layout one row shorter wins over one wrap fewer); a wrap
 *  costs more than crossing a line, which a label's halo masks; the left side costs a little, so
 *  that of two equal layouts the labels keep the right of their lines, the default. In a mixed
 *  layout each change of side between neighbours costs more than two rows. */
const COST_ROW = 10;
const COST_WRAP = 6;
const COST_CROSS = 3;
const COST_LEFT = 1;
const COST_SWITCH = 25;
/** Breaks ties between layouts of equal height toward labels that sit higher. */
const COST_ROW_DEPTH = 0.1;

interface ClusterForm {
  lines: string[];
  /** Conservative width (the stagger's collision span). */
  box: number;
  /** Figtree-advance width (the edge test). */
  edge: number;
}

function clusterForms(text: string): ClusterForm[] {
  const one: ClusterForm = { lines: [text], box: annotationLabelWidth(text), edge: edgeLabelWidth(text) };
  const wrapped = wrapMarkerLabel(text);
  if (wrapped.length < 2) return [one];
  return [
    one,
    { lines: wrapped, box: Math.max(...wrapped.map(annotationLabelWidth)), edge: Math.max(...wrapped.map(edgeLabelWidth)) },
  ];
}

/**
 * Lay out a cluster of xAxis labels (`labels` in the order of their lines) as a set. Every label
 * stays at its own line; the layout takes one side of the lines for the whole cluster and stacks
 * the labels in rows in line order: a label sits on the first row, at or below every earlier label
 * of the cluster it would collide with, that is free of everything already placed (`ctx.free`).
 *
 * Forbidden: a label's ink past the plot frame's left edge (`ctx.left`) or past the svg's right
 * edge less FRAME_LABEL_EDGE_PAD. Penalised, in this order of weight: rows the cluster takes, labels
 * wrapped (to two lines, by wrapMarkerLabel), other marker lines a label crosses, the left side.
 * Of the one-side layouts the cheapest wins. Only when no one-side layout fits are the sides mixed,
 * each change of side between neighbours penalised. `null` when no layout fits, or when a cluster
 * of more than CLUSTER_ENUMERATION_MAX labels has no one-side layout with every label on one line
 * or every label wrapped: the caller then places the labels one by one as before.
 */
export function placeLabelCluster(labels: ReadonlyArray<ClusterLabel>, ctx: ClusterContext): ClusterLabelPlacement[] | null {
  const n = labels.length;
  if (n === 0) return [];
  const forms = labels.map((l) => clusterForms(l.text));
  const leftLimit = Math.max(FRAME_LABEL_EDGE_PAD, ctx.left);
  const rightLimit = ctx.svgWidth - FRAME_LABEL_EDGE_PAD;

  type Side = "start" | "end";
  type Layout = { cost: number; out: ClusterLabelPlacement[] };
  const evaluate = (sides: Side[], pick: number[]): Layout | null => {
    const placed: Array<{ iv: [number, number]; row: number; lines: number }> = [];
    const out: ClusterLabelPlacement[] = [];
    let bottom = 0;
    let wraps = 0;
    let crossings = 0;
    let depth = 0;
    for (let i = 0; i < n; i++) {
      const l = labels[i]!;
      const f = forms[i]![pick[i]!]!;
      const a = sides[i]!;
      const d = a === "end" ? -MARKER_LABEL_LINE_GAP : MARKER_LABEL_LINE_GAP;
      const [el, er] = labelSpan(l.px, f.edge, a, d);
      if (el < leftLimit || er > rightLimit) return null;
      const iv = labelSpan(l.px, f.box, a, d);
      let row = 0;
      for (const p of placed) if (ctx.hit(p.iv, iv)) row = Math.max(row, p.row + p.lines);
      const lines = f.lines.length;
      const rowsFree = (r: number): boolean => {
        for (let k = 0; k < lines; k++) if (!ctx.free(r + k, iv)) return false;
        return true;
      };
      while (!rowsFree(row)) row++;
      placed.push({ iv, row, lines });
      bottom = Math.max(bottom, row + lines);
      if (lines > 1) wraps++;
      depth += row;
      for (const m of ctx.lines) if (m.marker !== l.marker && m.px > el && m.px < er) crossings++;
      const text = f.lines.join("\n");
      out.push({ marker: l.marker, row, fit: { text, lines, anchor: a, dx: d, width: f.box } });
    }
    let switches = 0;
    for (let i = 1; i < n; i++) if (sides[i] !== sides[i - 1]) switches++;
    const lefts = sides.every((s) => s === "end") ? 1 : 0;
    const cost =
      COST_ROW * bottom + COST_WRAP * wraps + COST_CROSS * crossings + COST_LEFT * lefts + COST_SWITCH * switches + COST_ROW_DEPTH * depth;
    return { cost, out };
  };

  // Every combination of one-line / wrapped forms, or for a large cluster all-one-line and
  // all-wrapped only.
  const picks: number[][] = [];
  if (n <= CLUSTER_ENUMERATION_MAX) {
    const walk = (i: number, acc: number[]): void => {
      if (i === n) {
        picks.push(acc.slice());
        return;
      }
      for (let k = 0; k < forms[i]!.length; k++) walk(i + 1, [...acc, k]);
    };
    walk(0, []);
  } else {
    picks.push(forms.map(() => 0), forms.map((f) => f.length - 1));
  }

  const best = (sideSets: Side[][]): Layout | null => {
    let win: Layout | null = null;
    for (const sides of sideSets)
      for (const pick of picks) {
        const lay = evaluate(sides, pick);
        if (lay && (!win || lay.cost < win.cost)) win = lay;
      }
    return win;
  };

  const oneSide = best([labels.map(() => "start" as Side), labels.map(() => "end" as Side)]);
  if (oneSide) return oneSide.out;
  if (n > CLUSTER_ENUMERATION_MAX) return null;
  const mixed: Side[][] = [];
  for (let mask = 1; mask < (1 << n) - 1; mask++) mixed.push(labels.map((_, i) => ((mask >> i) & 1 ? "end" : "start")));
  return best(mixed)?.out ?? null;
}

/**
 * Whether a cluster's labels, as placed (`labels` in the order of their lines), already read in
 * line order: all on one side of their lines, and no label on a row above an earlier label it would
 * collide with. Such a cluster keeps its placement.
 */
export function clusterReadsInOrder(
  labels: ReadonlyArray<{ anchor: "start" | "middle" | "end"; row: number; lines: number; iv: [number, number] }>,
  hit: (a: [number, number], b: [number, number]) => boolean,
): boolean {
  if (new Set(labels.map((l) => l.anchor)).size > 1) return false;
  for (let j = 1; j < labels.length; j++)
    for (let i = 0; i < j; i++) {
      const a = labels[i]!;
      const b = labels[j]!;
      if (hit(a.iv, b.iv) && b.row < a.row + a.lines) return false;
    }
  return true;
}

/**
 * The `dx` a band label (drawn `start`-anchored at the band's left edge, svg x `px`, `dx` 6) needs
 * to end inside the svg, or `null` when it already does. Moves the label inward, never past the
 * left edge.
 */
export function bandLabelInwardDx(text: string, px: number, svgWidth: number, dx = 6): number | null {
  const end = px + dx + edgeLabelWidth(text);
  const limit = svgWidth - FRAME_LABEL_EDGE_PAD;
  if (end <= limit) return null;
  return Math.max(FRAME_LABEL_EDGE_PAD - px, dx - (end - limit));
}

/**
 * The span an `annotations.bands` entry covers on a temporal axis of annual data: from half a year
 * (six calendar months) before `start` to half a year after `end`, so every year it names is
 * covered whole and a one-year band is a year wide (D2). Annual points sit on 1 January, so
 * "2020" to "2020" covers 1 July 2019 to 1 July 2020, centred on the 2020 point. The padding
 * stops at `drawn`, the axis' drawn range, so it never widens the axis; a bound already at or past
 * an end of that range is kept as written (the range was fitted to it).
 */
export function annualBandSpan(start: Date, end: Date, drawn: [number, number]): [Date, Date] {
  const [a, b] = start.getTime() <= end.getTime() ? [start, end] : [end, start];
  const lo = new Date(a.getFullYear(), a.getMonth() - 6, a.getDate());
  const hi = new Date(b.getFullYear(), b.getMonth() + 6, b.getDate());
  return [
    a.getTime() <= drawn[0] ? a : new Date(Math.max(lo.getTime(), drawn[0])),
    b.getTime() >= drawn[1] ? b : new Date(Math.min(hi.getTime(), drawn[1])),
  ];
}

// ---------------------------------------------------------------------------------------------
// Callouts on a bar chart (O31, D3) and the tick labels under a callout (D10). Estimates, like the
// fitting above, so live, PNG export and SSR agree.
// ---------------------------------------------------------------------------------------------

/** A callout on a vertical bar chart sits this far (px) beyond a bar that grows UP, from the end
 *  of the bar to the nearest edge of the label. */
export const BAR_CALLOUT_GAP_ABOVE = 8;
/** ...and this far beyond a bar that grows DOWN (a negative bar). */
export const BAR_CALLOUT_GAP_BELOW = 16;
/** A bar callout whose point is closer than this (px) to the plot frame's left or right edge is
 *  anchored inward, its text running away from that edge. */
export const BAR_CALLOUT_EDGE_PX = 40;

/** Where a callout on a vertical bar chart draws, relative to its point. */
export interface BarCalloutPlacement {
  /** SVG dy (+ = down) from the point to the label's near edge; undefined: the author's `dy`. */
  dy?: number;
  /** Plot's lineAnchor: the label grows away from the bar, so every line of a wrapped label is
   *  clear of it. Undefined with the author's `dy`, which keeps the default middle anchor. */
  lineAnchor?: "top" | "bottom";
  /** Undefined: the anchor the callout's `dx` gives it. */
  textAnchor?: "start" | "end";
}

/**
 * O31/D3: a callout on a vertical bar chart is placed clear of its bar. Without an author's `dy`,
 * the label sits beyond the end of the bar its point names, away from the baseline: its nearest
 * edge BAR_CALLOUT_GAP_ABOVE px above a bar that grows up, BAR_CALLOUT_GAP_BELOW px below one that
 * grows down, with the label growing away from the bar. Without an author's `dx`, a point within
 * BAR_CALLOUT_EDGE_PX of the frame's left or right edge anchors the label inward. `up` is whether
 * the bar grows up the screen; `px` the point's svg x, null when unknown (no edge rule then).
 */
export function barCalloutPlacement(
  p: { dx?: number; dy?: number },
  up: boolean,
  px: number | null,
  frame: { left: number; right: number },
): BarCalloutPlacement {
  const out: BarCalloutPlacement = {};
  if (p.dy == null) {
    out.dy = up ? -BAR_CALLOUT_GAP_ABOVE : BAR_CALLOUT_GAP_BELOW;
    out.lineAnchor = up ? "bottom" : "top";
  }
  if (p.dx == null && px != null) {
    if (px - frame.left < BAR_CALLOUT_EDGE_PX) out.textAnchor = "start";
    else if (frame.right - px < BAR_CALLOUT_EDGE_PX) out.textAnchor = "end";
  }
  return out;
}

/**
 * The estimated svg-px box of a Plot text drawn at (`x`, `y`) with these anchors, `lines` its lines
 * at `fontSize`: each line's baseline where Plot puts it (its lineAnchor offsets, one em apart), the
 * box from the first line's cap height (0.71 em, Plot's own figure) to the last line's descender
 * (0.21 em), as wide as the widest line by Figtree's advances.
 */
export function textBox(
  lines: string[],
  x: number,
  y: number,
  textAnchor: "start" | "middle" | "end",
  lineAnchor: "top" | "middle" | "bottom",
  fontSize: number,
): PxBox {
  const n = lines.length;
  const first = lineAnchor === "top" ? 0.71 : lineAnchor === "bottom" ? 1 - n : (164 - n * 100) / 200;
  const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fontSize)));
  const x0 = textAnchor === "start" ? x : textAnchor === "end" ? x - w : x - w / 2;
  return { x0, x1: x0 + w, y0: y + (first - 0.71) * fontSize, y1: y + (first + n - 1 + 0.21) * fontSize };
}

/**
 * The value-axis top a vertical bar chart needs so every callout growing UP from its bar (no `dy`,
 * value zero or more) keeps its first line inside the svg: the cap height of that line at least
 * FRAME_LABEL_EDGE_PAD below the svg's top edge. A wrapped label on a bar reaching the top of the
 * axis would otherwise run off the top. `domain` is the ascending value domain, `plot` the frame's
 * top margin and inner height; each callout's `lines` is its line count as drawn. Null when the
 * current top already holds every label (so the axis is untouched), or when no top could (a label
 * taller than the plot).
 */
export function barCalloutAxisTop(
  callouts: Array<{ y: number; lines: number }>,
  domain: [number, number],
  plot: { top: number; innerHeight: number },
  fontSize: number,
): number | null {
  const [lo, hi] = domain;
  if (!(hi > lo) || !(plot.innerHeight > 0)) return null;
  let need = hi;
  for (const c of callouts) {
    if (!(c.y >= 0) || c.y > hi) continue;
    // Px from the point up to the top of the label's first line, plus the edge pad.
    const rise = FRAME_LABEL_EDGE_PAD + BAR_CALLOUT_GAP_ABOVE + (c.lines - 1 + 0.71) * fontSize;
    // The point must sit at least `rise` below the svg top: (top - y) / (top - lo) >= f.
    const f = (rise - plot.top) / plot.innerHeight;
    if (f <= 0) continue;
    if (f >= 1) return null;
    need = Math.max(need, (c.y - f * lo) / (1 - f));
  }
  return need > hi ? need : null;
}
