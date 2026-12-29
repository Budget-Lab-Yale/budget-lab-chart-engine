// Where the in-frame labels of `overlays` lines go. PURE, in pixels: marks/overlay.ts calls it with
// the plot's own scales, from inside the Plot render, so the live chart and the PNG export (which
// re-renders from the spec) each place their labels on the frame they actually draw.
//
// A label moves only when, at its default place, it leaves the frame or covers another label, a dot,
// the text or leader of a point callout, or the label of a reference line or band, or is too near a histogram's bin. Every other label keeps its default place exactly: a
// figure whose labels were already clear renders byte-identically.

import { CALLOUT_HALO_RIM, segMeetsBox, type Seg } from "./callout-placement";
import { BAR_CLEAR } from "./bar-clear";

export interface PxPoint { x: number; y: number }
export interface PxRect { x0: number; x1: number; y0: number; y1: number }
/** A dot: a circle of radius `r`, or, with `reach`, a symbol that takes up the box reaching that far
 *  from its centre on each side (a triangle's or star's tips pass the nominal radius). */
export interface PxDot extends PxPoint { r: number; reach?: { up: number; down: number; left: number; right: number } }

export interface OverlayLabel {
  /** The label's ink at its default place. */
  box: PxRect;
  /** The author set `labelDx` or `labelDy`: the label never moves, and the others avoid it. */
  pinned: boolean;
  side: "top" | "middle" | "bottom";
  /** The point of the line it is anchored on: a vertex of one of its line's runs. */
  anchor: PxPoint;
  /** Index of its line in `lines`. */
  line: number;
}

/** One overlay line as drawn inside the frame: its unbroken runs, and the dots that mark its lone
 *  points. */
export interface OverlayLine { runs: PxPoint[][]; dots: PxDot[] }

/** A text of the chart's annotations as drawn: a point callout, or the label of a reference line or
 *  band. They are placed first and never move for an overlay label. */
export interface OverlayText {
  /** Its text, the white halo included. */
  box: PxRect;
  /** A callout's leader: its shaft. */
  leader?: Seg;
  /** The marker or small dot its leader ends in, where the callout draws one. */
  end?: { x: number; y: number; r: number };
}

/** How far a default label may pass the frame before it counts as outside (rounding, half-pixels). */
const FRAME_SLACK = 0.5;
/** A default label this close to another label or a dot counts as covering it: with less than a pixel
 *  of white between them the two read as touching. */
const TOUCH = 1;
/** Clear space any label keeps from a histogram's bins, its halo on its own side. */
export const BIN_PAD = CALLOUT_HALO_RIM + BAR_CLEAR;
/** Clear space a MOVED label keeps from every other label and dot. */
const PAD = 2;
/** Space between a moved label and its own line, above or below it. */
const LINE_GAP = 3;
/** The same beside a line steeper than 45 degrees (the default label's own distance there). */
const STEEP_GAP = 9;
/** Distance along the line between the places tried. */
const STEP = 12;

/** `segMeetsBox` counts a segment that only touches the box's edge; this much inside it does not. */
const EDGE = 1e-6;

const overlap = (a: PxRect, b: PxRect, pad: number): boolean =>
  a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

const coversDot = (b: PxRect, d: PxDot, pad: number): boolean => {
  if (d.reach) {
    const { up, down, left, right } = d.reach;
    return overlap(b, { x0: d.x - left, x1: d.x + right, y0: d.y - up, y1: d.y + down }, pad);
  }
  const dx = d.x - Math.max(b.x0, Math.min(d.x, b.x1));
  const dy = d.y - Math.max(b.y0, Math.min(d.y, b.y1));
  const reach = d.r + pad;
  return dx * dx + dy * dy < reach * reach;
};

const outside = (b: PxRect, f: PxRect): boolean =>
  b.x0 < f.x0 - FRAME_SLACK || b.x1 > f.x1 + FRAME_SLACK || b.y0 < f.y0 - FRAME_SLACK || b.y1 > f.y1 + FRAME_SLACK;

/** `lo` moved so [lo, lo + size] lies in [min, max]; one too long for it starts at `min`. */
const clampStart = (lo: number, size: number, min: number, max: number): number => Math.max(min, Math.min(lo, max - size));

/** The extent, on the other axis, of the part of `line` lying within [lo, hi] on axis `along`. Null
 *  when no part of it does. */
function extentWithin(line: OverlayLine, along: "x" | "y", lo: number, hi: number): [number, number] | null {
  const across = along === "x" ? "y" : "x";
  let min = Infinity;
  let max = -Infinity;
  const add = (v: number): void => { if (v < min) min = v; if (v > max) max = v; };
  for (const run of line.runs) {
    run.forEach((b, i) => {
      if (b[along] >= lo && b[along] <= hi) add(b[across]);
      const a = run[i - 1];
      if (!a || a[along] === b[along]) return;
      for (const edge of [lo, hi]) {
        const t = (edge - a[along]) / (b[along] - a[along]);
        if (t > 0 && t < 1) add(a[across] + t * (b[across] - a[across]));
      }
    });
  }
  for (const d of line.dots) {
    if (d[along] + d.r < lo || d[along] - d.r > hi) continue;
    add(d[across] - d.r);
    add(d[across] + d.r);
  }
  return min <= max ? [min, max] : null;
}

