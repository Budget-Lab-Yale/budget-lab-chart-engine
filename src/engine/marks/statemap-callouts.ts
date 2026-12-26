// Where a state map's callouts (`map.labels`) go: near their states, in the map's empty space or just
// past its edge. The same rule places them in print (latex-templates,
// lua/tblchart_statemap_tuck.lua), and one spec should land on the same px in both, so a change here
// is a change there. An author's `dx` and `dy` are applied after it, in statemap-offsets.ts.
//
// THE RULE. Lengths are px of the chart, whatever the map's scale k.
//   Frame      the plain map's, as large as without callouts, or with room kept free at its left, its
//              right or both: the width of one callout's text plus ROOM, each callout's in turn. A
//              frame with room kept free is left out where its tiles would be under 28px, or its
//              outline under k = 0.45. The plain frame is always tried, at any size.
//   Ends       where a leader ends on its state (endsOf).
//   Places     for a side (left, right, top, bottom of the end) the text's box lies wholly on that
//              side. The leader runs from 3px off the box's edge to the end. Its length along the
//              side's axis is MIN_LEADER, then longer by stepAt() at a time. Across it the box is
//              centred on the end, then shifted by that step times i either way, held inside the
//              bounds. The leader leaves the box level with the end where the box reaches that far,
//              else from the box's nearest corner (a side's from the middle of its first or last
//              line), and never leans past 45 degrees from the axis.
//   Bounds     the chart's width. A text to the left or right stays within the map's height; one above
//              or below may pass the map's top or bottom edge, and the frame then grows by what it
//              overhangs (at most the sum, over the callouts, of the taller of each one's two wraps
//              plus 14px).
//   Text       beside, wrapped at the cap (140px, or a fifth of the chart), above or below at the
//              chart's width; within the map's height also above or below at the cap, at WRAP more.
//   Tries      a callout's search in one frame goes no further than the leader length at which it has
//              tried SM_PLACE.tries boxes, counting every box within the bounds whether it fits or
//              not. That length is finished, and the places found so far are all it has; a frame that
//              needs more is one where that callout does not fit. This bounds the work for very tall
//              or wide texts; ordinary ones never reach it.
//   Obstacles  the box, grown by CLEAR on every side, meets no tile (or outlined state), abbreviation,
//              offshore label, offshore leader or DC circle, nor another callout's box; grown by
//              LEADER_CLEAR, no other callout's leader. A leader crosses no offshore label, no other
//              state's offshore leader and no other callout's leader (leadersClash), nor a state that
//              has a callout of its own (its tile; its abbreviation on the outline), nor Hawaii's own
//              abbreviation; and tiles only level or upright.
//   Cost       CROSS for each other state the leader crosses (a tile: any of it; an outlined state:
//              more than ON px), so the fewest crossings win whatever the lengths. Then the leader's
//              length, SLANT if it is neither level nor upright, OFF_CENTRE times the box's shift,
//              WRAP for the narrow wrap, and GIVE_UP for each px its text makes the frame grow. The
//              whole arrangement costs GIVE_UP more for each px of width the map gives up. Least
//              wins; of equals (within SAME), the place found first: the shorter leader along its
//              axis, then the side in SIDES' order, the text at the chart's width, the offshore
//              label's end, no shift, a shift up or left, one down or right.
//   Several    callouts are placed one after another, each at its cheapest place clear of those before;
//              every order is tried, the given one first, and the lowest total kept. Of frames that
//              cost the same the first wins: the plain one, room at the right, at the left, at both.
//   Widening   the map of the frame kept then takes back whatever room the texts left over beside it
//              (the callouts placed in the same order), at most eight times, while that costs less.
//   Relaxed    when no frame holds them all, all of it again with leaders free to cross other offshore
//              leaders, other called out states, and tiles aslant; then, where the plain outline is at
//              k = 0.45 or more, on a plain outline just under 0.45 (no offshore labels), as free;
//              then the margins around the map (statemap-margins.ts).
import { STATE_TILES } from "../assets/us-states-tiles";
import { OUTLINE_VIEWBOX, STATE_CENTROIDS } from "../assets/us-states-outline";
import { US_STATES } from "../us-states";
import type { StatemapLabel } from "./statemap";
import { calloutAnchor, layoutInMargins } from "./statemap-margins";
import {
  CAP_CENTRE, OUTLINE_LABEL_NUDGE, OUTLINE_OFFSHORE, SIDES, SM_CALLOUT, SM_GEOM, SM_GRID_H, SM_GRID_W, SM_OUTLINE,
  abbrW, calloutWidth, isRow, leadersClash, lengthInside, offshoreMarks, orders, overlaps, ringsOf, segmentsMeet, wrapCallout,
  type CalloutBox, type CalloutLayout, type CalloutSide, type MapFrame, type OffshoreMark, type PlacedCallout, type Pt, type StatemapLayout,
} from "./statemap-geometry";

