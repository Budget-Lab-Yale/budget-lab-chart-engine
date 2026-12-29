// A dumbbell's gap labels: what each says and where it goes. No DOM, no Plot. dumbbell.ts draws them at
// `gapLabelBoxes` from the label mark's `render`, which has the real scales, so the live chart and the
// PNG export (which re-renders the spec) place alike. Anything that has to keep clear of a label asks
// the same two functions, `gapLabelChart` then `gapLabelBoxes`.
//
// A label used to hang over its stem's midpoint whatever was there: rows are 22px apart, so it read as
// belonging to either row, and a gap narrower than its label put it over the dots. Now a horizontal
// row's label stays on the row's own line, and a vertical column's label moves off whatever its
// default spot would cover. That is for two series. With three or more a label among the dots does not
// say which two it measures, so the labels stand outside the plot under a header that does (GapAside).

import { valueAxisFormat, type ValueAxisFormat } from "../number-words";
import { domainBounds, groupThousands } from "../scales";
import { TBL, TBL_MARGIN_TOP } from "../theme";
import { measuredLabelWidth, wrapToWidth } from "../axes";
import { ownValue } from "../../spec/own-key";
import { isHorizontalDumbbell } from "../../spec/dumbbell-orientation";
import type { ChartSpec, ValueFormat } from "../../spec/types";
import type { PreparedRow } from "./index";

const DEFAULT_DOT_R = 5;
/** The radius a dumbbell draws its dots at. */
export const dumbbellDotRadius = (spec: ChartSpec): number => spec.dot_radius ?? DEFAULT_DOT_R;
/** A dot's outline: a hollow end's ring is drawn heavier than a filled dot's edge. */
export const HOLLOW_STROKE_W = 1.5;
export const FILLED_STROKE_W = 1;
const DEFAULT_CONNECTOR_W = 1.5;
export const connectorWidth = (spec: ChartSpec): number => spec.connector?.width ?? DEFAULT_CONNECTOR_W;
export const GAP_LABEL_PX = TBL.size.annotation - 0.5;
/** Semibold allowance on `measuredLabelWidth` (Figtree's 500 advances): the labels draw at 600. */
const GAP_LABEL_WIDTH_FACTOR = 1.03;

/** A dot's painted radius: half the widest outline any series draws past `dot_radius`. */
export function dotReach(spec: ChartSpec): number {
  const anyHollow = Object.values(spec.series_marker ?? {}).includes("hollow");
  return dumbbellDotRadius(spec) + (anyHollow ? HOLLOW_STROKE_W : FILLED_STROKE_W) / 2;
}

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

export interface Box { x0: number; x1: number; y0: number; y1: number }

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

/** One gap label: its category, the pair's values, and its text. */
export interface GapLabel { cat: string; a: number; b: number; mid: number; text: string }

/** What placing a chart's gap labels needs, in data values. */
export interface GapLabelChart {
  /** A vertical chart's: px the lines over the plot stand higher, for value ticks of several lines under them. */
  lift?: number;
  horizontal: boolean;
  /** The labels drawn, in category order: one per category whose pair both exist, differ (unless they
   *  stand aside) and are on the axis. */
  labels: GapLabel[];
  /** Every category's dots. */
  columns: Array<{ cat: string; values: number[] }>;
  dotRadius: number;
  reach: number;
  stemHalf: number;
  /** Set when the chart draws three or more series: a label beside its dots would not say which two it
   *  measures, so all of them stand outside the plot under a header that names the pair. */
  aside?: GapAside;
}

/** Where the labels of a three-series dumbbell stand. Horizontal: a column right of the plot, one
 *  label per row, header above it, all right-aligned at the svg's edge. Vertical: over the plot, each
 *  label above its column, header above them at the left. */
export interface GapAside {
  /** The header's lines, naming the pair: "Gap, A to B". The labels are unsigned, so it says no more. */
  header: string[];
  /** Horizontal: the column's width, ASIDE_EDGE_PAD included, px. */
  width: number;
  /** Vertical: the line each label stands on, 0 nearest the plot, in `labels` order. */
  levels: number[];
  /** Vertical: the lines kept for labels (a figure's panes all keep the most any one needs). */
  rows: number;
  /** The lines kept for the header, likewise. */
  headerRows: number;
}

