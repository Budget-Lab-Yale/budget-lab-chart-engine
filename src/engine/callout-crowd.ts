// Two callout layouts that are not a search over spots (callout-placement.ts): the columns a crowd of
// callouts is set in, and the few places a dumbbell's callout may take. Plain px arithmetic, like the
// rest of placement, so another renderer can repeat it.
import type { PxBox } from "./axes";
import {
  LineIndex,
  boxAt,
  boxesMeet,
  distToSeg,
  inflate,
  rimOf,
  segMeetsBox,
  shaftAt,
  type CalloutItem,
  type CalloutSpot,
  type Seg,
} from "./callout-placement";

/** This many callouts near one another are a crowd. */
export const CROWD_MIN = 5;
/** Every split of a crowd is tried up to this many callouts; past it only the even one. */
export const CROWD_SPLITS_MAX = 12;
/** Two callouts are near when their labels, centred on their points, would come this close (px). */
const CROWD_NEAR = 8;
/** A crowd's points span at most this far each way (px): many labels on a few close points, not labels
 *  spread along a series. */
const CROWD_SPAN = 100;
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
/** A leader keeps this far (px) from another callout's point: the small dot's radius and half its own
 *  width, so the two do not touch. A marker drawn there counts by its own reach (`dots`). */
const LEADER_POINT_AIR = 2.5;
/** Per callout by which one column is longer than the other. */
const COST_UNEVEN = 10;

/** The crowds among `items`: groups of at least CROWD_MIN joined through near neighbours, their points
 *  within CROWD_SPAN of one another across and down, each in the list's order. Two groups that would span more
 *  stay apart. `joins` says which callouts may be in one. */
export function calloutCrowds(items: CalloutItem[], joins: (i: number) => boolean): number[][] {
  const near = items.map((c) => ({ x0: c.x - c.w / 2, x1: c.x + c.w / 2, y0: c.y - (c.up + c.down) / 2, y1: c.y + (c.up + c.down) / 2 }));
  const group = items.map((_, i) => (joins(i) ? i : -1));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (group[i]! < 0 || group[j]! < 0 || group[i] === group[j] || !boxesMeet(inflate(near[i]!, CROWD_NEAR, CROWD_NEAR), near[j]!)) continue;
      const both = items.filter((_, k) => group[k] === group[i] || group[k] === group[j]);
      const span = (of: (c: CalloutItem) => number): number => Math.max(...both.map(of)) - Math.min(...both.map(of));
      if (span((c) => c.x) > CROWD_SPAN || span((c) => c.y) > CROWD_SPAN) continue;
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
  /** Every marker drawn, the crowd's own included: labels and leaders keep off them. */
  dots: Array<{ x: number; y: number; r: number }>;
}

type Column = { cost: number; dy: number[]; order: number[]; dx: number };

/** One column of labels, `order` from the top, all with the edge facing the crowd at `edge`. `known` keeps
 *  what each label costs at each row, which depends only on the side and the edge, between columns. */
