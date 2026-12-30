// Placement of callout labels (annotations.points). Deterministic on purpose: the live HTML, the PNG
// export (which re-renders from the spec) and SSR must put every label in the same place, so boxes are
// ESTIMATED from the font's advances, never measured with getBBox. Everything here is plain px
// arithmetic over a finite, ordered list of candidate spots, so the rule can be re-implemented in
// another language (the print port does).
import type { PxBox } from "./axes";

export type CalloutAnchor = "start" | "middle" | "end";

/** Where a label is drawn: Plot's text offset from its point (svg px, + = right / down) and anchor.
 *  `leader`: a leader joins it to its point. `soft`: this spot's fixed share of the soft cost. */
export interface CalloutSpot {
  dx: number;
  dy: number;
  anchor: CalloutAnchor;
  leader: boolean;
  soft: number;
  /** The text as wrapped for this spot, where that is not the callout's own. */
  form?: CalloutForm;
  /** Where its leader ends (px from the point), right on it: a bar's edge. Absent: short of the point. */
  to?: { x: number; y: number };
}

/** A callout's text wrapped one way: its lines, and its sizes as in CalloutItem. */
export interface CalloutForm {
  lines: string[];
  w: number;
  up: number;
  down: number;
  rows: number;
}

/** One callout. Sizes are its text's: `w` the widest line, `up`/`down` how far the glyphs reach above
 *  and below the text's `dy`, `rows` its lines. */
export interface CalloutItem {
  x: number;
  y: number;
  /** Where its leader ends, when that is not (`x`, `y`): a line's data point close by. */
  end?: { x: number; y: number };
  w: number;
  up: number;
  down: number;
  rows: number;
  /** The spots it may take, in order of preference on a tie. One spot: the label is fixed. */
  spots: CalloutSpot[];
  /** Px from the point's centre to what its label and leader keep clear of: its marker's reach (or
   *  the scatter radius) plus 2. */
  clear: number;
  /** A marker is drawn at the point. Its own label may then not cover it at any spot, the first
   *  included. */
  marked: boolean;
  /** The label was placed by its author (`dx`, `dy`, or a `position` that is not moved): it may cover
   *  what it covers, and only what it does to other callouts counts. */
  pinned: boolean;
  /** Px its halo paints past the glyphs on each side, and the height of one of its lines as its leader measures them,
   *  where they are not CALLOUT_HALO_RIM and CALLOUT_ROW_H (callout-face.ts). */
  rim?: number;
  row?: number;
  /** Bars its label keeps BAR_CLEAR px off, and its leader does not cross. */
  keepOff?: PxBox[];
  /** Other text this label alone keeps off, as it does CalloutObstacles' `texts`. */
  texts?: PxBox[];
}

/** What the chart draws that a label must not cover. */
export interface CalloutObstacles {
  /** A line per entry (a series, or a dumbbell row's stem), as unbroken runs of vertices. */
  lines: Array<Array<Array<[number, number]>>>;
  /** Bars and stacks. */
  bars: PxBox[];
  /** Other text the chart prints (a dumbbell's gap labels, a bar chart's laid-out callouts), its halo included across but not up and down.
   *  Counts as a label. */
  texts: PxBox[];
  /** Markers other than the callouts' own points, `r` the px to keep clear of them. */
  dots: Array<{ x: number; y: number; r: number }>;
}

/** The white halo (LABEL_HALO's 3px stroke) paints this far past the glyphs on each side. */
export const CALLOUT_HALO_RIM = 1.5;
/** What one callout's halo paints past its glyphs. */
export const rimOf = (c: { rim?: number }): number => c.rim ?? CALLOUT_HALO_RIM;
/** Px kept between a label's halo and a data line's centre. */
const LINE_AIR = 1.5;
/** Px kept across between two labels' halos, so neighbours on one row do not read as one. */
export const LABEL_AIR_X = 3;
/** Px kept between a leader and another label's halo. */
const LEADER_AIR = 1;
/** Px between a label's box and the start of its leader. */
const LEADER_START_AIR = 2;
/** A leader is measured against rows this tall (px), one per line of an 11px label. */
export const CALLOUT_ROW_H = 13;
/** The shortest shaft worth drawing (px). */
export const LEADER_MIN_SHAFT = 4;
/** Px between two successive spots further out on the same side. */
const SPOT_STEP = 4;
/** A label anchored by its edge starts this far to the side of its point. */
const SIDE_DX = 6;

// Soft costs, in px of distance: what a spot must save to be worth it.
const COST_LEADER = 8;
const COST_SIDE_ANCHOR = 4;
const COST_SECOND_SIDE = 2;
const COST_ACROSS = 20;
const COST_LEADER_OVER_LINE = 10;
const COST_LEADER_OVER_DOT = 40;
const COST_LEADERS_CROSS = 40;
/** BAR_CLEAR (bar-clear.ts), less a hair, so a label placed just that far off is clear. */
const KEEP_OFF = 4 - 1e-6;
/** A leader that reaches this far into a bar's edge only touches it. */
const EDGE_TOL = 0.5;

/**
 * How far along its leader a label's line starts from the label's anchor: to where the line toward
 * the point leaves the label's box, plus 2px of air (mirroring the gap left at the marker end). The
 * box is the label's lines (`lineW` px wide, anchored at the anchor by `anchor`) and one `rowH` row
 * per line, centred on the anchor. The label sits at (`dx`, `dy`) px from its point, so the line
 * runs toward (-dx, -dy). A centred label straight above or below its point gives up half its height;
 * one anchored by the edge facing its point gives up only the 2px; a label the frame hold moved
 * sideways off that geometry gives up whatever its box still covers of the line.
 */
export function leaderLabelInset(dx: number, dy: number, anchor: CalloutAnchor, lineW: number, rows: number, rowH: number): number {
  const halfH = (rows * rowH) / 2;
  const len = Math.hypot(dx, dy);
  if (len === 0) return halfH + LEADER_START_AIR;
  const ux = -dx / len;
  const uy = -dy / len;
  const x0 = anchor === "start" ? 0 : anchor === "end" ? -lineW : -lineW / 2;
  const x1 = x0 + lineW;
  const tx = ux > 0 ? x1 / ux : ux < 0 ? x0 / ux : Infinity;
  const ty = uy !== 0 ? halfH / Math.abs(uy) : Infinity;
  return Math.max(0, Math.min(tx, ty)) + LEADER_START_AIR;
}

export type Seg = [number, number, number, number];

/** The box a label's text paints at a spot, halo included. */
export function boxAt(c: CalloutItem, s: CalloutSpot): PxBox {
  const { w, up, down } = s.form ?? c;
  const left = c.x + s.dx - (s.anchor === "start" ? 0 : s.anchor === "end" ? w : w / 2);
  const r = rimOf(c);
  return { x0: left - r, x1: left + w + r, y0: c.y + s.dy - up - r, y1: c.y + s.dy + down + r };
}

/** The leader's shaft at a spot, or null when the spot draws none or it has no room. */
export function shaftAt(c: CalloutItem, s: CalloutSpot): Seg | null {
  if (!s.leader) return null;
  const { w, rows } = s.form ?? c;
  const [tx, ty] = [s.to?.x ?? 0, s.to?.y ?? 0];
  const [dx, dy] = [s.dx - tx, s.dy - ty];
  const len = Math.hypot(dx, dy);
  const start = leaderLabelInset(dx, dy, s.anchor, w + 2 * rimOf(c), rows, c.row ?? CALLOUT_ROW_H);
  const end = s.to ? 0 : c.clear;
  if (len - start - end <= (s.to ? LEADER_MIN_SHAFT - 1e-6 : 0)) return null;
  const at = (d: number): [number, number] => [c.x + tx + (dx * d) / len, c.y + ty + (dy * d) / len];
  return [...at(len - start), ...at(end)];
}