/** The lines a vertical chart keeps over its plot, for a figure to give all its panes alike. */
export type GapRowLines = Pick<GapAside, "rows" | "headerRows">;

/** The series count from which the gap labels stand aside. */
const ASIDE_FROM_SERIES = 3;
/** The widest line a header beside the plot wraps to, unless one word is wider. */
const HEADER_WRAP_PX = 96;
/** A line of labels or header. */
const ASIDE_LINE_PX = 13;
/** Clear space under the header: above the plot's top edge beside it, above the labels over it. */
const HEADER_AIR = 5;
/** Kept between a label or header and the svg's edge: the live chart cuts what crosses it, and the width
 *  is an estimate (about a px short on "Δ18pp"). */
export const ASIDE_EDGE_PAD = 2;
/** Clear space between two labels on one line over the plot. */
const LEVEL_AIR = 6;
/** The most lines of labels over the plot; past that they overlap. */
const MAX_LEVELS = 3;

/** `{value}`-style number formatter for gap labels (pure: no locale, so goldens stay byte-stable).
 *  `group` (`thousands_separator`) commas the integer digits. Under `axis_units` (`axis`) the gap is in
 *  the axis' unit, grouped, as the ticks it is read against are. */
function fmtValue(v: number, f: ValueFormat | undefined, group: boolean, axis: ValueAxisFormat | undefined): string {
  const decimals = f?.decimals ?? 1;
  const s = (axis ? axis.scale(v) : v).toFixed(decimals);
  return `${f?.prefix ?? ""}${group || axis?.group ? groupThousands(s) : s}${f?.suffix ?? ""}`;
}

/** The gap labels a dumbbell draws over its prepared rows, or null when it draws none.
 *  `categories` in drawn order; `catOf` a row's category. `plot` lays the labels out over a vertical
 *  plot; `axis` is the value axis' final domain; `seriesCount` is the series the whole chart draws (a pane may lack some), `lines` the least
 *  lines to keep. */
export function gapLabelChart(
  data: PreparedRow[],
  spec: ChartSpec,
  seriesNames: string[],
  categories: string[],
  catOf: (row: PreparedRow) => string | undefined,
  opts: { axis?: readonly [number, number]; seriesCount?: number; plot?: { width: number; marginLeft: number; marginRight: number }; lines?: GapRowLines } = {},
): GapLabelChart | null {
  const gap = spec.gap_annotation;
  if (!gap) return null;
  const seriesA = gap === true ? seriesNames[0] : gap.series_a;
  const seriesB = gap === true ? seriesNames[1] : gap.series_b;
  if (!seriesA || !seriesB) return null;
  const format = (gap === true ? undefined : gap.format) ?? spec.value_format;
  const axisFormat = valueAxisFormat(spec);
  const valueAt = (cat: string, s: string): number | undefined => {
    const row = data.find((d) => catOf(d) === cat && d.series === s);
    return Number.isFinite(row?._y as number) ? (row!._y as number) : undefined;
  };
  // The label annotates the GAP, not a point value competing with the value axis, so it is
  // prefixed with a Δ: a small delta (e.g. "Δ1.7pp") must not be mistaken for a rate.
  const isAside = (opts.seriesCount ?? seriesNames.length) >= ASIDE_FROM_SERIES;
  // Under an axis that cuts the data, a dot past either end is not drawn and its stem stops at the
  // frame. A label there would state a gap the chart does not show, so both dots must be on the axis
  // (the tolerance is the clip gate's, pane.ts).
  const [lo, hi] = opts.axis ? domainBounds([...opts.axis]) : [-Infinity, Infinity];
  const eps = opts.axis ? (hi - lo) * 1e-9 : 0;
  const onAxis = (v: number): boolean => v >= lo - eps && v <= hi + eps;
  const labels = categories
    .map((cat) => {
      const a = valueAt(cat, seriesA);
      const b = valueAt(cat, seriesB);
      if (a == null || b == null || !onAxis(a) || !onAxis(b)) return null;
      // In a column a blank reads as a gap that cannot be shown, so two equal values print their zero.
      if (a === b && !isAside) return null;
      return { cat, a, b, mid: (a + b) / 2, text: `Δ${fmtValue(Math.abs(a - b), format, spec.thousands_separator === true, axisFormat)}` };
    })
    .filter((g): g is GapLabel => g != null);
  if (!labels.length) return null;
  const horizontal = isHorizontalDumbbell(spec);
  const nameOf = (s: string): string => ownValue(spec.series_labels, s) ?? s;
  return {
    horizontal,
    ...(isAside ? { aside: layAside(labels, categories, `Gap, ${nameOf(seriesA)} to ${nameOf(seriesB)}`, horizontal, opts) } : {}),
    labels,
    columns: categories.map((cat) => ({
      cat,
      values: data.filter((d) => catOf(d) === cat && Number.isFinite(d._y as number)).map((d) => d._y as number),
    })),
    dotRadius: dumbbellDotRadius(spec),
    reach: dotReach(spec),
    stemHalf: connectorWidth(spec) / 2,
  };
}

