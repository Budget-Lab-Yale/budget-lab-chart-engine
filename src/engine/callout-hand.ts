// Callouts their author placed (`dx`, `dy` or `position`): where the label stands and the leader it draws,
// in svg px. Read by the drawing (assemble-plot.ts) and by the layout of a bar chart's callouts (pane.ts),
// which keeps clear of both.
import { MARK_POINT_R } from "./theme";
import type { PointCallout } from "../spec/types";
import type { PxBox } from "./axes";
import type { MarkerReach } from "./marks/point";
import { calloutDrawnBox, calloutGlyphBox, calloutLineWidth } from "./annotation-paint";
import { HOUSE_FACE, faceOf, type CalloutFace } from "./callout-face";
import { boxesMeet, leaderLabelInset, shiftIntoFrame, type CalloutAnchor, type Seg } from "./callout-placement";

// A callout that draws a connector sits 12px above its point, not the 28 it used to: the 1.14.0
// visual review read labels that far out as floating free of any point, and the research
// consensus (ggrepel, cartographic leader-line practice) is a label CLOSE to its point with a
// short leader only when something pushed it away. The no-connector default (6, below) is
// deliberately untouched — two published figures render on it.
const LABEL_CONNECTOR_DY = 12;
// The leader stops MARK_POINT_R + 2 px short of the point CENTRE, so 2px of white separates its
// end from the scatter marker's outline. The old `insetEnd: 4` was SHORTER than the 4.6px marker
// radius, so the line ended underneath the dot and read as touching it. One inset for every chart
// type, including those with no marker at the point (a line vertex): there the leader simply
// stops a hair short of the vertex, which reads the same.
export const LEADER_END_INSET = MARK_POINT_R + 2;
// A `position` callout's glyphs stop this far beyond its marker on the side they face: the marker's
// reach there (its symbol at the radius drawn, never less than the scatter radius, MARK_POINT_R),
// plus POSITION_AIR. On a round scatter marker, or none, that is 6.6px from the point's centre, the
// clearance auto-placement keeps between a label and a callout's marker (LEADER_END_INSET); the
// label's 1.5px halo then ends 0.5px clear of the marker.
export const POSITION_AIR = 2;
const REACH_KEY = { above: "up", below: "down", left: "left", right: "right" } as const;
export type PositionSide = NonNullable<PointCallout["position"]>;
const OPPOSITE_SIDE: Record<PositionSide, PositionSide> = { above: "below", below: "above", left: "right", right: "left" };
export const markerReachOn = (reach: MarkerReach | undefined, side: PositionSide): number =>
  Math.max(MARK_POINT_R, reach ? reach[REACH_KEY[side]] : 0);

/** A point callout's label offset (px, SVG-down) when nothing auto-placed it. At another size than the usual
 *  one it moves by what its text, `lines` lines, reaches further below its middle, so its last line ends where it
 *  would at the usual size. */
export const defaultDy = (p: PointCallout, lines = 1): number =>
  p.dy != null ? -p.dy : (p.connector ? -LABEL_CONNECTOR_DY : -6) - (faceOf(p).size - HOUSE_FACE.size) * (lines / 2 + 0.03);
export const anchorOf = (dx: number): CalloutAnchor => (dx < 0 ? "end" : dx > 0 ? "start" : "middle");

/** The frame hold: the shift that brings a callout's drawn text, at (`x`, `y`) svg px with this
 *  anchor, inside the plot frame (shiftIntoFrame). [0, 0] without the px geometry. */
export const holdShift = (lines: string[], x: number, y: number, anchor: CalloutAnchor, frame: PxBox | null, face: CalloutFace = HOUSE_FACE): [number, number] =>
  frame ? shiftIntoFrame(calloutDrawnBox(lines, x, y, anchor, face.size, face.rim), frame) : [0, 0];

/** A label on one side of its point: its glyphs' near edge POSITION_AIR px beyond the marker's reach on
 *  that side, centred on the point along the other axis (left/right: Plot's middle line anchor on the
 *  point, the text anchored by the edge facing it). */
export function sideOffset(side: PositionSide, lines: string[], reach: MarkerReach | undefined, face: CalloutFace = HOUSE_FACE): [number, number] {
  const gap = markerReachOn(reach, side) + POSITION_AIR;
  if (side === "right") return [gap, 0];
  if (side === "left") return [-gap, 0];
  const g = calloutGlyphBox(lines, 0, 0, "middle", face.size);
  return [0, side === "above" ? -gap - g.y1 : gap - g.y0];
}