/** Does any segment of `line` pass through the box? */
function crosses(line: OverlayLine, b: PxRect): boolean {
  return line.runs.some((run) => run.some((q, i) => {
    const p = run[i - 1] ?? q;
    let t0 = 0;
    let t1 = 1;
    for (const [d, from, lo, hi] of [[q.x - p.x, p.x, b.x0, b.x1], [q.y - p.y, p.y, b.y0, b.y1]] as const) {
      if (d === 0) {
        if (from <= lo || from >= hi) return false;
        continue;
      }
      const [u, v] = [(lo - from) / d, (hi - from) / d];
      t0 = Math.max(t0, Math.min(u, v));
      t1 = Math.min(t1, Math.max(u, v));
    }
    return t0 < t1 || (p === q && t0 <= t1);
  }));
}

/** Is any of the callout's leader, the marker it ends in included, under the box? */
const onLeader = (b: PxRect, c: OverlayText): boolean =>
  (c.leader != null && segMeetsBox(c.leader, { x0: b.x0 + EDGE, x1: b.x1 - EDGE, y0: b.y0 + EDGE, y1: b.y1 - EDGE })) || (c.end != null && coversDot(b, c.end, 0));

/** What a box covers, worst first: labels, annotations' texts, bins, dots, callouts' leaders. */
type Covered = [number, number, number, number, number];
/** Below 0 when `a` covers less than `b`, by the first kind they differ in. */
const compare = (a: readonly number[], b: readonly number[]): number => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i < 0 ? 0 : a[i]! - b[i]!;
};

/** A place on the line: the point, and whether the line is steeper than 45 degrees there. */
interface Place extends PxPoint { steep: boolean }

/** The label's own anchor, then the points STEP, 2 STEP, 3 STEP ... away along the drawn line, the one
 *  toward the line's start before the one toward its end, until both ends are passed or the next is more
 *  than `reach` away. Runs count end to end, the breaks between them as nothing.
 *
 *  `reach` keeps the search linear in the data: a noisy line's length grows with its rows, and every
 *  place is tested against every vertex and dot. */
function placesAlong(line: OverlayLine, anchor: PxPoint, reach: number): Place[] {
  const segs: Array<{ a: PxPoint; b: PxPoint; from: number; len: number }> = [];
  let total = 0;
  let at = 0;
  let nearest = Infinity;
  for (const run of line.runs) {
    run.forEach((b, i) => {
      const a = run[i - 1];
      if (a) {
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len > 0) segs.push({ a, b, from: total, len });
        total += len;
      }
      const d = Math.hypot(b.x - anchor.x, b.y - anchor.y);
      if (d < nearest) { nearest = d; at = total; }
    });
  }
  const steepOf = (s: { a: PxPoint; b: PxPoint }): boolean => Math.abs(s.b.y - s.a.y) > Math.abs(s.b.x - s.a.x);
  // The anchor takes the segment that ends at it, else the one that starts there.
  const touches = (p: PxPoint): boolean => p.x === anchor.x && p.y === anchor.y;
  const own = segs.find((s) => touches(s.b)) ?? segs.find((s) => touches(s.a));
  const places: Place[] = [{ ...anchor, steep: own ? steepOf(own) : false }];
  const pointAt = (d: number): void => {
    const s = segs.find((g) => d <= g.from + g.len);
    if (!s) return;
    const t = (d - s.from) / s.len;
    places.push({ x: s.a.x + t * (s.b.x - s.a.x), y: s.a.y + t * (s.b.y - s.a.y), steep: steepOf(s) });
  };
  for (let d = STEP; d <= reach && (at - d >= 0 || at + d <= total); d += STEP) {
    if (at - d >= 0) pointAt(at - d);
    if (at + d <= total) pointAt(at + d);
  }
  return places;
}

/** The boxes to try at one place, in order: the author's side of the line, then the other. */
function boxesAt(place: Place, isAnchor: boolean, label: OverlayLabel, line: OverlayLine, f: PxRect): PxRect[] {
  const w = label.box.x1 - label.box.x0;
  const h = label.box.y1 - label.box.y0;
  if (place.steep) {
    const y0 = clampStart(place.y - h / 2, h, f.y0, f.y1);
    const [min, max] = extentWithin(line, "y", y0, y0 + h) ?? [place.x, place.x];
    const left = { x0: min - STEEP_GAP - w, x1: min - STEEP_GAP, y0, y1: y0 + h };
    const right = { x0: max + STEEP_GAP, x1: max + STEEP_GAP + w, y0, y1: y0 + h };
    // The side with more room, or for `bottom` the other one: the default label's rule.
    const leftFirst = (place.x > (f.x0 + f.x1) / 2) !== (label.side === "bottom");
    return leftFirst ? [left, right] : [right, left];
  }
  // At its own anchor the label keeps its default horizontal position; elsewhere it is centred.
  const x0 = clampStart(isAnchor ? label.box.x0 : place.x - w / 2, w, f.x0, f.x1);
  const [min, max] = extentWithin(line, "x", x0, x0 + w) ?? [place.y, place.y];
  const boxFrom = (y0: number): PxRect => ({ x0, x1: x0 + w, y0, y1: y0 + h });
  const above = boxFrom(min - LINE_GAP - h);
  const below = boxFrom(max + LINE_GAP);
  if (label.side === "middle") return [boxFrom(place.y - h / 2), above, below];
  return label.side === "bottom" ? [below, above] : [above, below];
}

