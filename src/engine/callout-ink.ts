// The ink of a callout printed over bars: which colours lie under it, and the text colour that reads on
// all of them. Worked out from the layout and the marks' own fill rule, never read off a drawn chart, so
// the live chart, the PNG export and `tbl-chart validate` (which has no DOM) share one answer.
import { tokens } from "../theme/tokens";
import type { PxBox } from "./axes";
import { parseCssColor } from "./palette";
import { contrast, luminance } from "./treemap-labels";

/** What ordinary text must reach (WCAG AA). Treemap tiles alone are exempt (treemap-labels.ts). */
export const TEXT_CONTRAST = 4.5;
const CARD: string = tokens.structural.background;
/** In order of preference: white, the heading colour, black. */
const INKS: string[] = [CARD, tokens.structural.text_heading, "#000000"];
/** An overlap thinner than this (px) is the estimate's error, not a fill under the text. */
const MIN_UNDER_PX = 0.5;

/** A bar, stack segment or bin: its box, and the colours painted in it (a hatch has two). */
export interface PaintedBox extends PxBox {
  fills: string[];
  opacity?: number;
}

/** `color` at `opacity` painted over `under`. */
function over(color: string, opacity: number, under: string): string {
  const [c, u] = [parseCssColor(color), parseCssColor(under)];
  if (!c || !u) return color;
  const a = (Number.isFinite(c.opacity) ? Math.min(1, Math.max(0, c.opacity)) : 1) * opacity;
  if (a === 1) return color;
  const hex = (v: number, w: number): string => Math.round(a === 0 ? w : a * v + (1 - a) * w).toString(16).padStart(2, "0");
  return `#${hex(c.r, u.r)}${hex(c.g, u.g)}${hex(c.b, u.b)}`.toUpperCase();
}

/** The colours under `box`: the painted boxes in the order drawn, a later one over an earlier, and the
 *  white card where none is. Null when no painted box is under it. */
export function fillsUnder(box: PxBox, painted: PaintedBox[]): string[] | null {
  const near = painted.filter((p) => Math.min(p.x1, box.x1) - Math.max(p.x0, box.x0) > MIN_UNDER_PX && Math.min(p.y1, box.y1) - Math.max(p.y0, box.y0) > MIN_UNDER_PX);
  if (!near.length) return null;
  // The box cut along every edge that crosses it: each piece has one stack of fills under it.
  const cuts = (lo: "x0" | "y0", hi: "x1" | "y1"): Array<[number, number]> => {
    const at = [box[lo], box[hi], ...near.flatMap((p) => [p[lo], p[hi]])].filter((v) => v >= box[lo] && v <= box[hi]).sort((a, b) => a - b);
    return at.slice(1).flatMap((v, i): Array<[number, number]> => (v - at[i]! > MIN_UNDER_PX ? [[at[i]!, v]] : []));
  };
  const found = new Set<string>();
  for (const [x0, x1] of cuts("x0", "x1")) for (const [y0, y1] of cuts("y0", "y1")) {
    const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
    let here = [CARD];
    for (const p of near) {
      if (x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1) continue;
      here = [...new Set(here.flatMap((u) => p.fills.map((c) => over(c, p.opacity ?? 1, u))))];
    }
    for (const c of here) found.add(c);
  }
  // The card last, so a list reads the same whichever side of the bar it shows on.
  return [...found].filter((c) => c !== CARD).concat(found.has(CARD) ? [CARD] : []);
}

/** White where it reaches 4.5:1 on every one of `fills`, else the heading colour where that does, else
 *  black where that does, else whichever of the three has the highest lowest contrast. On one fill black
 *  always reaches it where the other two do not. `ratio` is the lowest contrast the ink has. */
export function inkOver(fills: string[]): { ink: string; ratio: number } {
  const ls = fills.map(luminance).filter((l): l is number => l !== null);
  // Nothing readable as a colour: as the treemap's labels.
  if (!ls.length) return { ink: INKS[1]!, ratio: Infinity };
  const each = INKS.map((ink) => ({ ink, ratio: Math.min(...ls.map((l) => contrast(l, luminance(ink)!))) }));
  return each.find((e) => e.ratio >= TEXT_CONTRAST) ?? each.reduce((a, b) => (b.ratio > a.ratio ? b : a));
}

/** How a callout over bars prints. The white halo goes, except where no ink reads on everything under
 *  the text and the best is a dark one: there the halo is what keeps it apart from the darker fill. */
export function calloutInk(fills: string[]): { ink: string; halo: boolean; ratio: number } {
  const { ink, ratio } = inkOver(fills);
  return { ink, ratio, halo: ratio < TEXT_CONTRAST && ink !== CARD };
}

const named = (label: string, x: string, pane: string | undefined): string =>
  `callout ${JSON.stringify(label)} (x ${JSON.stringify(x)}${pane === undefined ? "" : `, pane ${JSON.stringify(pane)}`})`;
const toOne = (ratio: number): string => `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;

/** `tbl-chart validate`'s warning for a callout no ink reads under. The print port prints it word for word. */
export const calloutInkWarning = (label: string, x: string, pane: string | undefined, fills: string[], { ink, ratio }: { ink: string; ratio: number }): string =>
  `${named(label, x, pane)} lies over ${fills.join(", ")}: ` +
  `no text colour reaches 4.5:1 on ${fills.length === 2 ? "both" : "all of them"} (the best, ${ink}, reaches ${toOne(ratio)})`;

/** Its warning for a callout whose author gave it a colour that falls short on one of `fills`, whether or
 *  not another would read there. Null where the colour reaches 4.5:1 on them all. Word for word in print too. */
export function calloutColorWarning(label: string, x: string, pane: string | undefined, fills: string[], color: string): string | null {
  const each = fills.flatMap((f) => {
    const [a, b] = [luminance(over(color, 1, f)), luminance(f)];
    return a === null || b === null ? [] : [contrast(a, b)];
  });
  const ratio = Math.min(...each);
  return ratio >= TEXT_CONTRAST ? null : `${named(label, x, pane)} is ${color} over ${fills.join(", ")}: it reaches ${toOne(ratio)}, under 4.5:1`;
}