export const inflate = (b: PxBox, dx: number, dy: number): PxBox => ({ x0: b.x0 - dx, x1: b.x1 + dx, y0: b.y0 - dy, y1: b.y1 + dy });
export const boxesMeet = (a: PxBox, b: PxBox): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const boxMeetsDisk = (b: PxBox, x: number, y: number, r: number): boolean =>
  Math.hypot(x - Math.min(Math.max(x, b.x0), b.x1), y - Math.min(Math.max(y, b.y0), b.y1)) < r;

/** Does the segment touch the box? Liang-Barsky clip. */
export function segMeetsBox([ax, ay, bx, by]: Seg, b: PxBox): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, q] of [[-dx, ax - b.x0], [dx, b.x1 - ax], [-dy, ay - b.y0], [dy, b.y1 - ay]] as Array<[number, number]>) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number): number =>
  Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
/** Do two segments cross or touch? */
export function segsMeet(a: Seg, b: Seg): boolean {
  if (Math.max(a[0], a[2]) < Math.min(b[0], b[2]) || Math.max(b[0], b[2]) < Math.min(a[0], a[2])) return false;
  if (Math.max(a[1], a[3]) < Math.min(b[1], b[3]) || Math.max(b[1], b[3]) < Math.min(a[1], a[3])) return false;
  return side(...a, b[0], b[1]) * side(...a, b[2], b[3]) <= 0 && side(...b, a[0], a[1]) * side(...b, a[2], a[3]) <= 0;
}

export const distToSeg = (x: number, y: number, [ax, ay, bx, by]: Seg): number => {
  const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};

/** Each run's segments; a run of one vertex is a segment of no length. */
export const segsOf = (runs: Array<Array<[number, number]>>): Seg[] =>
  runs.flatMap((r) => (r.length === 1 ? [[...r[0]!, ...r[0]!] as Seg] : r.slice(1).map((p, i) => [...r[i]!, ...p] as Seg)));

/** Px of x one bucket of a LineIndex covers. */
const BUCKET_PX = 4;
/** Buckets past these take everything further out, so a vertex far outside the frame costs no more. */
const BUCKET_MIN = -64;
const BUCKET_MAX = 2048;
const bucketOf = (x: number): number => Math.min(BUCKET_MAX, Math.max(BUCKET_MIN, Math.floor(x / BUCKET_PX)));

/**
 * A line's segments by the x they cover, so a test against a label or a leader looks only at the ones
 * near it. Exact: `some` answers what testing every segment would, for any test that needs the
 * segment's bounding box to touch the box it is given.
 */
export class LineIndex {
  private readonly buckets = new Map<number, { y0: number; y1: number; segs: Seg[] }>();
  constructor(segs: Seg[]) {
    for (const s of segs) {
      const y0 = Math.min(s[1], s[3]);
      const y1 = Math.max(s[1], s[3]);
      const last = bucketOf(Math.max(s[0], s[2]));
      for (let k = bucketOf(Math.min(s[0], s[2])); k <= last; k++) {
        const b = this.buckets.get(k);
        if (!b) this.buckets.set(k, { y0, y1, segs: [s] });
        else {
          b.y0 = Math.min(b.y0, y0);
          b.y1 = Math.max(b.y1, y1);
          b.segs.push(s);
        }
      }
    }
  }
  some(box: PxBox, test: (s: Seg) => boolean): boolean {
    // The hair of slack keeps a segment that only a rounding error makes touch.
    const y0 = box.y0 - 1e-6;
    const y1 = box.y1 + 1e-6;
    const last = bucketOf(box.x1 + 1e-6);
    for (let k = bucketOf(box.x0 - 1e-6); k <= last; k++) {
      const b = this.buckets.get(k);
      if (!b || b.y0 > y1 || b.y1 < y0) continue;
      for (const s of b.segs) if ((s[1] <= y1 || s[3] <= y1) && (s[1] >= y0 || s[3] >= y0) && test(s)) return true;
    }
    return false;
  }
  /** Whether the straight line `s` crosses or touches the line (segsMeet, segment by segment). Each bucket
   *  is tested only over the part of `s` inside it: where the two meet, they share that bucket. */
  meets(s: Seg): boolean {
    const [ax, ay, bx, by] = s[0] <= s[2] ? s : [s[2], s[3], s[0], s[1]];
    const slope = bx > ax ? (by - ay) / (bx - ax) : 0;
    const last = bucketOf(bx + 1e-6);
    for (let k = bucketOf(ax - 1e-6); k <= last; k++) {
      const b = this.buckets.get(k);
      if (!b) continue;
      let [from, to] = [ay, by];
      if (bx > ax && k > BUCKET_MIN && k < BUCKET_MAX) {
        from = ay + slope * (Math.max(ax, k * BUCKET_PX - 1e-6) - ax);
        to = ay + slope * (Math.min(bx, (k + 1) * BUCKET_PX + 1e-6) - ax);
      }
      const y0 = Math.min(from, to) - 1e-6;
      const y1 = Math.max(from, to) + 1e-6;
      if (b.y0 > y1 || b.y1 < y0) continue;
      for (const g of b.segs) if ((g[1] <= y1 || g[3] <= y1) && (g[1] >= y0 || g[3] >= y0) && segsMeet(s, g)) return true;
    }
    return false;
  }
}

/** The point of the lines nearest (`x`, `y`) and the line it is on, or null when none is within `tol` px.
 *  `own`, the callout's own line where it names one, is taken over another as near to within half a px. */
export function nearestOnLines(x: number, y: number, lines: CalloutObstacles["lines"], tol: number, own = -1): { x: number; y: number; d: number; line: number } | null {
  if (lines[own]) {
    const [mine, any] = [nearestOnLines(x, y, [lines[own]!], tol), nearestOnLines(x, y, lines, tol)];
    return mine && mine.d <= any!.d + 0.5 ? { ...mine, line: own } : any;
  }
  let best: { x: number; y: number; d: number; line: number } | null = null;
  for (const [line, runs] of lines.entries()) {
    for (const [ax, ay, bx, by] of segsOf(runs)) {
      const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2));
      const [nx, ny] = [ax + t * (bx - ax), ay + t * (by - ay)];
      const d = Math.hypot(x - nx, y - ny);
      if (d <= tol && (!best || d < best.d)) best = { x: nx, y: ny, d, line };
    }
  }
  return best;
}

/** Whether (`x`, `y`) lies on one of the lines, within `tol` px. */
export function onALine(x: number, y: number, lines: CalloutObstacles["lines"], tol: number): boolean {
  return lines.some((runs) => segsOf(runs).some((s) => distToSeg(x, y, s) <= tol));
}

/** What a set of spots costs, compared left to right: labels that overlap, markers covered by a label,
 *  leaders through a label, data lines and bars covered by a label (a waterfall's bars its leader crosses too), then the soft cost in px. */
type Cost = [number, number, number, number, number];
const ZERO: Cost = [0, 0, 0, 0, 0];
const plus = (a: Cost, b: Cost): Cost => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4]];
const minus = (a: Cost, b: Cost): Cost => [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3], a[4] - b[4]];
/** Negative when `a` is cheaper. The soft costs tie within 1e-6. */
function compare(a: Cost, b: Cost): number {
  for (let k = 0; k < 4; k++) if (a[k] !== b[k]) return a[k]! - b[k]!;
  return Math.abs(a[4] - b[4]) <= 1e-6 ? 0 : a[4] - b[4];
}