const labelWidth = (text: string): number => measuredLabelWidth(text, GAP_LABEL_PX) * GAP_LABEL_WIDTH_FACTOR;

/** A label's centre over a vertical plot: over its column, or as near as keeps it on the svg. */
const overColumn = (centre: number, w: number, svgWidth: number): number => Math.max(w / 2 + ASIDE_EDGE_PAD, Math.min(centre, svgWidth - w / 2 - ASIDE_EDGE_PAD));

function layAside(
  labels: GapLabel[],
  categories: string[],
  title: string,
  horizontal: boolean,
  { plot = { width: 720, marginLeft: 0, marginRight: 0 }, lines }: { plot?: { width: number; marginLeft: number; marginRight: number }; lines?: GapRowLines },
): GapAside {
  const widths = labels.map((l) => labelWidth(l.text));
  const header = wrapToWidth(title.replace(/\s+/g, " "), horizontal ? HEADER_WRAP_PX : plot.width, GAP_LABEL_PX).split("\n");
  const headerRows = Math.max(header.length, lines?.headerRows ?? 0);
  if (horizontal) {
    return { header, headerRows, width: Math.ceil(Math.max(...widths, ...header.map(labelWidth))) + ASIDE_EDGE_PAD, levels: [], rows: 0 };
  }
  // Each label takes the lowest line where it clears the one before it. The columns stand a band step
  // apart about the plot's middle, the step rounded down as Plot rounds it (dumbbell.ts X_BAND).
  const inner = plot.width - plot.marginLeft - plot.marginRight;
  const n = categories.length;
  const step = Math.floor(inner / (n - X_BAND.paddingInner + 2 * X_BAND.paddingOuter));
  const ends: number[] = [];
  const levels = labels.map((l, i) => {
    const w = widths[i]!;
    const x = overColumn(plot.marginLeft + inner / 2 + (categories.indexOf(l.cat) - (n - 1) / 2) * step, w, plot.width);
    let level = ends.findIndex((end) => end + LEVEL_AIR <= x - w / 2);
    if (level < 0) level = ends.length < MAX_LEVELS ? ends.length : ends.indexOf(Math.min(...ends));
    ends[level] = x + w / 2;
    return level;
  });
  return { header, headerRows, width: 0, levels, rows: Math.max(ends.length, lines?.rows ?? 0) };
}

/** A vertical dumbbell's category band padding: a wide outer pad so the end dots clear the frame. */
export const X_BAND = { paddingInner: 0.2, paddingOuter: 0.3 };

/** The room labels standing aside take from the plot: a column's width, added to the right margin
 *  (which is the space between plot and column), and the least top margin. Zeros without them. */
export function gapAsideRoom(chart: GapLabelChart | null | undefined): { right: number; top: number } {
  const a = chart?.aside;
  if (!a) return { right: 0, top: 0 };
  return chart.horizontal ? { right: a.width, top: a.headerRows * ASIDE_LINE_PX + HEADER_AIR } : { right: 0, top: gapRowTop(a) };
}

/** The top margin of a vertical plot with these lines over it: the usual one, which the top tick label
 *  sits in, and the lines above that. */
export const gapRowTop = (l: GapRowLines): number => TBL_MARGIN_TOP + (l.rows + l.headerRows) * ASIDE_LINE_PX + HEADER_AIR;

