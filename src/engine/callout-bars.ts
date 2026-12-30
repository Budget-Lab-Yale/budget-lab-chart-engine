// The places a waterfall's callout may take when its first one lies on a bar, within BAR_CLEAR px of one, or
// on a printed level. A callout on its own step belongs to that step's bar: it stands over or under it, past
// the level printed there, or beside it with a leader to the bar's edge, so no leader runs through the bar.
// Plain px arithmetic over a finite, ordered list, like the rest of placement, so print can repeat it.
import { calloutGlyphBox } from "./annotation-paint";
import { BAR_CLEAR } from "./bar-clear";
import { BAR_CALLOUT_GAP, CALLOUT_HALO_RIM, boxAt, shaftAt, type CalloutAnchor, type CalloutForm, type CalloutItem, type CalloutSpot } from "./callout-placement";
import type { PxBox } from "./axes";
import { TBL } from "./theme";

/** Px between two successive places further out. */
const STEP = 4;
/** A callout further than this from its place at the bar's end has a leader to it, or, past a level, is not offered. */
const PLAIN_MAX = 40;
// Soft costs, in px of distance.
/** Per line the narrow wrapping has over the wide one. */
const COST_LINE = 2;
/** Flush with one side of its bar instead of centred on it. */
const COST_FLUSH = 6;
/** At the bar's other end. */
const COST_OTHER_END = 20;
/** Beside the bar. */
const COST_BESIDE = 28;
/** With a leader. */
const COST_LEADER = 8;

/** A callout's text wrapped one way, measured for placement. */
export function calloutForm(lines: string[]): CalloutForm {
  const g = calloutGlyphBox(lines, 0, 0, "middle", TBL.size.annotation);
  return { lines, w: g.x1 - g.x0, up: -g.y0, down: g.y1, rows: lines.length };
}

export interface OwnBar {
  /** Its bar as painted, svg px. */
  box: PxBox;
  /** The callout's `dy` past the level printed at this end, measured from the end; null where none is. */
  pastLevel: (end: "top" | "bottom", form: CalloutForm) => number | null;
  /** The end the callout is at. */
  end: "top" | "bottom";
}

/**
 * The places for a callout at (`c.x`, `c.y`) on its own bar, in order, for each of `forms` in turn (the wide
 * wrapping first):
 * 1. at its own end of the bar, then at the other end: BAR_CALLOUT_GAP px off it, or past the level there,
 *    then every STEP px further out; at each distance centred on the bar, then flush with its left side, then
 *    with its right. No leader up to PLAIN_MAX px; past that centred only, with a leader to the bar's end, and
 *    none past a level. With `leader` "always" every place without a level has one, centred only.
 * 2. right of the bar, then left, level with the point, from the least distance that leaves a shaft, every
 *    STEP px to the frame's edge, its leader level to the bar's side ("never": one place, BAR_CLEAR px off).
 */
export function ownBarSpots(c: Omit<CalloutItem, "spots">, bar: OwnBar, forms: CalloutForm[], leader: "always" | "far" | "never", frame: PxBox): CalloutSpot[] {
  const out: CalloutSpot[] = [];
  const { box } = bar;
  const mid = (box.x0 + box.x1) / 2;
  const item = c as CalloutItem;
  const inside = (s: CalloutSpot): boolean => {
    const b = boxAt(item, s);
    return b.x0 >= frame.x0 - 1e-6 && b.x1 <= frame.x1 + 1e-6 && b.y0 >= frame.y0 - 1e-6 && b.y1 <= frame.y1 + 1e-6;
  };
  /** Moved across into the frame, where it is no wider than that. */
  const slid = (s: CalloutSpot): CalloutSpot => {
    const b = boxAt(item, s);
    return { ...s, dx: s.dx + (b.x0 < frame.x0 ? frame.x0 - b.x0 : b.x1 > frame.x1 ? frame.x1 - b.x1 : 0) };
  };
  for (const form of forms) {
    const lines = COST_LINE * (form.rows - forms[0]!.rows);
    for (const end of [bar.end, bar.end === "top" ? "bottom" : "top"] as const) {
      const edge = (end === "top" ? box.y0 : box.y1) - c.y;
      const away = end === "top" ? -1 : 1;
      const past = bar.pastLevel(end, form);
      const from = past ?? away * (BAR_CALLOUT_GAP + (end === "top" ? form.down : form.up));
      const base = lines + (end === bar.end ? 0 : COST_OTHER_END);
      for (let d = 0; d <= frame.y1 - frame.y0; d += STEP) {
        const far = d > PLAIN_MAX;
        if (far && past != null) break;
        const joined = past == null && (leader === "always" || (far && leader === "far"));
        if (far && !joined) break;
        const at = (dx: number, anchor: CalloutAnchor, soft: number): CalloutSpot =>
          slid({ dx, dy: edge + from + away * d, anchor, leader: joined, soft: base + d + soft, form, to: { x: mid - c.x, y: edge } });
        const centred = at(mid - c.x, "middle", joined ? COST_LEADER : 0);
        if (!inside(centred) && form.w + 2 * CALLOUT_HALO_RIM <= frame.x1 - frame.x0) break;
        const spots = joined ? [centred] : [centred, at(box.x0 - c.x, "start", COST_FLUSH), at(box.x1 - c.x, "end", COST_FLUSH)];
        out.push(...spots.filter((s) => inside(s) && (!joined || shaftAt(item, s))));
      }
    }
    for (const side of [1, -1] as const) {
      const edge = (side > 0 ? box.x1 : box.x0) - c.x;
      // Level with the point, held inside the frame, and on the bar's side.
      const y = Math.min(Math.max(c.y, frame.y0 + form.up + CALLOUT_HALO_RIM), frame.y1 - form.down - CALLOUT_HALO_RIM);
      if (y < box.y0 || y > box.y1) continue;
      for (let d = 0; d <= frame.x1 - frame.x0; d += STEP) {
        const off = CALLOUT_HALO_RIM + (leader === "never" ? BAR_CLEAR : BESIDE_MIN) + d;
        const s: CalloutSpot = {
          dx: edge + side * off, dy: y - c.y, anchor: side > 0 ? "start" : "end", leader: leader !== "never",
          soft: lines + COST_BESIDE + off, form, to: { x: edge, y: y - c.y },
        };
        if (!inside(s)) break;
        out.push(s);
        if (leader === "never") break;
      }
    }
  }
  return out;
}
/** Px from a bar's side to the halo of a label beside it: 2px of air and the shortest shaft worth drawing. */
const BESIDE_MIN = 2 + 4;
