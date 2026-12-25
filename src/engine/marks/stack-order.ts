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

/** Each row's base (`y1`) and top (`y2`) in an area's stack, as Plot's stackY computes them over rows in
 *  `areaDrawRows` order: at each x a negative value stacks down from the negative total, a positive one
 *  up from the positive total, and a zero sits at the positive total. A blank has no entry: it adds
 *  nothing to the stack and its band has a gap there. */
export function areaStack(drawRows: readonly PreparedRow[]): Map<PreparedRow, { y1: number; y2: number }> {
  const pos = new Map<string, number>();
  const neg = new Map<string, number>();
  const out = new Map<PreparedRow, { y1: number; y2: number }>();
  for (const r of drawRows) {
    const y = r._y;
    if (!Number.isFinite(y)) continue;
    const total = (y as number) < 0 ? neg : pos;
    const k = areaStackKey(r);
    const y1 = total.get(k) ?? 0;
    const y2 = y1 + (y as number);
    total.set(k, y2);
    out.set(r, { y1, y2 });
  }
  return out;
}
