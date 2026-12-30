// The bottom→top stack order, shared by the builders that stack (stacked.ts, area.ts) and by what has
// to agree with them: the stacked segment labels, and the series-snapped callout (pane.ts), which
// once ranked by `series_order` while the builder stacked by `barStack.stackOrder` / the live area
// restack, and named one segment while pointing at another.
//
// This is the DRAWN order only where an order override applies, or on an area (area.ts sorts its rows
// into it). A stacked bar without `barStack.stackOrder` is stacked by Plot in DATA order, and this
// assumes its rows arrive in `series_order`; a category whose rows do not is still mislabelled
// (deferred: fixing it moves output for specs the phase-5 archive scan did not cover).
import type { ChartSpec } from "../../spec/types";
import type { PreparedRow } from "./index";
import { areaStackKey } from "../scales";

/** Bottom→top stack sequence: `order`'s series first, then the rest of `seriesNames` in their own
 *  order. No `order` (or an empty one) is `seriesNames` itself. */
export function stackSequence(seriesNames: readonly string[], order: readonly string[] | undefined): string[] {
  if (!order || !order.length) return [...seriesNames];
  return [...order, ...seriesNames.filter((s) => !order.includes(s))];
}

/** Series → its rank in `stackSequence` (lower = nearer zero). A series listed twice takes its last
 *  position, as a Map built in sequence order does. */
export function stackRank(seriesNames: readonly string[], order: readonly string[] | undefined): Map<string, number> {
  return new Map(stackSequence(seriesNames, order).map((s, i) => [s, i]));
}

/** The order override a chart's stack is drawn in, beyond `series_order`: `barStack.stackOrder` on a
 *  stacked bar, the live restack order (`RenderOptions.stackOrder`) on an area. Each builder reads
 *  only its own, so the other is ignored here too. */
export function drawnStackOrder(spec: ChartSpec, liveStackOrder: readonly string[] | undefined): readonly string[] | undefined {
  if (spec.chartType === "stacked") return spec.barStack?.stackOrder;
  if (spec.chartType === "area") return liveStackOrder;
  return undefined;
}

/** An area's rows in the order its bands are drawn: by stack rank, then along x within a series, so a
 *  band never folds over itself. Numbers and dates run ascending, categories in the order they first
 *  appear in `rows` (the axis' own order). Rows already in x order keep their order exactly, and a row
 *  whose x has no position goes last once anything is sorted. Returns a new array. */
export function areaDrawRows(rows: readonly PreparedRow[], sequence: readonly string[], xField: string): PreparedRow[] {
  const rank = new Map(sequence.map((s, i) => [s, i] as const));
  const seen = new Map<string, number>();
  const xOf = (r: PreparedRow): number => {
    const v = (r as unknown as Record<string, unknown>)[xField];
    if (typeof v === "string") {
      if (!seen.has(v)) seen.set(v, seen.size);
      return seen.get(v)!;
    }
    const n = v == null ? NaN : Number(v);
    return Number.isFinite(n) ? n : Infinity;
  };
  const keyed = rows.map((r, i) => ({ r, i, x: xOf(r), rank: rank.get(r.series) ?? 0 }));
  const last = new Map<string, number>();
  const ordered = keyed.every(({ r, x }) => {
    if (x === Infinity) return true;
    const before = last.get(r.series) ?? -Infinity;
    last.set(r.series, x);
    return x >= before;
  });
  const byX = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);
  return keyed.sort((a, b) => a.rank - b.rank || (ordered ? 0 : byX(a.x, b.x)) || a.i - b.i).map((k) => k.r);
}

/** What an area draws: its rows in drawing order, each with its base (`y1`) and top (`y2`). */
export interface AreaLayout {
  rows: PreparedRow[];
  stack: Map<PreparedRow, { y1: number; y2: number }>;
  /** The rows at which a band starts again on the other side of zero: each is the second of two rows its
   *  series has at that x. The outline breaks before it, or its stroke would run between the two totals
   *  as a line across the other bands. */
  turns: Set<PreparedRow>;
  /** Whether `rows`/`stack` differ from what Plot's own stack makes of the data: some series has no
   *  value at an x of the stack, or a zero belongs on the negative side. */
  tapered: boolean;
}

/** An area's stack. At each x a negative value stacks down from the negative total and a positive one up
 *  from the positive total, as Plot's stackY does over rows in `areaDrawRows` order.
 *
 *  No white space may open inside a stack, in any stack order, so a series with no value at an x where the
 *  stack has one (a blank cell, or no row) counts as nothing there: a zero-height place on top of the
 *  bands under it, to which its band tapers and on which the bands above it rest. A row is added for a
 *  missing one. A series with no value anywhere is left out.
 *
 *  An empty place, or a zero, is on the side (positive or negative) its series was last on, else the side
 *  it goes to next. Plot would put it on the positive total always, which in a stack of negatives is 0,
 *  across the other bands. Where the side changes over a run of empty places, the last of them has two rows,
 *  one a side, so each piece of the band keeps to one stack. The rows a series gets do not depend on
 *  the stack order, so a restack can slide one outline into the other (live/area-restack.ts). */
