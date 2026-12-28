// Labels that stand past a bar's end: a stack's net total (stacked.ts) and a waterfall's levels
// (waterfall.ts). One of several lines keeps the line nearest the bar where a one-line label stands, and the
// rest grow away from the bar.
import { measuredLabelWidth } from "../axes";
import { CAP_EM, DESCENDER_EM } from "../callout-placement";
import { TBL_VALUE_LABEL } from "../theme";

/** Where Plot puts the one baseline of a label centred on its anchor, in em below it. */
const MIDDLE_EM = 0.32;
/** The most lines a waterfall's label below a bar may have centred on its anchor and still clear the bar. */
const CENTRED_LINES_BELOW = 3;
/** Bold text's width over measuredLabelWidth's medium weight. */
const BOLD = 1.08;

/** Labels of several lines, for the value axis to leave room for: each at its bar's end `value`, its text
 *  running toward larger or smaller values. `reach` is how far (px) the farthest ink stands past that end. */
export interface OuterLabel {
  value: number;
  toward: "larger" | "smaller";
  reach: number;
  /** Its lines, before any join. */
  lines: number;
}

export const lineCount = (text: string): number => text.split("\n").length;
const mostLines = (texts: string[]): number => Math.max(1, ...texts.map(lineCount));

/** A label's lines on one line, for a row too thin to stack them. */
export const joinLines = (text: string): string => text.split("\n").map((l) => l.trim()).filter(Boolean).join(" ");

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

/** How far (px) past the bar's end a label's farthest ink stands, `dy` as the functions above give it. */
export function verticalReach(side: "above" | "below", text: string, size: number, off: { dy: number; lineAnchor?: "top" | "bottom" }): number {
  const more = (lineCount(text) - 1) * size;
  const last = off.lineAnchor === "top" ? CAP_EM * size + more : off.lineAnchor === "bottom" ? 0 : MIDDLE_EM * size + more / 2;
  return side === "above" ? -(off.dy + last - more - CAP_EM * size) : off.dy + last + DESCENDER_EM * size;
}

/** The same beside a horizontal bar. */
export const sidewaysReach = (text: string, size: number): number => TBL_VALUE_LABEL.gap + measuredLabelWidth(text, size) * BOLD;
