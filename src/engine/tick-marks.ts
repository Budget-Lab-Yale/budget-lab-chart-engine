// Where a chart's value ticks cover or touch its data marks: a line's stroke, a dot, the top outline of an area's bands, a
// dumbbell's dots and stem. tick-room.ts moves the plot right of the ticks that do. A bar chart asks for its first bar
// instead (firstBarOnBands). And where a marker or band label at the top of the plot covers one (`marksUnderLabel`).
import type { PxBox } from "./axes";
import { drawnBand } from "./drawn-band";
import type { FirstBarAt, TickRoom } from "./tick-room";
import { AIR_PX, tickRoomOf } from "./tick-room";
import { TBL } from "./theme";
import { minMax } from "./util";

/** How far over its gridline a tick's box reaches, its foot being the gridline: the plate a card draws it on
 *  (embed/styles.ts .figure-y-axis-overlay span), whose text is one em lower than that per line after the first. */
export const TICK_BOX_PX = 12.6;

const TOUCH_PX = 1e-6;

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

/** Where a scene's marks are drawn, in px. */
function placesOf(s: Omit<TickScene, "ticks" | "plates">) {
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
      return span && Number.isFinite(drawn(p[0])) && Number.isFinite(drawn(q[0])) ? [{ a: p[0], b: q[0], va: p[1], vb: q[1], ya, yb, span, half }] : [];
    }),
  );
  const dots = s.marks.dots.flatMap((d) => {
    const [x, y] = [drawn(d.x), yAt(d.y)];
    if (!Number.isFinite(x) || (s.clipped && (x + d.dx + d.right <= x0 || x + d.dx - d.left >= x1 || y + d.down <= y0 || y - d.up >= y1))) return [];
    return [{ ...d, v: d.y, y }];
  });
  return segments.length || dots.length ? { yAt, share, scaleOn, drawn, segments, dots } : null;
}

/** What a label at the top of the plot asks of the value axis where a line or a dot runs under its letters: for each mark
 *  within `air` px of its halo across, a value and how far below the plot's top it has to stand for the label to be `air` px
 *  clear of it. Null where its letters cover none. */
export function marksUnderLabel(label: PxBox & { letters: PxBox[] }, s: Omit<TickScene, "ticks" | "plates">, air: number): Array<{ value: number; reach: number }> | null {
  const at = placesOf(s);
  if (!at) return null;
  const { drawn, segments, dots } = at;
  /** The part of a segment within `half` px of the svg x's `x0` to `x1`. */
  const over = ({ a, b, span, half }: (typeof segments)[number], x0: number, x1: number): [number, number] | null =>
    within(drawn(a), drawn(b), x0 - half + TOUCH_PX, x1 + half - TOUCH_PX, span);
  const covered = coverageOf(at)(label.letters);
  if (!covered) return null;
  const reach = label.y1 + air - s.frame.y0;
  const [x0, x1] = [label.x0 - air, label.x1 + air];
  return [
    ...segments.flatMap((g) => (over(g, x0, x1) ?? []).map((t) => ({ value: g.va + (g.vb - g.va) * t, reach: reach + g.half }))),
    ...dots.flatMap((d) => { const x = drawn(d.x) + d.dx; return x + d.right > x0 && x - d.left < x1 ? [{ value: d.v, reach: reach + d.up }] : []; }),
  ];
}

/** Map all obstacle coordinates once; candidate queries only test intersection and stop at a hit. */
function coverageOf(at: ReturnType<typeof placesOf>): (letters: PxBox[]) => boolean {
  if (!at) return () => false;
  const segments = at.segments.map((g) => ({ ...g, xa: at.drawn(g.a), xb: at.drawn(g.b) }));
  const dots = at.dots.map((d) => ({ ...d, px: at.drawn(d.x) + d.dx }));
  return (letters) => letters.some((l) =>
    segments.some((g) => {
      const span = within(g.xa, g.xb, l.x0 - g.half + TOUCH_PX, l.x1 + g.half - TOUCH_PX, g.span);
      return within(g.ya, g.yb, l.y0 - g.half + TOUCH_PX, l.y1 + g.half - TOUCH_PX, span) != null;
    }) || dots.some((d) => {
      const [ex, ey] = [Math.max(l.x0 - d.px, 0, d.px - l.x1), Math.max(l.y0 - d.y, 0, d.y - l.y1)];
      return Math.hypot(ex / (l.x0 > d.px ? d.right : d.left), ey / (l.y0 > d.y ? d.down : d.up)) < 1 - TOUCH_PX;
    }),
  );
}

/** Prepare once for all labels and candidate positions in a horizontal-reference search. */
export function prepareMarkCoverage(s: Omit<TickScene, "ticks" | "plates">): (letters: PxBox[]) => boolean {
  return coverageOf(placesOf(s));
}

/** The room a chart or pane that draws value ticks over a plot of marks needs: that of the ticks which cover a mark,
 *  none (`end` 0) where none does. The mark it has to clear is its leftmost. Null where it draws no marks. */
export function tickMarksRoom(s: TickScene): TickRoom | null {
  const places = placesOf(s);
  if (!places) return null;
  const { x0, x1, y0, y1 } = s.frame;
  const { yAt, share, scaleOn, drawn, segments, dots } = places;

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
  if (!covered.length) return { end: 0, margin: x0, firstBar: (left) => left, plotAt: (left) => x1 - x0 - (left - x0), covers: false };
  return { ...tickRoomOf(covered.map((t) => t.text), firstMark, x0, x1 - x0, s.plates), covers: true };
}