/** Whether a label at (`dx`, `dy`) from its point, held inside the frame, covers the marker there. */
function coversMarker(at: [number, number] | null, [dx, dy]: [number, number], lines: string[], reach: MarkerReach | undefined, frame: PxBox | null, face: CalloutFace): boolean {
  if (at == null) return false;
  const [sx, sy] = holdShift(lines, at[0] + dx, at[1] + dy, anchorOf(dx), frame, face);
  const b = calloutDrawnBox(lines, at[0] + dx + sx, at[1] + dy + sy, anchorOf(dx), face.size, face.rim);
  if (reach == null || reach.round) {
    const nx = Math.min(Math.max(at[0], b.x0), b.x1);
    const ny = Math.min(Math.max(at[1], b.y0), b.y1);
    return Math.hypot(nx - at[0], ny - at[1]) < markerReachOn(reach, "above");
  }
  // A symbol: the box its reach spans.
  return (
    b.x0 < at[0] + markerReachOn(reach, "right") &&
    b.x1 > at[0] - markerReachOn(reach, "left") &&
    b.y0 < at[1] + markerReachOn(reach, "below") &&
    b.y1 > at[1] - markerReachOn(reach, "above")
  );
}

/** A `position` callout's offset. Where the frame hold would bring the label onto its own marker on that
 *  side (a point on or near the frame edge it faces), it takes the opposite side, unless that covers the
 *  marker too. */
export function positionOffset(side: PositionSide, lines: string[], reach: MarkerReach | undefined, at: [number, number] | null, frame: PxBox | null, face: CalloutFace = HOUSE_FACE): [number, number] {
  const own = sideOffset(side, lines, reach, face);
  const other = sideOffset(OPPOSITE_SIDE[side], lines, reach, face);
  return coversMarker(at, own, lines, reach, frame, face) && !coversMarker(at, other, lines, reach, frame, face) ? other : own;
}

/** A hand-placed callout of a bar chart: its label's box, its halo included, and its leader from the label to the point, or null when it draws none. */
export interface HandPlaced {
  p: PointCallout;
  at: [number, number];
  box: PxBox;
  leader: Seg | null;
}

/** Where `callouts` stand, each at its point `at`. One that will move is left out: a `position` callout that
 *  would print over an earlier one on the same point, which gives way to the laid-out callouts instead. */
export function handPlacedOnBars(callouts: Array<{ p: PointCallout; at: [number, number]; lines: string[] }>, frame: PxBox): HandPlaced[] {
  const positioned: Array<{ at: [number, number]; drawn: PxBox }> = [];
  return callouts.flatMap(({ p, at, lines }) => {
    const face = faceOf(p);
    const [dx0, dy0] = p.position != null ? positionOffset(p.position, lines, undefined, at, frame, face) : [p.dx ?? 0, defaultDy(p, lines.length)];
    const anchor = anchorOf(dx0);
    const [sx, sy] = holdShift(lines, at[0] + dx0, at[1] + dy0, anchor, frame, face);
    const [dx, dy] = [dx0 + sx, dy0 + sy];
    const drawn = calloutDrawnBox(lines, at[0] + dx, at[1] + dy, anchor, face.size, face.rim);
    if (p.position != null) {
      const moves = positioned.some((o) => Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) <= 0.5 && boxesMeet(o.drawn, drawn));
      positioned.push({ at, drawn });
      if (moves) return [];
    }
    const len = Math.hypot(dx, dy);
    const inset = leaderLabelInset(dx, dy, anchor, Math.max(...lines.map((l) => calloutLineWidth(l, face.size, face.rim))), lines.length, face.row);
    // A `position` label has a leader only where the frame hold moved it off its point (assemble-plot.ts).
    const drawsOne = p.connector === true && (p.position == null ? len > inset : (sx !== 0 || sy !== 0) && len - inset > LEADER_END_INSET);
    return [{ p, at, box: drawn, leader: drawsOne ? ([at[0] + dx * (1 - inset / len), at[1] + dy * (1 - inset / len), at[0], at[1]] as Seg) : null }];
  });
}
