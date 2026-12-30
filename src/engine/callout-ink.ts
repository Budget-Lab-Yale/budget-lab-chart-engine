// The ink of text on a coloured fill (`inkOver`: a stack's value labels, treemap tiles, state map
// abbreviations, callouts), and which colours lie under a callout printed over bars. Worked out from
// the layout and the marks' own fill rule, never read off a drawn chart, so the live chart, the PNG
// export and `tbl-chart validate` (which has no DOM) share one answer.
import { tokens } from "../theme/tokens";
import type { PxBox } from "./axes";
import { labelColor, parseCssColor } from "./palette";
import { luminance } from "./treemap-labels";

/** The lightness difference at which text reads: a 3:1 ratio of luminances, the least ISO 9241-3 and
 *  ANSI/HFES 100-1988 ask of ordinary text, taken against white: 100 * (1 - sqrt(1/3)) = 42.3. */
export const READS_AT = 42;
export const CARD: string = tokens.structural.background;
const HEADING: string = tokens.structural.text_heading;
const BLACK = "#000000";
/** An overlap thinner than this (px) is the estimate's error, not a fill under the text. */
const MIN_UNDER_PX = 0.5;

/** A bar, stack segment or bin: its box, and the colours painted in it (a hatch has two). */
export interface PaintedBox extends PxBox {
  fills: string[];
  opacity?: number;
}

/** A filled mark in the chart's own terms, for the text over it: a bar, segment or step by its category (and its series'
 *  `slot` in a group), or a bin or fade by its ends along x. */
export interface PaintedMark {
  cat?: string;
  slot?: string;
  x0?: number | string;
  x1?: number | string;
  lo: number;
  hi: number;
  fills: string[];
  opacity?: number;
}

/** An area's bands, bottom first, and the fades over them. */
export interface PaintedBands {
  bands: Array<{ run: Array<{ x: number | string; y1: number; y2: number }>; fills: string[] }>;
  fades: PaintedMark[];
}

/** `fillsUnder` on slanting bands (px, each a polyline of [x, y1, y2]): the text is read in strips this wide. `covered` says
 *  whether the bands show under all of it: a fade paints the card too, and one that is opaque hides them. */