/** The search's numbers (the header says where each applies). Costs are in px of leader. */
export const SM_PLACE = {
  /** Room round a text, and between a text and another callout's leader. */
  clear: 6, leaderClear: 3,
  /** The search's step: doubled for a leader of `far` px, and again from twice that. */
  step: 4, far: 100,
  minLeader: 16,
  /** For each other state a leader crosses: more than any leader is long. */
  cross: 1000,
  /** An outlined state is crossed when more than this many px of the leader lie on it. */
  on: 2,
  slant: 40, offCentre: 0.2, wrap: 160,
  /** For each px the frame grows in height, or the map loses in width. */
  giveUp: 3,
  /** Room kept free beside the map, past the text's width. */
  room: 28,
  /** The boxes one callout tries in one frame before its search stops lengthening the leader. Counted
   *  per frame and not over the whole layout, so the result does not depend on how many places the
   *  search happened to ask for. The parity inputs need at most 15,509. */
  tries: 20000,
  /** Costs this near are equal: rounding never chooses between two places. */
  same: 0.01,
} as const;
/** The search for Hawaii's abbreviation: the least room between it and an island, its step and reach, px. */
const HAWAII = { clear: 1, step: 0.5, reach: 24 } as const;

const PITCH = SM_GEOM.tile + SM_GEOM.gap;
const { cols: COLS, rows: ROWS } = SM_GEOM;
const TILES = Object.entries(STATE_TILES).map(([abbr, t]) => ({ abbr, row: t.row, col: t.col }));
const TILE_AT: ReadonlySet<number> = new Set(TILES.map((t) => t.row * COLS + t.col));

const stepAt = (len: number): number =>
  len < SM_PLACE.far ? SM_PLACE.step : len < 2 * SM_PLACE.far ? 2 * SM_PLACE.step : 4 * SM_PLACE.step;
const grown = (b: CalloutBox, by: number): CalloutBox => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by });
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));

// ---------------------------------------------------------------------------------------------
// What the map covers

/** The outline's land on a raster of one outline-frame unit, a cell being land where any state's
 *  shape touches it. `sum[y * (W + 1) + x]` counts the land cells above and left of (x, y), so a box
 *  is tested with four reads; `owner[y * W + x]` is 1 + the index in US_STATES of the state that
 *  holds the cell's middle, or 0. */
interface Land { W: number; H: number; owner: Uint8Array; sum: Int32Array }
let landRaster: Land | null = null;
/** The raster, built when first needed: only an outline map with callouts reads it. */
function land(): Land {
  if (landRaster) return landRaster;
  const W = Math.ceil(OUTLINE_VIEWBOX.width);
  const H = Math.ceil(OUTLINE_VIEWBOX.height);
  const cell = new Uint8Array(W * H);
  const owner = new Uint8Array(W * H);
  const fill = (y: number, xa: number, xb: number): void => {
    for (let x = Math.max(0, Math.floor(xa)); x <= Math.min(W - 1, Math.floor(xb)); x++) cell[y * W + x] = 1;
  };
  US_STATES.forEach((s, n) => {
    const crossings = new Map<number, number[]>(); // row -> x of the edges at the row's middle
    for (const ring of ringsOf(s.abbr)) {
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!;
        const [a, b] = p[1] > q[1] ? [q, p] : [p, q];
        const slope = b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : null;
        for (let y = Math.max(0, Math.floor(a[1])); y <= Math.min(H - 1, Math.floor(b[1])); y++) {
          if (slope == null) {
            fill(y, Math.min(a[0], b[0]), Math.max(a[0], b[0]));
            continue;
          }
          const xa = a[0] + (clamp(y, a[1], b[1]) - a[1]) * slope;
          const xb = a[0] + (clamp(y + 1, a[1], b[1]) - a[1]) * slope;
          fill(y, Math.min(xa, xb), Math.max(xa, xb));
          const mid = y + 0.5;
          if (a[1] <= mid && mid < b[1]) {
            const row = crossings.get(y);
            const x = a[0] + (mid - a[1]) * slope;
            if (row) row.push(x);
            else crossings.set(y, [x]);
          }
        }
      });
    }
    for (const [y, xs] of crossings) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = xs[i]!;
        const x1 = xs[i + 1]!;
        fill(y, x0, x1);
        for (let x = Math.max(0, Math.ceil(x0 - 0.5)); x <= Math.min(W - 1, Math.floor(x1 - 0.5)); x++) owner[y * W + x] = n + 1;
      }
    }
  });
  const S = W + 1;
  const sum = new Int32Array(S * (H + 1));
  for (let y = 1; y <= H; y++) {
    let row = 0;
    for (let x = 1; x <= W; x++) {
      row += cell[(y - 1) * W + x - 1]!;
      sum[y * S + x] = sum[(y - 1) * S + x]! + row;
    }
  }
  landRaster = { W, H, owner, sum };
  return landRaster;
}

