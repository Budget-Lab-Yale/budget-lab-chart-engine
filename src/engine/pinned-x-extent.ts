// What the value axis fits under a pinned numeric x bound (`xAxisPolicy.min` / `max`). The bound is
// hard and the marks are clipped at it (pane.ts `clipX`), so the y extent comes from what is left
// visible: the rows inside the bounds, plus, where a line or area runs across a bound, its value AT
// the bound, since that is where its visible part ends at the frame edge. Every mark this measures
// is drawn with Plot's default linear curve (marks/line.ts, marks/area.ts, marks/overlay.ts set no
// `curve`), so a segment's value at the bound is the linear interpolation of its two ends.
//
// Only reached when a bound is pinned (`pinnedXBounds` non-null), which keeps every other chart off
// this path and byte-identical.
import { areaStackKey } from "./scales";
import { stackSequence } from "./marks/stack-order";
import type { PreparedRow } from "./marks/index";

export interface XBounds {
  /** -Infinity for an open end. */
  min: number;
  /** +Infinity for an open end. */
  max: number;
}

const finite = (v: unknown): v is number => Number.isFinite(v as number);

/** Whether a numeric x lies inside the bounds (a value on a bound is inside). */
export function xInsideBounds(x: number, b: XBounds): boolean {
  return x >= b.min && x <= b.max;
}

/** The y values where a polyline crosses a finite bound, linearly interpolated, appended to `out`
 *  (pushed one by one: a spread of a long array overflows the call stack). `pts` are in drawn order;
 *  consecutive points are joined only when both are finite (a non-finite y is a break, as Plot draws
 *  it). A segment ending ON a bound crosses nothing: that vertex is inside already.
 *  The crossing is found by comparing each end with the bound, not by the sign of a product of the
 *  two offsets, which underflows to -0 at tiny x (1e-200) and missed the crossing. The fraction
 *  along the segment is taken first and the ends weighted by it, so neither a tiny x span nor a huge
 *  y one overflows; a value that is still not finite is dropped. */
export function boundaryCrossingYs(
  pts: ReadonlyArray<{ x: number; y: number | null | undefined }>,
  b: XBounds,
  out: number[] = [],
): number[] {
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    if (!finite(p.x) || !finite(q.x) || !finite(p.y) || !finite(q.y)) continue;
    for (const edge of [b.min, b.max]) {
      if (!finite(edge)) continue;
      if (!((p.x < edge && q.x > edge) || (p.x > edge && q.x < edge))) continue;
      const t = (edge - p.x) / (q.x - p.x);
      const y = p.y * (1 - t) + q.y * t;
      if (finite(y)) out.push(y);
    }
  }
  return out;
}

/** Rows grouped by series, each in `rows` order (the order the marks draw them in). */
function bySeries(rows: readonly PreparedRow[]): Map<string, PreparedRow[]> {
  const out = new Map<string, PreparedRow[]>();
  for (const r of rows) {
    const g = out.get(r.series);
    if (g) g.push(r);
    else out.set(r.series, [r]);
  }
  return out;
}

/** A line chart's values at the bounds: each series' line, and each confidence band's lower and upper
 *  edge (marks/line.ts draws a band through its series' rows with both bounds finite). */
export function lineBoundaryYs(rows: readonly PreparedRow[], b: XBounds): number[] {
  const out: number[] = [];
  for (const g of bySeries(rows).values()) {
    boundaryCrossingYs(g.map((r) => ({ x: r._xn as number, y: r._y })), b, out);
    const band = g.filter((r) => finite(r._lo) && finite(r._hi));
    boundaryCrossingYs(band.map((r) => ({ x: r._xn as number, y: r._lo })), b, out);
    boundaryCrossingYs(band.map((r) => ({ x: r._xn as number, y: r._hi })), b, out);
  }
  return out;
}

/** A stacked area's visible extent: its stack tops and bottoms at the x values inside the bounds and,
 *  where a series' band runs across a bound, its top and bottom there; zero always, as the stack is
 *  drawn from it. Null when nothing is visible. The stack is Plot's own (stackY with no offset or
 *  order, over marks/area.ts's rows sorted bottom-to-top): at each x, in that order, a negative value
 *  stacks down from the negative total, a positive one up from the positive total, and a zero or
 *  blank sits at the positive total. */
export function areaVisibleExtent(
  rows: readonly PreparedRow[],
  seriesNames: readonly string[],
  stackOrder: readonly string[] | undefined,
  b: XBounds,
): { min: number; max: number } | null {
  const rank = new Map(stackSequence(seriesNames, stackOrder).map((s, i) => [s, i] as const));
  const sorted = rows
    .map((r, i) => ({ r, i }))
    .sort((a, c) => (rank.get(a.r.series) ?? 0) - (rank.get(c.r.series) ?? 0) || a.i - c.i)
    .map((x) => x.r);
  const pos = new Map<string, number>();
  const neg = new Map<string, number>();
  const y1 = new Map<PreparedRow, number>();
  const y2 = new Map<PreparedRow, number>();
  for (const r of sorted) {
    const k = areaStackKey(r);
    const y = r._y as number;
    const yn = neg.get(k) ?? 0;
    const yp = pos.get(k) ?? 0;
    if (y < 0) {
      y1.set(r, yn);
      y2.set(r, yn + y);
      neg.set(k, yn + y);
    } else if (y > 0) {
      y1.set(r, yp);
      y2.set(r, yp + y);
      pos.set(k, yp + y);
    } else {
      y1.set(r, yp);
      y2.set(r, yp);
    }
  }
  const vals: number[] = [];
  for (const g of bySeries(sorted).values()) {
    // Every row has a stack value, a blank one included: Plot's stack gives it y1 = y2 at the
    // positive total, and its area joins through it (the area mark ignores `defined`), so a blank
    // pinches the band rather than breaking it.
    const edge = (m: Map<PreparedRow, number>) => g.map((r) => ({ x: r._xn as number, y: m.get(r) }));
    for (const m of [y1, y2]) {
      const pts = edge(m);
      for (const p of pts) if (finite(p.y) && xInsideBounds(p.x, b)) vals.push(p.y);
      boundaryCrossingYs(pts, b, vals);
    }
  }
  if (!vals.length) return null;
  let min = 0;
  let max = 0;
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}
