// How annotations paint, in one place, for every reader that must agree with the paint: the marks
// (assemble-plot.ts bands and rug, marks/line.ts shading) and the legend chips that key them
// (annotation-legend.ts, which flattens each fill over white at the same opacity). A value restated
// as a literal on one side would silently mis-key the swatch. The shading default also lives in
// spec/defaults.ts, because validate.ts reads it and spec/ must not import engine/.
import { TBL } from "./theme";
import { resolveColor } from "./palette";
import { rugTrackColor } from "../spec/rug";
import { measuredLabelWidth, type PxBox } from "./axes";
import { CAP_EM, DESCENDER_EM } from "./callout-placement";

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
export function labelSpan(px: number, width: number, anchor: "start" | "middle" | "end", dx: number): [number, number] {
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
  // An author's "\n" label is never re-wrapped (see wrapMarkerLabel), but it draws, and the
  // stagger reserves, one row per line: `lines` counts the lines drawn.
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
  const drawn = lines.join("\n");
  return { text: drawn, lines: drawn.split("\n").length, anchor: a, dx: d, width };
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
  /** A side the layout keeps: the author's `anchor` and `dx` (still on one line or wrapped), or a whole
   *  `fit`, drawn as it is even past an edge. Absent: the layout chooses. */
  own?: { anchor: "start" | "middle" | "end"; dx: number } | { fit: MarkerLabelFit };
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
  /** A horizontal chart's labels, above its rows (marker-stack.ts): row 0 is the LOWEST and rows count
   *  up, a label's `row` being its last line's. Its line comes up to it from below, so the label whose
   *  line the others' text would cover goes lower: right of the lines the last line's label is lowest,
   *  left of them the first's. A crossing is then a line passing a label on its way up to its own. */
  up?: boolean;
}

/** Above this many labels a cluster is not enumerated label by label (see placeLabelCluster). */
const CLUSTER_ENUMERATION_MAX = 6;

/** Cost weights, summed (CONFIG-SPEC states them). A row is the dearest (a layout one row shorter
 *  wins over one wrap fewer); a wrap costs more than crossing a line, which a label's halo masks,
 *  but enough crossings outweigh a row; the left side costs a little, so that of two otherwise
 *  equal layouts the labels keep the right of their lines, the default. In a mixed layout each
 *  change of side between neighbours costs more than two rows. Between layouts of EQUAL cost, the
 *  one whose labels sit higher (the smaller sum of their rows) wins: a tie-break, never weighed
 *  against the cost. */
const COST_ROW = 10;
const COST_WRAP = 6;
const COST_CROSS = 3;
const COST_LEFT = 1;
const COST_SWITCH = 25;

interface ClusterForm {
  lines: string[];
  /** Conservative width (the stagger's collision span). */
  box: number;
  /** Figtree-advance width (the edge test). */
  edge: number;
}