/** Whether the box meets a tile, or a cell of land. */
export function covered(outline: boolean, f: MapFrame, b: CalloutBox): boolean {
  if (!outline) {
    const pitch = PITCH * f.k;
    const tile = SM_GEOM.tile * f.k;
    const c0 = Math.max(0, Math.floor((b.x0 - f.left - tile) / pitch) + 1);
    const c1 = Math.min(COLS - 1, Math.ceil((b.x1 - f.left) / pitch) - 1);
    const r0 = Math.max(0, Math.floor((b.y0 - f.top - tile) / pitch) + 1);
    const r1 = Math.min(ROWS - 1, Math.ceil((b.y1 - f.top) / pitch) - 1);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (TILE_AT.has(r * COLS + c)) return true;
    return false;
  }
  const { W, H, sum } = land();
  const S = W + 1;
  const x0 = clamp(Math.floor((b.x0 - f.left) / f.k), 0, W);
  const x1 = clamp(Math.ceil((b.x1 - f.left) / f.k), 0, W);
  const y0 = clamp(Math.floor((b.y0 - f.top) / f.k), 0, H);
  const y1 = clamp(Math.ceil((b.y1 - f.top) / f.k), 0, H);
  if (x0 >= x1 || y0 >= y1) return false;
  return sum[y1 * S + x1]! - sum[y0 * S + x1]! - sum[y1 * S + x0]! + sum[y0 * S + x0]! > 0;
}

export function tileBox(t: { row: number; col: number }, f: MapFrame): CalloutBox {
  const tile = SM_GEOM.tile * f.k;
  const x = f.left + t.col * PITCH * f.k;
  const y = f.top + t.row * PITCH * f.k;
  return { x0: x, y0: y, x1: x + tile, y1: y + tile };
}

/** crossed()'s scratch: the px of the leader on each state, by Land.owner's numbers. */
const onLeader = new Float64Array(US_STATES.length + 1);
/** How many states other than `abbr` the leader from `p` to `q`, its end on the state, crosses;
 *  counting stops at `enough`. An outlined state's share of the leader is read at the middle of
 *  pieces of at most two outline-frame units. */
function crossed(outline: boolean, abbr: string, f: MapFrame, p: Pt, q: Pt, enough: number): number {
  let n = 0;
  if (!outline) {
    for (const t of TILES) if (t.abbr !== abbr && lengthInside(p, q, tileBox(t, f)) > 0 && ++n >= enough) break;
    return n;
  }
  const { W, H, owner } = land();
  const own = US_STATES.findIndex((s) => s.abbr === abbr) + 1;
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const pieces = Math.max(1, Math.ceil(len / (2 * f.k)));
  const piece = len / pieces;
  const x = (q[0] - f.left) / f.k;
  const y = (q[1] - f.top) / f.k;
  const dx = (p[0] - q[0]) / f.k / pieces;
  const dy = (p[1] - q[1]) / f.k / pieces;
  onLeader.fill(0);
  for (let i = 1; i <= pieces; i++) {
    const cx = Math.floor(x + dx * (i - 0.5));
    const cy = Math.floor(y + dy * (i - 0.5));
    const s = cx >= 0 && cx < W && cy >= 0 && cy < H ? owner[cy * W + cx]! : 0;
    if (s === 0 || s === own) continue;
    const was = onLeader[s]!;
    onLeader[s] = was + piece;
    if (was <= SM_PLACE.on && was + piece > SM_PLACE.on && ++n >= enough) break;
  }
  return n;
}

/** Whether the point (px, py) is on state `abbr`'s own land. */
function onState(abbr: string, f: MapFrame, px: number, py: number): boolean {
  const x = (px - f.left) / f.k;
  const y = (py - f.top) / f.k;
  let odd = false;
  for (const ring of ringsOf(abbr)) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      if (p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0])) odd = !odd;
    });
  }
  return odd;
}

// ---------------------------------------------------------------------------------------------
// The abbreviations on the outline

const OFFSHORE: ReadonlySet<string> = new Set(OUTLINE_OFFSHORE.flatMap((c) => c.states));

/** The steps Hawaii's abbreviation may move by: the nearest first, then up, then left. */
const HAWAII_MOVES: readonly Pt[] = (() => {
  const n = HAWAII.reach / HAWAII.step;
  const out: Array<[number, number]> = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (i * i + j * j <= n * n) out.push([i * HAWAII.step, j * HAWAII.step]);
  // A stable sort, so equal distances keep the order above: up before down, then left before right.
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
})();
let hawaiiAt: { k: number; move: Pt } | null = null;
/** How far, px, Hawaii's abbreviation moves from its centroid on a map at scale `k`. The centroid is
 *  open water between the islands, and the type does not shrink with the map, so on a smaller one it
 *  would run into an island: it moves to the nearest place HAWAII.clear px clear of them all. */