/** The full search is made for at most this many callouts with more than one spot; past it, one pass (`placeCallouts`). */
export const FULL_SEARCH_MAX = 20;
/** In that pass a callout is offered only this many of its spots, the first ones. */
export const PASS_SPOTS_MAX = 200;
/** Past this many callouts, whatever their spots, none is placed: every label keeps its first spot, and no crowd is laid out. */
export const PLACED_MAX = 100;

/**
 * Picks one spot for every callout; returns each one's index into its `spots`.
 *
 * Every label starts at its first spot. While something is wrong, the one move (one label to one
 * other spot) that lowers the whole chart's cost most is made, ties to the earlier callout and then
 * the earlier spot. Once no such move lowers it, the best move of two labels at once is made instead,
 * over the pairs whose labels or leaders are still in each other's way, and single moves are tried
 * again; when neither lowers the cost it is done. A label whose first spot is clear of everything never has
 * a reason to move, so a chart with no conflict draws every callout at its first spot. When no
 * arrangement is clear of everything the same order decides what is given up: a covered data line
 * first, then a leader through a label, then a covered marker, and overlapping labels last.
 *
 * That search is for up to FULL_SEARCH_MAX callouts that have a choice. With more, the ones with one spot
 * are put down first, then each other in list order takes the cheapest of its first PASS_SPOTS_MAX
 * spots against the obstacles and the labels already down, ties to the earlier spot, and none moves
 * again. The full search takes seconds past that, and minutes at 80.
 */
export function placeCallouts(items: CalloutItem[], obstacles: CalloutObstacles): number[] {
  const at = items.map(() => 0);
  if (items.length > PLACED_MAX) return at;
  const lineSegs = obstacles.lines.map((runs) => new LineIndex(segsOf(runs)));
  type Drawn = { box: PxBox; shaft: Seg | null; own: Cost };
  const cache = items.map((c) => new Array<Drawn | undefined>(c.spots.length));

  // What a label costs at a spot whatever the others do.
  const drawn = (i: number, k: number): Drawn => {
    const hit = cache[i]![k];
    if (hit) return hit;
    const c = items[i]!;
    const s = c.spots[k]!;
    const box = boxAt(c, s);
    const shaft = shaftAt(c, s);
    const own: Cost = [0, 0, 0, 0, s.soft];
    if (!c.pinned) {
      const glyphs = inflate(box, -rimOf(c), -rimOf(c));
      items.forEach((o, j) => {
        // Its own point counts only when a marker is drawn there, and then the marker alone.
        if (j === i ? c.marked && boxMeetsDisk(box, o.x, o.y, o.clear - 2) : boxMeetsDisk(glyphs, o.x, o.y, o.clear - 0.01)) own[1]++;
        if (j !== i && shaft && Math.hypot(o.x - c.x, o.y - c.y) >= 1 && distToSeg(o.x, o.y, shaft) < o.clear) own[4] += COST_LEADER_OVER_DOT;
      });
      const wide = inflate(box, LINE_AIR, LINE_AIR);
      for (const line of lineSegs) {
        if (line.some(wide, (g) => segMeetsBox(g, wide))) own[3]++;
        if (shaft && line.meets(shaft)) own[4] += COST_LEADER_OVER_LINE;
      }
      for (const b of c.texts ? [...obstacles.texts, ...c.texts] : obstacles.texts) {
        if (boxesMeet(inflate(box, LABEL_AIR_X, 0), b)) own[0]++;
        if (shaft && segMeetsBox(shaft, inflate(b, LEADER_AIR, LEADER_AIR))) own[2]++;
      }
      for (const b of c.keepOff ?? []) {
        // Too near a bar counts one, on it two, and a leader across it one; a leader may end on its edge.
        if (boxesMeet(inflate(box, KEEP_OFF, KEEP_OFF), b)) own[3] += boxesMeet(box, b) ? 2 : 1;
        if (shaft && segMeetsBox(shaft, inflate(b, -EDGE_TOL, -EDGE_TOL))) own[3]++;
      }
      for (const b of obstacles.bars) {
        if (boxesMeet(box, b)) own[3]++;
        if (shaft && segMeetsBox(shaft, b)) own[4] += COST_LEADER_OVER_LINE;
      }
      for (const d of obstacles.dots) {
        if (Math.hypot(d.x - c.x, d.y - c.y) < 1) continue; // its own marker, above
        if (boxMeetsDisk(box, d.x, d.y, d.r)) own[1]++;
        if (shaft && distToSeg(d.x, d.y, shaft) < d.r) own[4] += COST_LEADER_OVER_DOT;
      }
    }
    return (cache[i]![k] = { box, shaft, own });
  };

  const between = (a: Drawn, b: Drawn): Cost => {
    const through = (s: Seg | null, o: Drawn): number => (s && segMeetsBox(s, inflate(o.box, LEADER_AIR, LEADER_AIR)) ? 1 : 0);
    return [
      boxesMeet(inflate(a.box, LABEL_AIR_X, 0), b.box) ? 1 : 0,
      0,
      through(a.shaft, b) + through(b.shaft, a),
      0,
      a.shaft && b.shaft && segsMeet(a.shaft, b.shaft) ? COST_LEADERS_CROSS : 0,
    ];
  };
  if (items.filter((c) => c.spots.length > 1).length > FULL_SEARCH_MAX) {
    const down = items.flatMap((c, i) => (c.spots.length < 2 ? [drawn(i, 0)] : []));
    items.forEach((c, i) => {
      if (c.spots.length < 2) return;
      let best: { k: number; cost: Cost } | null = null;
      for (let k = 0; k < Math.min(c.spots.length, PASS_SPOTS_MAX); k++) {
        let cost = drawn(i, k).own;
        // The labels already down only add to it.
        for (let j = 0; j < down.length && !(best && compare(cost, best.cost) >= 0); j++) cost = plus(cost, between(drawn(i, k), down[j]!));
        if (!best || compare(cost, best.cost) < 0) best = { k, cost };
      }
      at[i] = best!.k;
      down.push(drawn(i, at[i]!));
    });
    return at;
  }

  // What each label costs at each spot with the others where they are: worked out when first asked for,
  // then kept up to date move by move.
  const total = items.map((c) => new Array<Cost | undefined>(c.spots.length));
  const costOf = (i: number, k: number): Cost =>
    (total[i]![k] ??= items.reduce<Cost>((sum, _, j) => (j === i ? sum : plus(sum, between(drawn(i, k), drawn(j, at[j]!)))), drawn(i, k).own));
  const move = (j: number, to: number): void => {
    const [was, now] = [drawn(j, at[j]!), drawn(j, to)];
    total.forEach((row, i) => {
      if (i === j) return;
      for (let k = 0; k < row.length; k++) if (row[k]) row[k] = plus(minus(row[k]!, between(drawn(i, k), was)), between(drawn(i, k), now));
    });
    at[j] = to;
  };

  // The best single move, or null when none lowers the cost.
  const singleMove = (): Array<[number, number]> | null => {
    let best: { i: number; k: number; gain: Cost } | null = null;
    for (let i = 0; i < items.length; i++) {
      if (items[i]!.spots.length < 2) continue;
      const now = costOf(i, at[i]!);
      if (at[i] === 0 && compare(now, ZERO) <= 0) continue;
      for (let k = 0; k < items[i]!.spots.length; k++) {
        // Cheap test first: a spot whose own cost alone is no better cannot win.
        if (k === at[i] || compare(drawn(i, k).own, now) >= 0) continue;
        const gain = minus(costOf(i, k), now);
        if (compare(gain, best?.gain ?? ZERO) < 0) best = { i, k, gain };
      }
    }
    return best && [[best.i, best.k]];
  };
  // The best move of two labels at once, over the pairs still in each other's way.
  const pairMove = (): Array<[number, number]> | null => {
    let best: { moves: Array<[number, number]>; gain: Cost } | null = null;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const [di, dj] = [drawn(i, at[i]!), drawn(j, at[j]!)];
        const clash = between(di, dj);
        if (clash[0] + clash[2] === 0) continue;
        // Each one's cost at each spot, the other left out.
        const ci = items[i]!.spots.map((_, k) => minus(costOf(i, k), between(drawn(i, k), dj)));
        const cj = items[j]!.spots.map((_, l) => minus(costOf(j, l), between(drawn(j, l), di)));
        const now = plus(plus(ci[at[i]!]!, cj[at[j]!]!), clash);
        const least = cj.reduce((m, c) => (compare(c, m) < 0 ? c : m));
        for (let k = 0; k < ci.length; k++) {
          if (compare(minus(plus(ci[k]!, least), now), best?.gain ?? ZERO) >= 0) continue;
          for (let l = 0; l < cj.length; l++) {
            const apart = plus(ci[k]!, cj[l]!);
            if (compare(minus(apart, now), best?.gain ?? ZERO) >= 0) continue;
            const gain = minus(plus(apart, between(drawn(i, k), drawn(j, l))), now);
            if (compare(gain, best?.gain ?? ZERO) < 0) best = { moves: [[i, k], [j, l]], gain };
          }
        }
      }
    }
    return best && best.moves;
  };
  // Every move lowers the total, so this ends; the cap bounds the work on a pathological chart.
  for (let guard = 0; guard < 10 * items.length; guard++) {
    const moves = singleMove() ?? pairMove();
    if (!moves) break;
    for (const [i, k] of moves) move(i, k);
  }
  return at;
}

