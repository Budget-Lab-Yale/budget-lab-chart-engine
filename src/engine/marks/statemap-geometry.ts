// The state map's geometry, shared by its drawing (statemap.ts) and by the two callout searches
// (statemap-callouts.ts, statemap-margins.ts): sizes, frames, the outline's Atlantic labels, a
// callout's text, and the segment and box tests both searches use.
import { TBL } from "../theme";
import { STATE_CENTROIDS, STATE_PATHS } from "../assets/us-states-outline";
import { measuredLabelWidth } from "../axes";
import type { StatemapLabel } from "./statemap";

/** Tile geometry at full size: a 40px tile, 2px between tiles, 12 columns by 8 rows. A chart
 *  narrower than the grid scales all of it down alike. */
export const SM_GEOM = { tile: 40, gap: 2, cols: 12, rows: 8, fontSize: 13, fontWeight: 500, radius: 2 } as const;
/** The grid's full-size extent. */
export const SM_GRID_W = SM_GEOM.cols * SM_GEOM.tile + (SM_GEOM.cols - 1) * SM_GEOM.gap;
export const SM_GRID_H = SM_GEOM.rows * SM_GEOM.tile + (SM_GEOM.rows - 1) * SM_GEOM.gap;
/** Baseline below a box's centre that centres Figtree's cap height (0.7 em) in it. */
export const CAP_CENTRE = 0.35;

/** Outline geometry. The map is the outline asset's 975 x 610 frame, at full size where the width
 *  allows and scaled down below that. Each state's abbreviation is `fontSize` px whatever the scale
 *  (shrinking it with the map made it unreadable on a card), and none is drawn on a map drawn at
 *  under `minLabelScale` of full size (about 439px wide), where they no longer fit their states.
 *  States meet along a white `border`. DC is a circle `dcRadius` px in radius at its centroid. */
export const SM_OUTLINE = {
  fontSize: 10, fontWeight: 500, minLabelScale: 0.45, border: 0.75, dcRadius: 3,
  /** Distance between the baselines of two stacked offshore abbreviations, px. */
  offshorePitch: 14,
} as const;

/** Abbreviation offsets, in outline-frame units, from the state's area centroid, for the states
 *  whose centroid reads badly: Michigan's falls in Lake Michigan between its two peninsulas,
 *  Florida's on the Gulf coast of the peninsula's neck and Louisiana's on its southern marshes. */
export const OUTLINE_LABEL_NUDGE: Readonly<Record<string, readonly [number, number]>> = {
  MI: [12, 18],
  FL: [12, 4],
  LA: [-8, -6],
};

/** The states too small to hold their abbreviation, labelled in the Atlantic instead: two stacked
 *  columns, each a fixed start point in outline-frame units and its states top to bottom (in their
 *  centroids' order, so the leaders do not cross), `SM_OUTLINE.offshorePitch` px apart. A thin
 *  leader runs from each label to its state's centroid. DC's is the label "DC" outside the coast. */
export const OUTLINE_OFFSHORE: ReadonlyArray<{ readonly x: number; readonly y: number; readonly states: readonly string[] }> = [
  { x: 938, y: 132, states: ["VT", "NH", "MA", "RI", "CT"] },
  { x: 885, y: 232, states: ["NJ", "DE", "MD", "DC"] },
];

/** `map.labels` callouts, in the house callout style (annotation size and weight, heading ink, a
 *  white halo, a 1px leader ending in a `dotRadius` dot). A text beside its state wraps at `maxWidth`
 *  px, or `maxShare` of the chart's width where that is less. No room is kept free beside a map where
 *  that would shrink it below its readable size (tiles under `minTile` px; an outline under
 *  SM_OUTLINE.minLabelScale). `pad` is also how far a row's text may stand past the map's edge beyond
 *  its own height. `gap`, `rowGap` and `rowBias` are the fallback margins' (statemap-margins.ts): between
 *  callouts stacked in a side margin, between those in a row, and a row's extra cost, in full-size px,
 *  over a side margin. */
