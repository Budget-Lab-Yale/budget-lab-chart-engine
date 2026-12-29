// Labels that stand past a bar's end: a stack's net total (stacked.ts) and a waterfall's levels
// (waterfall.ts). One of several lines keeps the line nearest the bar where a one-line label stands, and the
// rest grow away from the bar.
import { measuredLabelWidth } from "../axes";
import { BAR_CALLOUT_GAP, CAP_EM, DESCENDER_EM } from "../callout-placement";
import { TBL, TBL_VALUE_LABEL } from "../theme";
import { breakLines } from "../title-lines";

/** Where Plot puts the one baseline of a label centred on its anchor, in em below it. */
const MIDDLE_EM = 0.32;
/** The most lines a waterfall's label below a bar may have centred on its anchor and still clear the bar. */
const CENTRED_LINES_BELOW = 3;
/** Bold text's width over measuredLabelWidth's medium weight. */
export const BOLD = 1.08;

/** Labels of several lines, for the value axis to leave room for: each at its bar's end `value`, its text
 *  running toward larger or smaller values. `reach` is how far (px) the farthest ink stands past that end. */
export interface OuterLabel {
  value: number;
  toward: "larger" | "smaller";
  reach: number;
  /** Its lines, before any join. */
  lines: number;
  /** The axis may run on below zero for it (scales.ts roomForOuterLabels). */
  belowZero?: boolean;
}

export const lineCount = (text: string): number => text.split("\n").length;
const mostLines = (texts: string[]): number => Math.max(1, ...texts.map(lineCount));

/** A label's lines on one line, for a row too thin to stack them. */
export const joinLines = (text: string): string => text.split("\n").map((l) => l.trim()).filter(Boolean).join(" ");

/** A label broken where its text may break, so that no line is wider than `px`; a longer word stays whole. */
export const wrapLabel = (text: string, px: number | undefined, size: number): string =>
  px == null ? text : text.split("\n").flatMap((l) => (boldWidth(l, size) <= px ? [l] : breakLines(l, px, (s) => boldWidth(s, size)))).join("\n");

/** Plot's `dy` (and `lineAnchor`) for labels above or below a bar's end. A chart whose labels all have one line
 *  gets the plain offset. */
export function verticalOffset(side: "above" | "below", texts: string[], size: number): { dy: number; lineAnchor?: "top" | "bottom" } {
  const { gap, gapBelow } = TBL_VALUE_LABEL;
  if (mostLines(texts) === 1) return { dy: side === "above" ? -gap : gapBelow };
  return side === "above"
    ? { lineAnchor: "bottom", dy: -gap + MIDDLE_EM * size }
    : { lineAnchor: "top", dy: gapBelow + (MIDDLE_EM - CAP_EM) * size };
}

/** A waterfall's labels below a bar: centred on their anchor, which clears the bar for up to three lines; more
 *  keep the first line where the third's would put it. */
export function centredBelowOffset(texts: string[], size: number): { dy: number } {
  return { dy: TBL_VALUE_LABEL.gapBelow + (Math.max(0, mostLines(texts) - CENTRED_LINES_BELOW) * size) / 2 };
}

type VerticalOffset = { dy: number; lineAnchor?: "top" | "bottom" };

/** Where a label's ink stands above and below its bar's end (px, down positive), `off` as the functions above
 *  give it: its first line's cap height to its last line's descender. */
export function verticalInk(text: string, size: number, off: VerticalOffset): { top: number; bottom: number } {
  const more = (lineCount(text) - 1) * size;
  const last = off.lineAnchor === "top" ? CAP_EM * size + more : off.lineAnchor === "bottom" ? 0 : MIDDLE_EM * size + more / 2;
  return { top: off.dy + last - more - CAP_EM * size, bottom: off.dy + last + DESCENDER_EM * size };
}

/** The first baseline of a label's text, as verticalInk's extents. */
export const firstBaseline = (text: string, size: number, off: VerticalOffset): number => verticalInk(text, size, off).top + CAP_EM * size;

/** How far (px) past the bar's end a label's farthest ink stands. */
export function verticalReach(side: "above" | "below", text: string, size: number, off: VerticalOffset): number {
  const ink = verticalInk(text, size, off);
  return side === "above" ? -ink.top : ink.bottom;
}

/** A waterfall's printed level, for the callouts that keep clear of it: its step's category and end, the side of
 *  that end it stands on, and its ink's width and extent from the end (px, down positive). */
export interface LevelLabel {
  cat: string;
  value: number;
  side: "above" | "below";
  toward: "larger" | "smaller";
  w: number;
  top: number;
  bottom: number;
}

/** Px between a level's box, as callouts keep clear of it, and its ink above and below. */
export const LEVEL_AIR = 1.5;
/** How far (px) under the plot the tops of the category names stand (axes.ts tblBandXAxis, on one line). */
export const CAT_LABEL_TOP = 12 - (CAP_EM - MIDDLE_EM) * TBL.size.axis;
/** How far (px) a callout's point may stand from its step's end and still be the end's. */
export const AT_LEVEL_PX = 3;

/** A callout's `dy` past the level at its bar's end: the gap a callout keeps from a bar beyond the level's far
 *  ink, on its side. `up` and `down` are how far the callout's glyphs reach from its `dy`. */
export const pastLevelDy = (l: LevelLabel, up: number, down: number): number =>
  l.side === "above" ? l.top - BAR_CALLOUT_GAP - down : l.bottom + BAR_CALLOUT_GAP + up;

/** The same beside a horizontal bar. */
export const sidewaysReach = (text: string, size: number): number => TBL_VALUE_LABEL.gap + boldWidth(text, size);
export const boldWidth = (text: string, size: number): number => measuredLabelWidth(text, size) * BOLD;

/** The right margin that keeps every net total beside a horizontal stack inside the image: `margin` where they fit
 *  it, else the least that holds them, the plot keeping at least half its width. A total whose stack runs past the
 *  axis' end is left out: it stands past that end whatever the margin. */
export function marginForTotals(labels: OuterLabel[], domain: [number, number], width: number, left: number, margin: number): number {
  const [lo, hi] = domain;
  const plot = width - left - margin;
  if (!(hi > lo) || !(plot > 0)) return margin;
  let need = margin;
  for (const { value, reach } of labels) {
    const share = (value - lo) / (hi - lo);
    if (share <= 0 || share > 1 || left + share * plot + reach <= width) continue;
    need = Math.max(need, width - left - (width - left - reach) / share);
  }
  return need > margin ? Math.min(Math.ceil(need), Math.floor(margin + plot / 2)) : margin;
}