function hawaiiMove(k: number): Pt {
  if (hawaiiAt?.k === k) return hawaiiAt.move;
  const home: MapFrame = { k, left: 0, top: 0 };
  const [cx, cy] = [STATE_CENTROIDS.HI![0] * k, STATE_CENTROIDS.HI![1] * k];
  const hw = abbrW("HI") / 2 + HAWAII.clear;
  const hh = CAP_CENTRE * SM_OUTLINE.fontSize + HAWAII.clear;
  const edges = ringsOf("HI").flatMap((ring) => ring.map((p, i): [Pt, Pt] => {
    const q = ring[(i + 1) % ring.length]!;
    return [[p[0] * k, p[1] * k], [q[0] * k, q[1] * k]];
  }));
  const move = HAWAII_MOVES.find(([dx, dy]) => {
    const x = cx + dx;
    const y = cy + dy;
    const box = { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
    return !onState("HI", home, x, y) && edges.every(([p, q]) => lengthInside(p, q, box) === 0);
  }) ?? [0, 0];
  hawaiiAt = { k, move };
  return move;
}

/** The centre of the abbreviation the outline prints on state `abbr` (beside it, for Hawaii) at frame
 *  `f`, px: where the map draws it, and what callouts keep clear of. */
export function abbrCentre(abbr: string, f: MapFrame): Pt {
  const c = STATE_CENTROIDS[abbr]!;
  const nudge = OUTLINE_LABEL_NUDGE[abbr] ?? [0, 0];
  const [dx, dy] = abbr === "HI" ? hawaiiMove(f.k) : [0, 0];
  return [f.left + c[0] * f.k + nudge[0] * f.k + dx, f.top + c[1] * f.k + nudge[1] * f.k + dy];
}
/** That abbreviation's box; null for a state labelled in the Atlantic. */
export function abbrBox(abbr: string, f: MapFrame): CalloutBox | null {
  if (OFFSHORE.has(abbr)) return null;
  const [x, y] = abbrCentre(abbr, f);
  const hw = abbrW(abbr) / 2;
  const hh = SM_OUTLINE.fontSize / 2;
  return { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
}

// ---------------------------------------------------------------------------------------------
// One callout's places

let bigIslandAt: Pt | null = null;
/** The centre of area of the Big Island, Hawaii's largest shape, outline-frame units. */
function bigIsland(): Pt {
  if (bigIslandAt) return bigIslandAt;
  let most = 0;
  let at: Pt = STATE_CENTROIDS.HI!;
  for (const ring of ringsOf("HI")) {
    let a = 0;
    let x = 0;
    let y = 0;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const c = p[0] * q[1] - q[0] * p[1];
      a += c;
      x += (p[0] + q[0]) * c;
      y += (p[1] + q[1]) * c;
    });
    if (Math.abs(a) > most) {
      most = Math.abs(a);
      at = [x / (3 * a), y / (3 * a)];
    }
  }
  bigIslandAt = at;
  return at;
}

/** Where a leader stops on its state, and whether a dot marks it. */
export interface LeaderEnd {
  x: number;
  y: number;
  dot: boolean;
  /** Just past the state's Atlantic label, not on the state. */
  label?: true;
}
type Ends = Record<CalloutSide, LeaderEnd[]>;

/** The ends of a leader to `abbr`, for a text on each side of it, the preferred first.
 *  A tile: 5px (at full size) inside the edge. An outlined state: beside its abbreviation, or its
 *  centroid where none is drawn; no end whose dot would be off the state's own shape or over its
 *  abbreviation. DC: the edge of its circle, which stands for the dot. Hawaii on the outline: the
 *  middle of the Big Island, from every side. A state labelled in the Atlantic: 3px past that label,
 *  for a text to its right only, and the state itself, for every side. `all`: the ends left out for
 *  their dot too, so that a side's n-th end is the same one on a map of any size. */
export function endsOf(outline: boolean, abbr: string, f: MapFrame, marks: readonly OffshoreMark[], map: CalloutBox, all = false): Ends {
  const out: Ends = { left: [], right: [], top: [], bottom: [] };
  if (outline && abbr === "HI") {
    const c = bigIsland();
    for (const side of SIDES) out[side] = [{ x: f.left + c[0] * f.k, y: f.top + c[1] * f.k, dot: true }];
    return out;
  }
  const own = marks.find((m) => m.abbr === abbr);
  const r = abbr === "DC" ? SM_OUTLINE.dcRadius : 0;
  for (const side of SIDES) {
    const a = own ? { x: own.q[0], y: own.q[1], hw: r, hh: r, dot: abbr !== "DC" } : calloutAnchor(outline, abbr, f, side, map);
    const e: LeaderEnd = {
      x: a.x + (side === "left" ? -a.hw : side === "right" ? a.hw : 0),
      y: a.y + (side === "top" ? -a.hh : side === "bottom" ? a.hh : 0),
      dot: a.dot,
    };
    if (own) {
      if (side === "right") out[side].push({ x: own.box.x1 + 1, y: own.p[1], dot: false, label: true });
    } else if (outline && e.dot && !all) {
      const d = SM_CALLOUT.dotRadius + 1;
      const b = f.k >= SM_OUTLINE.minLabelScale ? abbrBox(abbr, f) : null;
      if (!onState(abbr, f, e.x, e.y) || (b && overlaps(b, { x0: e.x - d, y0: e.y - d, x1: e.x + d, y1: e.y + d }))) continue;
    }
    out[side].push(e);
  }
  return out;
}

