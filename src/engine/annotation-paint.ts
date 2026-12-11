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