function clusterForms(text: string): ClusterForm[] {
  // An author's "\n" label draws one line per break, so it takes that many rows, as wide as its
  // widest line (both width functions measure the widest line). It is never re-wrapped.
  const one: ClusterForm = { lines: text.split("\n"), box: annotationLabelWidth(text), edge: edgeLabelWidth(text) };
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
  const forms = labels.map((l): ClusterForm[] =>
    l.own && "fit" in l.own ? [{ lines: l.own.fit.text.split("\n"), box: l.own.fit.width, edge: edgeLabelWidth(l.own.fit.text) }] : clusterForms(l.text),
  );
  const leftLimit = Math.max(FRAME_LABEL_EDGE_PAD, ctx.left);
  const rightLimit = ctx.svgWidth - FRAME_LABEL_EDGE_PAD;

  type Side = "start" | "end";
  const ownAnchor = labels.map((l) => (l.own ? ("fit" in l.own ? l.own.fit.anchor : l.own.anchor) : null));
  type Layout = { cost: number; depth: number; out: ClusterLabelPlacement[] };
  /** One label in one form on one side: its ink, its stagger span, and the rows free for it, looked up once. */
  type Spot = { fits: boolean; el: number; er: number; iv: [number, number]; dx: number; free: boolean[] };
  const spots = labels.map((l, i) => forms[i]!.map((f) => {
    const on = new Map<string, Spot>();
    return (a: "start" | "middle" | "end"): Spot => {
      let s = on.get(a);
      if (!s) {
        const kept = l.own ? ("fit" in l.own ? l.own.fit : l.own) : null;
        const dx = kept ? kept.dx : a === "end" ? -MARKER_LABEL_LINE_GAP : MARKER_LABEL_LINE_GAP;
        const [el, er] = labelSpan(l.px, f.edge, a, dx);
        s = { fits: (l.own != null && "fit" in l.own) || (el >= leftLimit && er <= rightLimit), el, er, iv: labelSpan(l.px, f.box, a, dx), dx, free: [] };
        on.set(a, s);
      }
      return s;
    };
  }));
  const index = labels.map((_, i) => i);
  /** Null for a layout that does not fit, or is sure to cost more than `most`: rows and wraps only add up. */
  const evaluate = (sides: Side[], order: number[], anchors: Array<"start" | "middle" | "end">, pick: number[], most: number): Layout | null => {
    const wraps = pick.reduce((k, p) => k + (p > 0 ? 1 : 0), 0);
    const at: Array<{ i: number; s: Spot; row: number; lines: number }> = [];
    let bottom = 0;
    let depth = 0;
    for (const i of order) {
      const s = spots[i]![pick[i]!]!(anchors[i]!);
      if (!s.fits) return null;
      const lines = forms[i]![pick[i]!]!.lines.length;
      let row = 0;
      for (const p of at) if (ctx.hit(p.s.iv, s.iv)) row = Math.max(row, p.row + p.lines);
      const rowsFree = (r: number): boolean => {
        for (let k = r; k < r + lines; k++) if (!(s.free[k] ??= ctx.free(k, s.iv))) return false;
        return true;
      };
      while (!rowsFree(row)) row++;
      at.push({ i, s, row, lines });
      bottom = Math.max(bottom, row + lines);
      depth += row;
      if (COST_ROW * bottom + COST_WRAP * wraps > most) return null;
    }
    let crossings = 0;
    for (const { i, s } of at) for (const m of ctx.lines) if (m.marker !== labels[i]!.marker && m.px > s.el && m.px < s.er) crossings++;
    if (ctx.up) for (const a of at) for (const b of at) if (b.row > a.row && labels[b.i]!.px > a.s.el && labels[b.i]!.px < a.s.er) crossings++;
    let switches = 0;
    const chosen = sides.filter((_, i) => !labels[i]!.own);
    for (let i = 1; i < chosen.length; i++) if (chosen[i] !== chosen[i - 1]) switches++;
    const lefts = chosen.length > 0 && chosen.every((s) => s === "end") ? 1 : 0;
    const cost = COST_ROW * bottom + COST_WRAP * wraps + COST_CROSS * crossings + COST_LEFT * lefts + COST_SWITCH * switches;
    const out = at.map(({ i, s, row }): ClusterLabelPlacement => {
      const f = forms[i]![pick[i]!]!;
      return { marker: labels[i]!.marker, row, fit: { text: f.lines.join("\n"), lines: f.lines.length, anchor: anchors[i]!, dx: s.dx, width: f.box } };
    });
    return { cost, depth, out };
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
    for (const sides of sideSets) {
      const anchors = labels.map((_, i) => ownAnchor[i] ?? sides[i]!);
      const order = ctx.up
        ? [...index.filter((i) => anchors[i] === "end"), ...index.filter((i) => anchors[i] === "start").reverse(), ...index.filter((i) => anchors[i] === "middle")]
        : index;
      for (const pick of picks) {
        const lay = evaluate(sides, order, anchors, pick, win?.cost ?? Infinity);
        if (lay && (!win || lay.cost < win.cost || (lay.cost === win.cost && lay.depth < win.depth))) win = lay;
      }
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
// Callout geometry: bar callouts (O31, D3) and the drawn box every other callout is held inside the
// plot frame by. Estimates, like the fitting above, so live, PNG export and SSR agree.
// ---------------------------------------------------------------------------------------------

/** Semibold allowance for a bar callout's block: Figtree's 500-weight advances run up to ~2% short
 *  of the 600 weight callouts draw at (see FRAME_LABEL_EDGE_PAD), and the 3px white halo adds a
 *  1.5px rim each side. */
const CALLOUT_WIDTH_FACTOR = 1.03;
const CALLOUT_HALO_PX = 3;

/** A callout line's estimated drawn width (px) at `fontSize`, halo included. */
export function calloutLineWidth(line: string, fontSize: number): number {
  return measuredLabelWidth(line, fontSize) * CALLOUT_WIDTH_FACTOR + CALLOUT_HALO_PX;
}

/**
 * A bar callout's text and block size: `label` word-wrapped so each line's estimated drawn width is
 * at most `wrapPx` (a word wider than that keeps a line to itself; a `\n` in the label is kept and
 * each segment wraps on its own), the block as wide as its widest line and as tall as Plot draws
 * its lines, from the first line's cap height to the last line's descender.
 */
export function barCalloutBlock(label: string, wrapPx: number, fontSize: number): { text: string; w: number; h: number } {
  const lines: string[] = [];
  for (const seg of label.split("\n")) {
    let cur = "";
    for (const word of seg.split(/\s+/).filter(Boolean)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (!cur || calloutLineWidth(trial, fontSize) <= wrapPx) cur = trial;
      else {
        lines.push(cur);
        cur = word;
      }
    }
    lines.push(cur);
  }
  const w = Math.max(...lines.map((l) => calloutLineWidth(l, fontSize)));
  return { text: lines.join("\n"), w, h: (lines.length - 1 + CAP_EM + DESCENDER_EM) * fontSize };
}

/**
 * The estimated svg-px box a callout's text paints, white halo included: Plot's text drawn at
 * (`x`, `y`) with this `textAnchor` and its default middle line anchor, `lines` its lines at
 * `fontSize` one em apart. Vertically from the first line's cap height to the last line's
 * descender; across, the widest line's 600-weight advances (`calloutLineWidth`'s allowance). The
 * halo's 1.5px rim is added on every side, so a box that ends on an axis line leaves it unpainted.
 */
export function calloutDrawnBox(lines: string[], x: number, y: number, textAnchor: "start" | "middle" | "end", fontSize: number): PxBox {
  const g = calloutGlyphBox(lines, x, y, textAnchor, fontSize);
  const rim = CALLOUT_HALO_PX / 2;
  return { x0: g.x0 - rim, x1: g.x1 + rim, y0: g.y0 - rim, y1: g.y1 + rim };
}

/** `calloutDrawnBox` of a text Plot anchors by its `top` or `bottom` line instead: the first line's
 *  baseline 0.71 em below `y`, or the last line's on it. `middle` is the same box. */
export function annotationDrawnBox(lines: string[], x: number, y: number, textAnchor: "start" | "middle" | "end", lineAnchor: "top" | "middle" | "bottom", fontSize: number): PxBox {
  const n = lines.length;
  const middle = (164 - n * 100) / 200;
  const first = lineAnchor === "top" ? 0.71 : lineAnchor === "bottom" ? 1 - n : middle;
  return calloutDrawnBox(lines, x, y + (first - middle) * fontSize, textAnchor, fontSize);
}

/** `calloutDrawnBox` without the halo: the glyphs alone. */
export function calloutGlyphBox(lines: string[], x: number, y: number, textAnchor: "start" | "middle" | "end", fontSize: number): PxBox {
  const n = lines.length;
  // Plot's middle line anchor: the first baseline (0.82 - n/2) em from `y` ("0.32em" for one line).
  const first = (164 - n * 100) / 200;
  const w = Math.max(...lines.map((l) => measuredLabelWidth(l, fontSize) * CALLOUT_WIDTH_FACTOR));
  const x0 = textAnchor === "start" ? x : textAnchor === "end" ? x - w : x - w / 2;
  return { x0, x1: x0 + w, y0: y + (first - CAP_EM) * fontSize, y1: y + (first + n - 1 + DESCENDER_EM) * fontSize };
}

/** Characters whose ink goes below the baseline. */
export const DESCENDS = /[gjpqyQ,;()[\]{}|@$_]/;

/** The box of each line's letters, no halo: from its cap height to its baseline, or below it where a letter goes lower. `y` is
 *  the first line's baseline. A blank line has none. */
export function letterBoxes(lines: string[], x: number, y: number, textAnchor: "start" | "middle" | "end", fontSize: number): PxBox[] {
  return lines.flatMap((line, i): PxBox[] => {
    if (!line.trim()) return [];
    const base = y + i * fontSize;
    return [{ ...calloutGlyphBox([line], x, 0, textAnchor, fontSize), y0: base - CAP_EM * fontSize, y1: base + (DESCENDS.test(line) ? DESCENDER_EM * fontSize : 0) }];
  });
}