/** Where the leader from a text's box on `side` of its end `e` starts: 3px off the box, level with (or
 *  above, below) the end where the box reaches that far, else at the box's nearest corner. A box moved
 *  after it is placed takes its leader from here again. */
export function leaderStart(side: CalloutSide, b: CalloutBox, e: { x: number; y: number }): Pt {
  const half = SM_CALLOUT.lineHeight / 2;
  return isRow(side)
    ? [clamp(e.x, b.x0, b.x1), side === "top" ? b.y1 + 3 : b.y0 - 3]
    : [side === "left" ? b.x1 + 3 : b.x0 - 3, clamp(e.y, b.y0 + half, b.y1 - half)];
}

/** A callout's text, wrapped. */
export interface CalloutText { lines: string[]; w: number; h: number }
/** The level or upright leader of one length, asked about once for all the places that have it. */
interface Straight { from: Pt; to: Pt; free: boolean; crosses?: number }
/** A place for a callout whose text and leader are clear of the map. */
interface Place {
  box: CalloutBox;
  from: Pt;
  to: Pt;
  side: CalloutSide;
  lines: string[];
  dot: boolean;
  /** The order it was found in: what decides between equal costs. */
  rank: number;
  straight: Straight | null;
  /** Its cost but for the states its leader crosses. */
  bound: number;
  /** How many states its leader is known to cross at least. */
  least: number;
  /** Set once those are counted. */
  crosses: number;
  cost: number | null;
}
/** One callout's places, in ascending `bound`, found as they are asked for. */
interface Places {
  abbr: string;
  found: Place[];
  /** No place not found yet has a lower `bound`. */
  floor: number;
  /** The i-th place, or null when there are fewer. */
  get(i: number): Place | null;
}

/** The places for `label` at frame `f`. `bounds` holds the texts; past `map` a text makes the frame
 *  grow. `beside` is the text for a place beside the end, `rows` its texts above and below. `named` has
 *  every callout's state. `relaxed`: the second pass (the header's Relaxed). */
