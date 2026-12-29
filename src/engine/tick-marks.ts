// Where a chart's value ticks cover or touch its data marks: a line's stroke, a dot, the top outline of an area's bands, a
// dumbbell's dots and stem. tick-room.ts moves the plot right of the ticks that do. A bar chart asks for its first bar
// instead (firstBarOnBands).
import { drawnBand } from "./drawn-band";
import { parseCssColor } from "./palette";
import type { FirstBarAt, TickRoom } from "./tick-room";
import { AIR_PX, tickRoomOf } from "./tick-room";
import { TBL } from "./theme";
import { minMax } from "./util";

/** How far over its gridline a tick's box reaches, its foot being the gridline: the plate a card draws it on
 *  (embed/styles.ts .figure-y-axis-overlay span), whose text is one em lower than that per line after the first. */
export const TICK_BOX_PX = 12.6;

const TOUCH_PX = 1e-6;

/** Whether a mark of this colour paints anything. A colour it cannot read counts as one that does. */
export const paints = (color: string | undefined): boolean => color == null || (parseCssColor(color)?.opacity ?? 1) > 0;

type At = number | string;

/** What a chart draws of its data, in data coordinates: x a number, epoch ms or category. */
export interface TickMarks {
  /** Joined points, painted `half` px to each side. */
  paths: Array<{ points: Array<[At, number]>; half: number }>;
  /** Dots, `dx` px from their place on x, with what they paint to each side. */
  dots: Array<{ x: At; y: number; dx: number; left: number; right: number; up: number; down: number }>;
}

export interface TickScene {
  marks: TickMarks;
  /** The ticks it draws, as printed. */
  ticks: Array<{ value: number; text: string }>;
  yDomain: [number, number];
  /** The plot, in px. */
  frame: { x0: number; x1: number; y0: number; y1: number };
  /** A numeric or date axis' domain, or a category scale's options. */
  x: { domain: [number, number] } | { band: Record<string, unknown> };
  /** The marks are cut at the plot's edges (Plot's `clip`). */
  clipped: boolean;
  plates: boolean;
}

/** A place on x: at `t` of the way from `a` to `b`. */
interface Along {
  a: At;
  b: At;
  t: number;
}

/** The part of [0, 1] on which `from + (to - from) * t` lies in [lo, hi], within `span`. */
function within(from: number, to: number, lo: number, hi: number, span: [number, number] | null): [number, number] | null {
  if (!span) return null;
  if (from === to) return from >= lo && from <= hi ? span : null;
  const [p, q] = [(lo - from) / (to - from), (hi - from) / (to - from)];
  const [s, e] = [Math.max(span[0], Math.min(p, q)), Math.min(span[1], Math.max(p, q))];
  return s <= e ? [s, e] : null;
}

/** The room a chart or pane that draws value ticks over a plot of marks needs: that of the ticks which cover a mark,
 *  none (`end` 0) where none does. The mark it has to clear is its leftmost. Null where it draws no marks. */