/**
 * How far each label moves from its default place, in input (draw) order; `{ dx: 0, dy: 0 }` for one
 * that stays.
 *
 *  1. Pinned labels stay, whatever they cover.
 *  2. In draw order, a label that at its default place is inside the frame, is TOUCH clear of
 *     every dot and of every label settled before it and BIN_PAD clear of every bin, and meets no
 *     annotation's text and no leader, stays.
 *  3. In draw order, each remaining label takes the best box inside the frame out of those its line
 *     offers (`placesAlong` x `boxesAt`): the fewest settled labels overlapped, then the fewest
 *     annotation texts met, then the fewest bins, then the fewest dots covered, then the fewest leaders met, then the fewest
 *     other overlay lines crossed, then the first in order. PAD is kept from labels and dots; a
 *     text's box has its halo in it, and is only not to be met. When that is no
 *     improvement on a default place inside the frame, the label stays; when no box lies inside the
 *     frame, the default box is pushed inside it.
 */
export function placeOverlayLabels(
  labels: OverlayLabel[], lines: OverlayLine[], chartDots: PxDot[], frame: PxRect, texts: OverlayText[] = [], bins: PxRect[] = [],
): Array<{ dx: number; dy: number }> {
  const inFrame = (d: PxDot): boolean => d.x >= frame.x0 && d.x <= frame.x1 && d.y >= frame.y0 && d.y <= frame.y1;
  const dots = [...chartDots, ...lines.flatMap((l) => l.dots)].filter(inFrame);
  const settled: Array<PxRect | null> = labels.map((l) => (l.pinned ? l.box : null));
  const count = (box: PxRect, pad: number): Covered => [
    settled.reduce((n, s) => n + (s && overlap(box, s, pad) ? 1 : 0), 0),
    texts.reduce((n, c) => n + (overlap(box, c.box, 0) ? 1 : 0), 0),
    bins.reduce((n, b) => n + (overlap(box, b, BIN_PAD - EDGE) ? 1 : 0), 0),
    dots.reduce((n, d) => n + (coversDot(box, d, pad) ? 1 : 0), 0),
    texts.reduce((n, c) => n + (onLeader(box, c) ? 1 : 0), 0),
  ];
  labels.forEach((l, i) => {
    if (settled[i] || outside(l.box, frame)) return;
    if (count(l.box, TOUCH).every((n) => n === 0)) settled[i] = l.box;
  });
  labels.forEach((l, i) => {
    if (settled[i]) return;
    const line = lines[l.line]!;
    // The frame's width plus its height: no line that only rises or only falls is longer than that.
    const reach = frame.x1 - frame.x0 + (frame.y1 - frame.y0);
    let best: { box: PxRect; covered: Covered; crossed: number } | null = null;
    search: for (const [k, place] of placesAlong(line, l.anchor, reach).entries()) {
      for (const box of boxesAt(place, k === 0, l, line, frame)) {
        if (outside(box, frame)) continue;
        const covered = count(box, PAD);
        const worse = best ? compare(covered, best.covered) : -1;
        if (worse > 0) continue;
        const crossed = lines.reduce((n, other, j) => n + (j !== l.line && crosses(other, box) ? 1 : 0), 0);
        if (best && worse === 0 && crossed >= best.crossed) continue;
        best = { box, covered, crossed };
        if (!crossed && covered.every((n) => n === 0)) break search;
      }
    }
    if (!outside(l.box, frame)) {
      if (!best || compare(count(l.box, TOUCH), best.covered) <= 0) {
        settled[i] = l.box;
        return;
      }
    }
    if (best) {
      settled[i] = best.box;
      return;
    }
    const w = l.box.x1 - l.box.x0;
    const h = l.box.y1 - l.box.y0;
    const x0 = clampStart(l.box.x0, w, frame.x0, frame.x1);
    const y0 = clampStart(l.box.y0, h, frame.y0, frame.y1);
    settled[i] = { x0, x1: x0 + w, y0, y1: y0 + h };
  });
  return labels.map((l, i) => ({ dx: settled[i]!.x0 - l.box.x0, dy: settled[i]!.y0 - l.box.y0 }));
}