const STRIP_PX = 2;
export function fillsUnderBands(box: PxBox, bands: Array<{ run: Array<[number, number, number]>; fills: string[] }>, fades: PaintedBox[]): { fills: string[]; covered: boolean } | null {
  const found = new Set<string>();
  let covered = true;
  const opaque = fades.filter((f) => (f.opacity ?? 1) >= 1);
  const n = Math.max(1, Math.ceil((box.x1 - box.x0) / STRIP_PX));
  for (let k = 0; k < n; k++) {
    const [x0, x1] = [box.x0 + ((box.x1 - box.x0) * k) / n, box.x0 + ((box.x1 - box.x0) * (k + 1)) / n];
    const mid = (x0 + x1) / 2;
    const here = bands.flatMap(({ run, fills }): PaintedBox[] => {
      const i = run.findIndex((q, j) => j > 0 && run[j - 1]![0] <= mid && mid <= q[0]);
      if (i < 1) return [];
      const [a, b] = [run[i - 1]!, run[i]!];
      const t = b[0] === a[0] ? 0 : (mid - a[0]) / (b[0] - a[0]);
      const [p, q] = [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      return [{ x0, x1, y0: Math.min(p, q), y1: Math.max(p, q), fills }];
    });
    const strip = { ...box, x0, x1 };
    covered &&= coveredBy(strip, here) && !stacksUnder(strip, opaque);
    for (const c of fillsUnder(strip, [...here, ...fades]) ?? [CARD]) found.add(c);
  }
  const fills = [...found].filter((c) => c !== CARD).concat(found.has(CARD) ? [CARD] : []);
  return covered || fills.some((c) => c !== CARD) ? { fills, covered } : null;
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

/** `box` cut along every edge of a painted box that crosses it: for each piece, the boxes over it in the order drawn. Null
 *  when no painted box is under it. */
function stacksUnder(box: PxBox, painted: PaintedBox[]): PaintedBox[][] | null {
  const near = painted.filter((p) => Math.min(p.x1, box.x1) - Math.max(p.x0, box.x0) > MIN_UNDER_PX && Math.min(p.y1, box.y1) - Math.max(p.y0, box.y0) > MIN_UNDER_PX);
  if (!near.length) return null;
  const cuts = (lo: "x0" | "y0", hi: "x1" | "y1"): Array<[number, number]> => {
    const at = [box[lo], box[hi], ...near.flatMap((p) => [p[lo], p[hi]])].filter((v) => v >= box[lo] && v <= box[hi]).sort((a, b) => a - b);
    return at.slice(1).flatMap((v, i): Array<[number, number]> => (v - at[i]! > MIN_UNDER_PX ? [[at[i]!, v]] : []));
  };
  return cuts("x0", "x1").flatMap(([x0, x1]) => cuts("y0", "y1").map(([y0, y1]) => {
    const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
    return near.filter((p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1);
  }));
}

/** Whether painted boxes lie under all of `box`, whatever their colour: a white one covers the white card. */
export function coveredBy(box: PxBox, painted: PaintedBox[]): boolean {
  const seen = painted.filter((p) => (p.opacity ?? 1) > 0 && p.fills.every((c) => parseCssColor(c)?.opacity !== 0));
  return stacksUnder(box, seen)?.every((s) => s.length > 0) ?? false;
}

/** The colours under `box`: the painted boxes in the order drawn, a later one over an earlier, and the
 *  white card where none is. Null when no painted box is under it. */
export function fillsUnder(box: PxBox, painted: PaintedBox[]): string[] | null {
  const stacks = stacksUnder(box, painted);
  if (!stacks) return null;
  const found = new Set<string>();
  for (const stack of stacks) {
    let here = [CARD];
    for (const p of stack) here = [...new Set(here.flatMap((u) => p.fills.map((c) => over(c, p.opacity ?? 1, u))))];
    for (const c of here) found.add(c);
  }
  // The card last, so a list reads the same whichever side of the bar it shows on.
  return [...found].filter((c) => c !== CARD).concat(found.has(CARD) ? [CARD] : []);
}

/** How light a colour looks beside a white card, 0 to 100: 100 * sqrt(Y), Y its relative luminance. The
 *  square root is Priest's fit to equal-looking steps of grey (1920) and the L of Hunter's scale (1948).
 *  The WCAG ratio is not used: it rates dark text on a mid-tone above white text that is easier to read. */
export function seenLightness(color: string): number | null {
  const y = luminance(color);
  return y === null ? null : 100 * Math.sqrt(y);
}

/** The lowest lightness difference `ink` has from any of `lightnesses`. */
const lowest = (ink: string, lightnesses: number[]): number => Math.min(...lightnesses.map((l) => Math.abs(l - seenLightness(ink)!)));

/** White or the heading colour, whichever differs more in lightness from `fills` (white on a tie), by its
 *  lowest difference over them. Black only where that one falls short of READS_AT and black differs more:
 *  never on a single fill, where one of the two always reaches 44.6. `score` is the ink's own lowest. */
export function inkOver(fills: string[]): { ink: string; score: number } {
  const ls = fills.map(seenLightness).filter((l): l is number => l !== null);
  // Nothing readable as a colour.
  if (!ls.length) return { ink: HEADING, score: Infinity };
  const [white, heading, black] = [CARD, HEADING, BLACK].map((ink) => ({ ink, score: lowest(ink, ls) })) as [Scored, Scored, Scored];
  const best = heading.score > white.score ? heading : white;
  return best.score < READS_AT && black.score > best.score ? black : best;
}
type Scored = { ink: string; score: number };

/** How a callout over bars prints. The white halo goes, except where no ink reads on everything under
 *  the text and the best is a dark one: there the halo is what keeps it apart from the darker fill. */
export function calloutInk(fills: string[]): { ink: string; halo: boolean; score: number } {
  const { ink, score } = inkOver(fills);
  return { ink, score, halo: score < READS_AT && ink !== CARD };
}

/** Whether text in `color` reads on the white card. A colour that cannot be read as one is left alone. */
export const readsOnCard = (color: string): boolean => (scoreOver(color, [CARD]) ?? Infinity) >= READS_AT;

/** A series' colour as text on the white card: itself where it reads there, else its darker shade, as a waterfall's
 *  levels take it (label-ink.ts). */
export const cardInk = (color: string): string => (readsOnCard(color) ? color : labelColor(color));

/** How opaque a hover value pill's white plate is: the rest of what is under it shows through. */
export const PILL_PLATE_OPACITY = 0.82;

/** A series' colour as a hover value pill's text: `cardInk` on the pill's plate, over the white card and over each of
 *  the fills it lies on. */
export function pillInk(color: string, under: Array<{ fill: string | null; opacity?: number }> = []): string {
  const plates = under.flatMap(({ fill, opacity = 1 }): string[] => {
    const c = fill ? parseCssColor(fill) : null;
    if (!c) return [];
    const shows = (1 - PILL_PLATE_OPACITY) * opacity * c.opacity;
    const [r, g, b] = [c.r, c.g, c.b].map((v) => Math.round(255 + (v - 255) * shows));
    return [`rgb(${r}, ${g}, ${b})`];
  });
  return (scoreOver(color, [CARD, ...plates]) ?? Infinity) >= READS_AT ? color : labelColor(color);
}

/** `calloutInk` for a callout its author gave a `color`: that colour, with no halo, where it reads on all of `fills`;
 *  else its darker shade where that does; else the ink of any other callout there. */
export function ownInk(color: string, fills: string[]): { ink: string; halo: boolean; score: number } {
  for (const ink of [color, labelColor(color)]) {
    const score = scoreOver(ink, fills) ?? Infinity;
    if (score >= READS_AT) return { ink, halo: false, score };
  }
  return calloutInk(fills);
}

const named = (label: string, x: string, pane: string | undefined): string =>
  `callout ${JSON.stringify(label)} (x ${JSON.stringify(x)}${pane === undefined ? "" : `, pane ${JSON.stringify(pane)}`})`;

/** `tbl-chart validate`'s warning for a callout no ink reads under. The print port prints it word for word. */
export const calloutInkWarning = (label: string, x: string, pane: string | undefined, fills: string[], best: Scored): string =>
  inkWarning(named(label, x, pane), fills, best);

/** The same for any text, named `who`. */
export const inkWarning = (who: string, fills: string[], { ink, score }: Scored): string =>
  `${who} lies over ${fills.join(", ")}: no text colour reaches a lightness difference of ${READS_AT} ` +
  `on ${fills.length === 2 ? "both" : "all of them"} (the best, ${ink}, reaches ${Math.floor(score)})`;

/** The lowest lightness difference `color`, painted over each of `fills`, has from it. Null where a colour cannot
 *  be read. */
export function scoreOver(color: string, fills: string[]): number | null {
  const each = fills.map((f) => [seenLightness(over(color, 1, f)), seenLightness(f)]);
  return each.length && each.every(([a, b]) => a !== null && b !== null) ? Math.min(...each.map(([a, b]) => Math.abs(a! - b!))) : null;
}

/** Its warning for a callout whose author gave it a colour that falls short on one of `fills`, and so is drawn in
 *  another (`ownInk`). Word for word in print too. */
export const calloutColorWarning = (label: string, x: string, pane: string | undefined, fills: string[], color: string, best: Scored): string =>
  colorWarning(named(label, x, pane), fills, color, best);

/** The same for any text, named `who`. */
export const colorWarning = (who: string, fills: string[], color: string, { ink, score }: Scored): string =>
  `${who} is ${color} over ${fills.join(", ")}: it reaches a lightness difference of ${Math.floor(scoreOver(color, fills) ?? 0)}, ` +
  `under ${READS_AT}, so it is drawn in ${ink}${score < READS_AT ? `, which reaches ${Math.floor(score)}` : ""}`;