/** How a callout's spots are listed (calloutSpots). */
export interface SpotOpts {
  /** The spot tried first, and kept while nothing is wrong with it. Null: the label starts at the
   *  nearest spot that has a leader (a callout on a line). */
  home: CalloutSpot | null;
  /** Whether a label moved further out is joined to its point by a leader. */
  leader: boolean;
  /** The value axis runs across: labels dodge right and left of the point rather than up and down. */
  sideways: boolean;
  /** Also offer the spots beside the point on a vertical chart, out to the frame's edges (a `position`
   *  callout that has to move). */
  beside?: boolean;
  /** The plot frame. A spot above or below the point whose text would leave the frame is moved inside
   *  across, and dropped where it would leave at the top or bottom; for one beside the point it is the
   *  other way round. */
  frame: PxBox;
}

/**
 * The spots a callout may take, in order. First its home. Then the ones touching its marker's
 * clearance, with no leader (left out where the label must have one). Then, step by step further out,
 * the ones with a leader: from the first distance that leaves a shaft of LEADER_MIN_SHAFT px, every
 * SPOT_STEP px to the frame's edge.
 */
export function calloutSpots(c: Omit<CalloutItem, "spots">, o: SpotOpts): CalloutSpot[] {
  const f = o.frame;
  const out: CalloutSpot[] = o.home ? [o.home] : [];
  const add = (dx: number, dy: number, anchor: CalloutAnchor, leader: boolean, soft: number): void => {
    const spot: CalloutSpot = { dx, dy, anchor, leader, soft };
    let b = boxAt(c as CalloutItem, spot);
    if (dy === 0) {
      // Beside a point at the frame's top or bottom edge: moved inside, as the frame hold would.
      spot.dy = b.y0 < f.y0 ? f.y0 - b.y0 : b.y1 > f.y1 ? f.y1 - b.y1 : 0;
      b = boxAt(c as CalloutItem, spot);
    }
    if (b.y0 < f.y0 - 1e-6 || b.y1 > f.y1 + 1e-6 || b.x1 - b.x0 > f.x1 - f.x0) return;
    // A label beside its point cannot slide along: it would slide onto it.
    const slide = b.x0 < f.x0 ? f.x0 - b.x0 : b.x1 > f.x1 ? f.x1 - b.x1 : 0;
    if (slide !== 0 && Math.abs(dy) < c.clear) return;
    spot.dx += slide;
    if (leader && !shaftAt(c as CalloutItem, spot)) return;
    out.push(spot);
  };
  const above = -c.clear - c.down;
  const below = c.clear + c.up;
  const aligned: Array<[number, CalloutAnchor, number]> = [
    [0, "middle", 0],
    [SIDE_DX, "start", COST_SIDE_ANCHOR],
    [-SIDE_DX, "end", COST_SIDE_ANCHOR],
  ];
  // The least offset at which a leader has its shortest shaft, down or up and across.
  const halfH = (c.rows * (c.row ?? CALLOUT_ROW_H)) / 2;
  const reachY = halfH + LEADER_START_AIR + LEADER_MIN_SHAFT + c.clear;
  const reachX = LEADER_START_AIR + rimOf(c) + LEADER_MIN_SHAFT + c.clear;

  if (o.sideways) {
    add(c.clear, 0, "start", false, 0);
    add(-c.clear, 0, "end", false, COST_SECOND_SIDE);
    add(0, above, "middle", false, COST_ACROSS);
    add(0, below, "middle", false, COST_ACROSS + COST_SECOND_SIDE);
    for (let d = 0; reachX + d < f.x1 - f.x0; d += SPOT_STEP) {
      const soft = d + reachX - c.clear + (o.leader ? COST_LEADER : 0);
      add(reachX + d, 0, "start", o.leader, soft);
      add(-reachX - d, 0, "end", o.leader, soft + COST_SECOND_SIDE);
    }
    return out;
  }
  if (o.home) {
    for (const [dx, anchor, soft] of aligned) {
      add(dx, above, anchor, false, soft);
      add(dx, below, anchor, false, soft + COST_SECOND_SIDE);
    }
    if (o.beside) {
      add(-c.clear, 0, "end", false, COST_SIDE_ANCHOR);
      add(c.clear, 0, "start", false, COST_SIDE_ANCHOR);
    }
  }
  if (o.beside) {
    for (let d = 0; reachX + d < f.x1 - f.x0; d += SPOT_STEP) {
      const soft = d + reachX - c.clear + COST_SIDE_ANCHOR + (o.leader ? COST_LEADER : 0);
      add(-reachX - d, 0, "end", o.leader, soft);
      add(reachX + d, 0, "start", o.leader, soft);
    }
  }
  for (let d = 0; reachY + d < f.y1 - f.y0; d += SPOT_STEP) {
    for (const [dx, anchor, side] of aligned) {
      const soft = d + reachY - halfH - c.clear + side + (o.leader && o.home ? COST_LEADER : 0);
      add(dx, -reachY - d, anchor, o.leader, soft);
      add(dx, reachY + d, anchor, o.leader, soft + COST_SECOND_SIDE);
    }
  }
  return out;
}

/**
 * The shift `[sx, sy]` (svg px, down = +) that brings a callout's drawn `box` inside `frame`, so its
 * text never lies over an axis line, the tick labels or the axis titles around the plot. Each axis on
 * its own, by the least distance: a box past the bottom edge moves up until its bottom is on that
 * edge, one past the top moves down, past the left moves right, past the right moves left. A box
 * that fits is not moved (`[0, 0]`). A box taller than the frame starts at its top and one wider than
 * it at its left, since no shift fits it and the y-axis tick labels sit beyond the left edge.
 */
