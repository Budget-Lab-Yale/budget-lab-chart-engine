// Where a dumbbell's gap label goes. Pure pixel geometry: no DOM, no Plot. dumbbell.ts calls it from
// the label mark's `render`, which has the real scales, so the live chart and the PNG export (which
// re-renders the spec) place alike.
//
// A label used to hang over its stem's midpoint whatever was there: rows are 22px apart, so it read as
// belonging to either row, and a gap narrower than its label put it over the dots. Now a horizontal
// row's label stays on the row's own line, and a vertical column's label moves off whatever its
// default spot would cover.

/** Clear px between a dot's painted edge and the glyphs of a label beside it. */
export const GAP_LABEL_LIFT = 5;
/** Stem left showing between a dot's painted edge and the halo of a label set on the stem, each side. */
const STEM_SHOWS = 6;
/** The label halo's rim past the glyphs on each side (assemble-plot LABEL_HALO's 3px stroke). */
const HALO_RIM = 1.5;

export interface RowGapInput {
  /** Px along the value axis: the two dots the label measures between. */
  a: number;
  b: number;
  /** Px of every dot in the row, the pair included. */
  dots: number[];
  /** A dot's painted radius, half its outline included. */
  reach: number;
  /** The label's glyph width. */
  width: number;
  /** The plot frame along the value axis. */
  frame: [number, number];
}

/** A horizontal row's label: its centre along the value axis, and whether it sits on the row's own
 *  line (every case but the last). The first of these that fits inside the frame:
 *   1. on the stem, centred between the pair, when no other dot of the row lies between them (the
 *      stretch it sits on is then the gap it measures);
 *   2. beside the row's rightmost dot, on its right;
 *   3. beside the row's leftmost dot, on its left;
 *   4. on the row's widest stretch between neighbouring dots (the leftmost of equals);
 *   5. above the pair's midpoint, held inside the frame.
 *  5 needs a plot too narrow for the label on any stretch or either side of the row. */
export function placeRowGapLabel(r: RowGapInput): { centre: number; onRow: boolean } {
  const { reach, width, frame } = r;
  const half = width / 2;
  const inFrame = (c: number): boolean => c - half >= frame[0] && c + half <= frame[1];
  const fitsBetween = (p: number, q: number): boolean =>
    q - p - 2 * reach >= width + 2 * (HALO_RIM + STEM_SHOWS) && inFrame((p + q) / 2);
  const [lo, hi] = r.a <= r.b ? [r.a, r.b] : [r.b, r.a];
  const mid = (lo + hi) / 2;
  const dots = [...r.dots].sort((x, y) => x - y);

  if (!dots.some((d) => d > lo && d < hi) && fitsBetween(lo, hi)) return { centre: mid, onRow: true };
  const right = dots[dots.length - 1]! + reach + GAP_LABEL_LIFT + half;
  if (inFrame(right)) return { centre: right, onRow: true };
  const left = dots[0]! - reach - GAP_LABEL_LIFT - half;
  if (inFrame(left)) return { centre: left, onRow: true };
  let widest = 0;
  let centre: number | null = null;
  for (let i = 1; i < dots.length; i++) {
    const p = dots[i - 1]!, q = dots[i]!;
    if (q - p > widest && fitsBetween(p, q)) [widest, centre] = [q - p, (p + q) / 2];
  }
  if (centre != null) return { centre, onRow: true };
  return { centre: Math.max(frame[0] + half, Math.min(mid, frame[1] - half)), onRow: false };
}

interface Box { x0: number; x1: number; y0: number; y1: number }

export interface ColumnGapInput {
  /** The column's centre across the band, px. */
  x: number;
  /** Px down the value axis of the pair's midpoint. */
  mid: number;
  /** Px of every dot in the column. */
  dots: number[];
  width: number;
}

export interface ColumnGapFrame {
  reach: number;
  /** The label's font size: a label's box is one em tall, centred on its line. */
  em: number;
  /** Half the connector's width. */
  stemHalf: number;
  /** Every column drawn, labelled or not. */
  columns: Array<{ x: number; dots: number[] }>;
  frame: Box;
}

/** A vertical chart's labels, as each one's centre. Columns are taken in order, and each label takes
 *  the first of these spots that lies inside the frame and overlaps no dot, no stem and no label
 *  already placed:
 *   1. right of the stem, level with the pair's midpoint;
 *   2. left of the stem, level with it;
 *   3. above the column's top dot;
 *   4. below the column's bottom dot.
 *  With none free (columns much narrower than their labels) it keeps spot 1. */
export function placeColumnGapLabels(labels: ColumnGapInput[], f: ColumnGapFrame): Array<{ x: number; y: number }> {
  const taken: Box[] = f.columns.flatMap(({ x, dots }) => [
    ...dots.map((y) => ({ x0: x - f.reach, x1: x + f.reach, y0: y - f.reach, y1: y + f.reach })),
    ...(dots.length > 1 ? [{ x0: x - f.stemHalf, x1: x + f.stemHalf, y0: Math.min(...dots), y1: Math.max(...dots) }] : []),
  ]);
  return labels.map((l) => {
    const halfW = l.width / 2;
    const halfH = f.em / 2;
    const beside = f.reach + GAP_LABEL_LIFT + halfW;
    const beyond = f.reach + HALO_RIM + halfH;
    const spots = [
      { x: l.x + beside, y: l.mid },
      { x: l.x - beside, y: l.mid },
      { x: l.x, y: Math.min(...l.dots) - beyond },
      { x: l.x, y: Math.max(...l.dots) + beyond },
    ];
    const boxAt = (p: { x: number; y: number }): Box => ({ x0: p.x - halfW, x1: p.x + halfW, y0: p.y - halfH, y1: p.y + halfH });
    const free = (b: Box): boolean =>
      b.x0 >= f.frame.x0 && b.x1 <= f.frame.x1 && b.y0 >= f.frame.y0 && b.y1 <= f.frame.y1 &&
      !taken.some((t) => b.x0 < t.x1 && t.x0 < b.x1 && b.y0 < t.y1 && t.y0 < b.y1);
    const spot = spots.find((p) => free(boxAt(p))) ?? spots[0]!;
    taken.push(boxAt(spot));
    return spot;
  });
}