function layColumn(crowd: CalloutItem[], members: number[], side: -1 | 1, edge: number, gap: number, a: CrowdAround, known: Map<string, Float64Array>): Column | null {
  const rows = Math.floor((a.frame.y1 - a.frame.y0) / ROW_STEP) + 1;
  const points = [...a.dots, ...crowd.filter((c) => !c.marked).map((c) => ({ ...endOf(c), r: LEADER_POINT_AIR }))];
  const yAt = (r: number): number => a.frame.y0 + r * ROW_STEP;
  const spotOf = (m: number, y: number): CalloutSpot => ({ dx: edge - crowd[m]!.x, dy: y - crowd[m]!.y, anchor: side < 0 ? "end" : "start", leader: true, soft: 0 });
  const costOf = (m: number): Float64Array => {
    const key = `${m} ${side} ${edge}`;
    let c = known.get(key);
    if (c) return c;
    c = new Float64Array(rows).fill(Infinity);
    const item = crowd[m]!;
    const end = endOf(item);
    // Only what the column or a leader to it can reach.
    const [from, to] = side < 0 ? [edge - item.w - 9, item.x + 9] : [item.x - 9, edge + item.w + 9];
    const inReach = (o: { x: number }): boolean => o.x > from && o.x < to;
    // Another callout's point is in a leader's way; one its own leader ends at is not.
    const others = points.filter((o) => inReach(o) && Math.hypot(o.x - end.x, o.y - end.y) > 1);
    const dots = a.dots.filter(inReach);
    for (let r = 0; r < rows; r++) {
      const spot = spotOf(m, yAt(r));
      const box = boxAt(item, spot);
      if (box.y0 < a.frame.y0 || box.y1 > a.frame.y1) continue;
      let cost = Math.abs(yAt(r) - item.y);
      const wide = inflate(box, 3, 3);
      const shaft = shaftAt(item, spot);
      for (const t of a.texts) {
        if (boxesMeet(wide, t)) cost += COST_COVERS_TEXT;
        if (shaft && segMeetsBox(shaft, t)) cost += COST_LEADER_CROSSES;
      }
      for (const l of a.lines) {
        if (l.some(wide, (g) => segMeetsBox(g, wide))) cost += COST_COVERS_MARK;
        if (shaft && l.meets(shaft)) cost += COST_LEADER_CROSSES;
      }
      if (shaft) {
        const [top, bottom] = [Math.min(shaft[1], end.y), Math.max(shaft[1], end.y)];
        const drawn: Seg = [shaft[0], shaft[1], end.x, end.y];
        for (const o of others) if (o.y + o.r > top && o.y - o.r < bottom && distToSeg(o.x, o.y, drawn) < o.r) cost += COST_LEADER_CROSSES;
      }
      for (const d of dots) if (d.y + d.r > box.y0 && d.y - d.r < box.y1 && Math.hypot(d.x - clamp(d.x, box.x0, box.x1), d.y - clamp(d.y, box.y0, box.y1)) < d.r) cost += COST_COVERS_MARK;
      c[r] = cost;
    }
    known.set(key, c);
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
      const apart = i === 0 ? 0 : Math.ceil((crowd[order[i - 1]!]!.down + crowd[m]!.up + (rimOf(crowd[order[i - 1]!]!) + rimOf(crowd[m]!)) + gap) / ROW_STEP);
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

/** Where a callout's leader ends: its marker's centre, where it has one. */
export const endOf = (c: CalloutItem): { x: number; y: number } => ({ x: c.end?.x ?? c.x, y: c.end?.y ?? c.y });
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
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

/** Points no more than this far across (px) from the one before them count as sharing its x. */
const SAME_X = 1;

/**
 * A crowd from left to right, as indices into it. The points sorted by x fall into groups: a new one
 * starts where a point is more than SAME_X from the point before it, so a group can be wider than
 * SAME_X in all. The groups run left to right, and within one the points run by y, down the page for
 * `up` 1 and up it for -1, equal ones in list order. A strict total order, so no sort algorithm shows.
 */
export function crowdOrder(crowd: Array<{ x: number; y: number }>, up: 1 | -1): number[] {
  const byX = crowd.map((_, i) => i).sort((i, j) => crowd[i]!.x - crowd[j]!.x || i - j);
  const group = new Array<number>(crowd.length).fill(0);
  byX.forEach((i, k) => {
    const before = byX[k - 1];
    group[i] = before == null ? 0 : group[before]! + (crowd[i]!.x - crowd[before]!.x > SAME_X ? 1 : 0);
  });
  return byX.sort((i, j) => group[i]! - group[j]! || up * (crowd[i]!.y - crowd[j]!.y) || i - j);
}

/**
 * A crowd's labels in two columns, one each side of the crowd, every label joined to its point by a
 * leader. Null when neither side has room (placeCallouts then takes the callouts as it takes any).
 *
 * The points are split left and right in `crowdOrder`, both ways tried, the leftmost
 * to the left column. Each column's labels run down in the order of their points, flush on the edge
 * facing the crowd, at least a gap apart, and as near level with their points as that, the lines and
 * the text already placed allow; two leaders that would cross swap rows. Of every split, the one with
 * the least total cost is drawn, ties to the more even one tried first. The widest gap that covers
 * nothing is used, or, when every gap covers something, the cheapest.
 *
 * Past CROWD_SPLITS_MAX callouts the work is bounded: the points go down the page (`up` 1) only, and only
 * the even split is tried, the odd one to the left, or, where one side has too little room, the whole
 * crowd on the other.
 */
export function crowdColumns(crowd: CalloutItem[], a: CrowdAround): CalloutSpot[] | null {
  const x0 = Math.min(...crowd.map((c) => c.x));
  const x1 = Math.max(...crowd.map((c) => c.x));
  const n = crowd.length;
  const large = n > CROWD_SPLITS_MAX;
  const ways = (large ? ([1] as const) : ([1, -1] as const)).map((up) => crowdOrder(crowd, up));
  // Whether a side has room for a column of the widest label.
  const widest = Math.max(...crowd.map((c) => c.w + rimOf(c)));
  const hasLeft = x0 - widest - a.frame.x0 >= COLUMN_OFF_LEAST;
  const hasRight = a.frame.x1 - widest - x1 >= COLUMN_OFF_LEAST;
  const splits = large
    ? [hasLeft && hasRight ? Math.ceil(n / 2) : hasLeft ? n : 0]
    : Array.from({ length: n + 1 }, (_, k) => k).sort((p, q) => Math.abs(2 * p - n) - Math.abs(2 * q - n) || q - p);
  type Laid = { cost: number; cols: Array<[-1 | 1, Column]> };
  let best = null as Laid | null;
  const known = new Map<string, Float64Array>();
  for (const gap of CROWD_GAPS) {
    // The two orders split points that share no x the same way, so most columns come up twice.
    const laid = new Map<string, Column | null>();
    const column = (members: number[], side: -1 | 1): Column | null => {
      const key = `${side} ${[...members].sort((i, j) => i - j).join()}`;
      if (!laid.has(key)) laid.set(key, layOut(members, side));
      return laid.get(key)!;
    };
    const layOut = (members: number[], side: -1 | 1): Column | null => {
      const tall = members.reduce((h, m) => h + crowd[m]!.up + crowd[m]!.down + 2 * rimOf(crowd[m]!) + gap, -gap);
      const w = Math.max(...members.map((m) => crowd[m]!.w + rimOf(crowd[m]!)));
      const room = side < 0 ? x0 - w - a.frame.x0 : a.frame.x1 - w - x1;
      // No room across, or labels taller together than the frame.
      if (room < COLUMN_OFF_LEAST || tall > a.frame.y1 - a.frame.y0 + 1e-6) return null;
      const off = Math.min(room, clamp(tall * COLUMN_OFF_SHARE, COLUMN_OFF_MIN, COLUMN_OFF_MAX));
      const down = [...members].sort((i, j) => crowd[i]!.y - crowd[j]!.y || i - j);
      return layColumn(crowd, down, side, side < 0 ? x0 - off : x1 + off, gap, a, known);
    };
    for (const way of ways) {
      for (const k of splits) {
        const left = way.slice(0, k);
        const right = way.slice(k);
        const uneven = COST_UNEVEN * Math.abs(n - 2 * k);
        if (best && uneven >= best.cost) continue;
        const l = left.length ? column(left, -1) : null;
        if ((left.length && !l) || (best && uneven + (l?.cost ?? 0) >= best.cost)) continue;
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
 *  own height to give, so it takes the label's room on both sides. `rim`: its halo's. */
export function dumbbellCalloutRowPx(lines: number, em: number, capDescender: number, reach: number, nRows: number, clear: number, rim: number): number {
  const label = reach + 2 + (lines - 1 + capDescender) * em + rim;
  return Math.ceil(nRows === 1 ? 2 * label : label + reach + clear);
}