export function shiftIntoFrame(box: PxBox, frame: PxBox): [number, number] {
  const along = (lo: number, hi: number, fLo: number, fHi: number): number =>
    hi - lo > fHi - fLo || lo < fLo ? fLo - lo : hi > fHi ? fHi - hi : 0;
  return [along(box.x0, box.x1, frame.x0, frame.x1), along(box.y0, box.y1, frame.y0, frame.y1)];
}

// ---------------------------------------------------------------------------------------------
// Callouts on a vertical bar chart (O31/D3). A callout belongs to its bar: its block of lines is
// centred on the bar, a fixed gap beyond the bar's end, clear of every other bar and callout, and
// inside the plot frame, which the value axis grows to make room for. Estimated geometry, like
// everything above, so the live chart, the PNG export and SSR agree.
// ---------------------------------------------------------------------------------------------

/** Px from a bar's end to the near edge of its callout's block (the last line's descender above a
 *  bar that grows up, the first line's cap height below one that grows down). */
export const BAR_CALLOUT_GAP = 6;
/** Px between two callout blocks stacked one beyond the other. */
export const BAR_CALLOUT_STACK_GAP = 4;
/** A bar callout without `maxWidth` wraps at this many bar pitches (category steps)... */
export const BAR_CALLOUT_WRAP_PITCHES = 2;
/** ...but never narrower than this (px). */
export const BAR_CALLOUT_MIN_WRAP = 100;
/** A HORIZONTAL bar callout without `maxWidth` wraps at this share of the plot's width, and never
 *  narrower than BAR_CALLOUT_MIN_WRAP. */
export const HBAR_CALLOUT_WRAP_SHARE = 0.4;
/** Plot's line metrics, in em: a line's cap height above its baseline and descender below it. */
export const CAP_EM = 0.71;
export const DESCENDER_EM = 0.21;

/** One category's bar: its px extent across, and the value range it covers (`lo` <= `hi`; a
 *  positive bar is [0, v], a stack is [negative sum, positive sum]). A label drawn past a bar's end
 *  (a stack's net total) is a slot of its own: `lo` = `hi` = the end it labels, reaching `pad` px
 *  past it in svg direction `padDir`. A stack's net dot (`dot`) is two such slots, one each way. */
export interface BarSlot {
  x0: number;
  x1: number;
  lo: number;
  hi: number;
  pad?: number;
  padDir?: 1 | -1;
  dot?: true;
}

/** A bar callout to place: `cx` is its bar's centre (px), `y` its point's value, `w`/`h` its
 *  block's estimated px size (`h` from the first line's cap height to the last line's descender, glyphs
 *  only). `rim`: its halo's, as CalloutItem's, which stays inside the frame's top and bottom edges too. */
export interface BarCalloutIn {
  cx: number;
  y: number;
  w: number;
  h: number;
  rim?: number;
  /** Belongs to no bar of its own (a callout on a whole group): placed after those that do. */
  last?: true;
}

/** The plot frame in svg px and the value domain drawn in it (as given to Plot: [bottom, top] end). */
export interface BarFrame {
  left: number;
  right: number;
  top: number;
  bottom: number;
  domain: [number, number];
  /** Keep the full clear gap (BAR_CLEAR) from the side of a bar that reaches past a block too. */
  beside?: boolean;
  /** The marker and band labels in it, which stand where they do whatever the domain (halo included across, not up
   *  and down, as a block's). */
  labels?: PxBox[];
}

/** Where a bar callout draws. Its block is centred `dx` px across from its bar's centre. Its near
 *  edge (the edge facing the bar) is `off` px (signed, svg: + = down) from the px of the value
 *  `anchor`, and the block grows away from it in `dir` (-1 up the screen, +1 down). */
export interface BarCalloutSpot {
  /** Horizontal bars only (barCalloutLeaders): a leader joins the block to its bar. Its length in px,
   *  running from 2px off the block's near edge toward the bar. */
  leader?: number;
  dx: number;
  anchor: number;
  off: number;
  dir: 1 | -1;
  /** The block stands inside its bar, back from the bar's end, and takes an ink legible on the fill. */
  inside?: true;
  /** The svg y its far edge must not cross: BAR_CALLOUT_STACK_GAP px short of a marker or band label it has no room beyond. */
  limit?: number;
  /** Histograms: the leader (`leader` px long) runs straight from the block to the callout's own point. */
  toPoint?: true;
}

/** The px a laid-out callout may stand further from its bar to keep clear of a hand-placed leader. */
export const LEADER_DODGE_MAX = 40;

/** A callout its author placed, in the frame's px: the laid-out ones keep clear of its label's `box`
 *  (the halo included across, not up and down, as a block's) and of its `leader`. `anchor` is its point's
 *  value, which its px are measured from when the axis is rescaled. */
export interface HandObstacle {
  anchor: number;
  box: PxBox;
  leader?: Seg | undefined;
}

/** The part of a segment between `x0` and `x1`, as the span it covers up and down, or null when none is. */
function spanWithin([ax, ay, bx, by]: Seg, x0: number, x1: number): [number, number] | null {
  if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1) return null;
  if (ax === bx) return [Math.min(ay, by), Math.max(ay, by)];
  const at = (x: number): number => ay + ((Math.min(Math.max(x, Math.min(ax, bx)), Math.max(ax, bx)) - ax) / (bx - ax)) * (by - ay);
  const [p, q] = [at(x0), at(x1)];
  return [Math.min(p, q), Math.max(p, q)];
}

/** `v` held inside the frame's domain: a bar past a pinned end is drawn to the frame's edge. */
const inDomain = (v: number, f: BarFrame): number =>
  Math.min(Math.max(f.domain[0], f.domain[1]), Math.max(Math.min(f.domain[0], f.domain[1]), v));
export const pxOf = (v: number, f: BarFrame): number => {
  const [d0, d1] = f.domain;
  return f.top + ((d1 - inDomain(v, f)) / (d1 - d0)) * (f.bottom - f.top);
};

/**
 * Lays out the callouts on a vertical bar chart. Each block is centred on its bar, shifted inward
 * only as far as keeps it inside the frame's left and right edges. It sits BAR_CALLOUT_GAP px
 * beyond the end of its bar (up from a bar growing up, down from one growing down), or beyond the
 * end of any other bar under the block's width that reaches further, so it never overlaps a bar.
 * Blocks are then placed nearest the baseline first (those marked `last` after the rest), and one that would overlap a block already
 * placed moves past it, BAR_CALLOUT_STACK_GAP px beyond. Nothing here keeps a block inside the
 * frame's top and bottom, and blocks already set (`fixed`, inside their bars) are kept clear of the same way: barCalloutDomain says how far the value axis must grow for that.
 * So are the callouts placed by hand (`hand`), which never move: a block moves past the label, and past as
 * much of the leader as runs over or under the block's width. It moves past a marker or band label (`f.labels`) where it
 * still fits the frame there; where it does not, it keeps its place and its room ends at that label (`limit`).
 * A block with no room past one inside the next bar stands beside it, no nearer than it is to that bar.
 */
