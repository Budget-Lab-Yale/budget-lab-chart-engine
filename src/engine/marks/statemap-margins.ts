// The state map's fallback callout layout: callouts in margins outside the map, a side column or a row
// above or below. statemap-callouts.ts uses it only where its own search finds no place for every
// callout (long texts for several small states on a narrow chart), and for a map with no callouts.
import { STATE_TILES } from "../assets/us-states-tiles";
import { OUTLINE_VIEWBOX, STATE_CENTROIDS } from "../assets/us-states-outline";
import type { StatemapLabel } from "./statemap";
import {
  OUTLINE_LABEL_NUDGE, OUTLINE_OFFSHORE, SIDES, SM_CALLOUT, SM_GEOM, SM_GRID_H, SM_GRID_W, SM_OUTLINE,
  abbrW, calloutWidth, isRow, leadersClash, lengthInside, offshoreLabels, offshoreMarks, orders, overlaps, segmentsMeet, wrapCallout,
  type CalloutBox, type CalloutLayout, type CalloutSide, type MapFrame, type PlacedCallout, type Pt, type StatemapLayout,
} from "./statemap-geometry";

/** Spread boxes (`want`: the centre each wants, `h`: its extent) along a line, down a column or
 *  across a row, so none comes nearer the next than `gap`, then back from `limit`, then forward
 *  from 0: where each starts, in order. */
function stackColumn(boxes: ReadonlyArray<{ want: number; h: number }>, gap: number, limit: number): number[] {
  const tops = boxes.map((b) => b.want - b.h / 2);
  for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i]!, tops[i - 1]! + boxes[i - 1]!.h + gap);
  for (let i = tops.length - 1; i >= 0; i--) {
    const floor = i === tops.length - 1 ? limit : tops[i + 1]! - gap;
    tops[i] = Math.min(tops[i]!, floor - boxes[i]!.h);
  }
  for (let i = 0; i < tops.length; i++) tops[i] = Math.max(tops[i]!, i === 0 ? 0 : tops[i - 1]! + boxes[i - 1]!.h + gap);
  return tops;
}

/** Where a callout's leader ends on its state at frame `f`, for a callout on `side` of the map
 *  (`map`: the map's extent): `hw` px to the side of (x, y), or `hh` px above or below it, clear of
 *  the state's abbreviation; and whether a dot marks the end. A state labelled in the Atlantic is
 *  reached through its offshore label (the leader ends 3px past the label, whose own leader runs on
 *  to the state) from a side margin, and from a row where the straight line from the label's end
 *  to the row crosses no other offshore label or leader; otherwise the leader runs to the state
 *  itself, ending in a dot at its centroid (at the edge of DC's circle, with no dot). */
export interface CalloutAnchor { x: number; y: number; hw: number; hh: number; dot: boolean; lane?: boolean }
export function calloutAnchor(outline: boolean, abbr: string, f: MapFrame, side: CalloutSide, map: CalloutBox): CalloutAnchor {
  if (!outline) {
    const s = STATE_TILES[abbr]!;
    const pitch = SM_GEOM.tile + SM_GEOM.gap;
    // Beside (or below) the abbreviation, 5px (at full size) in from the tile's edge.
    const reach = (SM_GEOM.tile / 2 - 5) * f.k;
    return {
      x: f.left + (s.col * pitch + SM_GEOM.tile / 2) * f.k, y: f.top + (s.row * pitch + SM_GEOM.tile / 2) * f.k,
      hw: reach, hh: reach, dot: true,
    };
  }
  const c = STATE_CENTROIDS[abbr]!;
  const cx = f.left + c[0] * f.k;
  const cy = f.top + c[1] * f.k;
  // DC's own circle marks the end: the leader stops at its edge.
  const dc: CalloutAnchor = { x: cx, y: cy, hw: SM_OUTLINE.dcRadius, hh: SM_OUTLINE.dcRadius, dot: false };
  const off = offshoreLabels(f).get(abbr);
  if (off) {
    const end: Pt = [off[0] + abbrW(abbr) + 3, off[1]];
    if (!isRow(side)) return { x: end[0], y: end[1], hw: 0, hh: 0, dot: false };
    // From a row: the first of the label's end, the state, and a lane just right of the label's
    // column whose straight line to the row crosses no other offshore label or leader.
    const marks = offshoreMarks(f).filter((m) => m.abbr !== abbr);
    const clear = (p: Pt): boolean => {
      const row: Pt = [p[0], side === "top" ? map.y0 - 1 : map.y1 + 1];
      return marks.every((m) => lengthInside(p, row, m.box) <= 0.01 && !segmentsMeet(p, row, m.p, m.q));
    };
    if (clear(end)) return { x: end[0], y: end[1], hw: 0, hh: 0, dot: false };
    const state: CalloutAnchor = abbr === "DC" ? dc : { x: cx, y: cy, hw: 0, hh: 0, dot: true };
    if (clear([state.x, side === "top" ? state.y - state.hh : state.y + state.hh])) return state;
    const column = OUTLINE_OFFSHORE.find((c) => c.states.includes(abbr))!.states;
    const laneX = Math.max(...offshoreMarks(f).filter((m) => column.includes(m.abbr)).map((m) => m.box.x1)) + 3;
    if (clear([laneX, off[1]])) return { x: laneX, y: off[1], hw: 0, hh: 0, dot: false, lane: true };
    return state;
  }
  if (abbr === "DC") return dc;
  if (f.k < SM_OUTLINE.minLabelScale) return { x: cx, y: cy, hw: 0, hh: 0, dot: true };
  const nudge = OUTLINE_LABEL_NUDGE[abbr] ?? [0, 0];
  return {
    x: cx + nudge[0] * f.k, y: cy + nudge[1] * f.k, hw: abbrW(abbr) / 2 + 5, hh: SM_OUTLINE.fontSize / 2 + 4, dot: true,
  };
}

