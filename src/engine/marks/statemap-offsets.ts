// An author's `dx` and `dy` on a state map's callouts (`map.labels`; px of the chart, dx positive to the
// right, dy positive UP, as on `annotations.points`). Print applies the same rule (latex-templates,
// lua/tblchart_statemap_tuck.lua, OFFSETS), and one spec should land on the same px in both, so a change
// here is a change there.
//
// THE RULE. The search of statemap-callouts.ts runs first, as if no callout had an offset, so the place
// an offset counts from does not depend on it: 1px more moves the text 1px. Then:
//   Move       the text goes by (dx, -dy) from there, its wrap and alignment kept. None of the search's
//              clearances is asked of it.
//   Room       above and below, the frame grows or shrinks to hold the map and every text. Where a moved
//              text passes the chart's left or right edge, the map narrows, no more than it must and
//              never under its readable size, each text keeping its distance from its leader's end; the
//              map stays where it was, or as near as leaves the room. Where that cannot make the room the
//              map keeps its size and the text is held at the edge.
//   Leader     to the same end on the state while the text lies wholly on that side of the end and the
//              leader leans at most 45 degrees. Else the shortest leader from any side the text lies on
//              wholly to an end for that side (past an Atlantic label, at most 45 degrees off level).
//              With none, the text covers its state: no leader and no dot.
//   Others     those with an offset are placed first and are fixed. One without that is still clear of
//              them stays exactly where the search put it. One that is not, and every one when the map
//              narrowed, goes to its cheapest place on this map clear of all already placed (then the
//              relaxed pass's), in the entries' order; with none, it stays.
//   Plate      a text on, or within `touch` of, anything the map draws gets a white plate: its box,
//              `plate` more on every side, cut at the frame, over the map and under every callout. A
//              text the search placed is clear of all of these and has none, but for the fallback
//              margins'.
import { STATE_CENTROIDS } from "../assets/us-states-outline";
import { STATE_TILES } from "../assets/us-states-tiles";
import { US_STATES } from "../us-states";
import type { StatemapLabel } from "./statemap";
import {
  SM_PLACE, abbrBox, calloutAt, calloutInputs, cheapest, conflict, covered, endsOf, framed, leaderStart, placeCallouts, placesOf, tileBox,
  type CalloutInputs, type LeaderEnd,
} from "./statemap-callouts";
import {
  CAP_CENTRE, SIDES, SM_GEOM, SM_OUTLINE, abbrW, isRow, lengthInside, offshoreMarks, overlaps,
  type CalloutBox, type CalloutLayout, type CalloutSide, type MapFrame, type PlacedCallout, type Pt, type StatemapLayout,
} from "./statemap-geometry";

/** How far a plate reaches past its text on every side, px (as far as its leader starts), and how near
 *  the map a text counts as on it (a glyph's ink may pass its advance by a hair). */
const PLATE = { plate: 3, touch: 1 } as const;

const grown = (b: CalloutBox, by: number): CalloutBox => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by });
const shifted = (b: CalloutBox, x: number, y: number): CalloutBox => ({ x0: b.x0 + x, y0: b.y0 + y, x1: b.x1 + x, y1: b.y1 + y });

/** Lay out the `map.labels` callouts on the map at `width`: the search's places (placeCallouts), then
 *  their offsets, by the rule in this file's header. */
export function layoutCallouts(labels: readonly StatemapLabel[], layout: StatemapLayout, width: number): CalloutLayout {
  const lay = placeCallouts(labels, layout, width);
  if (!labels.some((l) => l.dx || l.dy)) return lay;
  return withOffsets(lay, labels, layout === "outline", width, calloutInputs(labels, layout, width));
}

/** The leader from box `b` to the end `e`, or null when the box does not lie wholly on `side` of it: its
 *  start, its length, and whether it leans at most 45 degrees. */
function leaderFrom(b: CalloutBox, e: LeaderEnd, side: CalloutSide): { from: Pt; len: number; level: boolean } | null {
  const from = leaderStart(side, b, e);
  const [x, y] = from;
  const along = side === "left" ? e.x - x : side === "right" ? x - e.x : side === "top" ? e.y - y : y - e.y;
  if (along <= 0) return null;
  return { from, len: Math.hypot(x - e.x, y - e.y), level: Math.abs(isRow(side) ? x - e.x : y - e.y) <= along + 1e-6 };
}

/** The plate under text box `b` on the map drawn at `f`, and the states whose abbreviation it meets (its
 *  width by the height of its capitals); null where `b` meets nothing the map draws. */