export function layoutBarCallouts(callouts: BarCalloutIn[], bars: BarSlot[], f: BarFrame, clamp = false, fixed: Array<{ c: BarCalloutIn; spot: BarCalloutSpot }> = [], hand: HandObstacle[] = []): BarCalloutSpot[] {
  const ascending = f.domain[1] >= f.domain[0];
  type Placed = { x0: number; x1: number; y0: number; y1: number; spot: BarCalloutSpot; h: number; inBar?: true };
  const start = callouts.map((c) => {
    const half = c.w / 2;
    const bx = f.right - f.left <= c.w ? (f.left + f.right) / 2 : Math.min(f.right - half, Math.max(f.left + half, c.cx));
    const dir: 1 | -1 = (c.y >= 0) === ascending ? -1 : 1;
    const x0 = bx - half;
    const x1 = bx + half;
    // The bar end reaching furthest in `dir` under the block, the point's own value included, held
    // inside the domain (the label draws at the anchor, and Plot does not clamp it).
    let anchor = inDomain(c.y, f);
    let edge = pxOf(c.y, f);
    let pad = 0;
    for (const b of bars) {
      // A bar too near the block (its halo is in `w`) counts as under it; a printed total does not.
      const near = f.beside && (b.pad == null || b.dot) ? KEEP_OFF : 0;
      if (!(b.x0 < x1 + near && b.x1 > x0 - near)) continue;
      const extra = b.pad != null && b.padDir === dir ? b.pad : 0;
      for (const v of [b.lo, b.hi]) {
        const p = pxOf(v, f) + dir * extra;
        if (dir * p > dir * edge) {
          edge = p;
          anchor = inDomain(v, f);
          pad = extra;
        }
      }
    }
    return { x0, x1, dx: bx - c.cx, dir, anchor, pad, near: edge + dir * BAR_CALLOUT_GAP };
  });
  const order = start.map((_, i) => i).sort((a, b) => Number(callouts[a]!.last ?? false) - Number(callouts[b]!.last ?? false) || start[a]!.dir * start[a]!.near - start[b]!.dir * start[b]!.near || a - b);
  const placed: Placed[] = fixed.map(({ c, spot }) => {
    const near = pxOf(spot.anchor, f) + spot.off;
    const mid = c.cx + spot.dx;
    return { x0: mid - c.w / 2, x1: mid + c.w / 2, y0: Math.min(near, near + spot.dir * c.h), y1: Math.max(near, near + spot.dir * c.h), spot, h: c.h, inBar: true };
  });
  /** A span up and down the frame, as a block standing on it: `off` from the px of `anchor`. */
  const standing = (x0: number, x1: number, y0: number, y1: number, anchor: number): Placed => ({ x0, x1, y0, y1, spot: { dx: 0, anchor, off: y1 - pxOf(anchor, f), dir: -1 }, h: y1 - y0 });
  for (const o of hand) placed.push(standing(o.box.x0, o.box.x1, o.box.y0, o.box.y1, o.anchor));
  const legs = hand.filter((o) => o.leader);
  const kept = [...placed];
  const spots: BarCalloutSpot[] = new Array(callouts.length);
  for (const i of order) {
    const s = start[i]!;
    const h = callouts[i]!.h;
    let anchor = s.anchor;
    let off = s.dir * (BAR_CALLOUT_GAP + s.pad);
    let limit: number | undefined;
    const box = (): [number, number] => {
      const near = pxOf(anchor, f) + off;
      return s.dir < 0 ? [near - h, near] : [near, near + h];
    };
    // Its part of each hand-placed leader.
    const reach = BAR_CALLOUT_STACK_GAP - 1e-6;
    const lines = legs.flatMap((o) => {
      const span = spanWithin(o.leader!, s.x0 - reach, s.x1 + reach);
      return span ? [standing(s.x0, s.x1, span[0], span[1], o.anchor)] : [];
    });
    const others = lines.length ? [...placed, ...lines] : placed;
    const labels = (f.labels ?? []).filter((b) => b.x0 < s.x1 + reach && s.x0 < b.x1 + reach);
    // How near a side of one inside its bar it may stand.
    let besideInBar = BAR_CALLOUT_STACK_GAP - 1e-6;
    const past = (inWay: Placed[]): boolean => {
      let label = false;
      for (let k = 0; k <= inWay.length; k++) {
        const [y0, y1] = box();
        // Closer than the stack gap, less a hair, so a block just moved past one does not hit it again
        // by a rounding error.
        const g = BAR_CALLOUT_STACK_GAP - 1e-6;
        const hit = inWay.find((p) => { const a = p.inBar ? besideInBar : g; return p.x0 < s.x1 + a && s.x0 < p.x1 + a && p.y0 < y1 + g && y0 < p.y1 + g; });
        if (!hit) break;
        // Past the block it hit, measured from that block's own anchor so the two stay together when
        // the axis is rescaled.
        const o = hit.spot;
        const nearOff = o.off;
        const farOff = o.off + o.dir * hit.h;
        const topOff = Math.min(nearOff, farOff);
        const bottomOff = Math.max(nearOff, farOff);
        anchor = o.anchor;
        off = s.dir < 0 ? topOff - BAR_CALLOUT_STACK_GAP : bottomOff + BAR_CALLOUT_STACK_GAP;
        label ||= !others.includes(hit);
      }
      return label;
    };
    const overruns = (): boolean => {
      const [y0, y1] = box();
      return s.dir < 0 ? y0 < (limit ?? f.top + rimOf(callouts[i]!)) - 1e-6 : y1 > (limit ?? f.bottom - rimOf(callouts[i]!)) + 1e-6;
    };
    const place = (): void => {
      [anchor, off, limit] = [s.anchor, s.dir * (BAR_CALLOUT_GAP + s.pad), undefined];
      if (past(labels.length ? [...others, ...labels.map((b) => standing(b.x0, b.x1, b.y0, b.y1, s.anchor))] : others) && overruns()) {
        [anchor, off] = [s.anchor, s.dir * (BAR_CALLOUT_GAP + s.pad)];
        past(others);
        // The nearest label it meets, or would further out.
        const [a, b] = box();
        const met = labels.filter((l) => (s.dir < 0 ? l.y0 < b + reach : l.y1 > a - reach));
        // A label out in the margin ends no room: the frame's edge comes first.
        const end = s.dir < 0 ? Math.max(...met.map((l) => l.y1)) + BAR_CALLOUT_STACK_GAP : Math.min(...met.map((l) => l.y0)) - BAR_CALLOUT_STACK_GAP;
        if (met.length && (s.dir < 0 ? end > f.top + rimOf(callouts[i]!) : end < f.bottom - rimOf(callouts[i]!))) limit = end;
      }
    };
    place();
    if (fixed.length && overruns()) {
      const was = [anchor, off, limit] as const;
      besideInBar = 0;
      place();
      if (overruns()) [anchor, off, limit] = was;
    }
    const spot: BarCalloutSpot = { dx: s.dx, anchor, off, dir: s.dir, ...(limit != null ? { limit } : {}) };
    const [y0, y1] = box();
    placed.push({ x0: s.x0, x1: s.x1, y0, y1, spot, h });
    spots[i] = spot;
  }
  return clamp ? clampBarCallouts(callouts, spots, start, f, f.labels?.length ? [...kept, ...f.labels] : kept) : spots;
}

/**
 * The last resort, for an axis that may grow no further: every block still past the frame's top or
 * bottom edge is moved back inside it (a block taller than the frame keeps its edge nearest its
 * bar's far side: its top at the frame top when it grows up). Then, nearest that edge first, a moved
 * block that lands on another block moves inward past it, BAR_CALLOUT_STACK_GAP px clear, as long as
 * it stays inside the frame; where it cannot, it is left overlapping. Blocks inside the frame stay put.
 * "Inside" counts the halo: each block's extent here is its glyph block plus its rim
 * above and below. A block's `limit` is its edge on that side.
 */