/** The west-coast states, whose callouts go in the left margin wherever it leaves the map readable
 *  (layoutCallouts), as the PNG's wider frame puts them, rather than in a row with a leader down
 *  over the map. Nevada and Hawaii are not among them: a leader from the left margin would cross
 *  California to Nevada, and Alaska on the outline to Hawaii. */
const WEST_COAST: ReadonlySet<string> = new Set(["WA", "OR", "CA", "AK"]);

/** The row nearer a state: `top` where its tile's centre (its centroid, on the outline) is in the
 *  map's upper half, else `bottom`. */
function nearerRow(outline: boolean, abbr: string): CalloutSide {
  const y = outline ? STATE_CENTROIDS[abbr]![1] : STATE_TILES[abbr]!.row * (SM_GEOM.tile + SM_GEOM.gap) + SM_GEOM.tile / 2;
  return y < (outline ? OUTLINE_VIEWBOX.height : SM_GRID_H) / 2 ? "top" : "bottom";
}
/** Lay out the `map.labels` callouts around the map at `width`. Each callout takes one of four
 *  margins: left or right of the map (stacked down the margin as near its state's height as it can
 *  be), or a row above or below it (across the row as near its state's x as it can be). Side
 *  margins narrow the map, which stays centred where the width allows and otherwise moves just far
 *  enough to clear them; a choice that would narrow it below its readable size (tiles under
 *  SM_CALLOUT.minTile px, an outline under SM_OUTLINE.minLabelScale) is not considered. Every
 *  choice of margins is tried (at most 4^3) and the one kept has, in turn: the fewest collisions
 *  (two leaders meeting, or one passing within a pixel of another's end dot; a leader through
 *  another callout's text or an offshore label, or across an offshore leader; two callouts' text
 *  overlapping); the fewest callouts in the row farther from their state (nearerRow); the most
 *  west-coast callouts (WEST_COAST) in the left margin; and the
 *  least leader over the map (the tiles on the tile grid, the frame on the outline), measured at
 *  full size, plus a quarter of its length off it and SM_CALLOUT.rowBias per callout in a row. The
 *  first such in the order left, right, top, bottom wins a tie. Within a margin callouts follow
 *  their states' order, unless that makes two of their leaders clash and another order does not.
 *  Where an outline still has a collision, its callouts are laid out again on a map just under
 *  SM_OUTLINE.minLabelScale, which draws no offshore labels, and that is kept if it has fewer.
 *  With no callouts the frame is the plain map's: full size and centred where the width allows,
 *  scaled to the width below that. */
