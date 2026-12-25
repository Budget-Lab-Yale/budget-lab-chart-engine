// Two callout layouts that are not a search over spots (callout-placement.ts): the columns a crowd of
// callouts is set in, and the few places a dumbbell's callout may take. Plain px arithmetic, like the
// rest of placement, so another renderer can repeat it.
import type { PxBox } from "./axes";
import {
  CALLOUT_HALO_RIM,
  LineIndex,
  boxAt,
  boxesMeet,
  inflate,
  segMeetsBox,
  segsMeet,
  shaftAt,
  type CalloutItem,
  type CalloutSpot,
  type Seg,
} from "./callout-placement";

/** This many callouts near one another are a crowd. */
export const CROWD_MIN = 5;
/** Two callouts are near when their labels, centred on their points, would come this close (px). */
const CROWD_NEAR = 8;
/** Px between a column's labels (halo to halo), the widest that fits first. */
const CROWD_GAPS = [14, 10, 6, 3];
/** A column stands off the crowd's outermost point by this share of the column's height, between these
 *  limits (px), so a tall column's leaders are not steep; nearer where the frame has less room. */
const COLUMN_OFF_SHARE = 0.35;
const COLUMN_OFF_MIN = 40;
const COLUMN_OFF_MAX = 110;
const COLUMN_OFF_LEAST = 20;
/** Label rows are tried this far apart (px). */
const ROW_STEP = 2;

// What a label's place in a column costs, in px of distance from level with its point.
const COST_COVERS_TEXT = 4000;
const COST_COVERS_MARK = 2000;
const COST_LEADER_CROSSES = 500;
/** Per callout by which one column is longer than the other. */
const COST_UNEVEN = 10;

/** The crowds among `items`: groups of at least CROWD_MIN joined through near neighbours, each in the
 *  list's order. `joins` says which callouts may be in one. */
export function calloutCrowds(items: CalloutItem[], joins: (i: number) => boolean): number[][] {
  const near = items.map((c) => ({ x0: c.x - c.w / 2, x1: c.x + c.w / 2, y0: c.y - (c.up + c.down) / 2, y1: c.y + (c.up + c.down) / 2 }));
  const group = items.map((_, i) => (joins(i) ? i : -1));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (group[i]! < 0 || group[j]! < 0 || group[i] === group[j] || !boxesMeet(inflate(near[i]!, CROWD_NEAR, CROWD_NEAR), near[j]!)) continue;
      const [to, from] = [Math.min(group[i]!, group[j]!), Math.max(group[i]!, group[j]!)];
      group.forEach((g, k) => { if (g === from) group[k] = to; });
    }
  }
  return [...new Set(group)].filter((g) => g >= 0).map((g) => group.flatMap((h, k) => (h === g ? [k] : []))).filter((g) => g.length >= CROWD_MIN);
}

export interface CrowdAround {
  frame: PxBox;
  lines: LineIndex[];
  /** Text already placed, halo included. */
  texts: PxBox[];
  /** Markers a label may not cover. */
  dots: Array<{ x: number; y: number; r: number }>;
}

type Column = { cost: number; dy: number[]; order: number[]; dx: number };