function clampBarCallouts(
  callouts: BarCalloutIn[],
  spots: BarCalloutSpot[],
  start: Array<{ x0: number; x1: number }>,
  f: BarFrame,
  fixed: Array<{ x0: number; x1: number; y0: number; y1: number }>,
): BarCalloutSpot[] {
  const out = spots.map((s) => ({ ...s }));
  const yOf = (i: number): [number, number] => {
    const s = out[i]!;
    const near = pxOf(s.anchor, f) + s.off;
    return s.dir < 0 ? [near - callouts[i]!.h, near] : [near, near + callouts[i]!.h];
  };
  // Moves block i so its top (svg) is at `top`.
  const setTop = (i: number, top: number): void => {
    const s = out[i]!;
    const h = callouts[i]!.h;
    s.off = (s.dir < 0 ? top + h : top) - pxOf(s.anchor, f);
  };
  // The frame edges the glyph block must stay inside for its halo to stay inside the frame.
  const topOf = (i: number): number => (out[i]!.dir < 0 ? out[i]!.limit : undefined) ?? f.top + rimOf(callouts[i]!);
  const bottomOf = (i: number): number => (out[i]!.dir > 0 ? out[i]!.limit : undefined) ?? f.bottom - rimOf(callouts[i]!);
  const moved: number[] = [];
  out.forEach((_, i) => {
    const [y0, y1] = yOf(i);
    const h = callouts[i]!.h;
    const [top, bottom] = [topOf(i), bottomOf(i)];
    if (out[i]!.dir < 0 && y0 < top) setTop(i, top);
    else if (out[i]!.dir > 0 && y1 > bottom) setTop(i, Math.max(top, bottom - h));
    else return;
    moved.push(i);
  });
  if (!moved.length) return out;
  const g = BAR_CALLOUT_STACK_GAP - 1e-6;
  const hits = (i: number, j: number): boolean => {
    const [a0, a1] = yOf(i);
    const [b0, b1] = yOf(j);
    return start[i]!.x0 < start[j]!.x1 + g && start[j]!.x0 < start[i]!.x1 + g && a0 < b1 + g && b0 < a1 + g;
  };
  const settled = out.map((_, i) => !moved.includes(i));
  // Nearest the edge each was pushed back from first: the top edge's in order down the frame, the
  // bottom edge's up it.
  const order = [...moved].sort((a, b) => out[a]!.dir - out[b]!.dir || (out[a]!.dir < 0 ? yOf(a)[0] - yOf(b)[0] : yOf(b)[1] - yOf(a)[1]) || a - b);
  for (const i of order) {
    const home = yOf(i)[0];
    for (let k = 0; k <= out.length; k++) {
      const j = out.findIndex((_, j) => j !== i && settled[j] && hits(i, j));
      const [a0, a1] = yOf(i);
      const inside = fixed.find((b) => start[i]!.x0 < b.x1 + g && b.x0 < start[i]!.x1 + g && a0 < b.y1 + g && b.y0 < a1 + g);
      if (j < 0 && !inside) break;
      const [b0, b1] = j >= 0 ? yOf(j) : [inside!.y0, inside!.y1];
      const h = callouts[i]!.h;
      const next = out[i]!.dir < 0 ? b1 + BAR_CALLOUT_STACK_GAP : b0 - BAR_CALLOUT_STACK_GAP - h;
      if (next < topOf(i) - 1e-6 || next + h > bottomOf(i) + 1e-6) {
        setTop(i, home); // no room: overlap, at the edge
        break;
      }
      setTop(i, next);
    }
    settled[i] = true;
  }
  return out;
}

/**
 * The value domain a bar chart needs so every callout block in `spots` is inside the frame's top
 * and bottom edges, given the frame `f` its layout was made in: the top raised for a block that
 * would cross the frame's top, the bottom lowered for one that would cross its bottom. Each block
 * keeps its px distance from its anchor value, so the needed end is solved exactly for the layout
 * given; a caller re-lays-out at the new (niced) domain and asks again, since a rescale can change
 * which blocks stack. Null when every block fits, on a reversed axis, or when no domain could fit
 * a block (taller than the frame). `raise`/`lower` say which ends may move.
 */
export function barCalloutDomain(
  callouts: BarCalloutIn[],
  spots: BarCalloutSpot[],
  f: BarFrame,
  can: { raise: boolean; lower: boolean },
): [number, number] | null {
  const [lo, hi] = f.domain;
  const H = f.bottom - f.top;
  if (!(hi > lo) || !(H > 0)) return null;
  let needHi = hi;
  let needLo = lo;
  spots.forEach((s, i) => {
    const h = callouts[i]!.h;
    const far = s.off + s.dir * h; // px from the anchor's px to the block's far edge
    const a = inDomain(s.anchor, f);
    const rim = rimOf(callouts[i]!);
    if (s.dir < 0 && can.raise) {
      // px(a) + far >= top, px(a) = top + (hi - a) / (hi - lo) * H.
      const top = s.limit ?? f.top + rim;
      const fr = (top - f.top - far) / H;
      if (fr > 0 && fr < 1 && pxOf(a, f) + far < top - 1e-6) needHi = Math.max(needHi, (a - fr * lo) / (1 - fr));
    } else if (s.dir > 0 && can.lower) {
      const bottom = s.limit ?? f.bottom - rim;
      const fr = (f.bottom - bottom + far) / H;
      if (fr > 0 && fr < 1 && pxOf(a, f) + far > bottom + 1e-6) needLo = Math.min(needLo, (a - fr * hi) / (1 - fr));
    }
  });
  return needHi > hi || needLo < lo ? [needLo, needHi] : null;
}

/** Px of air at each end of a horizontal bar callout's leader. */
const BAR_LEADER_AIR = 2;

/**
 * Horizontal bars: which laid-out blocks need a leader. A block moved out past its own bar's end (it
 * would have covered a longer bar beside it, or another block) is joined to that end by a level line,
 * 2px clear at both ends, when the line is at least LEADER_MIN_SHAFT px long and crosses no other bar,
 * no other block and no label placed by hand (`hand`). `ends` is each callout's own bar end, as the slot it was laid out against.
 */
export function barCalloutLeaders(callouts: BarCalloutIn[], spots: BarCalloutSpot[], ends: BarSlot[], bars: BarSlot[], f: BarFrame, hand: PxBox[] = []): BarCalloutSpot[] {
  const near = spots.map((s) => pxOf(s.anchor, f) + s.off);
  return spots.map((s, i) => {
    const own = ends[i]!;
    const end = s.dir * Math.max(s.dir * pxOf(own.lo, f), s.dir * pxOf(own.hi, f)) + (own.pad != null && own.padDir === s.dir ? s.dir * own.pad : 0);
    const length = s.dir * (near[i]! - end) - 2 * BAR_LEADER_AIR;
    if (length < LEADER_MIN_SHAFT) return s;
    const cross = callouts[i]!.cx + s.dx;
    // A block shifted off its row (held inside the frame) has no level line to its bar.
    if (cross <= own.x0 || cross >= own.x1) return s;
    const [a, b] = [Math.min(near[i]!, end) + BAR_LEADER_AIR, Math.max(near[i]!, end) - BAR_LEADER_AIR];
    const overBlock = spots.some((o, j) => {
      const c = callouts[j]!;
      if (j === i || Math.abs(c.cx + o.dx - cross) >= c.w / 2) return false;
      const far = near[j]! + o.dir * c.h;
      return Math.min(near[j]!, far) < b && Math.max(near[j]!, far) > a;
    });
    const overBar = bars.some((o) => o.x0 < cross && o.x1 > cross && Math.min(pxOf(o.lo, f), pxOf(o.hi, f)) < b && Math.max(pxOf(o.lo, f), pxOf(o.hi, f)) > a);
    const overHand = hand.some((o) => o.x0 < cross && o.x1 > cross && o.y0 < b && o.y1 > a);
    return overBlock || overBar || overHand ? s : { ...s, leader: length };
  });
}

