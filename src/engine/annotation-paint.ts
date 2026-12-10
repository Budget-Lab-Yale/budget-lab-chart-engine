// How annotations paint, in one place, for every reader that must agree with the paint: the marks
// (assemble-plot.ts bands and rug, marks/line.ts shading) and the legend chips that key them
// (annotation-legend.ts, which flattens each fill over white at the same opacity). A value restated
// as a literal on one side would silently mis-key the swatch. The shading default also lives in
// spec/defaults.ts, because validate.ts reads it and spec/ must not import engine/.
import { TBL } from "./theme";
import { resolveColor } from "./palette";
import { rugTrackColor } from "../spec/rug";
import { measuredLabelWidth } from "./axes";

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