export function tickMarksRoom(s: TickScene): TickRoom | null {
  const { x0, x1, y0, y1 } = s.frame;
  if (!(x1 > x0) || !(y1 > y0)) return null;
  // An axis of one value stands at mid-height, as Plot draws it.
  const yAt = (v: number): number => s.yDomain[0] === s.yDomain[1] ? (y0 + y1) / 2 : y1 - ((v - s.yDomain[0]) / (s.yDomain[1] - s.yDomain[0])) * (y1 - y0);
  const share = (x: At): number | null => ("domain" in s.x && typeof x === "number" ? (x - s.x.domain[0]) / (s.x.domain[1] - s.x.domain[0]) : null);
  const scaleOn = (left: number, right: number): ((x: At) => number) => {
    if ("domain" in s.x) return (x) => left + (share(x) ?? NaN) * (right - left);
    const band = drawnBand(s.x.band, [left, right]);
    return (x) => (band.apply(x) ?? NaN) + (band.bandwidth ?? 0) / 2;
  };
  const drawn = scaleOn(x0, x1);

  const segments = s.marks.paths.flatMap(({ points, half }) =>
    points.slice(1).flatMap((q, i) => {
      const p = points[i]!;
      const [ya, yb] = [yAt(p[1]), yAt(q[1])];
      let span: [number, number] | null = [0, 1];
      const [fa, fb] = [share(p[0]), share(q[0])];
      // Cut at the plot's edge, a line still shows the part of its stroke that is inside.
      if (s.clipped) span = within(ya, yb, y0 - half, y1 + half, span);
      if (s.clipped && fa != null && fb != null) span = within(fa, fb, -half / (x1 - x0), 1 + half / (x1 - x0), span);
      return span && Number.isFinite(drawn(p[0])) && Number.isFinite(drawn(q[0])) ? [{ a: p[0], b: q[0], ya, yb, span, half }] : [];
    }),
  );
  const dots = s.marks.dots.flatMap((d) => {
    const [x, y] = [drawn(d.x), yAt(d.y)];
    if (!Number.isFinite(x) || (s.clipped && (x + d.dx + d.right <= x0 || x + d.dx - d.left >= x1 || y + d.down <= y0 || y - d.up >= y1))) return [];
    return [{ ...d, y }];
  });
  if (!segments.length && !dots.length) return null;

  const covered = s.ticks.filter(({ value, text }) => {
    const base = yAt(value);
    const box = base - TICK_BOX_PX - (text.split("\n").length - 1) * TBL.size.axis;
    const [top, foot] = s.clipped ? [Math.max(box, y0), Math.min(base, y1)] : [box, base];
    // Less than AIR_PX from the text counts, which is where a plate ends.
    const end = tickRoomOf([text], () => 0, 0, 0, s.plates).end + AIR_PX;
    if (s.clipped && end <= x0) return false;
    if (dots.some((d) => drawn(d.x) + d.dx - d.left < end && d.y - d.up < foot && d.y + d.down > top)) return true;
    return segments.some(({ a, b, ya, yb, span, half }) => {
      // Touching edges are not an overlap.
      const level = within(ya, yb, top - half + TOUCH_PX, foot + half - TOUCH_PX, span);
      const [xa, xb] = [drawn(a), drawn(b)];
      return level != null && Math.min(...level.map((t) => xa + (xb - xa) * t)) - half < end;
    });
  });

  // The leftmost mark is the same few whatever the margin: one for each reach on a numeric axis, one a category else.
  const lefts = new Map<string, { at: Along; reach: number; f: number }>();
  const first = (at: Along, reach: number): void => {
    const [fa, fb] = [share(at.a), share(at.b)];
    const f = fa == null || fb == null ? 0 : fa + (fb - fa) * at.t;
    const key = JSON.stringify([reach, ...(fa == null || fb == null ? [at.a, at.b, at.t] : [])]);
    if (!(lefts.get(key)?.f! <= f)) lefts.set(key, { at, reach, f });
  };
  if (covered.length) {
    for (const { a, b, span, half } of segments) for (const t of span) first({ a, b, t }, half);
    for (const d of dots) first({ a: d.x, b: d.x, t: 0 }, d.left - d.dx);
  }
  const firstMark: FirstBarAt = (left, right) => {
    const px = scaleOn(left, right);
    const [at] = minMax([...lefts.values()].map(({ at: { a, b, t }, reach }) => px(a) + (px(b) - px(a)) * t - reach));
    return s.clipped ? Math.max(left, at) : at;
  };
  // What a mark reaches left of its place, for whether the ticks of a chart with other data could cover one at all.
  const near = Math.max(0, ...s.ticks.map((t) => tickRoomOf([t.text], () => 0, 0, 0, s.plates).end)) + AIR_PX > x0 - Math.max(minMax(segments.map((g) => g.half))[1], minMax(dots.map((d) => d.left - d.dx))[1]);
  if (!covered.length) return { end: 0, margin: x0, firstBar: (left) => left, plotAt: (left) => x1 - x0 - (left - x0), covers: false, near };
  return { ...tickRoomOf(covered.map((t) => t.text), firstMark, x0, x1 - x0, s.plates), covers: true, near };
}