export function layoutInMargins(labels: readonly StatemapLabel[], layout: StatemapLayout, width: number): CalloutLayout {
  const outline = layout === "outline";
  const natW = outline ? OUTLINE_VIEWBOX.width : SM_GRID_W;
  const natH = outline ? OUTLINE_VIEWBOX.height : SM_GRID_H;
  const plainK = Math.min(1, width / natW);
  if (!labels.length) {
    const k = plainK;
    const frame = { k, left: (width - natW * k) / 2, top: 0 };
    return { frame, map: { x0: frame.left, y0: 0, x1: frame.left + natW * k, y1: natH * k }, height: Math.ceil(natH * k), placed: "clear", callouts: [] };
  }
  const { pad, gap, rowGap, lineHeight } = SM_CALLOUT;
  const cap = Math.min(SM_CALLOUT.maxWidth, Math.round(width * SM_CALLOUT.maxShare));
  const readable = outline ? SM_OUTLINE.minLabelScale : SM_CALLOUT.minTile / SM_GEOM.tile;

  type Scored = { lay: CalloutLayout; collisions: number; westOff: number; farRows: number; cost: number };
  const attempt = (assign: readonly CalloutSide[], kCap = Infinity): Scored | null => {
    const westOff = assign.filter((side, i) => side !== "left" && WEST_COAST.has(labels[i]!.state.abbr)).length;
    const farRows = assign.filter((side, i) => isRow(side) && side !== nearerRow(outline, labels[i]!.state.abbr)).length;
    const items = labels.map((label, i) => {
      const side = assign[i]!;
      const n = assign.filter((s) => s === side).length;
      const lines = wrapCallout(label.text, isRow(side) ? (width - rowGap * (n - 1)) / n : cap);
      return { label, side, lines, w: Math.max(...lines.map(calloutWidth)), h: lines.length * lineHeight };
    });
    const gutter = (side: CalloutSide): number => {
      const ws = items.filter((it) => it.side === side).map((it) => it.w);
      return ws.length ? Math.max(...ws) + pad : 0;
    };
    const gL = gutter("left");
    const gR = gutter("right");
    const beside = gL > 0 || gR > 0;
    const k = Math.min(kCap, beside ? Math.min(1, Math.max(1, width - gL - gR) / natW) : plainK);
    if (beside && k < readable) return null;
    const height = (side: CalloutSide): number => Math.max(0, ...items.filter((it) => it.side === side).map((it) => it.h));
    const top = height("top") > 0 ? height("top") + pad : 0;
    const frameAt = (kk: number): { frame: MapFrame; map: CalloutBox } => {
      const w = natW * kk;
      const centred = (width - w) / 2;
      const l = beside ? Math.min(Math.max(centred, gL), width - gR - w) : centred;
      return { frame: { k: kk, left: l, top }, map: { x0: l, y0: top, x1: l + w, y1: top + natH * kk } };
    };
    // A row callout's lane beside the column of offshore labels must fit inside the svg: where it
    // does not, the map narrows until it does (or until it drops its offshore labels).
    const laneOut = (kk: number): boolean => {
      const { frame: fr, map: mp } = frameAt(kk);
      return items.some((it) => {
        if (!isRow(it.side)) return false;
        const a = calloutAnchor(outline, it.label.state.abbr, fr, it.side, mp);
        return a.lane === true && a.x > width - 2;
      });
    };
    if (outline && kCap === Infinity && gR === 0 && laneOut(k)) {
      let lo = 0;
      let hi = k;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (laneOut(mid)) hi = mid;
        else lo = mid;
      }
      return attempt(assign, lo);
    }
    const { frame, map } = frameAt(k);
    const { left } = frame;
    const mapW = natW * k;
    const mapBottom = top + Math.ceil(natH * k);
    const belowTop = mapBottom + pad;
    const contentH = height("bottom") > 0 ? Math.ceil(belowTop + height("bottom")) : mapBottom;
    let svgH = contentH;

    type Item = (typeof items)[number];
    type Entry = { it: Item; a: CalloutAnchor };
    const end = (a: CalloutAnchor, side: CalloutSide): Pt =>
      side === "left" ? [a.x - a.hw, a.y] : side === "right" ? [a.x + a.hw, a.y] : side === "top" ? [a.x, a.y - a.hh] : [a.x, a.y + a.hh];
    const make = (e: Entry, box: CalloutBox, textX: number, textAnchor: PlacedCallout["textAnchor"], from: Pt): PlacedCallout => ({
      label: e.it.label, side: e.it.side, lines: e.it.lines, box, textX, textAnchor, from, to: end(e.a, e.it.side), dot: e.a.dot,
    });
    // The first order of a margin's callouts whose leaders do not meet, else its states' order.
    const settle = (entries: Entry[], place: (order: Entry[]) => PlacedCallout[]): PlacedCallout[] => {
      let first: PlacedCallout[] | null = null;
      for (const order of orders(entries)) {
        const placed = place(order);
        first ??= placed;
        if (placed.every((p, i) => placed.every((q, j) => j <= i || !leadersClash(p, q)))) return placed;
      }
      return first!;
    };
    const entries = (side: CalloutSide): Entry[] => items
      .filter((it) => it.side === side)
      .map((it) => ({ it, a: calloutAnchor(outline, it.label.state.abbr, frame, side, map) }))
      .sort((p, q) => (isRow(side) ? p.a.x - q.a.x : p.a.y - q.a.y));

    const callouts: PlacedCallout[] = [];
    for (const side of ["top", "bottom"] as const) {
      const row = entries(side);
      if (!row.length) continue;
      callouts.push(...settle(row, (order) => {
        const lefts = stackColumn(order.map((e) => ({ want: e.a.x, h: e.it.w })), rowGap, width);
        return order.map((e, i) => {
          const x0 = lefts[i]!;
          const y0 = side === "top" ? top - pad - e.it.h : belowTop;
          const box = { x0, y0, x1: x0 + e.it.w, y1: y0 + e.it.h };
          const fx = Math.min(Math.max(e.a.x, box.x0), box.x1);
          return make(e, box, x0 + e.it.w / 2, "middle", [fx, side === "top" ? box.y1 + 3 : box.y0 - 3]);
        });
      }));
    }
    for (const side of ["left", "right"] as const) {
      const column = entries(side);
      if (!column.length) continue;
      const stackH = column.reduce((sum, e) => sum + e.it.h, 0) + gap * (column.length - 1);
      svgH = Math.max(svgH, Math.ceil(stackH));
      const limit = Math.max(contentH, Math.ceil(stackH));
      const tx = side === "left" ? left - pad : left + mapW + pad;
      callouts.push(...settle(column, (order) => {
        const tops = stackColumn(order.map((e) => ({ want: e.a.y, h: e.it.h })), gap, limit);
        return order.map((e, i) => {
          const y0 = tops[i]!;
          const x0 = side === "left" ? tx - e.it.w : tx;
          const box = { x0, y0, x1: x0 + e.it.w, y1: y0 + e.it.h };
          // Level with the state where the text's lines reach its height.
          const fy = Math.min(Math.max(e.a.y, y0 + lineHeight / 2), box.y1 - lineHeight / 2);
          return make(e, box, tx, side === "left" ? "end" : "start", [side === "left" ? tx + 3 : tx - 3, fy]);
        });
      }));
    }

    // Obstacles the map draws: the offshore labels and their leaders.
    const marks = outline ? offshoreMarks(frame) : [];
    // What a leader runs over: on the tile grid its tiles (not the grid's empty cells), on the
    // outline its frame.
    const pitch = (SM_GEOM.tile + SM_GEOM.gap) * k;
    const ground: CalloutBox[] = outline ? [map] : Object.values(STATE_TILES).map((s) => ({
      x0: left + s.col * pitch, y0: top + s.row * pitch, x1: left + s.col * pitch + SM_GEOM.tile * k, y1: top + s.row * pitch + SM_GEOM.tile * k,
    }));
    let collisions = 0;
    let cost = 0;
    callouts.forEach((p, i) => {
      const len = Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1]);
      const over = ground.reduce((sum, b) => sum + lengthInside(p.from, p.to, b), 0);
      cost += (over + (len - over) / 4) / k + (isRow(p.side) ? SM_CALLOUT.rowBias : 0);
      if (p.box.x0 < -0.5 || p.box.x1 > width + 0.5) collisions++;
      callouts.forEach((q, j) => {
        if (j === i) return;
        if (j > i && leadersClash(p, q)) collisions++;
        if (j > i && overlaps(p.box, q.box)) collisions++;
        if (lengthInside(p.from, p.to, q.box) > 0.01) collisions++;
      });
      for (const m of marks) {
        if (lengthInside(p.from, p.to, m.box) > 0.01) collisions++;
        if (m.abbr !== p.label.state.abbr && segmentsMeet(p.from, p.to, m.p, m.q)) collisions++;
      }
    });
    return { lay: { frame, map, height: svgH, placed: "margins", callouts }, collisions, westOff, farRows, cost };
  };

  const better = (got: Scored | null, than: Scored | null): boolean => got != null && (than == null
    || got.collisions < than.collisions || (got.collisions === than.collisions
      && (got.farRows < than.farRows || (got.farRows === than.farRows
        && (got.westOff < than.westOff || (got.westOff === than.westOff && got.cost < than.cost))))));
  const search = (kCap: number): Scored => {
    let best: Scored | null = null;
    for (let code = 0; code < SIDES.length ** labels.length; code++) {
      const assign = labels.map((_, i) => SIDES[Math.floor(code / SIDES.length ** i) % SIDES.length]!);
      const got = attempt(assign, kCap);
      if (better(got, best)) best = got;
    }
    // Every choice of rows keeps a map no larger than the plain one, so one is always readable.
    return best!;
  };
  const best = search(Infinity);
  // Where the Atlantic labels leave no arrangement free of collisions, the outline is drawn just
  // under the size at which it drops them, its callouts in rows.
  if (outline && best.collisions > 0 && best.lay.frame.k >= SM_OUTLINE.minLabelScale) {
    const small = search(SM_OUTLINE.minLabelScale * (1 - 1e-9));
    if (small.collisions < best.collisions) return small.lay;
  }
  return best.lay;
}