export const SM_CALLOUT = {
  fontSize: TBL.size.annotation, fontWeight: 600, lineHeight: 13, gap: 6, pad: 14, maxWidth: 140, maxShare: 0.2,
  dotRadius: 2.5, minTile: 28, rowGap: 12, rowBias: 4,
} as const;

/** The layout a statemap draws. */
export type StatemapLayout = "tiles" | "outline";

/** A callout's text width (px): Figtree's weight-500 advances, widened for the callout's 600. */
export const calloutWidth = (text: string): number => measuredLabelWidth(text, SM_CALLOUT.fontSize) * 1.04;

/** A callout's lines: its text word-wrapped to `maxW` (a single longer word keeps its own line);
 *  a "\n" in the text is a hard break. */
export function wrapCallout(text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const trial = cur ? `${cur} ${w}` : w;
      if (!cur || calloutWidth(trial) <= maxW) cur = trial;
      else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Where the map is drawn: at `k` of full size, its frame's top left corner at (left, top). */
export interface MapFrame { k: number; left: number; top: number }
export type Pt = readonly [number, number];
/** A box, px: x0 to x1 across, y0 to y1 down. */
export interface CalloutBox { x0: number; y0: number; x1: number; y1: number }

export const abbrW = (a: string): number => measuredLabelWidth(a, SM_OUTLINE.fontSize);

const RINGS = new Map<string, readonly (readonly Pt[])[]>();
/** A state's outline as its rings of points, outline-frame units. */
export function ringsOf(abbr: string): readonly (readonly Pt[])[] {
  let rings = RINGS.get(abbr);
  if (!rings) {
    rings = STATE_PATHS[abbr]!.split("M").filter(Boolean).map((ring) =>
      ring.replace("Z", "").split("L").map((p): Pt => p.split(",").map(Number) as unknown as Pt));
    RINGS.set(abbr, rings);
  }
  return rings;
}

/** The outline's offshore labels at frame `f`: each state's label start (its text's x, its centre's
 *  y). None on a map drawn under SM_OUTLINE.minLabelScale, which draws none. */
export function offshoreLabels(f: MapFrame): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (f.k < SM_OUTLINE.minLabelScale) return out;
  for (const col of OUTLINE_OFFSHORE) {
    const x0 = f.left + col.x * f.k;
    const y0 = f.top + col.y * f.k;
    col.states.forEach((a, i) => out.set(a, [x0, y0 + i * SM_OUTLINE.offshorePitch]));
  }
  return out;
}

/** An offshore label's box (its pointer box) and the start of its leader. */
const offshoreBox = (a: string, [lx, ly]: readonly [number, number]): CalloutBox => {
  const fs = SM_OUTLINE.fontSize;
  return { x0: lx - 2, y0: ly - fs / 2 - 1, x1: lx + abbrW(a) + 2, y1: ly + fs / 2 + 1 };
};

/** The offshore labels drawn at frame `f`, each with its box and its leader (from 3px before the
 *  label to the state's centroid). */
export interface OffshoreMark { abbr: string; box: CalloutBox; p: Pt; q: Pt }
export function offshoreMarks(f: MapFrame): OffshoreMark[] {
  return [...offshoreLabels(f)].map(([abbr, at]) => {
    const c = STATE_CENTROIDS[abbr]!;
    return { abbr, box: offshoreBox(abbr, at), p: [at[0] - 3, at[1]] as Pt, q: [f.left + c[0] * f.k, f.top + c[1] * f.k] as Pt };
  });
}

/** The side of its leader's end a callout is on (in the fallback, the margin it is in). */
export type CalloutSide = "left" | "right" | "top" | "bottom";
export const SIDES: readonly CalloutSide[] = ["left", "right", "top", "bottom"];
export const isRow = (s: CalloutSide): boolean => s === "top" || s === "bottom";
/** A leader's nearest approach to point `c`, px. */
function distanceTo(c: Pt, p: Pt, q: Pt): number {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / l2)) : 0;
  return Math.hypot(c[0] - p[0] - t * dx, c[1] - p[1] - t * dy);
}
type LeaderLine = Pick<PlacedCallout, "from" | "to" | "dot">;
/** Whether two callouts' leaders get in each other's way: they meet, or one passes within a pixel
 *  of the other's end dot. */