export function placesOf(
  outline: boolean, f: MapFrame, label: StatemapLabel, bounds: CalloutBox, map: CalloutBox,
  beside: CalloutText, rows: readonly CalloutText[], named: ReadonlySet<string>, relaxed: boolean,
): Places {
  const abbr = label.state.abbr;
  const marks = outline ? offshoreMarks(f) : [];
  const blocked = marks.map((m) => m.box); // what a text, grown by CLEAR, keeps off
  const others: CalloutBox[] = []; // the other called out states
  if (outline) {
    if (f.k >= SM_OUTLINE.minLabelScale) {
      for (const s of US_STATES) {
        const b = abbrBox(s.abbr, f);
        if (!b) continue;
        blocked.push(b);
        if ((named.has(s.abbr) && s.abbr !== abbr && !relaxed) || (s.abbr === "HI" && abbr === "HI")) others.push(b);
      }
    }
    const c = STATE_CENTROIDS.DC!;
    const r = SM_OUTLINE.dcRadius;
    const x = f.left + c[0] * f.k;
    const y = f.top + c[1] * f.k;
    blocked.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r });
  } else if (!relaxed) {
    for (const t of TILES) if (named.has(t.abbr) && t.abbr !== abbr) others.push(tileBox(t, f));
  }

  // Whether an offshore label is in a leader's way; the last that was is asked first, as it mostly is
  // again.
  let stopper: OffshoreMark | null = null;
  const stops = (m: OffshoreMark, from: Pt, to: Pt): boolean =>
    lengthInside(from, to, m.box) > 0.01 || (m.abbr !== abbr && !relaxed && segmentsMeet(from, to, m.p, m.q));
  const free = (from: Pt, to: Pt): boolean => {
    if (stopper && stops(stopper, from, to)) return false;
    for (const m of marks) {
      if (stops(m, from, to)) {
        stopper = m;
        return false;
      }
    }
    return others.every((o) => !(lengthInside(from, to, o) > 0));
  };

  let pending: Place[] = [];
  let made = 0;
  let tried = 0;
  const tryPlace = (
    side: CalloutSide, e: LeaderEnd, text: CalloutText, extra: number, len: number, x0: number, y0: number, shift: number, straight: Straight,
  ): void => {
    tried++;
    const box = { x0, y0, x1: x0 + text.w, y1: y0 + text.h };
    const grows = Math.max(0, map.y0 - y0) + Math.max(0, box.y1 - map.y1);
    if (grows > 0 && (extra > 0 || !isRow(side))) return;
    const from = leaderStart(side, box, e);
    const to: Pt = [e.x, e.y];
    const dx = Math.abs(from[0] - e.x);
    const dy = Math.abs(from[1] - e.y);
    if ((isRow(side) ? dx : dy) > len + 1e-6) return;
    const slanted = dx > 0.01 && dy > 0.01;
    if (!slanted && !straight.free) return;
    if (slanted && stopper && stops(stopper, from, to)) return;
    const g = grown(box, SM_PLACE.clear);
    if (covered(outline, f, g)) return;
    for (const o of blocked) if (overlaps(g, o)) return;
    for (const m of marks) if (lengthInside(m.p, m.q, g) > 0) return;
    if (slanted && !free(from, to)) return;
    if (slanted && !outline && !relaxed) {
      for (const t of TILES) if (t.abbr !== abbr && lengthInside(from, to, tileBox(t, f)) > 0) return;
    }
    pending.push({
      box, from, to, side, lines: text.lines, dot: e.dot, rank: ++made, straight: slanted ? null : straight,
      bound: Math.hypot(e.x - from[0], e.y - from[1]) + SM_PLACE.giveUp * grows + extra
        + (slanted ? SM_PLACE.slant : 0) + SM_PLACE.offCentre * shift,
      least: 0, crosses: 0, cost: null,
    });
  };

  // On the tiles no slanted leader gets past the next tile on its side, so a text there is not
  // shifted past the end.
  const shut = (side: CalloutSide): boolean => {
    const t = STATE_TILES[abbr]!;
    const r = t.row + (side === "top" ? -1 : side === "bottom" ? 1 : 0);
    const c = t.col + (side === "left" ? -1 : side === "right" ? 1 : 0);
    return c >= 0 && c < COLS && TILE_AT.has(r * COLS + c);
  };
  interface Open { e: LeaderEnd; side: CalloutSide; text: CalloutText; extra: number; leans: boolean }
  /** Find every place whose leader is `len` long along its side's axis; false when the bounds hold none. */
  const level = ({ e, side, text, extra, leans }: Open, len: number): boolean => {
    const row = isRow(side);
    const size = row ? text.w : text.h; // across the leader
    const step = stepAt(len);
    const lo = row ? bounds.x0 : bounds.y0;
    const hi = (row ? bounds.x1 : bounds.y1) - size;
    // Along the axis the length fixes the box.
    const fixed = side === "left" ? e.x - len - 3 - text.w : side === "right" ? e.x + len + 3
      : side === "top" ? e.y - len - 3 - text.h : e.y + len + 3;
    if (hi < lo) return false;
    if (row ? fixed < bounds.y0 || fixed + text.h > bounds.y1 : fixed < bounds.x0 || fixed + text.w > bounds.x1) return false;
    const want = (row ? e.x : e.y) - size / 2;
    const at = clamp(want, lo, hi);
    const from: Pt = side === "left" ? [e.x - len, e.y] : side === "right" ? [e.x + len, e.y]
      : side === "top" ? [e.x, e.y - len] : [e.x, e.y + len];
    const to: Pt = [e.x, e.y];
    const straight: Straight = { from, to, free: free(from, to) };
    const lean = leans ? len : 0;
    if (lean === 0 && !straight.free) return true;
    const place = (v: number): void =>
      tryPlace(side, e, text, extra, len, row ? v : fixed, row ? fixed : v, Math.abs(v - want), straight);
    place(at);
    const most = Math.floor((size / 2 + lean) / step);
    for (const dir of [-1, 1]) {
      let last = at;
      for (let i = 1; i <= most; i++) {
        const v = clamp(want + dir * i * step, lo, hi);
        if (v !== last) place(v);
        if (v === (dir < 0 ? lo : hi)) break;
        last = v;
      }
    }
    return true;
  };

  const ends = endsOf(outline, abbr, f, marks, map);
  let open: Open[] = SIDES.flatMap((side) => (isRow(side) ? rows : [beside]).flatMap((text, n) =>
    ends[side].map((e) => ({ e, side, text, extra: n * SM_PLACE.wrap, leans: outline || relaxed || !shut(side) }))));
  let len: number = SM_PLACE.minLeader;
  const list: Places = {
    abbr, found: [], floor: 0,
    get(i) {
      while (i >= list.found.length) {
        if (!open.length) return null;
        const at = len;
        open = open.filter((o) => level(o, at));
        if (tried >= SM_PLACE.tries) open = [];
        len += stepAt(len);
        // No leader of this length or more costs under it.
        const floor = open.length ? len : Infinity;
        list.floor = floor;
        pending.sort((a, b) => a.bound - b.bound || a.rank - b.rank);
        const n = pending.findIndex((p) => p.bound >= floor);
        list.found.push(...(n < 0 ? pending : pending.slice(0, n)));
        pending = n < 0 ? [] : pending.slice(n);
      }
      return list.found[i]!;
    },
  };
  return list;
}

/** A callout as the others see it: its text's box and its leader. */
export type Obstacle = Pick<PlacedCallout, "box" | "from" | "to" | "dot">;
/** Whether two callouts' places get in each other's way. */
export const conflict = (a: Obstacle, b: Obstacle): boolean =>
  overlaps(grown(a.box, SM_PLACE.clear), b.box)
  || lengthInside(a.from, a.to, grown(b.box, SM_PLACE.leaderClear)) > 0
  || lengthInside(b.from, b.to, grown(a.box, SM_PLACE.leaderClear)) > 0
  || leadersClash(a, b);