/** One column of labels, `order` from the top, all with the edge facing the crowd at `edge`. */
function layColumn(crowd: CalloutItem[], members: number[], side: -1 | 1, edge: number, gap: number, a: CrowdAround): Column | null {
  const rows = Math.floor((a.frame.y1 - a.frame.y0) / ROW_STEP) + 1;
  const yAt = (r: number): number => a.frame.y0 + r * ROW_STEP;
  const spotOf = (m: number, y: number): CalloutSpot => ({ dx: edge - crowd[m]!.x, dy: y - crowd[m]!.y, anchor: side < 0 ? "end" : "start", leader: true, soft: 0 });
  const costs = new Map<number, Float64Array>();
  const costOf = (m: number): Float64Array => {
    let c = costs.get(m);
    if (c) return c;
    c = new Float64Array(rows).fill(Infinity);
    const item = crowd[m]!;
    for (let r = 0; r < rows; r++) {
      const spot = spotOf(m, yAt(r));
      const box = boxAt(item, spot);
      if (box.y0 < a.frame.y0 || box.y1 > a.frame.y1) continue;
      let cost = Math.abs(yAt(r) - item.y);
      const wide = inflate(box, 3, 3);
      const shaft = shaftAt(item, spot);
      const along = shaft && spanOf(shaft);
      for (const t of a.texts) {
        if (boxesMeet(wide, t)) cost += COST_COVERS_TEXT;
        if (shaft && segMeetsBox(shaft, t)) cost += COST_LEADER_CROSSES;
      }
      for (const l of a.lines) {
        if (l.some(wide, (g) => segMeetsBox(g, wide))) cost += COST_COVERS_MARK;
        if (shaft && along && l.some(along, (g) => segsMeet(shaft, g))) cost += COST_LEADER_CROSSES;
      }
      for (const d of a.dots) if (Math.hypot(d.x - clamp(d.x, box.x0, box.x1), d.y - clamp(d.y, box.y0, box.y1)) < d.r) cost += COST_COVERS_MARK;
      c[r] = cost;
    }
    costs.set(m, c);
    return c;
  };
  // The rows that cost least with `order` kept and `gap` between neighbours.
  const lay = (order: number[]): Column | null => {
    let best = new Float64Array(rows).fill(0);
    const from: Int32Array[] = [];
    order.forEach((m, i) => {
      const own = costOf(m);
      const next = new Float64Array(rows).fill(Infinity);
      const back = new Int32Array(rows).fill(-1);
      const apart = i === 0 ? 0 : Math.ceil((crowd[order[i - 1]!]!.down + crowd[m]!.up + 2 * CALLOUT_HALO_RIM + gap) / ROW_STEP);
      let least = Infinity;
      let at = -1;
      for (let r = 0; r < rows; r++) {
        if (i === 0) [least, at] = [0, -1];
        else if (r - apart >= 0 && best[r - apart]! < least) [least, at] = [best[r - apart]!, r - apart];
        next[r] = own[r]! + least;
        back[r] = at;
      }
      best = next;
      from.push(back);
    });
    let r = 0;
    for (let k = 1; k < rows; k++) if (best[k]! < best[r]!) r = k;
    if (!Number.isFinite(best[r]!)) return null;
    const cost = best[r]!;
    const dy = new Array<number>(order.length);
    for (let i = order.length - 1; i >= 0; i--) {
      dy[i] = yAt(r) - crowd[order[i]!]!.y;
      r = from[i]![r]!;
    }
    return { cost, dy, order, dx: edge };
  };
  let col = lay(members);
  // Two leaders that cross change places: each swap shortens the pair, so this ends.
  for (let guard = 0; col && guard < members.length * members.length; guard++) {
    const at = (i: number): Seg => [edge, crowd[col!.order[i]!]!.y + col!.dy[i]!, crowd[col!.order[i]!]!.x, crowd[col!.order[i]!]!.y];
    let swap: [number, number] | null = null;
    for (let i = 0; i < col.order.length && !swap; i++) {
      for (let j = i + 1; j < col.order.length && !swap; j++) if (crosses(at(i), at(j))) swap = [i, j];
    }
    if (!swap) break;
    const order = [...col.order];
    [order[swap[0]], order[swap[1]]] = [order[swap[1]]!, order[swap[0]]!];
    col = lay(order);
  }
  return col;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
const spanOf = (s: Seg): PxBox => ({ x0: Math.min(s[0], s[2]), x1: Math.max(s[0], s[2]), y0: Math.min(s[1], s[3]), y1: Math.max(s[1], s[3]) });
/** Whether two segments cross at a point inside both (leaders that share an end do not). */
const crosses = (a: Seg, b: Seg): boolean => {
  const turn = (px: number, py: number, qx: number, qy: number, x: number, y: number): number => {
    const t = (qx - px) * (y - py) - (qy - py) * (x - px);
    return Math.abs(t) < 1e-6 ? 0 : Math.sign(t);
  };
  return (
    turn(a[0], a[1], a[2], a[3], b[0], b[1]) * turn(a[0], a[1], a[2], a[3], b[2], b[3]) < 0 &&
    turn(b[0], b[1], b[2], b[3], a[0], a[1]) * turn(b[0], b[1], b[2], b[3], a[2], a[3]) < 0
  );
};

/**
 * A crowd's labels in two columns, one each side of the crowd, every label joined to its point by a
 * leader. Null when neither side has room (placeCallouts then takes the callouts as it takes any).
 *
 * The points are split left and right by x (ties by y, both ways tried, then list order), the leftmost
 * to the left column. Each column's labels run down in the order of their points, flush on the edge
 * facing the crowd, at least a gap apart, and as near level with their points as that, the lines and
 * the text already placed allow; two leaders that would cross swap rows. Of every split, the one with
 * the least total cost is drawn, ties to the more even one tried first. The widest gap that covers
 * nothing is used, or, when every gap covers something, the cheapest.
 */
export function crowdColumns(crowd: CalloutItem[], a: CrowdAround): CalloutSpot[] | null {
  const x0 = Math.min(...crowd.map((c) => c.x));
  const x1 = Math.max(...crowd.map((c) => c.x));
  const n = crowd.length;
  const ways = [1, -1].map((up) => crowd.map((_, i) => i).sort((i, j) => (Math.abs(crowd[i]!.x - crowd[j]!.x) > 1 ? crowd[i]!.x - crowd[j]!.x : up * (crowd[i]!.y - crowd[j]!.y) || i - j)));
  const splits = Array.from({ length: n + 1 }, (_, k) => k).sort((p, q) => Math.abs(2 * p - n) - Math.abs(2 * q - n) || q - p);
  type Laid = { cost: number; cols: Array<[-1 | 1, Column]> };
  let best = null as Laid | null;
  for (const gap of CROWD_GAPS) {
    const column = (members: number[], side: -1 | 1): Column | null => {
      const tall = members.reduce((h, m) => h + crowd[m]!.up + crowd[m]!.down + 2 * CALLOUT_HALO_RIM + gap, -gap);
      const w = Math.max(...members.map((m) => crowd[m]!.w)) + CALLOUT_HALO_RIM;
      const room = side < 0 ? x0 - w - a.frame.x0 : a.frame.x1 - w - x1;
      if (room < COLUMN_OFF_LEAST) return null;
      const off = Math.min(room, clamp(tall * COLUMN_OFF_SHARE, COLUMN_OFF_MIN, COLUMN_OFF_MAX));
      const down = [...members].sort((i, j) => crowd[i]!.y - crowd[j]!.y || i - j);
      return layColumn(crowd, down, side, side < 0 ? x0 - off : x1 + off, gap, a);
    };
    for (const way of ways) {
      for (const k of splits) {
        const left = way.slice(0, k);
        const right = way.slice(k);
        const uneven = COST_UNEVEN * Math.abs(n - 2 * k);
        if (best && uneven >= best.cost) continue;
        const l = left.length ? column(left, -1) : null;
        if (left.length && !l) continue;
        const r = right.length ? column(right, 1) : null;
        if (right.length && !r) continue;
        const cost = uneven + (l?.cost ?? 0) + (r?.cost ?? 0);
        if (!best || cost < best.cost - 1e-6) best = { cost, cols: [...(l ? [[-1, l] as [-1, Column]] : []), ...(r ? [[1, r] as [1, Column]] : [])] };
      }
    }
    if (best && best.cost < COST_LEADER_CROSSES) break;
  }
  if (!best) return null;
  const out = new Array<CalloutSpot>(n);
  for (const [side, col] of best.cols) {
    col.order.forEach((m, i) => { out[m] = { dx: col.dx - crowd[m]!.x, dy: col.dy[i]!, anchor: side < 0 ? "end" : "start", leader: true, soft: 0 }; });
  }
  return out;
}

/**
 * The places a dumbbell's callout may take, in order, none with a leader: past its dot on the side with
 * no other dot in the row (or column), then, on a horizontal chart, over it and under it, and on a
 * vertical one, to its right and left. `outer` lists the sides with no dot further out. A place whose
 * text would leave the frame is dropped; with none left, over the dot, held inside the frame.
 */
export function dumbbellSpots(c: Omit<CalloutItem, "spots">, o: { horizontal: boolean; outer: Array<"up" | "down" | "left" | "right">; frame: PxBox }): CalloutSpot[] {
  const at = {
    up: { dx: 0, dy: -c.clear - c.down, anchor: "middle" },
    down: { dx: 0, dy: c.clear + c.up, anchor: "middle" },
    left: { dx: -c.clear, dy: 0, anchor: "end" },
    right: { dx: c.clear, dy: 0, anchor: "start" },
  } as const;
  const sides = [...new Set([...o.outer, ...(o.horizontal ? (["up", "down"] as const) : (["right", "left"] as const))])];
  const spots = sides.map((s, i): CalloutSpot => ({ ...at[s], leader: false, soft: i }));
  // Held inside the frame along the axis the label may slide on without covering its dot.
  const held = spots.map((s): CalloutSpot => {
    const b = boxAt(c as CalloutItem, s);
    return s.dy !== 0
      ? { ...s, dx: s.dx + (b.x0 < o.frame.x0 ? o.frame.x0 - b.x0 : b.x1 > o.frame.x1 ? o.frame.x1 - b.x1 : 0) }
      : { ...s, dy: b.y0 < o.frame.y0 ? o.frame.y0 - b.y0 : b.y1 > o.frame.y1 ? o.frame.y1 - b.y1 : 0 };
  });
  const inside = (s: CalloutSpot): boolean => {
    const b = boxAt(c as CalloutItem, s);
    return b.x0 >= o.frame.x0 - 1e-6 && b.x1 <= o.frame.x1 + 1e-6 && b.y0 >= o.frame.y0 - 1e-6 && b.y1 <= o.frame.y1 + 1e-6;
  };
  const fits = held.filter(inside);
  if (fits.length) return fits;
  const over = held[sides.indexOf("up")] ?? held[0]!;
  const b = boxAt(c as CalloutItem, over);
  return [{ ...over, dy: over.dy + Math.max(0, o.frame.y0 - b.y0) }];
}

/** The rows a horizontal dumbbell's callout needs (px a row): room over or under a dot for a label `lines`
 *  tall whose marker reaches `reach`, clear of the next row's dots by `clear`. One row alone has only its
 *  own height to give, so it takes the label's room on both sides. */
export function dumbbellCalloutRowPx(lines: number, em: number, capDescender: number, reach: number, nRows: number, clear: number): number {
  const label = reach + 2 + (lines - 1 + capDescender) * em + CALLOUT_HALO_RIM;
  return Math.ceil(nRows === 1 ? 2 * label : label + reach + clear);
}