export const leadersClash = (p: LeaderLine, q: LeaderLine): boolean =>
  segmentsMeet(p.from, p.to, q.from, q.to)
  || (q.dot && distanceTo(q.to, p.from, p.to) < SM_CALLOUT.dotRadius + 1)
  || (p.dot && distanceTo(p.to, q.from, q.to) < SM_CALLOUT.dotRadius + 1);

/** One callout, placed: the side of its state it is on, its lines, its text box, where its text is anchored, and its
 *  leader from `from` (3px off the box's edge facing its state) to `to` (on the state). */
export interface PlacedCallout {
  label: StatemapLabel;
  side: CalloutSide;
  lines: string[];
  box: CalloutBox;
  textX: number;
  textAnchor: "start" | "middle" | "end";
  from: Pt;
  to: Pt;
  dot: boolean;
  /** Its text, moved by its author, covers its state: no leader and no dot is drawn. */
  bare?: true;
}

/** What an author's `dx` and `dy` did to a layout (statemap-offsets.ts). */
export interface CalloutOffsets {
  /** Texts held at the chart's edge, and how many px short of their offset. */
  held: Array<{ label: StatemapLabel; by: number }>;
  /** Pairs whose texts overlap, the moved one first. */
  covers: Array<readonly [StatemapLabel, StatemapLabel]>;
  /** The white plate under each text that lies on the map, and the states whose abbreviation it meets. */
  plates: Array<{ label: StatemapLabel; box: CalloutBox; names: string[] }>;
}

/** The map's frame, the svg's height, and the callouts placed on the map. */
export interface CalloutLayout {
  frame: MapFrame;
  /** The map's own extent: the full frame (natural size times k), tiles' empty corners included. */
  map: CalloutBox;
  height: number;
  /** How the callouts were placed: `clear` by the whole rule, `relaxed` with leaders let across what
   *  the rule keeps them off, `margins` by the fallback (statemap-callouts.ts). */
  placed: "clear" | "relaxed" | "margins";
  callouts: PlacedCallout[];
  /** Set where a callout has a `dx` or `dy` other than 0. */
  offsets?: CalloutOffsets;
}

const cross = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Whether segments pq and rs meet (touching counts). */
export function segmentsMeet(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const d1 = cross(r, s, p);
  const d2 = cross(r, s, q);
  const d3 = cross(p, q, r);
  const d4 = cross(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (a: Pt, b: Pt, c: Pt): boolean =>
    Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
  return (d1 === 0 && on(r, s, p)) || (d2 === 0 && on(r, s, q)) || (d3 === 0 && on(p, q, r)) || (d4 === 0 && on(p, q, s));
}
/** The length of segment pq inside box `b` (Liang-Barsky clipping). The callout search asks this
 *  hundreds of thousands of times, so it allocates nothing. */
export function lengthInside(p: Pt, q: Pt, b: CalloutBox): number {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let t0 = 0;
  let t1 = 1;
  for (let edge = 0; edge < 4; edge++) {
    const pp = edge === 0 ? -dx : edge === 1 ? dx : edge === 2 ? -dy : dy;
    const qq = edge === 0 ? p[0] - b.x0 : edge === 1 ? b.x1 - p[0] : edge === 2 ? p[1] - b.y0 : b.y1 - p[1];
    if (pp === 0) {
      if (qq < 0) return 0;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) {
      if (r > t1) return 0;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return 0;
      if (r < t1) t1 = r;
    }
  }
  return t1 > t0 ? (t1 - t0) * Math.hypot(dx, dy) : 0;
}
export const overlaps = (a: CalloutBox, b: CalloutBox): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The orders of `items`, the given order first. */
export function orders<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [first, ...rest]));
}