/** The cheapest of `list` clear of the callouts `placed`, or null. */
export function cheapest(outline: boolean, f: MapFrame, list: Places, placed: readonly Obstacle[]): Place | null {
  let best: Place | null = null;
  for (let i = 0; ; i++) {
    // The places not found yet cost at least `floor`.
    if (best && i >= list.found.length && list.floor > best.cost! + SM_PLACE.same) break;
    const p = list.get(i);
    if (!p || (best && p.bound > best.cost! + SM_PLACE.same)) break;
    // `bound` only rises, so but for equals a later place must cross fewer states.
    const enough: number = best ? best.crosses + (p.bound <= best.bound + SM_PLACE.same ? 1 : 0) : Infinity;
    if (enough <= 0 || p.least >= enough || placed.some((q) => conflict(p, q))) continue;
    if (p.cost == null) {
      const s = p.straight;
      if (s) s.crosses ??= crossed(outline, list.abbr, f, s.from, s.to, Infinity);
      p.least = s ? s.crosses! : crossed(outline, list.abbr, f, p.from, p.to, enough);
      if (p.least >= enough) continue;
      p.crosses = p.least;
      p.cost = p.bound + SM_PLACE.cross * p.least;
    }
    if (!best || p.cost < best.cost! - SM_PLACE.same || (p.cost <= best.cost! + SM_PLACE.same && p.rank < best.rank)) best = p;
  }
  return best;
}

interface Arrangement { at: Place[]; cost: number; order: readonly number[] }
/** The arrangement of least cost over `tries`, the orders to place the callouts in, or null when none
 *  fits them all for less than `under`. `alone`: each one's cost with no other in its way, which it
 *  never beats, so an order that cannot win is dropped part way. */