function plateOf(outline: boolean, f: MapFrame, b: CalloutBox, width: number, height: number): { box: CalloutBox; names: string[] } | null {
  const plate = grown(b, PLATE.plate);
  const text = grown(b, PLATE.touch);
  const names = new Set<string>();
  let meets = covered(outline, f, text);
  const name = (abbr: string, at: CalloutBox, size: number): void => {
    const x = (at.x0 + at.x1) / 2;
    const y = (at.y0 + at.y1) / 2;
    const hw = ((abbrW(abbr) / SM_OUTLINE.fontSize) * size) / 2;
    const hh = CAP_CENTRE * size;
    const n = { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
    if (overlaps(plate, n)) names.add(abbr);
    meets ||= overlaps(text, n);
  };
  if (outline) {
    for (const m of offshoreMarks(f)) {
      name(m.abbr, m.box, SM_OUTLINE.fontSize);
      meets ||= lengthInside(m.p, m.q, text) > 0;
    }
    const c = STATE_CENTROIDS.DC!;
    const [x, y, r] = [f.left + c[0] * f.k, f.top + c[1] * f.k, SM_OUTLINE.dcRadius];
    meets ||= overlaps(text, { x0: x - r, y0: y - r, x1: x + r, y1: y + r });
    if (f.k >= SM_OUTLINE.minLabelScale) {
      for (const s of US_STATES) {
        const a = abbrBox(s.abbr, f);
        if (a) name(s.abbr, a, SM_OUTLINE.fontSize);
      }
    }
  } else {
    for (const [abbr, t] of Object.entries(STATE_TILES)) name(abbr, tileBox(t, f), SM_GEOM.fontSize * f.k);
  }
  if (!meets) return null;
  return {
    box: { x0: Math.max(0, plate.x0), y0: Math.max(0, plate.y0), x1: Math.min(width, plate.x1), y1: Math.min(height, plate.y1) },
    names: US_STATES.filter((s) => names.has(s.abbr)).map((s) => s.abbr),
  };
}

/** The search's layout `lay` with the offsets of `labels` applied. */
function withOffsets(lay: CalloutLayout, labels: readonly StatemapLabel[], outline: boolean, width: number, inputs: CalloutInputs): CalloutLayout {
  const { natW, natH, readable, texts, named, tall } = inputs;
  // The search's frame, measured from the map's top.
  const down = lay.map.y0;
  const f0: MapFrame = { k: lay.frame.k, left: lay.frame.left, top: 0 };
  const mapAt = (f: MapFrame): CalloutBox => ({ x0: f.left, y0: 0, x1: f.left + natW * f.k, y1: natH * f.k });
  const ends = (abbr: string, f: MapFrame, all: boolean): Record<CalloutSide, LeaderEnd[]> =>
    endsOf(outline, abbr, f, outline ? offshoreMarks(f) : [], mapAt(f), all);

  interface Item {
    c: PlacedCallout; // as the search placed it
    label: number; // its index in `labels`
    dx: number;
    dy: number; // positive down, as y is
    moved: boolean;
    box: CalloutBox;
    at: Pt; // its leader's end
    end: number; // which of its side's ends that is, or -1: the fallback margins have others
  }
  const items = lay.callouts.map((c): Item => {
    const dx = c.label.dx ?? 0;
    const dy = -(c.label.dy ?? 0);
    const at: Pt = [c.to[0], c.to[1] - down];
    return {
      c, label: labels.indexOf(c.label), dx, dy, moved: dx !== 0 || dy !== 0, box: shifted(c.box, 0, -down), at,
      end: ends(c.label.state.abbr, f0, true)[c.side].findIndex((e) => Math.hypot(e.x - at[0], e.y - at[1]) < 1e-6),
    };
  });
  /** The end of an item's leader at frame `f`: the same one, or else the same point of the map. */
  const endAt = (it: Item, f: MapFrame): LeaderEnd => {
    if (it.end >= 0) return ends(it.c.label.state.abbr, f, true)[it.c.side][it.end]!;
    const s = f.k / f0.k;
    return { x: f.left + (it.at[0] - f0.left) * s, y: it.at[1] * s, dot: it.c.dot };
  };
  const boxAt = (it: Item, f: MapFrame): CalloutBox => {
    const e = endAt(it, f);
    return shifted(it.box, e.x - it.at[0] + it.dx, e.y - it.at[1] + it.dy);
  };

  // Room at the sides: the least and the greatest `left` that hold every text on a map at scale k.
  const room = (k: number): { lo: number; hi: number; fits: boolean } => {
    let lo = 0;
    let hi = width - natW * k;
    for (const it of items) {
      const b = boxAt(it, { k, left: 0, top: 0 });
      if (b.x1 - b.x0 > width) continue;
      lo = Math.max(lo, -b.x0);
      hi = Math.min(hi, width - b.x1);
    }
    return { lo, hi, fits: lo <= hi + 1e-6 };
  };
  let f = f0;
  const out = items.some((it) => {
    const b = boxAt(it, f0);
    return it.moved && (b.x0 < -1e-6 || b.x1 > width + 1e-6);
  });
  if (out) {
    let k = f0.k;
    let r = room(k);
    if (!r.fits && k > readable && room(readable).fits) {
      let small: number = readable;
      let large = k;
      for (let i = 0; i < 40; i++) {
        const mid = (small + large) / 2;
        if (room(mid).fits) small = mid;
        else large = mid;
      }
      k = small;
      r = room(k);
    }
    if (r.fits) f = { k, left: Math.max(r.lo, Math.min(f0.left, Math.max(r.lo, r.hi))), top: 0 };
  }

  const map = mapAt(f);
  /** An item's callout with its text at `b`. */
  const setAt = (it: Item, b: CalloutBox): PlacedCallout => {
    const { c } = it;
    let to = endAt(it, f);
    const own = leaderFrom(b, to, c.side);
    let from: Pt | null = own?.level ? own.from : null;
    if (!from) {
      let best = Infinity;
      const other = ends(c.label.state.abbr, f, false);
      for (const side of SIDES) {
        for (const e of other[side]) {
          const l = leaderFrom(b, e, side);
          if (!l || (e.label && !l.level) || l.len >= best - SM_PLACE.same) continue;
          from = l.from;
          to = e;
          best = l.len;
        }
      }
    }
    const text = { ...c, box: b, textX: c.textX + b.x0 - it.box.x0 };
    if (from) return { ...text, from, to: [to.x, to.y], dot: to.dot };
    const mid: Pt = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return { ...text, from: mid, to: mid, dot: false, bare: true };
  };

  const done: PlacedCallout[] = [];
  const placed: PlacedCallout[] = [];
  const put = (n: number, c: PlacedCallout): void => {
    done[n] = c;
    placed.push(c);
  };
  const held: Array<{ label: StatemapLabel; by: number }> = [];
  items.forEach((it, n) => {
    if (!it.moved) return;
    const b = boxAt(it, f);
    const w = b.x1 - b.x0;
    const x0 = Math.max(0, Math.min(b.x0, width - w));
    if (Math.abs(x0 - b.x0) > 0.5) held.push({ label: it.c.label, by: Math.abs(x0 - b.x0) });
    put(n, setAt(it, { ...b, x0, x1: x0 + w }));
  });
  const fixed = [...placed];
  const again: Array<{ n: number; it: Item; same: PlacedCallout | null }> = [];
  items.forEach((it, n) => {
    if (it.moved) return;
    const same = f === f0 ? { ...it.c, box: it.box, from: [it.c.from[0], it.c.from[1] - down] as Pt, to: it.at } : null;
    if (same && !fixed.some((p) => conflict(same, p))) put(n, same);
    else again.push({ n, it, same });
  });
  again.sort((a, b) => a.it.label - b.it.label);
  const bounds = { x0: 0, y0: -tall, x1: width, y1: map.y1 + tall };
  for (const { n, it, same } of again) {
    const label = labels[it.label]!;
    const { beside, rows } = texts[it.label]!;
    const find = (relaxed: boolean): PlacedCallout | null => {
      const p = cheapest(outline, f, placesOf(outline, f, label, bounds, map, beside, rows, named, relaxed), placed);
      return p && calloutAt(label, p);
    };
    put(n, find(false) ?? find(true) ?? same ?? setAt(it, boxAt(it, f)));
  }

  const got = framed(f, map, lay.placed, done);
  const covers: Array<readonly [StatemapLabel, StatemapLabel]> = [];
  got.callouts.forEach((p, n) => got.callouts.forEach((q, m) => {
    // A pair is named once.
    if (items[n]!.moved && m !== n && (m > n || !items[m]!.moved) && overlaps(p.box, q.box)) covers.push([p.label, q.label]);
  }));
  const plates = got.callouts.flatMap((c) => {
    const p = plateOf(outline, got.frame, c.box, width, got.height);
    return p ? [{ label: c.label, ...p }] : [];
  });
  return { ...got, offsets: { held, covers, plates } };
}
