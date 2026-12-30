// The ink of a hover value pill's text. It follows from what the series is painted in and never from where a pill
// stands, so a series has one ink in every pill, pane and gesture.
import type { ChartSpec } from "../spec/types";
import { CARD, READS_AT, scoreOver } from "./callout-ink";
import { hatchedFills } from "./hatch";
import { labelColor, parseCssColor } from "./palette";

/** How opaque a pill's white plate is: the rest of what is under it shows through. */
export const PILL_PLATE_OPACITY = 0.82;

/** The plate as seen over `fill`, or null where that is not a colour that can be read as one. */
function plateOver(fill: string): string | null {
  const c = parseCssColor(fill);
  if (!c) return null;
  const [r, g, b] = [c.r, c.g, c.b].map((v) => Math.round(255 + (v - 255) * (1 - PILL_PLATE_OPACITY) * c.opacity));
  return `rgb(${r}, ${g}, ${b})`;
}

/** `color` where it reads as text on the plate over white and over each of `painted`, the colours the series is filled
 *  with (none for one drawn as a line or dots); else its darker shade, as a callout takes it (callout-ink.ts cardInk). */
export function pillInk(color: string, painted: string[] = []): string {
  const plates = painted.flatMap((fill) => plateOver(fill) ?? []);
  return (scoreOver(color, [CARD, ...plates]) ?? Infinity) >= READS_AT ? color : labelColor(color);
}

/** `pillInk` for a pill in the colour of a filled mark: `fill` as the mark names it (null: none, so the page's ink), with
 *  the lines of the series' texture. */
export const filledPillInk = (color: string, series: string, fill: string | null, patterns: ChartSpec["series_patterns"]): string =>
  pillInk(color, hatchedFills(patterns, series, fill ?? "currentColor", color));