function arrange(
  outline: boolean, f: MapFrame, lists: readonly Places[], alone: readonly number[], under: number, tries: readonly (readonly number[])[],
): Arrangement | null {
  let best: Arrangement | null = null;
  // `alone` can be over the least by SAME (ties), so the test leaves room for that.
  const slack = SM_PLACE.same * (lists.length + 1);
  for (const order of tries) {
    const placed: Place[] = [];
    const at: Place[] = [];
    let cost = 0;
    let rest = alone.reduce((sum, c) => sum + c, 0);
    for (const i of order) {
      if (cost + rest - slack >= Math.min(under, best ? best.cost : Infinity)) break;
      rest -= alone[i]!;
      const p = cheapest(outline, f, lists[i]!, placed);
      if (!p) break;
      placed.push(p);
      at[i] = p;
      cost += p.cost!;
    }
    if (placed.length === order.length && (!best || cost < best.cost - SM_PLACE.same)) best = { at, cost, order };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// The layout

/** What the callouts of a chart are laid out from, on a map of any size. */
export interface CalloutInputs {
  /** The map at full size, and the least scale at which room is kept free beside it. */
  natW: number;
  natH: number;
  readable: number;
  /** Each callout's text beside its state, and its texts above and below. */
  texts: Array<{ beside: CalloutText; rows: CalloutText[] }>;
  /** Every callout's state. */
  named: ReadonlySet<string>;
  /** How far the texts may pass the map's top or bottom edge. */
  tall: number;
}
export function calloutInputs(labels: readonly StatemapLabel[], layout: StatemapLayout, width: number): CalloutInputs {
  const outline = layout === "outline";
  const natW = outline ? OUTLINE_VIEWBOX.width : SM_GRID_W;
  const natH = outline ? OUTLINE_VIEWBOX.height : SM_GRID_H;
  const readable = outline ? SM_OUTLINE.minLabelScale : SM_CALLOUT.minTile / SM_GEOM.tile;
  const cap = Math.min(SM_CALLOUT.maxWidth, Math.round(width * SM_CALLOUT.maxShare));
  const wrapped = (label: StatemapLabel, w: number): CalloutText => {
    const lines = wrapCallout(label.text, w);
    return { lines, w: Math.max(...lines.map(calloutWidth)), h: lines.length * SM_CALLOUT.lineHeight };
  };
  const texts = labels.map((label) => {
    const beside = wrapped(label, cap);
    const row = wrapped(label, width);
    return { beside, rows: row.lines.length !== beside.lines.length ? [row, beside] : [row] };
  });
  const named = new Set(labels.map((l) => l.state.abbr));
  const tall = texts.reduce((sum, t) => sum + Math.max(t.beside.h, t.rows[0]!.h) + SM_CALLOUT.pad, 0);
  return { natW, natH, readable, texts, named, tall };
}

/** A placed callout. */
export const calloutAt = (label: StatemapLabel, p: Obstacle & Pick<PlacedCallout, "side" | "lines">): PlacedCallout => ({
  label, side: p.side, lines: p.lines, box: p.box,
  textX: p.side === "left" ? p.box.x1 : p.side === "right" ? p.box.x0 : (p.box.x0 + p.box.x1) / 2,
  textAnchor: p.side === "left" ? "end" : p.side === "right" ? "start" : "middle",
  from: p.from, to: p.to, dot: p.dot,
});

/** The layout of `callouts` on `map` at `frame`, both with the map's top at y 0: the frame grows by what
 *  the texts overhang the map's top and bottom edges, and everything moves down by the first. */
export function framed(
  frame: MapFrame, map: CalloutBox, placed: CalloutLayout["placed"], callouts: readonly PlacedCallout[],
): CalloutLayout {
  const up = Math.max(0, ...callouts.map((c) => -c.box.y0));
  const down = Math.max(map.y1, ...callouts.map((c) => c.box.y1));
  return {
    frame: { ...frame, top: up },
    map: { ...map, y0: map.y0 + up, y1: map.y1 + up },
    height: Math.ceil(down + up),
    placed,
    callouts: callouts.map((c) => ({
      ...c, box: { ...c.box, y0: c.box.y0 + up, y1: c.box.y1 + up },
      from: [c.from[0], c.from[1] + up], to: [c.to[0], c.to[1] + up],
    })),
  };
}

/** Lay out the `map.labels` callouts on the map at `width`, by the rule in this file's header, their
 *  offsets not applied (statemap-offsets.ts layoutCallouts does that). With no callouts the frame is
 *  the plain map's: full size and centred where the width allows, scaled to the width below that. */
export function placeCallouts(labels: readonly StatemapLabel[], layout: StatemapLayout, width: number): CalloutLayout {
  if (!labels.length) return layoutInMargins(labels, layout, width);
  const outline = layout === "outline";
  const { natW, natH, readable, texts, named, tall } = calloutInputs(labels, layout, width);
  const all = orders(labels.map((_, i) => i));

  type Solved = Arrangement & { frame: MapFrame; map: CalloutBox; l: number; r: number };
  const search = (relaxed: boolean, kCap: number): Solved | null => {
    const frameOf = (l: number, r: number): MapFrame => {
      const k = Math.min(kCap, (width - l - r) / natW);
      const w = natW * k;
      return { k, left: Math.min(Math.max((width - w) / 2, l), width - r - w), top: 0 };
    };
    // The callouts on the map with `l` and `r` px kept free beside it, and the cost with what the map
    // gives up for them; null when they do not fit, or cannot cost under `under`.
    const solve = (l: number, r: number, under: number, tries: readonly (readonly number[])[]): Solved | null => {
      const f = frameOf(l, r);
      if ((l > 0 || r > 0) && f.k < readable) return null;
      const map = { x0: f.left, y0: 0, x1: f.left + natW * f.k, y1: natH * f.k };
      const bounds = { x0: 0, y0: -tall, x1: width, y1: map.y1 + tall };
      const narrower = SM_PLACE.giveUp * natW * (frameOf(0, 0).k - f.k);
      const lists: Places[] = [];
      const alone: number[] = [];
      let least = narrower;
      if (least >= under) return null;
      for (const [i, label] of labels.entries()) {
        const list = placesOf(outline, f, label, bounds, map, texts[i]!.beside, texts[i]!.rows, named, relaxed);
        lists.push(list);
        alone.push(cheapest(outline, f, list, [])?.cost ?? Infinity);
        least += alone[i]!;
        if (least >= under) return null;
      }
      const got = arrange(outline, f, lists, alone, under - narrower, tries);
      return got && { ...got, cost: got.cost + narrower, frame: f, map, l, r };
    };
    let best: Solved | null = null;
    const consider = (l: number, r: number): void => {
      const got = solve(l, r, best ? best.cost - SM_PLACE.same : Infinity, all);
      if (got && (!best || got.cost < best.cost - SM_PLACE.same)) best = got;
    };
    const room = texts.map((t) => t.beside.w + SM_PLACE.room);
    consider(0, 0);
    for (const r of room) consider(0, r);
    for (const l of room) consider(l, 0);
    room.forEach((l, i) => room.forEach((r, j) => { if (i !== j) consider(l, r); }));
    if (!best) return null;
    // Widening.
    let s: Solved = best;
    for (let n = 0; n < 8; n++) {
      const spareL = Math.min(s.l, ...s.at.map((p) => p.box.x0));
      const spareR = Math.min(s.r, ...s.at.map((p) => width - p.box.x1));
      if (Math.max(spareL, spareR) < 1) break;
      const got = solve(Math.max(0, s.l - spareL), Math.max(0, s.r - spareR), s.cost, [s.order]);
      if (!got || got.cost >= s.cost) break;
      s = got;
    }
    return s;
  };

  let relaxed = false;
  let best = search(false, 1);
  if (!best) {
    relaxed = true;
    best = search(true, 1);
  }
  if (!best && outline && width / natW >= readable) best = search(true, SM_OUTLINE.minLabelScale * (1 - 1e-9));
  if (!best) return layoutInMargins(labels, layout, width);

  return framed(best.frame, best.map, relaxed ? "relaxed" : "clear", best.at.map((p, i) => calloutAt(labels[i]!, p)));
}