/** Whether a laid-out block is inside the frame's top and bottom, its halo included, and short of its `limit`. */
export function barCalloutFits(c: BarCalloutIn, s: BarCalloutSpot, f: BarFrame): boolean {
  const near = pxOf(s.anchor, f) + s.off;
  const far = near + s.dir * c.h;
  if (s.limit != null && s.dir * (far - s.limit) > 1e-6) return false;
  return Math.min(near, far) >= f.top + rimOf(c) - 1e-6 && Math.max(near, far) <= f.bottom - rimOf(c) + 1e-6;
}

/** A callout this near its bar's end (px), or short of it, is at the end. */
const AT_BAR_END_PX = 3;
/** Whether a callout at value `v` starts at its bar's end `end`, and not further out than it. */
export const atBarEnd = (v: number, end: number, f: BarFrame): boolean =>
  Math.abs(v) <= Math.abs(end) || Math.abs(pxOf(v, f) - pxOf(end, f)) <= AT_BAR_END_PX;

/** Px a block inside a bar keeps from the bar's long sides, and from the near end of what it stands in. */
const INSIDE_PAD = 1;
const INSIDE_NEAR = 2;

/**
 * A block standing inside its bar: centred across it, its near edge BAR_CALLOUT_GAP px back from the
 * bar's end, growing toward the baseline. `segment` is the part of the bar it must fit in (values,
 * [near zero, far end]: the whole bar, or a stack's outermost segment). `past` px of blocks already in it,
 * from its end, come first. It stands past any net dot nearer than `dotAir` px (`dots`: the dot's centre across the
 * bars and its value, its radius in px), and BAR_CALLOUT_STACK_GAP px past a hand-placed label or leader
 * (`hand`) in its way. Null when it does not fit.
 */
export function insideBarSpot(c: BarCalloutIn, own: BarSlot, segment: [number, number], f: BarFrame, onItsSide: boolean, past = 0, dots: Array<{ across: number; value: number; r: number }> = [], hand: HandObstacle[] = [], dotAir = INSIDE_NEAR): BarCalloutSpot | null {
  const near = pxOf(segment[0], f);
  const end = pxOf(segment[1], f);
  const dir: 1 | -1 = end < near ? 1 : -1; // back from the end, toward the baseline
  const across = onItsSide ? c.w - 2 * rimOf(c) : c.w;
  if (across + 2 * INSIDE_PAD > own.x1 - own.x0) return null;
  const mid = (own.x0 + own.x1) / 2;
  // Px from the bar's end back to each dot in its way, near side and far side.
  const g = BAR_CALLOUT_STACK_GAP - 1e-6;
  const [x0, x1] = [mid - across / 2 - g, mid + across / 2 + g];
  const spans = hand.flatMap((o): Array<[number, number]> => {
    const leg = o.leader && spanWithin(o.leader, x0, x1);
    return [...(o.box.x0 < x1 && o.box.x1 > x0 ? [[o.box.y0, o.box.y1] as [number, number]] : []), ...(leg ? [leg] : [])];
  });
  const inWay = [
    ...dots.flatMap((d) => {
      // One past the end of a pinned axis is not on the plot.
      const reach = d.r + (inDomain(d.value, f) === d.value ? dotAir : INSIDE_NEAR);
      const at = dir * (pxOf(d.value, f) - end);
      return Math.abs(d.across - mid) < across / 2 + reach ? [{ from: at - reach, to: at + reach }] : [];
    }),
    ...spans.map(([a, b]) => ({ from: Math.min(dir * (a - end), dir * (b - end)) - BAR_CALLOUT_STACK_GAP, to: Math.max(dir * (a - end), dir * (b - end)) + BAR_CALLOUT_STACK_GAP })),
  ].sort((a, b) => a.from - b.from || a.to - b.to);
  for (const d of inWay) if (d.from < BAR_CALLOUT_GAP + past + c.h && d.to > BAR_CALLOUT_GAP + past) past = d.to - BAR_CALLOUT_GAP;
  if (BAR_CALLOUT_GAP + past + c.h + INSIDE_NEAR > Math.abs(near - end)) return null;
  return { dx: (own.x0 + own.x1) / 2 - c.cx, anchor: inDomain(segment[1], f), off: dir * (BAR_CALLOUT_GAP + past), dir, inside: true };
}

/**
 * Histogram callouts with `connector: true` that stand off their point (more than a touching block's
 * BAR_CALLOUT_GAP, by enough for a shaft). `leaders`: the length of a straight leader from 2px off the
 * block to the point, where nothing is in its way. `fans`: where another callout is, the callouts to
 * set in columns beside the point instead, the ones in the way included (unless `connector: false`), and
 * where a label placed by hand (`hand`) is, the callout alone.
 */
export function histogramCalloutLeaders(
  callouts: BarCalloutIn[],
  spots: BarCalloutSpot[],
  f: BarFrame,
  connector: (k: number) => boolean | undefined,
  hand: PxBox[] = [],
): { leaders: Map<number, number>; fans: number[][] } {
  const nearOf = (k: number): number => pxOf(spots[k]!.anchor, f) + spots[k]!.off;
  const leaders = new Map<number, number>();
  const group = new Map<number, number>();
  callouts.forEach((c, k) => {
    if (connector(k) !== true) return;
    const s = spots[k]!;
    const point = pxOf(c.y, f);
    const length = s.dir * (nearOf(k) - point) - BAR_LEADER_AIR;
    if (length + BAR_LEADER_AIR <= BAR_CALLOUT_GAP + 1e-6 || length < LEADER_MIN_SHAFT || Math.abs(s.dx) >= c.w / 2) return;
    const [a, b] = [Math.min(point, nearOf(k)), Math.max(point, nearOf(k))];
    const inTheWay = callouts.flatMap((o, j) => {
      if (j === k || Math.abs(o.cx + spots[j]!.dx - c.cx) >= o.w / 2 + CALLOUT_HALO_RIM) return [];
      const far = nearOf(j) + spots[j]!.dir * o.h;
      return Math.min(nearOf(j), far) < b && Math.max(nearOf(j), far) > a ? [j] : [];
    });
    if (!inTheWay.length && !hand.some((o) => o.x0 - CALLOUT_HALO_RIM < c.cx && o.x1 + CALLOUT_HALO_RIM > c.cx && o.y0 < b && o.y1 > a)) {
      leaders.set(k, length);
      return;
    }
    const members = [k, ...inTheWay.filter((j) => connector(j) !== false)];
    const id = Math.min(...members.map((j) => group.get(j) ?? j));
    const old = new Set(members.flatMap((j) => group.get(j) ?? []));
    for (const [j, g] of group) if (old.has(g)) group.set(j, id);
    for (const j of members) group.set(j, id);
  });
  for (const k of group.keys()) leaders.delete(k);
  return { leaders, fans: [...new Set(group.values())].map((g) => [...group].flatMap(([k, h]) => (h === g ? [k] : [])).sort((p, q) => p - q)) };
}