export function areaLayout(rows: readonly PreparedRow[], sequence: readonly string[], xField: string): AreaLayout {
  const xOf = (r: PreparedRow): unknown => (r as unknown as Record<string, unknown>)[xField];
  const placed = (r: PreparedRow): boolean => {
    const v = xOf(r);
    return v != null && (typeof v === "string" || Number.isFinite(Number(v)));
  };
  const drawn = new Set(rows.filter((r) => Number.isFinite(r._y)).map((r) => r.series));
  const at = new Map<string, PreparedRow>();
  const has = new Map<string, Set<string>>([...drawn].map((s) => [s, new Set<string>()]));
  for (const r of rows) {
    if (!drawn.has(r.series) || !placed(r)) continue;
    const k = areaStackKey(r);
    if (!at.has(k)) at.set(k, r);
    has.get(r.series)!.add(k);
  }
  const missing: PreparedRow[] = [];
  for (const [series, keys] of has) {
    if (keys.size === at.size) continue;
    for (const [k, r] of at) {
      if (!keys.has(k)) missing.push({ series, time: r.time, _y: null, [xField]: xOf(r) } as unknown as PreparedRow);
    }
  }
  const sorted = areaDrawRows(missing.length ? [...rows, ...missing] : rows, sequence, xField).filter((r) => drawn.has(r.series));

  const bySeries = new Map<string, PreparedRow[]>();
  for (const r of sorted) {
    const g = bySeries.get(r.series);
    if (g) g.push(r);
    else bySeries.set(r.series, [r]);
  }
  let tapered = sorted.some((r) => !Number.isFinite(r._y));
  const out: PreparedRow[] = [];
  const stack: AreaLayout["stack"] = new Map();
  const turns: AreaLayout["turns"] = new Set();
  const totals = { [1]: new Map<string, number>(), [-1]: new Map<string, number>() };
  const put = (r: PreparedRow, side: 1 | -1): void => {
    const k = areaStackKey(r);
    const y1 = totals[side].get(k) ?? 0;
    const y2 = Number.isFinite(r._y) ? y1 + (r._y as number) : y1;
    totals[side].set(k, y2);
    out.push(r);
    stack.set(r, { y1, y2 });
  };
  for (const g of bySeries.values()) {
    const sides = g.map((r) => (Number.isFinite(r._y) ? (Math.sign(r._y as number) as 1 | -1 | 0) : 0));
    // The side of the next value from each row on.
    const next: Array<1 | -1 | 0> = [];
    for (let i = g.length - 1; i >= 0; i--) next[i] = sides[i] || (next[i + 1] ?? 0);
    let last: 1 | -1 | 0 = 0;
    g.forEach((r, i) => {
      const own = sides[i]!;
      const side = own || last || next[i] || 1;
      put(r, side);
      if (own) {
        last = own;
        return;
      }
      if (side < 0) tapered = true;
      if (sides[i + 1] && sides[i + 1] !== side) {
        const again = { ...r };
        put(again, sides[i + 1] as 1 | -1);
        turns.add(again);
        tapered = true;
      }
    });
  }
  return { rows: out, stack, turns, tapered };
}

/** One unbroken piece of an area's band: its base and top at each x (epoch ms on a date axis). */
export type BandRun = Array<{ x: number | string; y1: number; y2: number }>;

/** The pieces of band an area draws: each series' rows joined along x, broken at an x with no position and
 *  where the band changes side. A piece at one x has no width and is left out. */
export function areaBandRuns(layout: AreaLayout, xField: string): BandRun[] {
  return seriesBandRuns(layout, xField).map((b) => b.run);
}

/** The same with each piece's series, in the order they are painted. */
export function seriesBandRuns({ rows, stack, turns }: AreaLayout, xField: string): Array<{ series: string; run: BandRun }> {
  const bySeries = new Map<string, BandRun[]>();
  for (const r of rows) {
    let runs = bySeries.get(r.series);
    if (!runs) bySeries.set(r.series, (runs = [[]]));
    if (turns.has(r)) runs.push([]);
    const v = (r as unknown as Record<string, unknown>)[xField];
    const x = v instanceof Date ? v.getTime() : (v as number | string | null | undefined);
    if (x == null || (typeof x === "number" && !Number.isFinite(x))) runs.push([]);
    else runs.at(-1)!.push({ x, ...stack.get(r)! });
  }
  return [...bySeries].flatMap(([series, runs]) => runs.filter((run) => run.some((q) => q.x !== run[0]!.x)).map((run) => ({ series, run })));
}

/** Whether the value `v` at `x` lies on one of the bands `runs`, or within `tol` of its edge. */
export function onBandRun(runs: readonly BandRun[], x: number | string, v: number, tol: number): boolean {
  const within = (a: number, b: number): boolean => v >= Math.min(a, b) - tol && v <= Math.max(a, b) + tol;
  return runs.some((run) =>
    run.some((p, i) => {
      if (p.x === x && within(p.y1, p.y2)) return true;
      const q = run[i + 1];
      if (!q || typeof x !== "number" || typeof p.x !== "number" || typeof q.x !== "number" || !(p.x < x && x < q.x)) return false;
      const t = (x - p.x) / (q.x - p.x);
      return within(p.y1 + (q.y1 - p.y1) * t, p.y2 + (q.y2 - p.y2) * t);
    }),
  );
}