/** How far the header's last line ends above the plot's top edge. */
export const gapHeaderLift = (chart: GapLabelChart): number =>
  chart.horizontal ? HEADER_AIR : TBL_MARGIN_TOP + (chart.lift ?? 0) + chart.aside!.rows * ASIDE_LINE_PX + HEADER_AIR;
export const GAP_HEADER_LINE_HEIGHT = ASIDE_LINE_PX / GAP_LABEL_PX;

/** A placed gap label, px: its centre (`x`, `y`), its glyph width `w` and one-em height `h` (the halo's
 *  1.5px rim is outside both). `onRow` is false only for a horizontal label lifted above its row. */
export interface GapLabelBox { cat: string; x: number; y: number; w: number; h: number; onRow: boolean }

/** Every label's box, in `chart.labels` order. `value` maps a value to px along the value axis,
 *  `centre` a category to px at the centre of its band, and `frame` is the plot area. All in svg px
 *  (a sectioned row's `centre` may be its facet's), which the boxes come back in. Labels standing
 *  aside are outside `frame`: `marginRight` is the margin their column fills. */
export function gapLabelBoxes(
  chart: GapLabelChart,
  at: { value: (v: number) => number; centre: (cat: string) => number; frame: Box; marginRight: number },
): GapLabelBox[] {
  const { labels, columns, reach } = chart;
  const h = GAP_LABEL_PX;
  const width = labels.map((l) => labelWidth(l.text));
  const edge = at.frame.x1 + at.marginRight;
  if (chart.aside) {
    const { levels } = chart.aside;
    return labels.map((l, i) => {
      const w = width[i]!;
      return chart.horizontal
        ? { cat: l.cat, x: edge - ASIDE_EDGE_PAD - w / 2, y: at.centre(l.cat), w, h, onRow: true }
        : { cat: l.cat, x: overColumn(at.centre(l.cat), w, edge), y: at.frame.y0 - TBL_MARGIN_TOP - (chart.lift ?? 0) - (levels[i]! + 0.5) * ASIDE_LINE_PX, w, h, onRow: true };
    });
  }
  const dotsOf = new Map(columns.map((c) => [c.cat, c.values.map(at.value)]));
  if (chart.horizontal) {
    return labels.map((l, i) => {
      const w = width[i]!;
      const { centre, onRow } = placeRowGapLabel({
        a: at.value(l.a), b: at.value(l.b), dots: dotsOf.get(l.cat)!, reach, width: w, frame: [at.frame.x0, at.frame.x1],
      });
      return { cat: l.cat, x: centre, y: at.centre(l.cat) - (onRow ? 0 : chart.dotRadius + GAP_LABEL_LIFT), w, h, onRow };
    });
  }
  return placeColumnGapLabels(
    labels.map((l, i) => ({ x: at.centre(l.cat), dots: dotsOf.get(l.cat)!, mid: (at.value(l.a) + at.value(l.b)) / 2, width: width[i]! })),
    { reach, em: h, stemHalf: chart.stemHalf, columns: columns.map((c) => ({ x: at.centre(c.cat), dots: dotsOf.get(c.cat)! })), frame: at.frame },
  ).map((p, i) => ({ cat: labels[i]!.cat, ...p, w: width[i]!, h, onRow: true }));
}

/** How far a HORIZONTAL dumbbell row's own marks reach above and below the row's centre line (px): the
 *  dots (`dotReach`), the connector (half its width), and with `lifted` a gap label above its row
 *  (placeRowGapLabel's last resort), as well as one on the next row's line. The height model (figure.ts)
 *  floors a fitted row pitch on it, so neighbouring rows' marks cannot meet. Labels that all sit on
 *  their rows need no room of their own: an em (10.5px) is inside the 16px a fitted row keeps for its
 *  category label. */
export function dumbbellRowExtent(spec: ChartSpec, lifted = false): { above: number; below: number } {
  const half = Math.max(dotReach(spec), connectorWidth(spec) / 2);
  if (!lifted) return { above: half, below: half };
  const em = GAP_LABEL_PX / 2;
  return { above: Math.max(half, dumbbellDotRadius(spec) + GAP_LABEL_LIFT + em), below: Math.max(half, em) };
}
