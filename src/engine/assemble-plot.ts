// assemblePlot: the generic, chart-type-agnostic step. Takes a chart type's mark
// layers plus the computed axes and assembles the full Plot in the correct paint
// order — band underlay → gridlines → x-axis → zero baseline → reference markers →
// line overlay — then returns the SVG with margin metadata stamped on for the
// crosshair/overlay layers to read.
import { Plot } from "./vendor";
import { SHARED_LABELLESS_MARGIN_LEFT, TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT, TBL_MARGIN_TOP, MARK_POINT_R } from "./theme";
import { gapLabelBoxes, type GapLabelChart } from "./marks/dumbbell-gap";
import { UNSIZED_HEIGHT, UNSIZED_WIDTH, tblPlotDefaults, gridAndYLabels, wrapToWidth, keepTickLabelsInside, everyKthTick, tickRowClearDrawn, tickRowInset, tickSpill, tickLinesPx, valueTickExtraPx, measuredLabelWidth, type PxBox } from "./axes";
import {
  collapseFacetChrome,
  collapseFacetChromeY,
  blockRowSpan,
  spreadSections,
  GRIDLINE_CLASS,
  ZERO_BASELINE_CLASS,
  X_TICK_LABEL_CLASS,
  X_TICK_LABEL_TOP_CLASS,
  ANNOTATION_LINE_CLASS,
  X_ANNOTATION_LINE_CLASS,
  X_BAND_CLASS,
} from "./facet-chrome";
import { annotationValueGrouping, domainBounds, makeTickFormatter, makeValueTokenFormatter } from "./scales";
import type { TokenOwner } from "./value-decimals";
import {
  LineIndex,
  boxAt,
  nearestOnLines,
  segsOf,
  placeCallouts,
  PLACED_MAX,
  calloutSpots,
  BAR_CALLOUT_MIN_WRAP,
  BAR_CALLOUT_WRAP_PITCHES,
  onALine,
  leaderLabelInset,
  CALLOUT_HALO_RIM,
  CALLOUT_ROW_H,
  CAP_EM,
  DESCENDER_EM,
  type BarCalloutSpot,
  type CalloutAnchor,
  type CalloutItem,
  BAR_CALLOUT_GAP,
  type CalloutSpot,
  LABEL_AIR_X,
  boxesMeet,
  inflate,
} from "./callout-placement";
import { AT_LEVEL_PX, LEVEL_AIR, pastLevelDy, type LevelLabel } from "./marks/outer-label";
import { horizontalRows, drawnSectionGaps, type HorizontalRows } from "./horizontal-rows";
import { inkValueLabels, labelBoxes, type BarBox, type LabelBox, type LabelGeometry, type ValueLabelNote } from "./label-ink";
import { gappedStackBoxes } from "./segment-gap";
import { labelsOnNames, labelsPastEdge, pastEdgeWarning, pastOnNameWarning, type PlacedName } from "./label-room";
import { calloutCrowds, crowdColumns, dumbbellSpots, endOf } from "./callout-crowd";
import { drawnBand } from "./drawn-band";
import { LEADER_END_INSET, POSITION_AIR, anchorOf, defaultDy, holdShift, markerReachOn, positionOffset, sideOffset } from "./callout-hand";
import { READS_AT, calloutColorWarning, calloutInk, calloutInkWarning, cardInk, colorWarning, coveredBy, fillsUnder, fillsUnderBands, inkWarning, ownInk, readsOnCard, type PaintedBox, type PaintedMark } from "./callout-ink";
import { parseCssColor } from "./palette";
import { setCalloutBoxes } from "./callout-boxes";
import { printsValue, setPrintedValues } from "./printed-values";
import type { DrawnText, OverlayLabelMarks } from "./marks/overlay";
import { inheritsPageInk, paintedFill } from "./painted-fill";
import { PAGE_INK, seriesKeys, type SeriesPaint } from "./series-key";
import { resolveColorOr } from "./palette";
import { resolveHatch, isHatchChar, hatchSvgPattern, type SeriesHatch } from "./hatch";
import { FILLED_CHART_TYPES } from "../spec/filled-chart-types";
import { ownValue } from "../spec/own-key";
import {
  resolveAnnotations,
  filterAnnotationsByFacet,
  substituteRowTokens,
  formatAnnotationValue,
  type RowTokenValues,
  type InternalXMarker,
  xMarkerLabel,
  yMarkerLabel,
} from "../spec/annotations";
import { clampSpanToPinnedX, pinnedXBounds, xPastPinnedBound } from "../spec/x-bounds";
import { resolveRugTracks, rugHeight } from "../spec/rug";
import type { MarkerReach } from "./marks/point";
import { BAND_FILL_OPACITY, rugBlockColor, fitMarkerLabel, wrappedMarkerLabel, bandLabelInwardDx, annotationLabelWidth, edgeLabelWidth, labelSpan, FRAME_LABEL_EDGE_PAD, annualBandSpan, barCalloutBlock, annotationDrawnBox, calloutDrawnBox, calloutGlyphBox, calloutLineWidth, letterBoxes, placeLabelCluster, MARKER_LABEL_LINE_GAP, type MarkerLabelFit, type ClusterLabel } from "./annotation-paint";
import { BAR_CLEAR, baselineUnder, labelOnBarWarning, labelOnMarkWarning, netDotBars, overHorizontalBars, paintedBar, type ChartBar } from "./bar-clear";
import { clearLineLabels } from "./line-label-marks";
import type { TickScene } from "./tick-marks";
import { calloutForm, ownBarSpots } from "./callout-bars";
import { lineEndShift, marginLimit, moveAcross, placeLineLabel, placedByHand, type LineLabelPlace, type LineLabelPlot, type LineLabelRoom } from "./line-label";
import { reachesStack, stackMarkerLabels, type StackedLabel, type StackLabel, type MarkerStackMeasure } from "./marker-stack";
import { labelMovedToLegend, annotationKey, xMarkerRowKey, yMarkerRowKey } from "./annotation-legend";
import { drawRug } from "./rug";
import { drawsEndLabels } from "../spec/end-labels";
import { annotationXValue, valueAxisFormat } from "./number-words";
import type { ChartSpec, PointCallout, ValueAffixes, XAxisMarker, YAxisMarker } from "../spec/types";
import type { RenderHooks, TickLabelHookCtx } from "../spec/hooks";
import type { XOpts } from "./x-adapter";
import type { MarkLayers } from "./marks/index";

// A fixed class name makes Plot's generated class + clip-path ids deterministic, so
// repeated renders are byte-identical (the golden-SVG locking gate depends on this).
// When a pane suffix is supplied (multi-pane figures), append it so each pane's Plot
// class + clip-path ids are unique-but-deterministic; absent → exactly "tblchart".
const PLOT_CLASS = "tblchart";

// A subtle white halo behind annotation text (paint-order: stroke → the white stroke paints
// behind the fill) so labels stay legible over annotation lines, bands, and dense data.
export const LABEL_HALO = { stroke: "#FFFFFF", strokeWidth: 3, paintOrder: "stroke" } as const;

// D6: horizontal bars' category band uses `align: 0` (the outer pad goes to the BOTTOM only), so
// the first bar sits flush at the plot frame's top edge with no gap above it. A "top"-position
// xAxis marker label's `topDy` is applied to a `frameAnchor: "top"` text mark — a POSITIVE dy
// there sits INSIDE the frame, a few px below its top edge, i.e. right where the flush first bar
// starts (the fig07b overlap). A NEGATIVE dy instead lifts the label into the TOP MARGIN, above
// the frame's top edge and clear of every bar. `labelDy` (which the caller applies on top of this
// base) still nudges from there.
const HORIZONTAL_MARKER_TOP_DY = -6;
/** The least px between the lines of a vertical value axis' ticks, one tick to the next. */
const MIN_TICK_LINE_GAP = 4;

/** The height a row of value ticks takes above a horizontal chart's rows. */
const VALUE_TICK_ROW = 12;
/** A stacked marker label's line, carried up to it above the rows. */
export const MARKER_STEM_CLASS = "tbl-marker-stem";
/** Plot's line pitch for an annotation label (1em): what a second line adds. */
const MARKER_LINE_H = TBL.size.annotation;

/** A gapped segment never shrinks below this, so a slice thinner than the gap stays a visible
 *  hairline rather than disappearing. Matches the hand-built stack's `max(0.5, extent - gap)`. */
const SEGMENT_GAP_FLOOR = 0.5;

/** Absolute position of a Plot-emitted element: the `translate(x,y)` on it and on every ancestor
 *  up to the root `<svg>`, summed. jsdom has no layout engine, so `getCTM`/`getBBox` are not
 *  available (and the golden gate runs there) — the transforms Plot writes are the only reading of
 *  position available. Needed because a text mark and a bar mark live in DIFFERENT groups, each
 *  with its own translate (and, when faceted, its own facet `<g>` inside it), so their raw
 *  coordinates are not comparable. Mirrors the absX/absY helpers in test/golden.test.ts. */
function absTranslate(el: Element): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let n: Element | null = el; n && n.tagName.toLowerCase() !== "svg"; n = n.parentElement) {
    const m = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(n.getAttribute("transform") ?? "");
    if (m) {
      x += Number(m[1]);
      y += Number(m[2]);
    }
  }
  return { x, y };
}

/** Nudge one label along the value axis by `delta` px, editing only the translate inside its own
 *  transform so any other transform part survives. A label with no translate to edit is left
 *  alone rather than repositioned from nothing. */
function shiftLabel(el: SVGElement, horizontal: boolean, delta: number): void {
  const tf = el.getAttribute("transform") ?? "";
  const m = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(tf);
  if (!m) return;
  const x = Number(m[1]) + (horizontal ? delta : 0);
  const y = Number(m[2]) + (horizontal ? 0 : delta);
  el.setAttribute("transform", tf.replace(m[0], `translate(${x},${y})`));
}

/**
 * Open `gap` px of whitespace BETWEEN adjacent stacked segments.
 *
 * Leading edges stay fixed. A positive extent becomes max(0.5, extent - gap), so an extent
 * below 0.5px grows to the floor and can overlap its neighbour. Segments
 * are grouped by band position within their own facet `<g>` and ordered along the value axis IN
 * PIXELS (so a reversed value axis needs no special case); every segment except the last in that
 * order has its TRAILING edge pulled in by `gap`. Because no leading edge moves, the first
 * segment still starts at the baseline and the last still ends at the total, so no gap appears at
 * the bar's outer ends. On a diverging stack the zero crossing is a boundary between two segments
 * and correctly receives a gap like any other.
 *
 * A zero-extent rect (a genuine 0 value) is left alone — flooring it would invent a hairline where
 * there is no data.
 *
 * IN-SEGMENT VALUE LABELS MOVE HERE TOO, and for the same reason the gap itself does: they are
 * placed pre-render at the segment's data-space midpoint, so shrinking the rect underneath one
 * leaves it off the visible centre by half the shrink — gap/2, i.e. 6px at the schema max, on a
 * 10px font. The correction is taken from the rect this pass just changed rather than recomputed
 * from the gap on the label side, so there is no second copy of the arithmetic to drift, and the
 * FLOOR case needs no special handling.
 *
 * The fit threshold is NOT re-tested here, deliberately. `SEGMENT_LABEL_MIN_PX` (25) was calibrated
 * in `buildSegmentLabels` against the UN-shrunk extent — it is the size at which a segment's share
 * of the data stops warranting a label. The gap is whitespace between neighbours, not a reduction
 * in the room the label has: the 10px glyphs still sit centred inside the drawn rect, and a rect
 * that cleared 25px pre-gap is at worst 13px post-gap (schema max gap 12), which still contains
 * them. Re-applying the same 25 to the shrunk extent silently redefines the rule as "drop the label
 * if segment-minus-gap is under 25", which is far more aggressive: measured end to end on 2×8 equal
 * series at 720×400 (36px segments), raising the gap from 6 to 12 took the rendered labels from 16
 * to 2, on 24px segments that comfortably hold a 10px label. It was also asymmetric — the loop
 * below skips the last segment of each bar, so the identical segment kept its label purely for
 * being last, which is the "2". A drop rule that lives inside a loop that cannot see every segment
 * can only ever be inconsistent; the threshold belongs where the data is, in the label builder.
 */
function applySegmentGap(
  svg: SVGSVGElement,
  selector: string,
  gap: number,
  horizontal: boolean,
  labels?: { selector: string },
  /** The plot's px ends along the value axis: a rect past one is drawn only up to it. */
  frame?: [number, number],
): void {
  // Band position groups the segments of one bar; the value axis orders them within it.
  const bandAttr = horizontal ? "y" : "x";
  const valueAttr = horizontal ? "x" : "y";
  const extentAttr = horizontal ? "width" : "height";

  const byBar = new Map<string, SVGElement[]>();
  // The segment's own PARENT `<g>` is what scopes the grouping: Plot emits one mark group per facet
  // pane, so two panes sharing a band position cannot have their segments interleaved into one
  // stack. (Not `closest("g[aria-label^='facet']")` — vendored Plot 0.6.16 puts no `aria-label` on a
  // facet group, so that selector matched nothing and only its `?? el.parentElement` fallback ever
  // ran. `crosshair/dom-geometry.ts` keeps the same selector deliberately, and says so.) Grouping only needs
  // parents to be DISTINGUISHABLE, so each gets an id on first sight; the id used to be
  // `indexOf(parent)`, which rebuilt the grandparent's child list once per element — O(n²) in
  // segment count for the identical partition.
  const groupIds = new Map<Element, number>();
  svg.querySelectorAll<SVGElement>(selector).forEach((el) => {
    const parent = el.parentElement;
    if (parent && !groupIds.has(parent)) groupIds.set(parent, groupIds.size);
    const group = parent ? groupIds.get(parent)! : -1;
    const band = Math.round(Number(el.getAttribute(bandAttr) ?? "0") * 100) / 100;
    const key = `${group}:${band}`;
    if (!byBar.has(key)) byBar.set(key, []);
    byBar.get(key)!.push(el);
  });

  // Label positions are read ONCE, before anything moves, so both sides of the match below are in
  // pre-gap coordinates however far through the pass we are.
  const labelEls = labels
    ? [...svg.querySelectorAll<SVGElement>(labels.selector)].map((el) => ({
        el,
        at: absTranslate(el),
      }))
    : [];

  for (const segments of byBar.values()) {
    if (segments.length < 2) continue;
    segments.sort(
      (a, b) => Number(a.getAttribute(valueAttr) ?? "0") - Number(b.getAttribute(valueAttr) ?? "0"),
    );
    // Every segment but the last: pull its trailing edge in. The last one's trailing edge is the
    // bar's outer end.
    for (let i = 0; i < segments.length - 1; i++) {
      const el = segments[i]!;
      const extent = Number(el.getAttribute(extentAttr) ?? "0");
      if (!(extent > 0)) continue;
      const shrunk = Math.max(SEGMENT_GAP_FLOOR, extent - gap);
      const inside = labels ? labelsInside(el, labelEls, horizontal, extent) : [];
      el.setAttribute(extentAttr, String(shrunk));
      // The leading edge never moves, so the visible centre moves by exactly half the shrink,
      // toward it — the same two numbers written to the rect above.
      // A segment the frame cuts shows only the part inside it, whose centre is the label's.
      let shift = (shrunk - extent) / 2;
      if (frame && inside.length) {
        const at = absTranslate(el)[horizontal ? "x" : "y"] + Number(el.getAttribute(valueAttr) ?? "0");
        if (at < frame[0] - 0.01 || at + extent > frame[1] + 0.01) {
          const centre = (len: number): number => (Math.max(at, frame[0]) + Math.min(at + len, frame[1])) / 2;
          shift = centre(shrunk) - centre(extent);
        }
      }
      for (const label of inside) shiftLabel(label.el, horizontal, shift);
    }
  }
}

/** The labels sitting inside one segment, tested against its PRE-gap box (`extent` is the rect's
 *  extent before the shrink, which is where a midpoint-placed label still is). Boxes tile the bar
 *  without overlapping, and a label sits at its segment's centre, so this assigns each label to
 *  exactly one rect. The 1px slack absorbs the half-pixel offset Plot puts on a text mark's group
 *  for crisp glyph edges; it cannot reach a neighbouring segment, whose own label is at least
 *  minPx/2 away from the shared boundary. */
function labelsInside(
  rect: SVGElement,
  labels: ReadonlyArray<{ el: SVGElement; at: { x: number; y: number } }>,
  horizontal: boolean,
  extent: number,
): Array<{ el: SVGElement; at: { x: number; y: number } }> {
  const origin = absTranslate(rect);
  const x = origin.x + Number(rect.getAttribute("x") ?? "0");
  const y = origin.y + Number(rect.getAttribute("y") ?? "0");
  const w = horizontal ? extent : Number(rect.getAttribute("width") ?? "0");
  const h = horizontal ? Number(rect.getAttribute("height") ?? "0") : extent;
  const slack = 1;
  return labels.filter(
    (l) =>
      l.at.x >= x - slack &&
      l.at.x <= x + w + slack &&
      l.at.y >= y - slack &&
      l.at.y <= y + h + slack,
  );
}

/** A point callout as pane.ts hands it to assemblePlot: coordinates resolved, plus the display
 *  strings its `{point_label}` / `{x}` / `{series}` tokens read. The VALUES are computed where the
 *  rows are; the substitution happens here, in one pass with `{value}`, so a data cell that happens
 *  to contain "{value}" is never re-expanded by a second pass. */
export interface ResolvedPointCallout extends PointCallout {
  rowTokens?: RowTokenValues;
  /** A callout on a vertical bar chart, laid out by pane.ts (layoutBarCallouts), which also grew the
   *  value axis to hold it: drawn at its bar's category and the value `anchor`, its block centred
   *  `dx` px across from the bar, its near edge `off` px (svg, + = down) from `anchor`, growing in
   *  `dir`, its label wrapped at `wrapPx`. `ink`: a bar is under it, inside or held over its end,
   *  and it prints in that colour, with the white halo or without (callout-ink.ts). */
  barSpot?: BarCalloutSpot & { wrapPx: number; ink?: { ink: string; halo: boolean } };
  /** A `position` callout's marker: how far the marker drawn at its point reaches on each side
   *  (pane.ts). Absent where nothing marks the point. */
  markerReach?: MarkerReach;
  /** A histogram callout that would stand behind another on its way to its point (pane.ts): the ones
   *  with the same number are set in columns beside their points instead. */
  fan?: number;
  /** Horizontal charts: the key of the category row it is drawn on (pane.ts). */
  _row?: string;
}

/** What the chart draws that callout placement reads, in data coordinates (pane.ts): `lines` as
 *  unbroken runs of [x, value] (x a number, epoch ms or category), `markers` with their reach.
 *  `avoidMarkers`: a label keeps clear of every marker, not only its own point's. */
export interface CalloutMarks {
  lines: Array<Array<Array<[number | string, number]>>>;
  markers: Array<{ x: number | string; y: number; reach: MarkerReach }>;
  /** Each category's bar or whole stack, as the value range it covers; on grouped bars, each bar and its series. */
  bars: Array<{ x: string; slot?: string; lo: number; hi: number }>;
  avoidMarkers: boolean;
  /** Overlay lines, as unbroken runs: a leader may end on one. */
  overlays: Array<Array<[number, number]>>;
  /** A line chart's: the series of each of `lines`, and the radius of the marker a leader ends in on one. */
  lineEnds?: { series: string[]; r: number };
  /** A histogram's bins, for callouts that stand beside their points. */
  bins?: Array<{ x0: number; x1: number; lo: number; hi: number }>;
  /** Whether a point (data coordinates) lies on a filled mark (a bar, a bin, an area), within `tol` px
   *  of its edge given `perPx`, the values one px spans. `series`: the callout's, which on grouped bars says
   *  which bar it is on; without one it stands at the middle of its group. */
  onFill?: (x: number | string, v: number, tol: number, series?: string) => boolean;
  /** A dumbbell's gap labels, which callouts keep clear of as they do of one another. */
  gapLabels?: GapLabelChart;
  /** A waterfall's printed levels and its steps' bars, which callouts keep clear of too. */
  levels?: LevelLabel[];
  steps?: Array<{ x: string; lo: number; hi: number }>;
}

/** The group class of a callout printed inside its bar, its index appended. */
const INSIDE_CLASS = "tbl-callout-inside";
/** The radius of the dot at a leader's end where the chart draws nothing (px). */
const CALLOUT_POINT_R = 2;
const CALLOUT_POINT_CLASS = "tbl-callout-point";
/** The marker at a leader's end on a line. */
const CALLOUT_MARKER_CLASS = "tbl-callout-marker";

export interface AssembleOptions {
  layers: MarkLayers;
  /** The bars the chart draws, which a label the engine places keeps clear of. Absent: none. */
  chartBars?: ChartBar[];
  /** Work out the top labels of a vertical chart's markers and bands (`topLabels`) and draw nothing. */
  topLabelsOnly?: boolean;
  /** The right margin before any growth for a reference line's label (line-label.ts). Absent: as `marginRight`. */
  lineLabelMargin?: number;
  /** The px of plot the value ticks' left margin has taken (tick-room.ts), which its limit counts. */
  plotLost?: number;
  /** Horizontal panes: the least MarkerRoom to leave, so every pane's rows line up. */
  markerRoom?: MarkerRoom;
  yDomain: [number, number];
  yTicks: number[];
  /** The chart's value prefix/suffix, applied to every tick and `{value}` substitution. */
  valueAffixes: ValueAffixes;
  xOpts: XOpts;
  seriesNames: string[];
  colors: Map<string, string>;
  spec: ChartSpec;
  /** Point callouts with any series-snap / `point:` coordinates already resolved and the row-token
   *  VALUES attached (pane.ts has the data). When present, used instead of spec.annotations.points
   *  so the resolved coordinates render. */
  points?: ResolvedPointCallout[];
  /** The marks callout placement keeps labels clear of. Absent: none. */
  calloutMarks?: CalloutMarks;
  /** Filled with every callout and every reference-line and band label drawn in a plot with a numeric
   *  or date x, for the overlay labels, which are placed after them (marks/overlay.ts). Absent: nobody
   *  asks. */
  drawnTexts?: DrawnText[];
  reserveOverlayLabels?: OverlayLabelMarks["reserve"];
  referenceGapLabels?: GapLabelChart;
  /** A bar, stacked or histogram chart's bars as painted, in svg px. A callout its author placed takes its
   *  ink from those under it. */
  paintedPx?: () => PaintedBox[];
  /** Data lines, area edges, dots and stems, for horizontal reference labels. */
  dataMarks?: Pick<TickScene, "marks" | "x" | "clipped">;
  /** The filled marks as painted, in data coordinates. A reference-line or band label takes its ink from those under it. */
  paintedMarks?: () => PaintedMark[];
  /** Draw nothing: place the callouts and report each its author placed over a bar in an ink that falls short (no DOM). */
  measureOnly?: (warning: string) => void;
  /** The resolved x-axis domain as a numeric span [min,max] (ms for dates) — the coordinate space
   *  the marks are actually DRAWN in, so px estimates match what a reader sees. A date axis' span
   *  includes any marker, band or callout past the data (x-adapter.ts `drawnDateDomain`). Used to
   *  estimate label px positions for annotation-label collision avoidance and to convert a point
   *  callout's px connector offset back to data space. Absent → no auto-stagger, no connector
   *  leader. */
  xAxisDomain?: [number, number];
  width?: number;
  height?: number;
  /** RenderOptions.heightFromModel: `height` came from the engine's height model, so section gaps
   *  are never fitted to it (fittedSectionGapPx applies to a host-supplied height only). */
  heightFromModel?: boolean;
  marginRight?: number;
  /** Headless rendering: the document Plot should build into (jsdom in tests). */
  document?: Document;
  /** Optional pane suffix: when set, the Plot className becomes `tblchart-${suffix}`,
   *  giving each pane in a multi-pane figure unique-but-deterministic clip-path ids.
   *  Absent → className stays exactly "tblchart" (byte-identical single-chart output). */
  classNameSuffix?: string;
  /** Shared-mode small multiples: override the plot's LEFT margin (default TBL_MARGIN_LEFT).
   *  Applied to tblPlotDefaults marginLeft, the gridline insetLeft / y-label dx (gridAndYLabels),
   *  and the zero-baseline insetLeft so the plot area, gridlines and (when shown) labels all use
   *  the same margin. The leftmost (labeled) pane passes TBL_MARGIN_LEFT (=default); label-less
   *  columns pass a small margin so they don't reserve the label gutter. Absent → TBL_MARGIN_LEFT
   *  (byte-identical single-chart + per-pane output). Vertical (line) charts only — shared mode is
   *  line-only, so this never collides with the horizontal-bar `layers.marginLeft` gutter. */
  marginLeft?: number;
  /** Shared-mode small multiples, non-leftmost columns: emit the y gridlines (so the plot
   *  area stays aligned with the left column) but SKIP the y-tick label text marks. The left
   *  margin is unchanged so every pane is the same width. Default/absent → labels emitted
   *  (byte-identical single-chart + leftmost-pane output). Ignored for horizontal bars (their
   *  value axis runs along x). */
  hideYAxisLabels?: boolean;
  /** Small multiples: this pane's facet value — scopes `annotations.xAxis`/`yAxis` markers that
   *  carry a `facet` key to this pane only (see `filterAnnotationsByFacet`). Absent (single
   *  chart, or a faceted call that omits it) → every marker renders, unchanged from today. */
  paneFacetValue?: string;
  /** The decimals of the value labels the chart prints, for a `{value}` token; absent where it prints none. */
  printedLabelDecimals?: number;
  /** A pane right of another: the px between them, into which its tick labels along x may run (axes.ts `tickSpill`). */
  paneGap?: number;
  /** Horizontal panes: the px between any two. Every pane's value ticks are thinned as one's right of another are, so
   *  that they all show the same ones. */
  rowGap?: number;
  /** Programmatic render hooks (see spec/hooks.ts). Only `tickLabel` is consumed here, at every
   *  `makeTickFormatter` call site — wrapped rather than edited into `scales.ts`, so the hook
   *  applies uniformly and the underlying formatter stays a pure function of ticks + affixes.
   *  Absent/`{}` → every wrapped formatter falls through to the engine default unchanged. */
  hooks?: RenderHooks;
}

/** What assemblePlot drew: the SVG, plus the texture facts only the RENDER knows.
 *
 *  `seriesHatches` exists so the legend key does not have to re-derive a ground. A hatch is drawn
 *  over the fill its mark is ACTUALLY painted — `bar_color`, `category_colors`, `highlightSeries`
 *  dimming and the title-selector accent all override that fill per element, and only the rendered
 *  DOM knows the result — while the legend used to resolve its own hatch from the series COLOUR MAP.
 *  That was called safe because the overrides which miss the map are single-series (so those charts
 *  draw no legend rows) and the accent is folded into the map. Dimming is neither: on a MULTI-series
 *  bar or histogram `highlightSeries` paints every unhighlighted series `annotationDim` through a
 *  per-<rect> channel the map never sees, so a dimmed textured series was already keyed over its
 *  palette colour while its bars were drawn grey — silently, with no test failing. Handing the
 *  RESOLVED objects back makes the key and the mark the same `SeriesHatch` rather than two
 *  derivations that have to match. Gated by test/key-agreement.test.ts. */
export interface AssembleResult {
  svg: SVGSVGElement;
  /** Series → the texture its marks were painted, ground and band included. Empty when the spec
   *  declares no `series_patterns`. A series is absent when nothing was painted for it, so a key
   *  built from this map cannot claim a texture the chart does not draw. */
  seriesHatches: Map<string, SeriesHatch>;
  /** The value labels no ink reads under (label-ink.ts). */
  labelNotes: ValueLabelNote[];
  /** A segment label was left out for not fitting its segment (label-ink.ts), beyond those its builder left out. */
  segmentLabelsDropped: boolean;
  /** Where the value labels stand, the bars as painted, the plot they stand in and a vertical chart's value ticks that show; unset where the chart draws no net total or level. */
  labelsAt?: { boxes: LabelBox[]; bars: BarBox[]; frame: { x0: number; x1: number; y0: number; y1: number } };
  /** The warnings for its net totals and levels left out, or on a category name, at a pinned axis end (label-room.ts). */
  labelsPast?: string[];
  /** The value ticks drawn, of those given. */
  tickValues: number[];
  /** Series → the flat colour its marks are actually painted, for FILLED marks. A series is absent
   *  when nothing filled was painted for it (every line chart), in which case the colour map is the
   *  right answer and the key falls back to it. */
  seriesPainted: Map<string, string>;
  /** Series → every colour its filled marks were painted, for a figure's one key over its panes (series-key.ts). */
  seriesPaints: Map<string, SeriesPaint>;
  /** The room a horizontal chart's stacked marker labels took above the rows (MarkerRoom). */
  markerRoom?: MarkerRoom;
  /** What a vertical chart with bars says of its right margin (line-label.ts). */
  lineLabelRoom?: LineLabelRoom;
  /** With `topLabelsOnly`: each label the engine places at the top of the plot, the svg px its halo starts and ends at, the
   *  bars under it or within BAR_CLEAR px beside it, and the box of each of its lines' letters. */
  topLabels?: Array<{ of: "xAxis" | "bands"; text: string; x0: number; x1: number; y0: number; y1: number; bars: ChartBar[]; letters: PxBox[] }>;
  /** With `topLabelsOnly`: every marker and band label drawn in the plot, its halo included across and not up and down. */
  markerLabels?: PxBox[];
}

/** What a horizontal chart adds above its rows so stacked marker labels (marker-stack.ts) stand clear
 *  of them: to the top margin, and to every section gap, in px. */
export interface MarkerRoom {
  top: number;
  gap: number;
  /** Figure-wide first-baseline rises, by home and original author-list index. */
  rises?: Record<string, number>;
  measurements?: MarkerStackMeasure[];
  /** Fixed-height allowance: no more room than the historical local stack, or half the plot. */
  limit?: { top: number; gap: number; budget: number; gaps: number };
  overflow?: boolean;
}

/** Where a horizontal reference line's label is drawn: along the line, its px offsets from there and its anchors. */
function lineLabelPlace(m: Pick<YAxisMarker, "labelPosition" | "labelSide" | "labelDx" | "labelDy">): { x: "left" | "middle" | "right"; dx: number; dy: number; anchor: "start" | "middle" | "end"; lineAnchor: "top" | "middle" | undefined } {
  const x = m.labelPosition ?? "right";
  const side = m.labelSide ?? "top";
  return {
    x,
    anchor: x === "middle" ? "middle" : x === "left" ? "start" : "end",
    lineAnchor: side === "middle" ? "middle" : side === "bottom" ? "top" : undefined,
    dx: m.labelDx ?? (x === "middle" ? 0 : x === "left" ? 6 : -6),
    // labelDy is + = UP: subtracted from the side's base SVG dy.
    dy: (side === "middle" ? 0 : side === "bottom" ? 6 : -7) - (m.labelDy ?? 0),
  };
}

/** A callout within this many px of a marker's centre is on that marker. */
const ON_MARK_PX = 3;
/** Whether a leader from a label offset (dx, dy) px from its point has a shaft left once it starts
 *  `startInset` clear of the label and stops LEADER_END_INSET short of the point. */
function leaderShaftFits(dx: number, dy: number, startInset: number): boolean {
  return Math.hypot(dx, dy) - startInset - LEADER_END_INSET > 0;
}

/** The px x-offset of the label end of a point callout's connector, for the one kind of leader that
 *  reaches sideways past its point: a callout with an author's `dx` (fixed, so neither the
 *  frame-edge flip nor the sweep moves it) whose shaft fits. The flip only ever moves a label 6px
 *  INWARD of a point already on the axis. The end is a data coordinate (6c), so on a date axis it
 *  is part of the range the chart is drawn over — see pane.ts. Null when no such leader is drawn
 *  (also when the chart has no width or height, where 6c falls back to a dot). */
export function sidewaysLeaderDx(p: PointCallout): number | null {
  if (!p.connector || p.dx == null || p.dx === 0) return null;
  // A fixed callout's dy is its default; a dx leaves the label clear by the 2px of air alone.
  return leaderShaftFits(p.dx, defaultDy(p), 2) ? p.dx : null;
}

/** How an annotation's `{value}` prints without a `value_format`: a callout's, or a `yAxis` line's and its legend
 *  row's. A `tickLabel` hook still has the last word, as on the ticks. */
export function valueTokenPrinter(
  owner: TokenOwner,
  spec: ChartSpec,
  ticks: number[],
  affixes: ValueAffixes,
  hooks: RenderHooks | undefined,
  labelDecimals: number | undefined,
): (v: number) => string {
  return withTickLabelHook(makeValueTokenFormatter(owner, ticks, affixes, spec.thousands_separator === true, valueAxisFormat(spec), labelDecimals), hooks, { axis: "y", ticks, affixes });
}

/** The widths (px) a waterfall's callout wraps at once it has to move: the author's `maxWidth`, or what a bar chart's
 *  callout takes; then, where that is narrower, the room between the bars on either side of its own. */
export function waterfallCalloutWraps(p: PointCallout, bands: { band: number; step: number }): number[] {
  const wide = p.maxWidth ?? Math.max(BAR_CALLOUT_MIN_WRAP, BAR_CALLOUT_WRAP_PITCHES * bands.step);
  const narrow = 2 * bands.step - bands.band - 2 * BAR_CLEAR;
  return narrow < wide ? [wide, narrow] : [wide];
}

/** What each point callout's label prints, its tokens filled in: the one place that is worked out, for the
 *  drawn text and for everything that measures it. */
export function calloutLabelPrinter(
  spec: ChartSpec,
  yTicks: number[],
  affixes: ValueAffixes,
  hooks: RenderHooks | undefined,
  labelDecimals: number | undefined,
): (p: ResolvedPointCallout) => string {
  const tokenFmt = valueTokenPrinter("callout", spec, yTicks, affixes, hooks, labelDecimals);
  const group = annotationValueGrouping(spec, "y");
  return (p) => {
    const value = Number.isFinite(p.y as number) && p.label.includes("{value}") ? formatAnnotationValue(p.y as number, p.value_format, tokenFmt, group) : undefined;
    return substituteRowTokens(p.label, { ...p.rowTokens, value });
  };
}

/** Wrap a tick formatter with the caller's `tickLabel` hook. `null` from the hook means "engine
 *  default", so an un-hooked axis returns the formatter's own string unchanged and the output is
 *  byte-identical to not passing hooks at all. */
export function withTickLabelHook(
  fmt: (d: number) => string,
  hooks: RenderHooks | undefined,
  ctx: TickLabelHookCtx,
): (d: number) => string {
  const hook = hooks?.tickLabel;
  if (!hook) return fmt;
  return (d) => hook(d, ctx) ?? fmt(d);
}

/** A band-derived rug interval padded as its band is (`annualBandSpan`), written back as local
 *  `YYYY-MM-DD` strings, which the date adapter's `markerToX` parses to the same local midnight. */
function annualRugInterval(iv: { from: string; to: string }, xOpts: XOpts, drawn: [number, number]): { from: string; to: string } {
  const a = xOpts.markerToX({ x: iv.from });
  const b = xOpts.markerToX({ x: iv.to });
  if (!(a instanceof Date) || !(b instanceof Date)) return iv;
  const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const [lo, hi] = annualBandSpan(a, b, drawn);
  return { from: ymd(lo), to: ymd(hi) };
}

/** The rows a horizontal chart's value-axis marker binds to: a block's own (InternalXMarker), else every
 *  row. Undefined on a chart without row facets. */
function valueMarkerRows(m: XAxisMarker, layers: MarkLayers): string[] | undefined {
  if (layers.fyScaleOpts == null) return undefined;
  const block = (m as InternalXMarker)._block;
  return block != null ? (layers.sectionRows?.get(block) ?? []) : (layers.fyScaleOpts.domain as string[] | undefined);
}

/** The row a horizontal chart's marker label is drawn in: the first, middle or last of its line's `rows`. */
const valueLabelRow = (m: XAxisMarker, rows: string[] | undefined): string | undefined =>
  m.labelPosition === "bottom" ? rows?.at(-1) : rows?.[m.labelPosition === "middle" ? Math.floor(rows.length / 2) : 0];

/** A horizontal chart's value-axis marker labels against one value domain: how each is fitted, which are
 *  stacked, and the room the stack takes above the rows, at least `markerRoom` (undefined for none).
 *  assemblePlot draws from it; pane.ts asks it for the room, to lay bar callouts out on the rows as drawn. */
export function layoutValueMarkers({
  spec,
  layers,
  yDomain,
  width,
  marginLeft,
  marginRight,
  paneFacetValue,
  markerRoom,
  height,
  heightFromModel,
  marginBottom,
  chartBars,
}: Pick<AssembleOptions, "spec" | "layers" | "yDomain" | "width" | "marginLeft" | "marginRight" | "paneFacetValue" | "markerRoom" | "height" | "heightFromModel" | "chartBars"> & { marginBottom: number }, historical = false): {
  fits: Map<number, MarkerLabelFit>;
  stacked: Map<number, StackedLabel>;
  room: MarkerRoom | undefined;
} {
  const fits = new Map<number, MarkerLabelFit>();
  const groupX = annotationValueGrouping(spec, "x");
  const resolved = resolveAnnotations(spec);
  const markers = filterAnnotationsByFacet(resolved, paneFacetValue).xAxis;
  const sourceIndices = resolved.xAxis.flatMap((m, i) => paneFacetValue == null || m.facet == null || m.facet === paneFacetValue ? [i] : []);
  const keys = new Map<number, string>();
  const measurements: MarkerStackMeasure[] = [];
  const frameLeft = marginLeft ?? layers.marginLeft ?? TBL_MARGIN_LEFT;
  const effMarginRight = marginRight ?? TBL_MARGIN_RIGHT;
  // Use the plot's scale and the same drawable labels for cap eligibility, fitting,
  // identities and stack measurements. An undrawn entry must not cap its neighbours.
  const valueScale = width != null && markers.length > 0
    ? Plot.scale({ x: { domain: yDomain, ...(layers.xScaleOpts ?? {}), range: [frameLeft, width - effMarginRight] } }) as { apply: (v: number) => number }
    : undefined;
  const labels = markers.flatMap((m, i) => {
    const vx = Number(m.x);
    const px = Number.isFinite(vx) ? valueScale?.apply(vx) : undefined;
    if (!m.label || labelMovedToLegend(spec, m) || px == null || !Number.isFinite(px)) return [];
    const rowsOf = valueMarkerRows(m, layers);
    if (rowsOf?.length === 0) return [];
    const text = xMarkerLabel(m, groupX, annotationXValue(spec));
    return [{ m, i, px, rowsOf, text }];
  });
  // The old local stack has no height cap. Use its allowance as the compatibility ceiling,
  // additionally keeping half the original plot for rows (the section-gap safeguard).
  const fixedPane = paneFacetValue != null && !heightFromModel && height != null && labels.some(({ m }) =>
    m.labelDx == null && m.labelDy == null && (m.labelPosition ?? 'top') === 'top');
  const legacy = !historical && fixedPane && !markerRoom?.limit
    ? layoutValueMarkers({ spec, layers, yDomain, width, marginLeft, marginRight, paneFacetValue, height, heightFromModel, marginBottom, chartBars }, true).room
    : undefined;
  const budget = height == null ? Infinity : Math.max(0, height - (layers.marginTop ?? TBL_MARGIN_TOP) - (layers.marginBottom ?? marginBottom)) / 2;
  const limit = markerRoom?.limit ?? (!historical && fixedPane ? {
    budget, gaps: layers.sectionGaps?.before.length ?? 0,
    top: Math.min(legacy?.top ?? 0, budget),
    gap: Math.min(legacy?.gap ?? 0, Math.max(0, budget - Math.min(legacy?.top ?? 0, budget)) / Math.max(1, layers.sectionGaps?.before.length ?? 0)),
  } : undefined);
  const room = { top: markerRoom?.top ?? 0, gap: markerRoom?.gap ?? 0 };
  let stacked = new Map<number, StackedLabel>();
  if (width != null && valueScale) {
    const fyFaceted = layers.fyScaleOpts != null;
    const tops: StackLabel[] = [];
    // Those at `middle` or `bottom`: one that reaches up to the stack is a text the stack keeps off.
    const lower: Array<{ label: StackLabel; at: "middle" | "bottom"; row: string | undefined }> = [];
    labels.forEach(({ m, i, px, rowsOf, text }) => {
      const side = m.labelSide ?? "right";
      const anchor = side === "left" ? "end" : side === "middle" ? "middle" : "start";
      const dx = m.labelDx ?? (anchor === "end" ? -4 : anchor === "middle" ? 0 : 4);
      const fit = fitMarkerLabel(text, px, anchor, dx, width);
      if (fit) fits.set(i, fit);
      const home = rowsOf?.[0] ?? "";
      const automatic = m.labelDx == null && m.labelDy == null && (m.labelPosition ?? "top") === "top";
      if (automatic) {
        keys.set(i, JSON.stringify([home, sourceIndices[i]]));
      }
      const sharedRise = automatic ? markerRoom?.rises?.[keys.get(i)!] : undefined;
      const label: StackLabel = {
        marker: i,
        home,
        px,
        text,
        anchor,
        dx,
        ...(fit ? { fit } : {}),
        engineSide: m.labelSide == null && m.labelDx == null,
        ...(m.labelDy != null ? { labelDy: m.labelDy } : {}),
        ...(m.labelDx != null ? { labelDx: m.labelDx } : {}),
        ...(sharedRise != null ? { sharedRise } : {}),
        ...(m.strokeWidth != null ? { stroke: m.strokeWidth } : {}),
      };
      if ((m.labelPosition ?? "top") === "top") tops.push(label);
      else lower.push({ label: { ...label, labelDy: m.labelDy ?? 0 }, at: m.labelPosition as "middle" | "bottom", row: valueLabelRow(m, rowsOf) });
    });
    const homes = [...new Set(tops.map((l) => l.home))];
    const topTicks = spec.x_axis_ticks === "top" || spec.x_axis_ticks === "both";
    const gapHomes = new Set(layers.sectionGaps?.before ?? []);
    let stackContext: Parameters<typeof stackMarkerLabels>[1];
    let held: StackLabel[] = [];
    // The room moves the rows of a chart whose height is set, so the stack is laid out again until neither changes.
    for (let k = 0; k < 8; k++) {
      const sized = withMarkerRoom(layers, height, heightFromModel, room.top > 0 || room.gap > 0 ? room : undefined);
      const over =
        chartBars?.length && tops.length && sized.height != null
          ? overHorizontalBars({
              layers: sized.layers, height: sized.height, heightFromModel, marginBottom, bars: [...chartBars, ...netDotBars(spec, layers)],
              valuePx: (v) => valueScale.apply(v), frame: [frameLeft, width - effMarginRight], topDy: HORIZONTAL_MARKER_TOP_DY,
            })
          : undefined;
      const before = { ...room };
      const rows = lower.length && tops.length && sized.height != null ? horizontalRows(sized.layers, sized.height, heightFromModel, marginBottom, true) : null;
      const lifted = !rows ? [] : lower.flatMap(({ label, at, row }): StackLabel[] => {
        const cell = row == null ? ([rows.top, rows.bottom] as const) : rows.row(row);
        if (!cell) return [];
        const lines = label.fit?.lines ?? label.text.split("\n").length;
        const y = at === "middle" ? (cell[0] + cell[1]) / 2 : cell[1] - 6;
        const base = y - label.labelDy! + (at === "middle" ? 0.32 + (lines - 1) / 2 : 0) * TBL.size.annotation + 0.5;
        return homes.flatMap((home) => {
          const foot = (home === "" ? rows.top : (rows.row(home)?.[0] ?? rows.top)) + baselineUnder(HORIZONTAL_MARKER_TOP_DY) - base;
          return reachesStack(foot, lines) ? [{ ...label, home, foot }] : [];
        });
      });
      held = [...tops.filter((l) => l.labelDy != null), ...lifted];
      stackContext = {
        topDy: HORIZONTAL_MARKER_TOP_DY,
        left: frameLeft,
        // A dumbbell's gap column has its header in the right margin.
        svgWidth: effMarginRight > TBL_MARGIN_RIGHT ? width - effMarginRight + FRAME_LABEL_EDGE_PAD : width,
        // Value ticks just above the rows: the stack stands over them.
        base: (home) => (topTicks && !fyFaceted && !gapHomes.has(home) ? VALUE_TICK_ROW + valueTickExtraPx(spec) : 0),
        over,
        ...(historical ? { aboveRows: false } : {}),
      };
      stacked = stackMarkerLabels([...tops, ...lifted], stackContext);
      for (const l of tops) {
        const s = stacked.get(l.marker);
        if (!s) continue;
        const need = s.rise - HORIZONTAL_MARKER_TOP_DY + 1;
        if (gapHomes.has(l.home)) room.gap = Math.max(room.gap, need - layers.sectionGaps!.px);
        // Faceted rows have their top ticks at the svg's top (collapseFacetChromeY), over the stack.
        else room.top = Math.max(room.top, need + (topTicks && fyFaceted ? VALUE_TICK_ROW + 2 + valueTickExtraPx(spec) : 0) - (layers.marginTop ?? TBL_MARGIN_TOP));
      }
      if (limit) {
        room.top = Math.min(room.top, limit.top);
        room.gap = Math.min(room.gap, limit.gap);
      }
      if ((!over && !lower.length) || (room.top === before.top && room.gap === before.gap)) break;
    }
    for (const l of tops) {
      const s = stacked.get(l.marker);
      const lines = l.fit?.lines ?? l.text.split("\n").length;
      const loneRise = l.fit && l.fit.text !== l.text ? (lines - 1) * MARKER_LINE_H : 0;
      const rise = s?.rise ?? loneRise + (l.labelDy ?? 0);
      const key = keys.get(l.marker);
      if (key != null && !historical) {
        // The shared stack uses the standalone fit, not a pane-local cluster's wrapping.
        // Measure that form too: a wider standalone label can reach a bar or net dot that
        // the cluster's narrower form missed.
        // Do not carry a pane-local cluster's tiers into a differently ordered shared stack:
        // that stacks the same neighbours twice and can consume the whole fixed-height plot.
        // Fixed texts contribute to the standalone requirement before the union is packed.
        const solo = l.sharedRise == null ? stackMarkerLabels([l], stackContext!).get(l.marker) : undefined;
        // Another pane can use more of the fixed-height allowance. Measure bar clearance
        // at the smallest rows the common half-plot budget can leave, too.
        const smallest = limit && height != null ? withMarkerRoom(layers, height, heightFromModel, { top: limit.budget, gap: 0 }) : undefined;
        const worstOver = smallest && chartBars?.length ? overHorizontalBars({
          layers: smallest.layers, height: smallest.height!, heightFromModel, marginBottom,
          bars: [...chartBars, ...netDotBars(spec, layers)], valuePx: (v) => valueScale.apply(v),
          frame: [frameLeft, width - effMarginRight], topDy: HORIZONTAL_MARKER_TOP_DY,
        }) : undefined;
        const worstSolo = l.sharedRise == null && worstOver ? stackMarkerLabels([l], { ...stackContext!, over: worstOver }).get(l.marker) : undefined;
        const f = l.fit ?? { text: l.text, anchor: l.anchor, dx: l.dx };
        const span = labelSpan(l.px, edgeLabelWidth(f.text), f.anchor, f.dx);
        // Fixed top texts are obstacles at every candidate tier, not just the first one.
        const heldRise = held.filter((o) => o.home === l.home).reduce((need, o) => {
          const f = o.fit ?? { text: o.text, anchor: o.anchor, dx: o.dx };
          const x = labelSpan(o.px, edgeLabelWidth(f.text), f.anchor, f.dx);
          const first = o.foot != null ? o.foot + ((o.fit?.lines ?? o.text.split('\n').length) - 1) * MARKER_LINE_H : o.labelDy!;
          return span[0] < x[1] + 6 && x[0] < span[1] + 6 ? Math.max(need, first + 13 + (lines - 1) * MARKER_LINE_H) : need;
        }, 0);
        const half = Math.max(0, ((l.stroke ?? 1) - 1) / 2);
        measurements.push({ key, home: l.home, rise: l.sharedRise == null ? Math.max(solo?.rise ?? loneRise, worstSolo?.rise ?? 0, heldRise) : rise, lines,
          pane: paneFacetValue ?? '', x: [Math.min(span[0], l.px - half), Math.max(span[1], l.px + half)],
          ...(limit ? { ceiling: Math.max(0, gapHomes.has(l.home)
            ? layers.sectionGaps!.px + limit.gap + HORIZONTAL_MARKER_TOP_DY - 1
            : (layers.marginTop ?? TBL_MARGIN_TOP) + limit.top + HORIZONTAL_MARKER_TOP_DY - 1 - (topTicks && fyFaceted ? VALUE_TICK_ROW + 2 + valueTickExtraPx(spec) : 0)), allowance: gapHomes.has(l.home) ? limit.gap : limit.top, inGap: gapHomes.has(l.home) } : {}),
        });
      }
    }
  }
  return { fits, stacked, room: room.top > 0 || room.gap > 0 || measurements.length
    ? { ...room, measurements, ...(limit ? { limit } : {}), ...(markerRoom?.overflow ? { overflow: true } : {}), ...(markerRoom?.rises ? { rises: markerRoom.rises } : {}) } : undefined };
}

/** The marker labels of a horizontal chart as drawn on `rows`, laid out as `o` says: each at its line's `value`. */
export function valueMarkerLabelBoxes(o: Parameters<typeof layoutValueMarkers>[0], rows: HorizontalRows): Array<{ value: number; box: PxBox }> {
  const { spec, layers, yDomain, width, marginLeft, marginRight } = o;
  if (width == null) return [];
  const { fits, stacked } = layoutValueMarkers(o);
  const groupX = annotationValueGrouping(spec, "x");
  const frameLeft = marginLeft ?? layers.marginLeft ?? TBL_MARGIN_LEFT;
  const valueScale = Plot.scale({ x: { domain: yDomain, ...(layers.xScaleOpts ?? {}), range: [frameLeft, width - (marginRight ?? TBL_MARGIN_RIGHT)] } }) as { apply: (v: number) => number };
  return filterAnnotationsByFacet(resolveAnnotations(spec), o.paneFacetValue).xAxis.flatMap((m, i) => {
    const value = Number(m.x);
    const px = Number.isFinite(value) ? valueScale.apply(value) : NaN;
    if (!m.label || labelMovedToLegend(spec, m) || !Number.isFinite(px)) return [];
    const rowsOf = valueMarkerRows(m, layers);
    const row = valueLabelRow(m, rowsOf);
    const cell = rowsOf == null ? ([rows.top, rows.bottom] as const) : row != null ? rows.row(row) : null;
    if (!cell) return [];
    const text = xMarkerLabel(m, groupX, annotationXValue(spec));
    const stack = stacked.get(i);
    const fit = stack?.fit ?? fits.get(i);
    const anchor = fit?.anchor ?? (m.labelSide === "left" ? "end" : m.labelSide === "middle" ? "middle" : "start");
    const dx = fit?.dx ?? m.labelDx ?? (anchor === "end" ? -4 : anchor === "middle" ? 0 : 4);
    const lines = (fit?.text ?? text).split("\n");
    const at = m.labelPosition ?? "top";
    const y = at === "middle" ? (cell[0] + cell[1]) / 2 : at === "bottom" ? cell[1] - 6
      : cell[0] + HORIZONTAL_MARKER_TOP_DY - (stack ? stack.rise : fit && fit.text !== text ? (fit.lines - 1) * MARKER_LINE_H : 0);
    return [{ value, box: annotationDrawnBox(lines, px + dx, y - (m.labelDy ?? 0), anchor, at, TBL.size.annotation) }];
  });
}

/** A horizontal chart's layers and height with `room` made above its rows: the top margin (and the section
 *  gaps, for a block's own lines) grow, and so does a height the engine chose; in a host's height the rows
 *  give way. Unchanged without room. */
export function withMarkerRoom<H extends number | undefined>(
  layers: MarkLayers,
  height: H,
  heightFromModel: boolean | undefined,
  room: MarkerRoom | undefined,
): { layers: MarkLayers; height: H } {
  if (!room) return { layers, height };
  const gaps = layers.sectionGaps;
  return {
    layers: {
      ...layers,
      marginTop: (layers.marginTop ?? TBL_MARGIN_TOP) + room.top,
      ...(gaps ? { sectionGaps: { ...gaps, px: gaps.px + room.gap } } : {}),
    },
    height: (height != null && heightFromModel ? height + room.top + room.gap * (gaps?.before.length ?? 0) : height) as H,
  };
}

export function assemblePlot({
  layers,
  yDomain,
  yTicks,
  valueAffixes,
  xOpts,
  seriesNames,
  colors,
  spec,
  points,
  calloutMarks,
  drawnTexts,
  reserveOverlayLabels,
  referenceGapLabels,
  paintedPx,
  paintedMarks,
  dataMarks,
  measureOnly,
  xAxisDomain,
  width,
  height,
  heightFromModel,
  marginRight,
  document,
  classNameSuffix,
  marginLeft,
  hideYAxisLabels,
  paneFacetValue,
  paneGap,
  rowGap,
  hooks,
  printedLabelDecimals,
  markerRoom,
  chartBars,
  topLabelsOnly,
  lineLabelMargin,
  plotLost,
}: AssembleOptions): AssembleResult {
  const effMarginRight = marginRight ?? TBL_MARGIN_RIGHT;
  // How far the full-width rules (gridlines, the zero baseline, y markers) run past the frame's right
  // edge. Normally through the margin to the svg's edge; under `end_labels` the margin is the names'
  // gutter, so they stop at the frame and the names sit in white space.
  const ruleMarginRight = drawsEndLabels(spec) ? 0 : effMarginRight;
  // Shared-mode small multiples override the left margin; absent → default TBL_MARGIN_LEFT.
  // Used for the plot defaults, the gridline insetLeft / y-label dx, and the zero-baseline.
  const effMarginLeft = marginLeft ?? TBL_MARGIN_LEFT;
  // A vertical chart's top margin: a dumbbell's layer enlarges it for gap labels over the plot.
  const vMarginTop = layers.yScaleOpts != null ? TBL_MARGIN_TOP : (layers.marginTop ?? TBL_MARGIN_TOP);

  const marks: unknown[] = [];
  // Annotation LABEL text marks are collected here and pushed LAST (after every band rect, gridline,
  // axis rule, data overlay and reference line), because Plot paints in array order — a line pushed
  // after a label would paint over it, and the white halo can't rescue text drawn under a later
  // stroke. "All lines/rects, then all annotation text" keeps every label legible.
  const labelMarks: unknown[] = [];
  // Horizontal bars (layer owns the y band scale): the value axis runs along x, so the
  // chrome flips — vertical gridlines + x value-tick labels + a vertical zero baseline,
  // and the layer supplies its own category labels on the y band via xAxisMarks.
  const horizontal = layers.yScaleOpts != null;
  // The plot frame's left edge as drawn (`plotOpts` marginLeft): a horizontal chart's is its category
  // gutter, which effMarginLeft does not know.
  const frameLeft = horizontal ? (marginLeft ?? layers.marginLeft ?? TBL_MARGIN_LEFT) : effMarginLeft;
  // Faceted (vertical grouped bars): categories live on the `fx` group scale, so Plot
  // repeats the chrome per facet. We tag the chrome marks with findable classNames ONLY in
  // this case so the post-render collapse pass can find them; non-faceted output stays
  // byte-identical (Plot omits the class attribute entirely when className is undefined).
  const faceted = layers.xScaleField === "fx";
  // Faceted HORIZONTAL grouped bars: categories live on the `fy` row-facet scale, so Plot
  // repeats the VALUE chrome (vertical gridlines + value-tick labels + vertical zero rule)
  // per row facet. Same className-tagging discipline; collapsed by collapseFacetChromeY.
  const fyFaceted = layers.fyScaleOpts != null;

  // 0. Shaded x-bands (e.g. recession indicators): vertical regions painted at the very back,
  //    behind gridlines + data. Spans the full y-domain; x edges parsed via the adapter (numeric
  //    / temporal only — markerToX returns null for a categorical band scale).
  // Small multiples: scope xAxis/yAxis markers with a `facet` key to THIS pane (bands/points pass
  // through unaffected). Undefined paneFacetValue (single chart) returns the resolved set
  // unchanged, so non-faceted output stays byte-identical.
  const ann = filterAnnotationsByFacet(resolveAnnotations(spec), paneFacetValue);

  // A band / reference line opted into the legend (`legend: true`, or implied by `rug: true`) is
  // keyed THERE, so it draws no text inside the frame and reserves no auto-stagger row. Moving the
  // label out of a busy plot is the entire point of that flag — drawing both would re-create the
  // clutter it exists to remove.
  const keyedInLegend = (e: { label?: string; legend?: boolean; rug?: boolean }): boolean =>
    labelMovedToLegend(spec, e);

  // Post-render `data-annotation` tagging for keyed bands + reference lines: each entry is the
  // deterministic className Plot stamped on that mark's <g>, paired with the annotation key its
  // legend row carries. Tagging the GROUP (not its children) is enough — dimming applies to the
  // whole group, and the reverse hover-lookup walks up with `closest()`. Only KEYED entries get a
  // className at all, so a chart without the feature emits no class attribute and stays
  // byte-identical.
  const annotationGroups: Array<{ className: string; key: string }> = [];
  // Block-scoped value lines (6a): each rule's class and the first and last row of its block, for
  // collapseFacetChromeY to span. Empty on every chart but the horizontal panes' narrow fallback.
  const blockLines: Array<{ className: string; first: string; last: string }> = [];

  // Substitute a `{value}` token in yAxis/xAxis/points labels with the annotation's own
  // coordinate value (per-annotation `value_format`, else the chart's y-tick format) BEFORE
  // anything below reads `.label` — both the auto-stagger / placement geometry (which estimates
  // label px width from `label.length`) and the drawn text must see the SAME (substituted) string,
  // or the geometry would size its collision boxes from the short literal token instead of the
  // (usually longer) rendered text. Point callouts also take their row tokens here, in the same
  // single pass. Labels without a token are returned unchanged, so charts that don't use one get
  // byte-identical output. `{value}` is formatted only when the authored label asks for it, so the
  // tick-label hook is not invoked for labels that never show a value.
  const yTickFallbackFmt = withTickLabelHook(makeTickFormatter(yTicks, valueAffixes, spec.thousands_separator === true, valueAxisFormat(spec)), hooks, {
    axis: "y",
    ticks: yTicks,
    affixes: valueAffixes,
  });
  const lineFmt = valueTokenPrinter("line", spec, yTicks, valueAffixes, hooks, printedLabelDecimals);
  // A `value_format` path groups by `thousands_separator` too; the token's own format groups itself.
  const groupY = annotationValueGrouping(spec, "y");
  const groupX = annotationValueGrouping(spec, "x");
  const yAxisAnn = ann.yAxis.map((m) =>
    m.label ? { ...m, label: yMarkerLabel(m, lineFmt, groupY) } : m,
  );
  const xAxisAnn = ann.xAxis.map((m) => (m.label ? { ...m, label: xMarkerLabel(m, groupX, annotationXValue(spec)) } : m));
  // A horizontal chart's value ticks, printed once. The builders made room for the lines the chart's own prefix
  // and suffix give them; in a height already chosen, the rows give way to any more a hook adds.
  const tickTexts = horizontal ? yTicks.map(yTickFallbackFmt) : null;
  const topTickExtra = tickTexts ? Math.max(0, ...tickTexts.map(tickLinesPx)) : 0;
  const hookLinesPx = topTickExtra - valueTickExtraPx(spec);
  if (hookLinesPx > 0) {
    const mode = spec.x_axis_ticks ?? "bottom";
    layers = {
      ...layers,
      ...(mode !== "bottom" ? { marginTop: (layers.marginTop ?? TBL_MARGIN_TOP) + hookLinesPx } : {}),
      ...(mode !== "top" ? { marginBottom: (layers.marginBottom ?? xOpts.marginBottom) + hookLinesPx } : {}),
    };
  }
  // A horizontal chart's value-axis marker labels, laid out here because stacked ones take room above
  // the rows. Everything below reads the grown layout.
  const markerLayout = horizontal
    ? layoutValueMarkers({ spec, layers, yDomain, width, marginLeft, marginRight, paneFacetValue, markerRoom, height, heightFromModel, marginBottom: xOpts.marginBottom, chartBars })
    : undefined;
  const valueLabelFit = markerLayout?.fits ?? new Map<number, MarkerLabelFit>();
  const stacked = markerLayout?.stacked ?? new Map<number, StackedLabel>();
  markerRoom = markerLayout?.room;
  if (markerRoom?.overflow) measureOnly?.('annotations.xAxis: the shared marker stack exceeds the fixed-height room; labels overlap on the highest tier that fits');
  ({ layers, height } = withMarkerRoom(layers, height, heightFromModel, markerRoom));

  const printed = calloutLabelPrinter(spec, yTicks, valueAffixes, hooks, printedLabelDecimals);
  const pointsAnn = (points ?? ann.points).map((p: ResolvedPointCallout) => {
    const label = printed(p);
    return label === p.label ? p : { ...p, label };
  });

  // Auto-stagger for top-anchored annotation labels (vertical-marker + band labels): estimate each
  // label's px position/width and greedily push overlapping labels onto stacked rows so they don't
  // collide. Deterministic (no layout/getBBox), so it applies uniformly to live HTML, PNG, and SSR.
  // A marker with an explicit labelDy opts out (manual placement wins); bands are always auto.
  const LABEL_BASE_DY = 4;
  const LABEL_ROW_H = 13;
  const LABEL_GAP = 6;
  const LABEL_CHAR_PX = 6.2; // ~annotation font advance
  // Lateral offset a point-callout label takes when the frame edge flips it off centre — the same
  // magnitude the xAxis/yAxis marker labels use for their own side placement (section 6a).
  const LABEL_FLIP_DX = 6;
  const staggerDy = new Map<string, number>();
  // A vertical chart's categorical x: a category's centre px on the scale the plot draws (Plot's band
  // or point scale from the same options and range, rounded as it is: drawn-band.ts), so a marker label can be fitted
  // before the render. Grouped bars draw their categories on `fx`. Null on any other axis.
  const categoriesAt = (width: number | undefined, right = effMarginRight): { px: (c: string) => number | null; band: number; step: number } | null => {
    if (horizontal || width == null || spec.xAxisType !== "categorical") return null;
    const { axis: _axis, label: _label, ...opts } = (faceted
      ? (layers.fxScaleOpts ?? {})
      : { ...(xOpts.xPlotOpts ?? {}), ...(layers.xScaleOpts ?? {}) }) as Record<string, unknown>;
    if (!Array.isArray(opts.domain)) return null;
    const scale = drawnBand(opts, [effMarginLeft, width - right]);
    const band = scale.bandwidth ?? 0;
    return {
      band,
      step: scale.step ?? band,
      px: (c) => {
        const v = scale.apply(c) ?? NaN;
        return Number.isFinite(v) ? v + band / 2 : null;
      },
    };
  };
  const drawnCategories = categoriesAt(width);
  const frameAt = (width: number | undefined, height: number | undefined, heightFromModel: boolean | undefined) => {
    const rows = horizontal && height != null ? horizontalRows(layers, height, heightFromModel, xOpts.marginBottom) : null;
    const innerW = width != null ? width - frameLeft - effMarginRight : null;
    const innerH = height == null ? null : horizontal ? (rows ? rows.bottom - rows.top : null) : height - vMarginTop - xOpts.marginBottom;
    const top = rows ? rows.top : vMarginTop;
    const frame = innerW != null && innerW > 0 && innerH != null && innerH > 0 ? { x0: frameLeft, x1: frameLeft + innerW, y0: top, y1: top + innerH } : null;
    return { rows, frame, innerWForPx: innerW, innerHForPx: innerH };
  };
  const { rows, frame, innerWForPx, innerHForPx } = frameAt(width, height, heightFromModel);
  // Where the value labels stand. A chart given no width or height is drawn at the defaults, its section gaps added to
  // the height.
  const unsizedGaps = height == null ? drawnSectionGaps(layers, height, heightFromModel, xOpts.marginBottom) : undefined;
  const at = !layers.valueLabels
    ? null
    : width && height != null
      ? { rows, frame, categories: drawnCategories }
      : {
          ...frameAt(width || UNSIZED_WIDTH, height ?? UNSIZED_HEIGHT + (unsizedGaps ? unsizedGaps.before.length * unsizedGaps.px : 0), height == null || heightFromModel),
          categories: categoriesAt(width || UNSIZED_WIDTH),
        };
  const valueGeo = ((): (LabelGeometry & { frame: NonNullable<NonNullable<typeof at>["frame"]> }) | null => {
    if (!at?.frame || yDomain[1] === yDomain[0]) return null;
    const { rows, frame, categories } = at;
    return {
      frame,
      horizontal,
      across: (cat) => {
        if (horizontal) return rows?.row(cat) ?? null;
        const x = categories?.px(cat);
        return x == null ? null : [x - categories!.band / 2, x + categories!.band / 2];
      },
      along: (v) => {
        const share = (v - yDomain[0]) / (yDomain[1] - yDomain[0]);
        return horizontal ? frame.x0 + share * (frame.x1 - frame.x0) : frame.y1 - share * (frame.y1 - frame.y0);
      },
      ...(layers.segmentGap ? { gap: { px: layers.segmentGap, floor: SEGMENT_GAP_FLOOR } } : {}),
    };
  })();
  // The net totals and levels a pinned axis end leaves no room for are out before anything is placed around the labels.
  const labelsPast: string[] = [];
  const levelsOut = new Set<string>();
  const pinned = spec.yAxisPolicy ?? {};
  if (layers.valueLabels && valueGeo && !topLabelsOnly && (pinned.min != null || pinned.max != null)) {
    const past = labelsPastEdge(layers.valueLabels.labels, valueGeo, { width: width || UNSIZED_WIDTH, height: height ?? UNSIZED_HEIGHT, domain: yDomain, pinned });
    for (const p of past) {
      p.label.omit?.();
      if (p.label.kind === "level") levelsOut.add(p.label.cat);
      labelsPast.push(pastEdgeWarning(p, pinned[p.end]!, paneFacetValue));
    }
    if (past.length) layers = { ...layers, valueLabels: { ...layers.valueLabels, labels: layers.valueLabels.labels.filter((l) => !past.some((p) => p.label === l)) } };
    if (pinned.min != null) {
      const { rows, categories } = at!;
      const placed = (): PlacedName[] =>
        ((horizontal ? layers.rowNames?.() : xOpts.names?.(categories?.step ?? NaN)) ?? []).flatMap((name) => {
          const row = horizontal ? rows?.row(name.cat) : null;
          const x = horizontal ? valueGeo.frame.x0 : categories?.px(name.cat);
          const y = horizontal ? (row ? (row[0] + row[1]) / 2 : null) : valueGeo.frame.y1;
          return x == null || y == null ? [] : [{ name, x, y }];
        });
      for (const l of labelsOnNames(layers.valueLabels!.labels, valueGeo, yDomain, placed)) labelsPast.push(pastOnNameWarning(l, pinned.min, paneFacetValue));
    }
  }
  const categoryPx = drawnCategories?.px ?? null;
  const categoryBandPx = drawnCategories?.band ?? 0;
  // Labels fitted to the svg (annotation-paint.ts): an xAxis label that wraps or would cross an svg
  // edge, by marker index, and a band label's inward dx, by band index. Empty for every label that
  // is short and inside, so those draw exactly as they always did.
  const markerLabelFit = new Map<number, MarkerLabelFit>();
  const bandLabelDx = new Map<number, number>();
  // A band's [start, end] on the x scale. Under a pinned numeric xAxisPolicy bound it is cut at the
  // bound, and null when it lies wholly past one (not drawn, labelled or keyed). Unpinned, the
  // adapter's mapping as it always was.
  const xPinned = pinnedXBounds(spec) != null;
  const bandXs = (b: { start: string; end: string }): [ReturnType<XOpts["markerToX"]>, ReturnType<XOpts["markerToX"]>] | null => {
    // Grouped bars carry their categories on `fx`, so no x scale holds a band's ends and it draws nothing
    // (spec/noop-fields.ts): its label takes no row either.
    if (faceted) return null;
    let x1 = xOpts.markerToX({ x: b.start });
    let x2 = xOpts.markerToX({ x: b.end });
    // Annual data: the band covers its years whole, half a year either side (D2).
    if (xOpts.annualData && x1 instanceof Date && x2 instanceof Date && xAxisDomain) [x1, x2] = annualBandSpan(x1, x2, xAxisDomain);
    if (!xPinned || typeof x1 !== "number" || typeof x2 !== "number") return [x1, x2];
    return clampSpanToPinnedX(spec, x1, x2);
  };
  // A categorical x places a marker at its category's centre (O28), so its label is fitted and
  // staggered too. The block runs for one only when it has markers, so a categorical chart without
  // them (whose band labels have no px here) is untouched.
  const numericX = xAxisDomain != null && xAxisDomain[1] > xAxisDomain[0];
  /** A vertical chart's bar's left and right svg x at right margin `right`. */
  const barAcross = (b: ChartBar, right = effMarginRight, cats = right === effMarginRight ? drawnCategories : categoriesAt(width, right)): [number, number] | null => {
    if (b.x0 != null) {
      if (!numericX || width == null) return null;
      const px = (v: number): number => effMarginLeft + ((v - xAxisDomain![0]) / (xAxisDomain![1] - xAxisDomain![0])) * (width - effMarginLeft - right);
      return [px(b.x0), px(b.x1!)];
    }
    const mid = b.cat == null ? null : cats?.px(b.cat);
    if (mid == null) return null;
    if (b.r != null) return [mid - b.r, mid + b.r];
    const left = mid - cats!.band / 2;
    if (!faceted) return [left, left + cats!.band];
    const inner = drawnBand(layers.xScaleOpts as Record<string, unknown>, [0, cats!.band]);
    const at = inner.apply(b.slot);
    return at == null ? null : [left + at, left + at + (inner.bandwidth ?? 0)];
  };
  /** The centre px of a callout's bar: its category's, or on grouped bars its series' bar in the group, and the
   *  whole group for one that names no series. */
  const calloutCentre = (cat: string, series: string | undefined, cats = drawnCategories): number | null => {
    const mid = cats?.px(cat) ?? null;
    if (mid == null || !faceted || series == null) return mid;
    const inner = drawnBand(layers.xScaleOpts as Record<string, unknown>, [0, cats!.band]);
    const at = inner.apply(series);
    return at == null || !Number.isFinite(at) ? null : mid - cats!.band / 2 + at + (inner.bandwidth ?? 0) / 2;
  };
  // The colours painted under `box` (svg px) by the chart's bars, steps, bins or areas. Null where any of it is on the
  // card, so that a label half on a bar keeps the colour of its line, or where one there cannot be read as a colour.
  const paintedUnder = ((): ((box: PxBox) => string[] | null) => {
    if ((!paintedMarks && !layers.paintedBands) || width == null || height == null || yDomain[1] === yDomain[0]) return () => null;
    let boxes: PaintedBox[] | undefined;
    let bands: { bands: Array<{ run: Array<[number, number, number]>; fills: string[] }>; fades: PaintedBox[] } | undefined;
    const drawnRows = horizontal ? horizontalRows(layers, height, heightFromModel, xOpts.marginBottom, true) : null;
    const top = drawnRows?.top ?? vMarginTop;
    const bottom = drawnRows?.bottom ?? height - xOpts.marginBottom;
    const [from, to] = [frameLeft, width - effMarginRight];
    const along = (v: number): number => {
      const raw = (v - yDomain[0]) / (yDomain[1] - yDomain[0]);
      const share = layers.segmentGap ? raw : Math.min(1, Math.max(0, raw));
      return horizontal ? from + share * (to - from) : bottom - share * (bottom - top);
    };
    const xAt = (x: number | string): number => (typeof x === "string" ? (drawnCategories?.px(x) ?? NaN) : numericX ? from + ((x - xAxisDomain![0]) / (xAxisDomain![1] - xAxisDomain![0])) * (to - from) : NaN);
    const boxOf = (m: PaintedMark): PaintedBox[] => {
      const paint = { fills: m.fills, ...(m.opacity != null ? { opacity: m.opacity } : {}) };
      const [a, b] = [along(m.lo), along(m.hi)].sort((p, q) => p - q) as [number, number];
      if (horizontal) {
        const row = m.cat == null ? null : drawnRows?.row(m.cat);
        if (!row) return [];
        const inner = m.slot == null ? null : drawnBand(layers.yScaleOpts as Record<string, unknown>, [0, row[1] - row[0]]);
        const y0 = row[0] + (inner?.apply(m.slot) ?? 0);
        return [{ ...paint, x0: a, x1: b, y0, y1: inner ? y0 + (inner.bandwidth ?? 0) : row[1] }];
      }
      const x = m.cat != null ? barAcross({ cat: m.cat, ...(m.slot != null ? { slot: m.slot } : {}), lo: m.lo, hi: m.hi }) : [xAt(m.x0!), xAt(m.x1!)];
      return x && x.every(Number.isFinite) ? [{ ...paint, x0: Math.min(x[0]!, x[1]!), x1: Math.max(x[0]!, x[1]!), y0: a, y1: b }] : [];
    };
    // A mark in `none` paints nothing.
    const drawn = <T extends { fills: string[] }>(marks: T[]): T[] => marks.filter((m) => !m.fills.includes("none"));
    const readable = (fills: string[] | null | undefined): string[] | null => (fills?.every((f) => parseCssColor(f)) ? fills : null);
    return (box) => {
      if (layers.paintedBands) {
        if (!bands) {
          const own = layers.paintedBands();
          bands = {
            bands: drawn(own.bands).map(({ run, fills }) => ({ fills, run: run.map((q): [number, number, number] => [xAt(q.x), along(q.y1), along(q.y2)]).sort((p, q) => p[0] - q[0]) })),
            fades: own.fades.flatMap(boxOf),
          };
        }
        const under = fillsUnderBands(box, bands.bands, bands.fades);
        return readable(under?.covered ? under.fills : null);
      }
      if (!boxes) {
        const marks = paintedMarks!();
        if (layers.segmentGap) {
          // Open gaps before clipping and before removing transparent rows: both
          // participate in the SVG pass's ordering even when they paint no fill.
          const cut = (v: number): number => Math.max(horizontal ? from : top, Math.min(horizontal ? to : bottom, v));
          boxes = drawn(gappedStackBoxes(marks.flatMap(boxOf), layers.segmentGap, horizontal)).map(b =>
            horizontal ? { ...b, x0: cut(b.x0), x1: cut(b.x1) } : { ...b, y0: cut(b.y0), y1: cut(b.y1) });
        } else boxes = drawn(marks).flatMap(boxOf);
      }
      return readable(coveredBy(box, boxes) ? fillsUnder(box, boxes) : null);
    };
  })();
  /** The ink of a reference-line or band label in `color` (its author's own when `own`), its box with the halo at `box`: wholly over
   *  filled marks the one that reads there, as a callout's. Null anywhere else: it keeps its colour and halo. */
  const labelInk = (at: "annotations.xAxis" | "annotations.yAxis" | "annotations.bands", label: string, color: string, own: boolean, box: PxBox): { fill: string; halo: boolean } | null => {
    const r = CALLOUT_HALO_RIM;
    const fills = paintedUnder({ x0: box.x0 + r, x1: box.x1 - r, y0: box.y0 + r, y1: box.y1 - r });
    if (!fills) return null;
    const best = own ? ownInk(color, fills) : calloutInk(fills);
    const who = `${at} ${JSON.stringify(label.replace(/\n/g, " "))}${paneFacetValue === undefined ? "" : ` in pane ${JSON.stringify(paneFacetValue)}`}`;
    if (own && best.ink !== color) measureOnly?.(colorWarning(who, fills, color, best));
    else if (best.score < READS_AT) measureOnly?.(inkWarning(who, fills, best));
    return { fill: best.ink, halo: best.halo };
  };
  /** Where a label the plot anchors at `vAnchor` stands, in svg px: at `x` along the x scale, its px where it is a category's or
   *  a value on a horizontal chart, in the row `row` there. Null without px geometry. */
  const anchoredAt = (x: number | Date | string, vAnchor: "top" | "middle" | "bottom", row?: string): [number, number] | null => {
    if (width == null || height == null) return null;
    let [y0, y1] = [vMarginTop, height - xOpts.marginBottom];
    const span = width - effMarginRight - frameLeft;
    let px: number;
    if (horizontal) {
      const drawnRows = horizontalRows(layers, height, heightFromModel, xOpts.marginBottom, true);
      const cell = !drawnRows ? null : row == null ? [drawnRows.top, drawnRows.bottom] : drawnRows.row(row);
      if (!cell) return null;
      [y0, y1] = cell as [number, number];
      px = frameLeft + ((Number(x) - yDomain[0]) / (yDomain[1] - yDomain[0])) * span;
    } else if (typeof x === "string") px = categoryPx?.(x) ?? NaN;
    else px = numericX ? frameLeft + ((+x - xAxisDomain![0]) / (xAxisDomain![1] - xAxisDomain![0])) * span : NaN;
    return Number.isFinite(px) ? [px, vAnchor === "top" ? y0 : vAnchor === "bottom" ? y1 : (y0 + y1) / 2] : null;
  };
  // Horizontal reference lines' labels, by marker index, on a vertical chart with bars.
  const lineLabels = new Map<number, LineLabelPlace & { box: PxBox }>();
  let lineLabelRoom: LineLabelRoom | undefined;
  // The labels of reference lines and markers where they usually stand, for a callout that is moved off a bar.
  const usualLabels: PxBox[] = [];
  // Final boxes of band and vertical-reference text, settled before horizontal labels search.
  const settledAnnotations: PxBox[] = [];
  if (chartBars?.length && !horizontal && width != null && height != null && yDomain[1] !== yDomain[0]) {
    const span = height - vMarginTop - xOpts.marginBottom;
    const py = (v: number): number => vMarginTop + ((yDomain[1] - v) / (yDomain[1] - yDomain[0])) * span;
    const size = TBL.size.annotation;
    const margin = effMarginRight;
    const base = lineLabelMargin ?? margin;
    const plot = width - effMarginLeft - margin;
    // Its last group's right edge on grouped bars, where the label is drawn, else the frame's.
    const lastGroup = faceted ? (layers.fxScaleOpts?.domain as string[] | undefined)?.at(-1) : undefined;
    const boxAtMargin = (m: YAxisMarker, margin: number): PxBox | null => {
      if (!m.label || keyedInLegend(m)) return null;
      const { x, dx, dy, anchor, lineAnchor } = lineLabelPlace(m);
      const cats = lastGroup == null ? null : margin === effMarginRight ? drawnCategories : categoriesAt(width, margin);
      const right = cats ? (cats.px(lastGroup!) ?? NaN) + cats.band / 2 : width - margin;
      const at = x === "left" ? effMarginLeft : x === "middle" ? (effMarginLeft + width - margin) / 2 : right;
      const box = annotationDrawnBox(m.label.split("\n"), at + dx, py(m.y) + dy, anchor, lineAnchor ?? "middle", size);
      // Plot draws text half a px right and down on a screen of one device px to the px, and in the PNG.
      return { ...box, x1: box.x1 + 0.5, y1: box.y1 + 0.5 };
    };
    const boxes = yAxisAnn.map((m) => boxAtMargin(m, margin));
    if (yAxisAnn.some((m, i) => boxes[i] && !placedByHand(m))) {
      const at = (right: number): LineLabelPlot => {
        const cats = right === margin ? drawnCategories : categoriesAt(width, right);
        const bars = [...chartBars, ...netDotBars(spec, layers)].flatMap((b): PxBox[] => {
          const x = barAcross(b, right, cats);
          const y = paintedBar(b, yDomain, vMarginTop, span);
          return x && y ? [{ x0: x[0], x1: x[1], y0: y[0], y1: y[1] }] : [];
        });
        const values = (layers.valueLabels?.labels ?? []).flatMap((l): PxBox[] => {
          const mid = cats?.px(l.cat);
          if (mid == null) return [];
          const lines = l.text.split("\n");
          const w = Math.max(...lines.map((t) => measuredLabelWidth(t, l.size))) * l.bold;
          const x0 = mid + l.dx - (l.anchor === "middle" ? w / 2 : l.anchor === "end" ? w : 0);
          const y = py(l.value) + l.baseline;
          return [{ x0, x1: x0 + w, y0: y - CAP_EM * l.size, y1: y + (lines.length - 1 + DESCENDER_EM) * l.size }];
        });
        const callouts = pointsAnn.flatMap((p): PxBox[] => {
          const x = p._row ?? (p.x == null ? null : xOpts.markerToX({ x: p.x }));
          const across = typeof x === "string" ? calloutCentre(x, p.series, cats) : x == null || !numericX ? null : effMarginLeft + ((+x - xAxisDomain![0]) / (xAxisDomain![1] - xAxisDomain![0])) * (width - effMarginLeft - right);
          if (across == null || !Number.isFinite(p.y as number)) return [];
          const bar = p.barSpot;
          if (bar) {
            const { w, h } = barCalloutBlock(p.label, bar.wrapPx, TBL.size.annotation);
            const near = py(bar.anchor) + bar.off;
            return [{ x0: across + bar.dx - w / 2 - CALLOUT_HALO_RIM, x1: across + bar.dx + w / 2 + CALLOUT_HALO_RIM, y0: bar.dir < 0 ? near - h : near, y1: bar.dir < 0 ? near : near + h }];
          }
          // One neither its author nor pane.ts has placed goes after these labels, and keeps off them.
          if (p.position == null && p.dx == null && p.dy == null) return [];
          const lines = (p.maxWidth != null ? wrapToWidth(p.label, p.maxWidth, TBL.size.annotation) : p.label).split("\n");
          const point: [number, number] = [across, py(p.y as number)];
          const [dx, dy] = p.position != null
            ? positionOffset(p.position, lines, p.markerReach, point, { x0: effMarginLeft, x1: width - right, y0: vMarginTop, y1: vMarginTop + span })
            : [p.dx ?? 0, defaultDy(p)];
          return [calloutDrawnBox(lines, point[0] + dx, point[1] + dy, "middle", TBL.size.annotation)];
        });
        return { bars, texts: [...values, ...callouts], left: effMarginLeft };
      };
      const now = at(margin);
      const limit = marginLimit(base, plot + margin - base, plotLost);
      const free = (box: PxBox): LineLabelPlace => placeLineLabel(box, { width, margin, limit, at: (r) => (r === margin ? now : at(r)), others: [] });
      // Those that stay are placed first, so the ones that move keep off them.
      const settled = boxes.flatMap((box, i) => (box && (placedByHand(yAxisAnn[i]!) || !free(box).onBar && free(box).shift === 0) ? [i] : []));
      const others = settled.map((i) => (r: number): PxBox => boxAtMargin(yAxisAnn[i]!, r)!);
      yAxisAnn.forEach((m, i) => {
        const box = boxes[i];
        if (!box || placedByHand(m) || settled.includes(i)) return;
        const place = placeLineLabel(box, { width, margin, limit, at: (r) => (r === margin ? now : at(r)), others });
        const stands = { ...box, x0: box.x0 + place.shift, x1: box.x1 + place.shift };
        // At the end of its line, now or at the margin it asks for, it stands by the image's edge whatever the margin.
        const atEnd = lineEndShift(box, width);
        others.push((r) => (place.shift === atEnd || (place.margin != null && r >= place.margin) ? moveAcross(box, atEnd) : moveAcross(boxAtMargin(m, r)!, place.shift)));
        lineLabels.set(i, { ...place, box: stands });
        if (place.onBar) measureOnly?.(labelOnBarWarning("annotations.yAxis", m.label!.replace(/\n/g, " "), undefined, paneFacetValue));
      });
      const need = Math.max(0, ...[...lineLabels.values()].map((l) => l.margin ?? 0));
      lineLabelRoom = { plot, ...(need > 0 ? { margin: need } : {}) };
    }
    boxes.forEach((box, i) => { if (box && !lineLabels.get(i)?.shift) usualLabels.push(box); });
  }
  if (width != null && (numericX || (categoryPx != null && (xAxisAnn.length > 0 || ann.bands.some((b) => b.label && !keyedInLegend(b)))))) {
    const innerW = width - effMarginLeft - effMarginRight;
    const toPx = (v: number | Date | string | null): number | null => {
      if (v == null || typeof v === "string" || !numericX) return null;
      const n = typeof v === "number" ? v : v.getTime();
      return effMarginLeft + ((n - xAxisDomain![0]) / (xAxisDomain![1] - xAxisDomain![0])) * innerW;
    };
    const markerPx = (v: number | Date | string | null): number | null =>
      typeof v === "string" ? (categoryPx?.(v) ?? null) : toPx(v);
    /** Where a band's label starts from, less its dx: the band's `start`, a category's at its centre. Null for a band that is not drawn. */
    const bandPx = (b: { start: string; end: string }): number | null => {
      const bx = bandXs(b);
      return !bx || bx[0] == null || bx[1] == null ? null : markerPx(bx[0]);
    };
    type Iv = [number, number];
    // Two labels in the same stagger row collide when their px spans come within LABEL_GAP.
    const hit = (a: Iv, b: Iv): boolean => a[0] < b[1] + LABEL_GAP && b[0] < a[1] + LABEL_GAP;
    // Per-row occupied x-spans. Seeded FIRST with the y-axis reference-line labels: those sit at a
    // fixed data-y (they can't move), so the top-anchored x-marker / band labels flow AROUND them,
    // dropping to a lower row when they would otherwise overlap — e.g. a right-edge "Section 122
    // expiry" x-marker vs. a near-top right-anchored "Assumed ceiling" y-marker at the same corner.
    const rowsOcc: Iv[][] = [];
    const reserve = (row: number, iv: Iv): void => {
      while (rowsOcc.length <= row) rowsOcc.push([]);
      rowsOcc[row]!.push(iv);
    };
    // Vertical scale (needs height) → the stagger row each fixed y-marker label lands in.
    const innerHForRows = height != null ? height - vMarginTop - xOpts.marginBottom : null;
    // The py formula below is orientation-free (it divides by the SIGNED span), so a reversed axis
    // reserves its rows correctly too — only a DEGENERATE domain has to bail out.
    if (innerHForRows != null && innerHForRows > 0 && yDomain[1] !== yDomain[0]) {
      for (const [i, m] of yAxisAnn.entries()) {
        if (!m.label || keyedInLegend(m)) continue;
        const py = vMarginTop + ((yDomain[1] - m.y) / (yDomain[1] - yDomain[0])) * innerHForRows;
        // Applied SVG dy = labelSide base (top -7 / middle 0 / bottom +6) minus labelDy (+ = UP).
        const relSide = m.labelSide ?? "top";
        const baseDy = relSide === "middle" ? 0 : relSide === "bottom" ? 6 : -7;
        const ly = py + baseDy - (m.labelDy ?? 0);
        // Off the image, where a pinned axis leaves its line far outside: not seen, so it takes no row.
        const box = annotationDrawnBox(m.label.split("\n"), 0, ly, "start", "middle", TBL.size.annotation);
        if (box.y1 < 0 || box.y0 > height!) continue;
        const row = Math.max(0, Math.round((ly - vMarginTop - LABEL_BASE_DY) / LABEL_ROW_H));
        const w = m.label.length * LABEL_CHAR_PX;
        const alongPos = m.labelPosition ?? "right";
        const left = alongPos === "left";
        const mid = alongPos === "middle";
        const dx = m.labelDx != null ? m.labelDx : mid ? 0 : left ? 6 : -6;
        const l = mid
          ? effMarginLeft + innerW / 2 + dx - w / 2
          : left
            ? effMarginLeft + dx
            : width - effMarginRight + dx - w;
        const placed = lineLabels.get(i);
        reserve(row, placed?.shift ? [placed.box.x0, placed.box.x1] : [l, l + w]);
      }
    }
    // `lines`: stagger rows the label takes (a wrapped xAxis label takes two). `wrapped`: the
    // two-line form of an xAxis label that fits on one line, tried only if the one line collides.
    // `cluster`: an xAxis label that may be placed with its neighbours (placeLabelCluster): a
    // top label whose side and dx the author left to the engine.
    type L = {
      id: string;
      iv: Iv;
      lines: number;
      wrapped?: { iv: Iv; fit: MarkerLabelFit; marker: number };
      cluster?: ClusterLabel;
    };
    let labels: L[] = [];
    // The rows a text lies in that has `lines` lines and its last baseline `last` px below the plot's top. A row's text
    // is LABEL_BASE_DY below the top and 0.71em more to its baseline.
    const rowsUnder = (last: number, lines: number): number[] => {
      const size = TBL.size.annotation;
      const base = LABEL_BASE_DY + 0.71 * size;
      const [y0, y1] = [last - (lines - 1 + CAP_EM) * size, last + DESCENDER_EM * size];
      const rows: number[] = [];
      for (let r = Math.max(0, Math.floor((y0 - base - DESCENDER_EM * size) / LABEL_ROW_H) + 1); base + r * LABEL_ROW_H - CAP_EM * size < y1; r++) rows.push(r);
      return rows;
    };
    ann.bands.forEach((b, i) => {
      if (!b.label || keyedInLegend(b)) return;
      const px = bandPx(b);
      if (px == null) return;
      // A label that would run past the svg's right edge moves inward (D4).
      const inward = bandLabelInwardDx(b.label, px, width);
      if (inward != null) {
        bandLabelDx.set(i, inward);
        const w = annotationLabelWidth(b.label);
        labels.push({ id: `b${i}`, iv: [px + inward, px + inward + w], lines: 1 });
        return;
      }
      const w = b.label.length * LABEL_CHAR_PX;
      labels.push({ id: `b${i}`, iv: [px + 6, px + 6 + w], lines: 1 });
    });
    xAxisAnn.forEach((m, i) => {
      if (!m.label || keyedInLegend(m)) return;
      if (xPastPinnedBound(spec, m.x)) return;
      const px = markerPx(xOpts.markerToX(m));
      if (px == null) return;
      const side = m.labelSide ?? "right";
      const anchor = side === "left" ? "end" : side === "middle" ? "middle" : "start";
      const dx = m.labelDx != null ? m.labelDx : anchor === "end" ? -4 : anchor === "middle" ? 0 : 4;
      // A label that would cross an svg edge on one line wraps and takes the side of its line with
      // room (O16, D4). Every position, so a "middle" or "bottom" label stays inside too.
      const fit = fitMarkerLabel(m.label, px, anchor, dx, width);
      if (fit) markerLabelFit.set(i, fit);
      const ivOf = (a: "start" | "middle" | "end", d: number, w: number): Iv => {
        const left = a === "end" ? px + d - w : a === "middle" ? px + d - w / 2 : px + d;
        return [left, left + w];
      };
      // Only "top" labels auto-stagger; one at "middle" or "bottom" stays, and takes the rows its text lies in.
      if ((m.labelPosition ?? "top") !== "top") {
        if (innerHForRows == null || innerHForRows <= 0) return;
        const lines = (fit?.text ?? m.label).split("\n");
        const mid = m.labelPosition === "middle";
        const y = (mid ? innerHForRows / 2 : innerHForRows - 6) - (m.labelDy ?? 0);
        const last = y + (mid ? 0.32 + (lines.length - 1) / 2 : 0) * TBL.size.annotation;
        const iv = ivOf(fit?.anchor ?? anchor, fit?.dx ?? dx, fit?.width ?? Math.max(...lines.map((s) => s.length)) * LABEL_CHAR_PX);
        for (const r of rowsUnder(last, lines.length)) reserve(r, iv);
        return;
      }
      const wrapped = fit ? null : wrappedMarkerLabel(m.label, anchor, dx);
      const engineSide = m.labelSide == null && m.labelDx == null;
      labels.push({
        id: `m${i}`,
        // An author's "\n" label takes one row per line, as wide as its widest line.
        iv: ivOf(fit?.anchor ?? anchor, fit?.dx ?? dx, fit?.width ?? Math.max(...m.label.split("\n").map((s) => s.length)) * LABEL_CHAR_PX),
        lines: fit?.lines ?? m.label.split("\n").length,
        ...(wrapped ? { wrapped: { iv: ivOf(anchor, dx, wrapped.width), fit: wrapped, marker: i } } : {}),
        ...(engineSide ? { cluster: { marker: i, px, text: m.label } } : {}),
      });
    });
    labels.sort((a, b) => a.iv[0] - b.iv[0]);
    // The first row from the top where every row the label takes is free.
    const firstFree = (iv: Iv, lines: number): number => {
      for (let r = 0; ; r++) {
        let free = true;
        for (let k = 0; k < lines && free; k++) if (rowsOcc[r + k]?.some((o) => hit(o, iv))) free = false;
        if (free) return r;
      }
    };
    // Round 1's greedy stagger, label by label in order of left edge. A label in one of `clusters`
    // is placed with its whole cluster when the first of them comes up (placeLabelCluster); a
    // cluster that no layout fits falls back to the greedy. Records where each label landed.
    const seeds = rowsOcc.map((r) => r.slice());
    const fitsBefore = new Map(markerLabelFit);
    const landed = new Map<string, { row: number; lines: number; iv: Iv }>();
    const markerLines = xAxisAnn.flatMap((m, i) => {
      const px = xPastPinnedBound(spec, m.x) ? null : markerPx(xOpts.markerToX(m));
      return px == null ? [] : [{ marker: i, px }];
    });
    const stagger = (clusters: ClusterLabel[][]): void => {
      rowsOcc.length = 0;
      for (const r of seeds) rowsOcc.push(r.slice());
      markerLabelFit.clear();
      for (const [k, v] of fitsBefore) markerLabelFit.set(k, v);
      const clusterOf = new Map<number, ClusterLabel[]>();
      for (const c of clusters) for (const m of c) clusterOf.set(m.marker, c);
      const settled = new Set<number>();
      for (const l of labels) {
        if (l.cluster && settled.has(l.cluster.marker)) continue;
        const c = l.cluster ? clusterOf.get(l.cluster.marker) : undefined;
        if (c) {
          for (const m of c) clusterOf.delete(m.marker);
          const placed = placeLabelCluster(c, {
            left: effMarginLeft,
            svgWidth: width,
            lines: markerLines,
            free: (row, iv) => !rowsOcc[row]?.some((o) => hit(o, iv)),
            hit,
          });
          if (placed) {
            for (const p of placed) {
              const px = c.find((m) => m.marker === p.marker)!.px;
              const a = p.fit.anchor;
              const iv: Iv = a === "end" ? [px + p.fit.dx - p.fit.width, px + p.fit.dx] : [px + p.fit.dx, px + p.fit.dx + p.fit.width];
              for (let k = 0; k < p.fit.lines; k++) reserve(p.row + k, iv);
              staggerDy.set(`m${p.marker}`, LABEL_BASE_DY + p.row * LABEL_ROW_H);
              markerLabelFit.set(p.marker, p.fit);
              landed.set(`m${p.marker}`, { row: p.row, lines: p.fit.lines, iv });
              settled.add(p.marker);
            }
            continue;
          }
        }
        let iv = l.iv;
        let lines = l.lines;
        let r = firstFree(iv, lines);
        // A long one-line label pushed below the top row wraps when its two-line form starts higher.
        if (r > 0 && l.wrapped) {
          const r2 = firstFree(l.wrapped.iv, 2);
          if (r2 < r) {
            ({ iv } = l.wrapped);
            lines = 2;
            r = r2;
            markerLabelFit.set(l.wrapped.marker, l.wrapped.fit);
          }
        }
        for (let k = 0; k < lines; k++) reserve(r + k, iv);
        staggerDy.set(l.id, LABEL_BASE_DY + r * LABEL_ROW_H);
        landed.set(l.id, { row: r, lines, iv });
      }
    };
    const layOut = (): void => {
      stagger([]);
      // xAxis labels close enough to interact form clusters: two labels interact when, on one line
      // and on the same side of their lines, they would collide, or when they collide as placed
      // above. Every cluster of two or more is placed again as a set; a label with nothing near it
      // keeps the placement above.
      const loose = labels.flatMap((l) => (l.cluster ? [l.cluster] : [])).sort((a, b) => a.px - b.px || a.marker - b.marker);
      if (loose.length > 1) {
        const parent = loose.map((_, i) => i);
        const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
        const g = MARKER_LABEL_LINE_GAP;
        for (let i = 0; i < loose.length; i++)
          for (let j = i + 1; j < loose.length; j++) {
            const a = loose[i]!;
            const b = loose[j]!;
            const wa = annotationLabelWidth(a.text);
            const wb = annotationLabelWidth(b.text);
            const sameSide =
              hit([a.px + g, a.px + g + wa], [b.px + g, b.px + g + wb]) || hit([a.px - g - wa, a.px - g], [b.px - g - wb, b.px - g]);
            if (sameSide || hit(landed.get(`m${a.marker}`)!.iv, landed.get(`m${b.marker}`)!.iv)) parent[root(j)] = root(i);
          }
        const groups = new Map<number, typeof loose>();
        loose.forEach((m, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), m]));
        const clusters = [...groups.values()].filter((c) => c.length > 1);
        if (clusters.length) stagger(clusters);
      }
    };
    layOut();
    // One its author nudged (`labelDy`) is drawn off the row it took. Where another then stands on it, it stays there
    // and the others are laid out again round its text.
    const nudged = xAxisAnn.flatMap((m, i) => {
      const at = landed.get(`m${i}`);
      if (!m.labelDy || !at) return [];
      const dy = staggerDy.get(`m${i}`)!;
      return [{ id: `m${i}`, i, dy, fit: markerLabelFit.get(i), iv: at.iv, rows: rowsUnder(dy - m.labelDy + (0.71 + at.lines - 1) * TBL.size.annotation, at.lines) }];
    });
    const free = labels.filter((l) => !nudged.some((n) => n.id === l.id));
    if (free.some((l) => {
      const at = landed.get(l.id)!;
      return nudged.some((n) => hit(n.iv, at.iv) && n.rows.some((r) => r >= at.row && r < at.row + at.lines));
    })) {
      labels = free;
      for (const n of nudged) for (const r of n.rows) {
        while (seeds.length <= r) seeds.push([]);
        seeds[r]!.push(n.iv);
      }
      layOut();
      for (const n of nudged) {
        staggerDy.set(n.id, n.dy);
        if (n.fit) markerLabelFit.set(n.i, n.fit);
        else markerLabelFit.delete(n.i);
      }
    }
    if (topLabelsOnly) {
      const at = (id: string, text: string, x: number, anchor: "start" | "middle" | "end") => {
        const box = annotationDrawnBox(text.split("\n"), x, vMarginTop + staggerDy.get(id)!, anchor, "top", TBL.size.annotation);
        const bars = [...(chartBars ?? []), ...netDotBars(spec, layers)].filter((b) => {
          const s = barAcross(b);
          return s != null && s[0] < box.x1 + BAR_CLEAR && s[1] > box.x0 - BAR_CLEAR;
        });
        return { of: id[0] === "b" ? "bands" as const : "xAxis" as const, text: text.replace(/\n/g, " "), ...box, bars, letters: letterBoxes(text.split("\n"), x, vMarginTop + staggerDy.get(id)! + 0.71 * TBL.size.annotation, anchor, TBL.size.annotation) };
      };
      const topLabels = labels.flatMap(({ id }) => {
        const i = Number(id.slice(1));
        if (id[0] === "b") return [at(id, ann.bands[i]!.label!, bandPx(ann.bands[i]!)! + (bandLabelDx.get(i) ?? 6), "start")];
        const m = xAxisAnn[i]!;
        // One its author nudged stays where that puts it.
        if (m.labelDy != null) return [];
        const fit = markerLabelFit.get(i);
        const anchor = fit?.anchor ?? (m.labelSide === "left" ? "end" : m.labelSide === "middle" ? "middle" : "start");
        const dx = fit?.dx ?? m.labelDx ?? (anchor === "end" ? -MARKER_LABEL_LINE_GAP : anchor === "middle" ? 0 : MARKER_LABEL_LINE_GAP);
        return [at(id, fit?.text ?? m.label!, markerPx(xOpts.markerToX(m))! + dx, anchor)];
      });
      const size = TBL.size.annotation;
      // `last`: the last baseline, px below the plot's top.
      const boxOf = (lines: string[], x: number, last: number, anchor: "start" | "middle" | "end"): PxBox => ({
        ...annotationDrawnBox(lines, x, 0, anchor, "top", size),
        y0: vMarginTop + last - (lines.length - 1 + CAP_EM) * size,
        y1: vMarginTop + last + DESCENDER_EM * size,
      });
      const lastOfTop = (id: string, lines: string[]): number => staggerDy.get(id)! + (0.71 + lines.length - 1) * size;
      const markerLabels = [
        ...ann.bands.flatMap((b, i) => {
          if (!staggerDy.has(`b${i}`)) return [];
          const lines = b.label!.split("\n");
          return [boxOf(lines, bandPx(b)! + (bandLabelDx.get(i) ?? 6), lastOfTop(`b${i}`, lines), "start")];
        }),
        ...xAxisAnn.flatMap((m, i) => {
          const px = !m.label || keyedInLegend(m) || xPastPinnedBound(spec, m.x) ? null : markerPx(xOpts.markerToX(m));
          if (px == null) return [];
          const fit = markerLabelFit.get(i);
          const anchor = fit?.anchor ?? (m.labelSide === "left" ? "end" : m.labelSide === "middle" ? "middle" : "start");
          const dx = fit?.dx ?? m.labelDx ?? (anchor === "end" ? -MARKER_LABEL_LINE_GAP : anchor === "middle" ? 0 : MARKER_LABEL_LINE_GAP);
          const lines = (fit?.text ?? m.label!).split("\n");
          const where = m.labelPosition ?? "top";
          if (where === "top" ? !staggerDy.has(`m${i}`) : innerHForRows == null) return [];
          const last = where === "top" ? lastOfTop(`m${i}`, lines) : where === "middle" ? innerHForRows! / 2 + (0.32 + (lines.length - 1) / 2) * size : innerHForRows! - 6;
          return [boxOf(lines, px + dx, last - (m.labelDy ?? 0), anchor)];
        }),
      ];
      return { svg: {} as SVGSVGElement, seriesHatches: new Map(), seriesPainted: new Map(), seriesPaints: new Map(), labelNotes: [], segmentLabelsDropped: false, tickValues: yTicks, topLabels, markerLabels };
    }
  }
  if (topLabelsOnly) return { svg: {} as SVGSVGElement, seriesHatches: new Map(), seriesPainted: new Map(), seriesPaints: new Map(), labelNotes: [], segmentLabelsDropped: false, tickValues: yTicks, topLabels: [] };

  ann.bands.forEach((band, bandIdx) => {
    const bx = bandXs(band);
    if (!bx) return;
    const [x1, x2] = bx;
    if (x1 == null || x2 == null) return;
    const bandClass = keyedInLegend(band) ? `${X_BAND_CLASS}-${bandIdx}` : undefined;
    if (bandClass) annotationGroups.push({ className: bandClass, key: annotationKey(band.label as string) });
    marks.push(
      Plot.rect([{ x1, x2, y1: yDomain[0], y2: yDomain[1] }], {
        x1: "x1",
        x2: "x2",
        y1: "y1",
        y2: "y2",
        fill: resolveColorOr(band.color, TBL.color.annotationDim),
        fillOpacity: BAND_FILL_OPACITY,
        ...(bandClass ? { className: bandClass } : {}),
      }),
    );
    if (band.label && !keyedInLegend(band)) {
      // Band label at the top of the region, just inside its left edge (auto-staggered). Deferred
      // to labelMarks so it paints over the axis rules that cross it.
      const dx = bandLabelDx.get(bandIdx) ?? 6;
      const dy = staggerDy.get(`b${bandIdx}`) ?? 4;
      if (drawnTexts && !horizontal && typeof x1 !== "string") {
        drawnTexts.push({ x: x1, y: yDomain[1], box: annotationDrawnBox(band.label.split("\n"), dx, dy, "start", "top", TBL.size.annotation) });
      }
      const labelPx = typeof x1 === "string" ? (categoryPx?.(x1) ?? null) : null;
      if (labelPx != null) usualLabels.push(annotationDrawnBox(band.label.split("\n"), labelPx + dx, vMarginTop + dy, "start", "top", TBL.size.annotation));
      const from = anchoredAt(x1, "top");
      if (from) settledAnnotations.push(annotationDrawnBox(band.label.split("\n"), from[0] + dx, from[1] + dy, "start", "top", TBL.size.annotation));
      const ink = from && labelInk("annotations.bands", band.label, TBL.color.axis, false, annotationDrawnBox(band.label.split("\n"), from[0] + dx, from[1] + dy, "start", "top", TBL.size.annotation));
      labelMarks.push(
        Plot.text([{ x: x1, y: yDomain[1], t: band.label }], {
          x: "x",
          y: "y",
          text: "t",
          frameAnchor: "top",
          textAnchor: "start",
          dx,
          dy,
          fill: ink?.fill ?? TBL.color.axis,
          fontSize: TBL.size.annotation,
          fontWeight: 600,
          ...(ink && !ink.halo ? {} : LABEL_HALO),
        }),
      );
    }
  });

  let tickValues = yTicks;

  // 1. Band underlay (behind everything).
  marks.push(...layers.underlay);

  if (horizontal) {
    // 2h. Vertical gridlines + x value-tick labels (skip 0 from the light grid; baseline
    //     is painted darker below). Tick labels go at the bottom (default), top, or both.
    // Horizontal orientation: this formats the VALUE axis, which runs along the screen's x
    // direction here — same yTicks/valueAffixes as the vertical case, so ctx.axis reports the
    // semantic value axis ("y") rather than the screen direction, letting a tickLabel hook (e.g.
    // thousands separators) apply consistently regardless of orientation.
    // A row of ticks whose labels would touch keeps every k-th, with its gridline.
    const right = width ?? UNSIZED_WIDTH;
    const plotW = right - effMarginRight - frameLeft;
    const labels = yTicks.map((t, i) => ({
      x: frameLeft + ((t - yDomain[0]) / (yDomain[1] - yDomain[0])) * plotW,
      w: measuredLabelWidth(tickTexts![i]!),
    }));
    const row = { left: rowGap != null ? frameLeft - SHARED_LABELLESS_MARGIN_LEFT - tickSpill(rowGap, tickRowInset(labels, right)) : 0, right };
    const shown = yDomain[0] === yDomain[1] ? labels.map((_, i) => i) : everyKthTick(yTicks, (some) => tickRowClearDrawn(some.map((i) => labels[i]!), row));
    const ticks = shown.map((i) => yTicks[i]!);
    const tickText = (_: number, i: number): string => tickTexts![shown[i]!]!;
    const xTicksMode = spec.x_axis_ticks ?? "bottom";
    const showBottomTicks = xTicksMode !== "top";
    const showTopTicks = xTicksMode === "top" || xTicksMode === "both";
    // Ticks of several lines grow away from the plot: the line nearest it stands where a one-line tick does.
    const broken = tickTexts!.some((t) => t.includes("\n"));
    const CAP = 0.71 * TBL.size.axis;
    marks.push(
      Plot.ruleX(
        ticks.filter((t) => t !== 0),
        {
          stroke: TBL.color.gridline,
          strokeWidth: 1,
          // Faceted (fy): tag so the collapse pass can find + stretch the per-facet copies.
          ...(fyFaceted ? { className: GRIDLINE_CLASS } : {}),
        },
      ),
    );
    if (showBottomTicks) {
      marks.push(
        Plot.text(ticks, {
          x: (d: number) => d,
          text: tickText,
          frameAnchor: "bottom",
          ...(broken ? { lineAnchor: "top", dy: 12 - CAP } : { dy: 12 }),
          textAnchor: "middle",
          fill: TBL.color.axis,
          fontSize: TBL.size.axis,
          fontWeight: 500,
          ...(fyFaceted ? { className: X_TICK_LABEL_CLASS } : {}),
          render: keepTickLabelsInside({ paneGap }),
        }),
      );
    }
    if (showTopTicks) {
      marks.push(
        Plot.text(ticks, {
          x: (d: number) => d,
          text: tickText,
          frameAnchor: "top",
          ...(broken ? { lineAnchor: "bottom", dy: CAP - 8 } : { dy: -8 }),
          textAnchor: "middle",
          fill: TBL.color.axis,
          fontSize: TBL.size.axis,
          fontWeight: 500,
          ...(fyFaceted ? { className: X_TICK_LABEL_TOP_CLASS } : {}),
          render: keepTickLabelsInside({ paneGap }),
        }),
      );
    }
    // 3h. Category labels (single-stack: y band; grouped: fy group facets) — layer-supplied.
    marks.push(...(layers.xAxisMarks ?? []));
    // 4h. Zero baseline for a HORIZONTAL chart: a vertical rule at x(0), since the value axis is
    //     x here. Drawn ONLY when 0 is within the value domain, the same gate as the vertical-chart
    //     branch (4, below). A fitted dot plot (e.g. 8–31) otherwise painted the rule at x(0),
    //     outside the plot, through the category-label gutter. The fy collapse pass skips the
    //     class when no copy exists.
    const [hZeroLo, hZeroHi] = domainBounds(yDomain);
    if (hZeroLo <= 0 && hZeroHi >= 0) {
      marks.push(
        Plot.ruleX([0], {
          stroke: TBL.color.axisStroke,
          strokeWidth: 1,
          ...(fyFaceted ? { className: ZERO_BASELINE_CLASS } : {}),
        }),
      );
    }
  } else {
    // 2. Gridlines + y-tick labels. 3. X-axis. (extend across both label columns so the
    //    chart edges sit flush with the canvas.)
    // Ticks whose lines would touch the ones over them keep every k-th, with its gridline. The lines are the chart's
    // own (its prefix and suffix), which every pane of a figure prints: `tall`, below. A `tickLabel` hook prints others,
    // not known here without calling it once more, so its ticks all stay. (A horizontal chart's row has its text.)
    const plotH = (height ?? UNSIZED_HEIGHT) - vMarginTop - xOpts.marginBottom;
    const pitch = Math.abs((yTicks[1]! - yTicks[0]!) / (yDomain[1] - yDomain[0])) * plotH;
    const tickH = valueTickExtraPx(spec) + (CAP_EM + DESCENDER_EM) * TBL.size.axis;
    const shown = everyKthTick(yTicks, (some) => hooks?.tickLabel != null || some.length < 2 || !((some[1]! - some[0]!) * pitch < tickH + MIN_TICK_LINE_GAP));
    tickValues = shown.map((i) => yTicks[i]!);
    const tickFormat = withTickLabelHook(makeTickFormatter(yTicks, valueAffixes, spec.thousands_separator === true, valueAxisFormat(spec)), hooks, {
        axis: "y",
        ticks: yTicks,
        affixes: valueAffixes,
      });
    const tickText = new Map<number, string>();
    if (dataMarks && !hideYAxisLabels) for (const value of tickValues) {
      const text = tickFormat(value);
      tickText.set(value, text);
      const y = vMarginTop + (yDomain[0] === yDomain[1] ? plotH / 2 : (yDomain[1] - value) / (yDomain[1] - yDomain[0]) * plotH);
      const tall = valueTickExtraPx(spec) > 0;
      settledAnnotations.push(annotationDrawnBox(text.split("\n"), 0, y - 6 + (tall ? 0.32 * TBL.size.axis : 0), "start", tall ? "bottom" : "middle", TBL.size.axis));
    }
    const gridMarks = gridAndYLabels(tickValues, {
      yTickFormat: (value) => tickText.get(value) ?? tickFormat(value),
      marginLeft: effMarginLeft,
      marginRight: ruleMarginRight,
      ...(faceted ? { gridlineClassName: GRIDLINE_CLASS } : {}),
      // Shared-mode small multiples, non-leftmost panes: keep gridlines, drop the y-tick
      // label text so only the left column shows values (left margin stays for alignment).
      ...(hideYAxisLabels ? { hideYLabels: true } : {}),
      tall: valueTickExtraPx(spec) > 0,
    });
    marks.push(...gridMarks);
    // X-axis labels: a mark layer that re-homes the category band (grouped bars label the
    // `fx` group scale) supplies its own axis marks; use those instead of the adapter's.
    const xAxisLabelMarks = layers.xAxisMarks ?? xOpts.axisMarks;
    marks.push(...xAxisLabelMarks);

    // 4. Zero baseline (darker rule painted over the light gridlines) — ONLY when 0 is within
    //    the y-domain. Drawing it for a domain that excludes 0 (e.g. an index/percent range
    //    starting at 1%) leaves a stray dark rule (most visible per-pane in small multiples).
    //    Containment is orientation-free: a reversed axis straddling zero still gets its rule.
    const [zeroLo, zeroHi] = domainBounds(yDomain);
    if (zeroLo <= 0 && zeroHi >= 0) {
      marks.push(
        Plot.ruleY([0], {
          stroke: TBL.color.axisStroke,
          strokeWidth: 1,
          insetLeft: -effMarginLeft,
          insetRight: -ruleMarginRight,
          clip: false,
          // className tags the wrapping <g> so the facet-chrome collapse pass can find the
          // per-facet zero-baseline copies — faceted charts only, so non-faceted output is
          // byte-identical.
          ...(faceted ? { className: ZERO_BASELINE_CLASS } : {}),
        }),
      );
    }
  }

  // Shared xAxis-marker renderer: a vertical rule at `mx` (a plot x-coordinate: number, Date, or
  // — for the horizontal value-axis path below — a plain value number) + its optional label.
  // `topDy` is the SVG dy used for a "top" labelPosition (the vertical-chart caller passes the
  // auto-staggered row; the horizontal-value caller — whose labels stand
  // above the rows — passes the base offset, raised by a wrap or a stack). Used by BOTH: (a) vertical charts' treatment-line
  // markers (5, below) and (b) horizontal bars' value-axis markers (6a, below) — same color/dash
  // resolution and labelSide/labelPosition/labelDx/labelDy conventions either way.
  // `fyOpts` (grouped horizontal bars only — categories live on fy row facets, so an unfaceted
  // mark repeats per band): `ruleClassName` tags the rule so collapseFacetChromeY can keep one
  // copy + stretch it to the full plot height (same discipline as the gridlines/zero baseline),
  // and the label binds to an END fy category (chosen by labelPosition, mirroring the fx-bound
  // yAxis marker label in 6b) so it renders exactly once.
  const drawXAxisMarker = (
    mx: number | Date | string,
    m: XAxisMarker,
    topDy: number,
    /** `ruleClassName`: a deterministic class on the rule — set for grouped horizontal bars (so the
     *  fy chrome collapse can find it) and/or for a marker keyed in the legend (so the post-render
     *  pass can tag it with its annotation key); the two derive the same string. `labelFy` binds the
     *  label to one fy category so it renders once. */
    fyOpts?: { ruleClassName?: string; labelFy?: string | undefined; fxCategory?: string },
    /** The label fitted to the svg (wrapped, or moved off an edge); absent draws it as authored. */
    fit?: MarkerLabelFit,
  ): void => {
    const mColor = resolveColorOr(m.color, TBL.color.annotationDim);
    const ruleClass = fyOpts?.ruleClassName;
    // Grouped vertical bars (O28): the category is an `fx` facet, so the rule binds to it and, with
    // no x, draws at the facet frame's centre; the label likewise centres on it.
    const fxCat = fyOpts?.fxCategory;
    marks.push(
      Plot.ruleX(fxCat != null ? [{ fx: fxCat }] : [mx], {
        ...(fxCat != null ? { x: null, fx: "fx" } : {}),
        stroke: mColor,
        strokeDasharray: (m.style || "dashed") === "dashed" ? "3 2" : null,
        strokeWidth: m.strokeWidth || 1,
        ...(ruleClass ? { className: ruleClass } : {}),
      }),
    );
    if (m.label && !keyedInLegend(m)) {
      const labelFy = fyOpts?.labelFy;
      // labelSide = which SIDE of the vertical line the label sits (its relation to the line):
      // left → left of the line, middle → centered on it, right → right of it (default).
      const side = m.labelSide ?? "right";
      const anchor = fit?.anchor ?? (side === "left" ? "end" : side === "middle" ? "middle" : "start");
      // labelPosition places the label ALONG the vertical line, relative to the x-axis: top (top of
      // plot, auto-staggered) / middle (vertical center) / bottom (just above the x-axis). frameAnchor
      // supplies the vertical dimension (x channel keeps the horizontal). labelDy (+ = UP) nudges it.
      const pos = m.labelPosition ?? "top";
      const vAnchor = pos === "middle" ? "middle" : pos === "bottom" ? "bottom" : "top";
      // Base SVG dy (+ = down): top uses the caller's row/offset; bottom lifts up off the bottom edge.
      const baseDy = pos === "top" ? topDy : pos === "bottom" ? -6 : 0;
      const nudge = m.labelDy != null ? -m.labelDy : 0;
      const dx = fit ? fit.dx : m.labelDx != null ? m.labelDx : anchor === "end" ? -4 : anchor === "middle" ? 0 : 4;
      const dy = baseDy + nudge;
      if (drawnTexts && !horizontal && typeof mx !== "string") {
        drawnTexts.push({ x: mx, y: pos, box: annotationDrawnBox((fit?.text ?? m.label).split("\n"), dx, dy, anchor, vAnchor, TBL.size.annotation) });
      }
      const labelPx = !horizontal && typeof mx === "string" && height != null ? (categoryPx?.(mx) ?? null) : null;
      if (labelPx != null) {
        const [y0, y1] = [vMarginTop, height! - xOpts.marginBottom];
        usualLabels.push(annotationDrawnBox((fit?.text ?? m.label).split("\n"), labelPx + dx, (vAnchor === "top" ? y0 : vAnchor === "bottom" ? y1 : (y0 + y1) / 2) + dy, anchor, vAnchor, TBL.size.annotation));
      }
      const from = anchoredAt(mx, vAnchor, labelFy);
      if (from) settledAnnotations.push(annotationDrawnBox((fit?.text ?? m.label).split("\n"), from[0] + dx, from[1] + dy, anchor, vAnchor, TBL.size.annotation));
      const ink = from && labelInk("annotations.xAxis", m.label, mColor, m.color != null, annotationDrawnBox((fit?.text ?? m.label).split("\n"), from[0] + dx, from[1] + dy, anchor, vAnchor, TBL.size.annotation));
      labelMarks.push(
        Plot.text([{ x: mx, t: fit?.text ?? m.label, ...(labelFy != null ? { fy: labelFy } : {}), ...(fxCat != null ? { fx: fxCat } : {}) }], {
          ...(fxCat != null ? { fx: "fx" } : { x: "x" }),
          text: "t",
          ...(labelFy != null ? { fy: "fy" } : {}),
          frameAnchor: vAnchor,
          textAnchor: anchor,
          dx,
          dy,
          fill: ink?.fill ?? mColor,
          fontSize: TBL.size.annotation,
          fontWeight: 600,
          ...(ink && !ink.halo ? {} : LABEL_HALO),
        }),
      );
    }
  };

  // 5. Reference markers (vertical rules, e.g. a treatment date) + optional labels at the top.
  //    Labels auto-stagger to avoid collisions (an explicit labelDy opts out). VERTICAL charts
  //    only: `xOpts.markerToX` runs the marker's `x` through the x-axis adapter, which for
  //    horizontal bars is the CATEGORICAL y-band adapter (always returns null for a marker's raw
  //    value — it isn't one of the bar categories) — so this loop always no-op'd there anyway.
  //    Made explicit here so the horizontal VALUE-axis path (6a, below) is the only one that
  //    fires for horizontal bars.
  const drawVerticalXAxisMarkers = (): void => {
    if (!horizontal) {
      xAxisAnn.forEach((m, markerIdx) => {
        const mx = xOpts.markerToX(m);
        // On a categorical axis mx is the category string (null for a value that is not one, which
        // validation rejects): the line draws at the category's centre (O28). Grouped bars carry
        // their categories on `fx`, so there it binds to the category's facet instead.
        if (mx == null) return;
        if (typeof mx === "string" && categoryPx == null) return;
        // Past a pinned xAxisPolicy bound: the bound is hard, so the marker would sit off the frame.
        if (xPastPinnedBound(spec, m.x)) return;
        let keyedClass: string | undefined;
        // Keyed by its own label (`legend: true`) or by its `legend_group`'s row.
        const rowKey = xMarkerRowKey(spec, m);
        if (rowKey != null) {
          keyedClass = `${X_ANNOTATION_LINE_CLASS}-${markerIdx}`;
          annotationGroups.push({ className: keyedClass, key: rowKey });
        }
        const fxCategory = typeof mx === "string" && faceted ? mx : undefined;
        drawXAxisMarker(
          mx,
          m,
          staggerDy.get(`m${markerIdx}`) ?? 4,
          keyedClass || fxCategory != null
            ? { ...(keyedClass ? { ruleClassName: keyedClass } : {}), ...(fxCategory != null ? { fxCategory } : {}) }
            : undefined,
          markerLabelFit.get(markerIdx),
        );
      });
    }
  };
  // Fix-wave I1: the area builder's projected-range veil (layers.veil) is a translucent white
  // rect that must paint ABOVE the area fill (to fade it) but UNDER these marker rules (so a
  // marker landing inside the veiled range paints at full strength, not washed by the veil).
  // Since the fill lives in `layers.overlay` and paints at step 6 (below), the only way to get
  // "rules above veil" without moving the fill is to defer this push until AFTER overlay+veil —
  // but ONLY when a veil is present, so the overwhelming majority of charts (no veil) keep
  // today's exact push order (byte-identical goldens).
  // A categorical x's markers (O28) also paint over the data: a marker there names a category, and
  // drawn under the marks it vanished behind that category's bar. Markers on any other axis keep
  // their place under the data.
  const hasVeil = !!(layers.veil && layers.veil.length);
  const markersOverData = hasVeil || spec.xAxisType === "categorical";
  if (!markersOverData) drawVerticalXAxisMarkers();

  // 6. Line/area overlay (on top).
  marks.push(...layers.overlay);
  // Veil (area projected-range fade), painted immediately above the fill it fades.
  if (layers.veil) marks.push(...layers.veil);
  // The overlay labels it would wash out; still under the markers' rules, as print draws them.
  if (layers.overVeil) marks.push(...layers.overVeil);

  if (markersOverData) drawVerticalXAxisMarkers();

  // 6a. HORIZONTAL bars: value-axis reference line(s) — a vertical rule drawn at a raw numeric
  //     `x` against the VALUE scale (which runs along x here; see `plotOpts.x` below). This is
  //     the horizontal analog of the vertical-chart marker above (reuses the same drawXAxisMarker
  //     — same color/dash resolution and label placement conventions), drawn AFTER the bars (like
  //     the yAxis "Total" reference line below does for vertical bars) so it stays visible over
  //     them. NEW capability: until now `annotations.xAxis` silently no-op'd on horizontal bars
  //     (the loop above, via the categorical y-band adapter's markerToX). Labels that would print
  //     over one another are stacked above the rows (marker-stack.ts, laid out at the top of this
  //     function), each with its line carried up beside it.
  if (horizontal) {
    // Grouped horizontal bars (categories on fy row facets): tag the rule per marker so the fy
    // chrome collapse keeps ONE copy stretched to the full plot height, and bind the label to the
    // fy category matching its labelPosition (top → first band, middle → middle band, bottom →
    // last band) so it renders once. Single-band horizontal charts pass no fyOpts (untagged,
    // unfaceted — byte-identical to a plain mark).
    xAxisAnn.forEach((m, i) => {
      const vx = Number(m.x);
      if (!Number.isFinite(vx)) return;
      const stack = stacked.get(i);
      const fit = stack?.fit ?? valueLabelFit.get(i);
      // A top label sits in the top margin, clear of the first row, so one the fit wrapped rises by
      // its extra line instead of growing down over the data. An author's own "\n" keeps its place.
      const topDy = HORIZONTAL_MARKER_TOP_DY - (stack ? stack.rise : fit && fit.text !== m.label ? (fit.lines - 1) * MARKER_LINE_H : 0);
      let fyOpts: { ruleClassName: string; labelFy: string | undefined } | undefined;
      if (fyFaceted) {
        const rowsOf = valueMarkerRows(m, layers);
        const labelFy = valueLabelRow(m, rowsOf);
        const ruleClassName = `${X_ANNOTATION_LINE_CLASS}-${i}`;
        // A block-scoped line (spec/annotations.ts InternalXMarker): its rule spans only its section's
        // rows, and its label binds to them. Only the horizontal panes' narrow fallback sets `_block`.
        if ((m as InternalXMarker)._block != null) {
          if (!rowsOf?.length) return;
          blockLines.push({ className: ruleClassName, first: rowsOf[0]!, last: rowsOf[rowsOf.length - 1]! });
        }
        fyOpts = { ruleClassName, labelFy };
      }
      if (stack) {
        // The line carried up from the first row to the label, in pieces where it passes another label's text.
        const up = stack.stem.at(-1)?.[1] ?? 0;
        if (up > 0) {
          marks.push(
            Plot.vector([{ x: vx, ...(fyOpts?.labelFy != null ? { fy: fyOpts.labelFy } : {}) }], {
              x: "x",
              ...(fyOpts?.labelFy != null ? { fy: "fy" } : {}),
              frameAnchor: "top",
              anchor: "start",
              length: up,
              shape: { draw: (c: { moveTo: (x: number, y: number) => void; lineTo: (x: number, y: number) => void }) => { for (const [a, z] of stack.stem) { c.moveTo(0, -a); c.lineTo(0, -z); } } },
              stroke: resolveColorOr(m.color, TBL.color.annotationDim),
              strokeWidth: m.strokeWidth || 1,
              strokeLinecap: "butt",
              ...((m.style || "dashed") === "dashed" ? { strokeDasharray: "3 2" } : {}),
              className: MARKER_STEM_CLASS,
            }),
          );
        }
      }
      drawXAxisMarker(vx, m, topDy, fyOpts, fit);
    });
  }

  // 6b. Horizontal reference lines (yAxisPolicy.markers): drawn over the data, each with an
  //     optional label. By DEFAULT lines + matched labels take the dim annotation neutral —
  //     same as vertical (xAxis) markers (see drawXAxisMarker) so the two axes are consistent;
  //     an explicit marker.color overrides. The label color always matches its line.
  const markerList = yAxisAnn;
  // Settle callouts first, then search around their final boxes. Preserve SVG paint order by
  // inserting the deferred reference marks and text at their original positions below.
  const referenceMarkAt = marks.length;
  const referenceTextAt = labelMarks.length;
  const referenceDrawnAt = drawnTexts?.length ?? 0;
  const referenceGroupAt = annotationGroups.length;
  const drawHorizontalReferences = (): void => {
    const offMarks = new Map<number, number>();
    const flippedMarks = new Set<number>();
    if (dataMarks && !horizontal && width != null && height != null) {
      const frame = { x0: effMarginLeft, x1: width - effMarginRight, y0: vMarginTop, y1: height - xOpts.marginBottom };
      const shown = markerList.flatMap((m, i) => {
        if (!m.label || keyedInLegend(m)) return [];
        const { x, dx, dy, anchor, lineAnchor } = lineLabelPlace(m);
        const at = (x === "left" ? frame.x0 : x === "middle" ? (frame.x0 + frame.x1) / 2 : frame.x1) + dx;
        const y = (yDomain[0] === yDomain[1] ? (frame.y0 + frame.y1) / 2 : frame.y0 + ((yDomain[1] - m.y) / (yDomain[1] - yDomain[0])) * (frame.y1 - frame.y0)) + dy;
        const lines = m.label.split("\n");
        const first = lineAnchor === "top" ? 0.71 : (164 - lines.length * 100) / 200;
        const bottom = lineLabelPlace({ ...m, labelSide: "bottom" });
        const opposite = m.labelSide == null && !placedByHand(m)
          ? annotationDrawnBox(lines, at, y - dy + bottom.dy, bottom.anchor, bottom.lineAnchor!, TBL.size.annotation) : undefined;
        return [{ m, i, box: annotationDrawnBox(lines, at, y, anchor, lineAnchor ?? "middle", TBL.size.annotation), letters: letterBoxes(lines, at, y + first * TBL.size.annotation, anchor, TBL.size.annotation), held: placedByHand(m), opposite }];
      });
      const texts = [...settledAnnotations, ...drawnBoxes];
      for (const t of layers.seriesTexts ?? []) {
        const at = t.x == null ? null : dataPx(t.x, t.y);
        // A categorical last end anchors on the frame, independent of its band centre.
        const y = frame.y0 + (yDomain[0] === yDomain[1] ? (frame.y1 - frame.y0) / 2 : (yDomain[1] - t.y) / (yDomain[1] - yDomain[0]) * (frame.y1 - frame.y0));
        const x = t.x == null ? frame.x1 : at?.[0];
        if (x != null) texts.push({ x0: x + t.box.x0, x1: x + t.box.x1, y0: y + t.box.y0, y1: y + t.box.y1 });
      }
      if (referenceGapLabels?.labels.length) {
        const cat = referenceGapLabels.labels[0]!.cat;
        const boxes = gapLabelBoxes(referenceGapLabels, {
          value: (v) => dataPx(cat, v)?.[1] ?? NaN,
          centre: (c) => dataPx(c, yDomain[0])?.[0] ?? NaN,
          frame, marginRight: effMarginRight,
        });
        for (const b of boxes) texts.push({ x0: b.x - b.w / 2 - 1.5, x1: b.x + b.w / 2 + 1.5, y0: b.y - b.h / 2 - 1.5, y1: b.y + b.h / 2 + 1.5 });
      }
      const scene = { ...dataMarks, yDomain, frame };
      const initial = clearLineLabels(shown, scene, texts);
      // First give overlays the ordinary reference placements. Only search again if a moved
      // reference still meets an overlay (pinned or unable to clear it). This keeps an already
      // clear reference/overlay pair byte-identical, including the overlay's chosen position.
      const beforeReferences = drawnTexts?.length ?? 0;
      const placedBox = (i: number) => moveAcross(initial[i]!.flipped ? shown[i]!.opposite! : shown[i]!.box, initial[i]!.shift);
      const reserve = initial.some((p) => p.shift !== 0 || p.flipped) ? reserveOverlayLabels : undefined;
      if (reserve && drawnTexts) shown.forEach((l, i) => {
        const b = placedBox(i);
        drawnTexts.push({ x: "left", y: "top", box: { x0: b.x0 - frame.x0, x1: b.x1 - frame.x0, y0: b.y0 - frame.y0, y1: b.y1 - frame.y0 } });
      });
      const overlay = reserve?.(frame);
      if (reserve && drawnTexts) drawnTexts.length = beforeReferences;
      const meetsOverlay = overlay && initial.some((p, i) => {
        const b = placedBox(i);
        return (p.shift !== 0 || p.flipped) && overlay.boxes.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1);
      });
      const placements = meetsOverlay ? clearLineLabels(shown, scene, [...texts, ...overlay!.boxes]) : initial;
      if (meetsOverlay) overlay!.commit();
      placements.forEach((p, j) => {
        const { m, i, held } = shown[j]!;
        if (p.flipped) flippedMarks.add(i);
        if (p.shift) {
          offMarks.set(i, p.shift);
        }
        if (p.covered && !held) {
          const warning = labelOnMarkWarning("annotations.yAxis", m.label!.replace(/\n/g, " "), paneFacetValue);
          if (!labelsPast.includes(warning)) labelsPast.push(warning);
        }
      });
    }
    markerList.forEach((m, i) => {
      const markerColor = resolveColorOr(m.color, TBL.color.annotationDim);
      // The rule already carries a per-marker className unconditionally, so a keyed yAxis marker needs
      // no new class — only the key→class pairing.
      if (keyedInLegend(m)) {
        annotationGroups.push({
          className: `${ANNOTATION_LINE_CLASS}-${i}`,
          key: yMarkerRowKey(spec, ann.yAxis[i]!, m.label as string),
        });
      }
      marks.push(
        Plot.ruleY([m.y], {
          stroke: markerColor,
          strokeOpacity: 0.8,
          strokeDasharray: (m.style || "dashed") === "dashed" ? "4 3" : null,
          strokeWidth: m.strokeWidth || 1.25,
          insetLeft: -effMarginLeft,
          insetRight: -ruleMarginRight,
          clip: false,
          // Findable per-marker class so the fx-facet collapse can stretch the line to the full
          // plot width (otherwise a grouped/faceted bar repeats it per facet, stopping at each
          // facet's edge instead of running edge-to-edge like a line chart).
          className: `${ANNOTATION_LINE_CLASS}-${i}`,
        }),
      );
      if (m.label && !keyedInLegend(m)) {
        // On an fx-faceted chart (grouped bars), an unfaceted mark repeats in every facet — bind
        // the label to the appropriate end fx category so a single label renders once.
        const fxDomain = faceted ? (layers.fxScaleOpts?.domain as string[] | undefined) : undefined;
        // labelPosition = position ALONG the horizontal line: left / middle / right (default right).
        const alongPos = m.labelPosition ?? "right";
        const left = alongPos === "left";
        const mid = alongPos === "middle";
        const labelFx =
          fxDomain && fxDomain.length
            ? mid
              ? fxDomain[Math.floor(fxDomain.length / 2)]
              : left
                ? fxDomain[0]
                : fxDomain[fxDomain.length - 1]
            : undefined;
        // labelSide = which SIDE of the horizontal line (its relation to the line): top (default, sits
        // over the line) / middle (centered ON it) / bottom (under it). lineAnchor sets the vertical
        // baseline; baseDy the small gap; labelDy (+ = UP) nudges. "top" keeps the historical -7 (no
        // lineAnchor) so existing charts render byte-identically.
        const { dx: ownDx, dy, lineAnchor } = lineLabelPlace(flippedMarks.has(i) ? { ...m, labelSide: "bottom" } : m);
        // Moved along the line where it would stand on a bar, line, area edge, dot or stem.
        const dx = ownDx + (lineLabels.get(i)?.shift ?? 0) + (offMarks.get(i) ?? 0);
        if (drawnTexts && !horizontal) {
          drawnTexts.push({ x: alongPos, y: m.y, box: annotationDrawnBox(m.label.split("\n"), dx, dy, mid ? "middle" : left ? "start" : "end", lineAnchor ?? "middle", TBL.size.annotation) });
        }
        const ends = labelFx != null && drawnCategories ? [-0.5, 0, 0.5].map((k) => (drawnCategories.px(labelFx) ?? NaN) + k * drawnCategories.band) : [effMarginLeft, (effMarginLeft + (width ?? NaN) - effMarginRight) / 2, (width ?? NaN) - effMarginRight];
        const from: [number, number] = [ends[left ? 0 : mid ? 1 : 2]!, vMarginTop + ((yDomain[1] - m.y) / (yDomain[1] - yDomain[0])) * ((height ?? NaN) - xOpts.marginBottom - vMarginTop)];
        const ink = horizontal || !from.every(Number.isFinite) ? null
          : labelInk("annotations.yAxis", m.label, markerColor, m.color != null, annotationDrawnBox(m.label.split("\n"), from[0] + dx, from[1] + dy, mid ? "middle" : left ? "start" : "end", lineAnchor ?? "middle", TBL.size.annotation));
        labelMarks.push(
          Plot.text([{ y: m.y, t: m.label, ...(labelFx != null ? { fx: labelFx } : {}) }], {
            y: "y",
            text: "t",
            ...(labelFx != null ? { fx: "fx" } : {}),
            frameAnchor: mid ? "middle" : left ? "left" : "right",
            textAnchor: mid ? "middle" : left ? "start" : "end",
            ...(lineAnchor ? { lineAnchor } : {}),
            dx,
            dy,
            fill: ink?.fill ?? markerColor,
            fontSize: TBL.size.annotation,
            fontWeight: 600,
            ...(ink && !ink.halo ? {} : LABEL_HALO),
          }),
        );
      }
    });

  };
  if (!dataMarks) drawHorizontalReferences();

  // 6b. Point-callout placement (callout-placement.ts). Each callout is a point in svg px and a list of
  //     spots its label may take, the first its default; the labels are then settled together, clear of
  //     one another, of every callout's point, of their own marker and of the chart's lines, stems and
  //     dots. An explicit `dx`, `dy` or `position` leaves one spot, so the label stays where it says and
  //     the others route around it. All of it is estimated px geometry, as the stagger above is, so it
  //     needs the rendered width and height; without them every label draws at its default offset.
  //
  //     The default is centred over the point, unless the frame's side makes it FLIP to the inside of
  //     its point. The two thresholds are deliberately ASYMMETRIC. On the right it is the CANVAS edge:
  //     a label that would overhang only the empty right margin is not flipped, and the frame hold
  //     shifts it inside by the least distance instead. On the left it is the inner FRAME edge,
  //     because the left margin is the y-tick-label gutter.
  // A data coordinate in svg px: `x` a number, epoch ms or category (a horizontal chart's row key), `v`
  // the value. Null where the chart draws no such place or has no px geometry. `series` places it on that
  // series' bar on grouped bars.
  const dataPx = (x: number | string, v: number, series?: string): [number, number] | null => {
    if (!frame || yDomain[1] === yDomain[0]) return null;
    const along = (v - yDomain[0]) / (yDomain[1] - yDomain[0]);
    if (horizontal) {
      const row = typeof x === "string" ? rows?.row(x) : null;
      return row ? [frame.x0 + along * (frame.x1 - frame.x0), (row[0] + row[1]) / 2] : null;
    }
    const px =
      typeof x === "string"
        ? calloutCentre(x, series)
        : xAxisDomain != null && xAxisDomain[1] > xAxisDomain[0]
          ? frame.x0 + ((x - xAxisDomain[0]) / (xAxisDomain[1] - xAxisDomain[0])) * (frame.x1 - frame.x0)
          : null;
    return px == null ? null : [px, vMarginTop + ((yDomain[1] - v) / (yDomain[1] - yDomain[0])) * (frame.y1 - frame.y0)];
  };
  const calloutX = (p: ResolvedPointCallout): number | string | null => {
    const mx = p._row ?? (p.x == null ? null : xOpts.markerToX({ x: p.x }));
    return mx == null ? null : mx instanceof Date ? mx.getTime() : mx;
  };
  const calloutPx = (p: ResolvedPointCallout): [number, number] | null => {
    if (p.x == null || !Number.isFinite(p.y as number)) return null;
    const mx = calloutX(p);
    return mx == null ? null : dataPx(mx, p.y as number, p.series);
  };
  /** The box a bar callout's block paints, its anchor value at `at`: its halo included across, not up and down. */
  const barBlockBox = (p: ResolvedPointCallout, at: [number, number]): PxBox => {
    const bar = p.barSpot!;
    const r = CALLOUT_HALO_RIM;
    const { w, h } = barCalloutBlock(p.label, bar.wrapPx, TBL.size.annotation);
    if (horizontal) {
      const near = at[0] - bar.off;
      const [x0, x1] = bar.dir < 0 ? [near, near + w] : [near - w, near];
      return { x0: x0 - r, x1: x1 + r, y0: at[1] + bar.dx - h / 2, y1: at[1] + bar.dx + h / 2 };
    }
    const near = at[1] + bar.off;
    return { x0: at[0] + bar.dx - w / 2 - r, x1: at[0] + bar.dx + w / 2 + r, y0: bar.dir < 0 ? near - h : near, y1: bar.dir < 0 ? near : near + h };
  };
  const textLines = pointsAnn.map((p) => (p.maxWidth != null ? wrapToWidth(p.label, p.maxWidth, TBL.size.annotation) : p.label).split("\n"));
  const positioned = new Map<number, [number, number]>();
  pointsAnn.forEach((p, i) => {
    if (p.position == null) return;
    positioned.set(i, positionOffset(p.position, textLines[i]!, p.markerReach, calloutPx(p), frame));
  });

  // Labels placement moved off their first spot, and the default spots it computed. A label that has
  // no entry draws at its default offset.
  const placedAt = new Map<number, CalloutSpot>();
  // Px from a point's centre to where its leader stops.
  const leaderEnd = new Map<number, number>();
  // The markers drawn where a leader ends on a line (px), in list order.
  const endMarkers: Array<{ x: number; y: number; series: string; mark: unknown }> = [];
  // What a leader ends on when that is not its callout's own point: the px from the point to there.
  const leaderTo = new Map<number, [number, number]>();
  // The px from the point to what its label is placed around, where that is not the point.
  const placedFrom = new Map<number, [number, number]>();
  // The series whose line it ends on where the chart draws no marker of its own there: it gets one.
  const endsOnLine = new Map<number, string>();
  // The callouts whose leader would end on nothing: a small dot marks their point.
  const bare = new Set<number>();
  let onReference: (px: number, py: number) => boolean = () => false;
  // Every callout's text as drawn, for the live hover (callout-boxes.ts).
  const drawnBoxes: PxBox[] = [];
  const printedValues: Parameters<typeof setPrintedValues>[1] = [];
  if (frame && pointsAnn.length) {
    const linesPx = (calloutMarks?.lines ?? []).map((runs) =>
      runs.map((run) => run.map(([x, v]) => dataPx(x, v)).filter((q): q is [number, number] => q != null)).filter((run) => run.length),
    );
    const markersPx = (calloutMarks?.markers ?? []).flatMap((m) => {
      const q = dataPx(m.x, m.y);
      return q ? [{ x: q[0], y: q[1], reach: m.reach }] : [];
    });
    const widest = (r: MarkerReach): number => Math.max(r.up, r.down, r.left, r.right);
    const barsPx = (calloutMarks?.bars ?? []).flatMap((m): PxBox[] => {
      const a = dataPx(m.x, m.lo, m.slot);
      const b = dataPx(m.x, m.hi, m.slot);
      if (!a || !b) return [];
      const across = m.slot != null ? barAcross({ cat: m.x, slot: m.slot, lo: m.lo, hi: m.hi }) : null;
      const row = horizontal ? rows?.row(m.x) : null;
      return row
        ? [{ x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: row[0], y1: row[1] }]
        : [{ x0: across?.[0] ?? a[0] - categoryBandPx / 2, x1: across?.[1] ?? a[0] + categoryBandPx / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }];
    });
    const gaps = calloutMarks?.gapLabels;
    const texts: PxBox[] = [];
    if (gaps) {
      const anyCat = gaps.labels[0]!.cat;
      const valueAt = (v: number): number => dataPx(anyCat, v)?.[horizontal ? 0 : 1] ?? NaN;
      const centre = (cat: string): number => dataPx(cat, yDomain[0])?.[horizontal ? 1 : 0] ?? NaN;
      // Halo included across, glyphs only up and down: a callout's own halo, on its side, is the room
      // kept there, so one just above or below a dot is not refused for two halos touching.
      const r = CALLOUT_HALO_RIM;
      for (const b of gapLabelBoxes(gaps, { value: valueAt, centre, frame, marginRight: effMarginRight })) {
        texts.push({ x0: b.x - b.w / 2 - r, x1: b.x + b.w / 2 + r, y0: b.y - b.h / 2, y1: b.y + b.h / 2 });
      }
    }
    // The callouts pane.ts laid out against their bars, for a `position` callout that has to move.
    for (const p of pointsAnn) {
      const bar = p.barSpot;
      const at = bar && calloutPx({ ...p, y: bar.anchor });
      if (!bar || !at) continue;
      texts.push(barBlockBox(p, at));
    }
    const levelsPx = (calloutMarks?.levels ?? []).flatMap((level) => {
      if (levelsOut.has(level.cat)) return [];
      const at = dataPx(level.cat, level.value);
      return at ? [{ level, at, box: { x0: at[0] - level.w / 2, x1: at[0] + level.w / 2, y0: at[1] + level.top - LEVEL_AIR, y1: at[1] + level.bottom + LEVEL_AIR } }] : [];
    });
    texts.push(...levelsPx.map((l) => l.box));
    texts.push(...[...lineLabels.values()].flatMap((l) => (l.shift ? [l.box] : [])));
    // A waterfall's bars as painted, cut at the frame.
    const steps = (calloutMarks?.steps ?? []).flatMap((m): Array<{ x: string; box: PxBox }> => {
      const a = dataPx(m.x, m.lo);
      const b = dataPx(m.x, m.hi);
      if (!a || !b) return [];
      const [y0, y1] = [Math.max(frame.y0, Math.min(a[1], b[1])), Math.min(frame.y1, Math.max(a[1], b[1]))];
      return y1 > y0 ? [{ x: m.x, box: { x0: a[0] - categoryBandPx / 2, x1: a[0] + categoryBandPx / 2, y0, y1 } }] : [];
    });
    const stepsPx = steps.map((s) => s.box);
    const binsPx = (calloutMarks?.bins ?? []).flatMap((m): PxBox[] => {
      const a = dataPx(m.x0, m.lo);
      const b = dataPx(m.x1, m.hi);
      return a && b ? [{ x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }] : [];
    });
    // Whether a point (px) is on a line the chart draws besides its data: an overlay, or a reference line.
    const overlaysPx = [(calloutMarks?.overlays ?? []).map((run) => run.map(([x, v]) => dataPx(x, v)).filter((q): q is [number, number] => q != null))];
    onReference = (px, py) => {
      if (onALine(px, py, overlaysPx, ON_MARK_PX)) return true;
      const cat = horizontal ? calloutX(pointsAnn[0]!) : null;
      const atValue = yAxisAnn.some((m) => {
        const q = dataPx(cat ?? (xAxisDomain?.[0] ?? calloutX(pointsAnn[0]!) ?? 0), m.y);
        return q != null && Math.abs(horizontal ? q[0] - px : q[1] - py) <= ON_MARK_PX;
      });
      if (atValue || horizontal) return atValue || xAxisAnn.some((m) => Number.isFinite(Number(m.x)) && Math.abs((dataPx(cat!, Number(m.x))?.[0] ?? NaN) - px) <= ON_MARK_PX);
      return xAxisAnn.some((m) => {
        const x = xOpts.markerToX({ x: m.x });
        const q = x == null ? null : dataPx(x instanceof Date ? x.getTime() : x, yDomain[0]);
        return q != null && Math.abs(q[0] - px) <= ON_MARK_PX;
      });
    };
    const items: CalloutItem[] = [];
    const itemOf: number[] = [];
    pointsAnn.forEach((p, i) => {
      const at = p.barSpot ? null : calloutPx(p);
      if (!at) return;
      const [px, py] = at;
      const lines = textLines[i]!;
      // The marker drawn at the point, if the point is on one.
      const atPoint = markersPx.find((m) => Math.hypot(m.x - px, m.y - py) <= ON_MARK_PX);
      const lineEnds = calloutMarks?.lineEnds;
      const near = atPoint || !lineEnds ? null : nearestOnLines(px, py, linesPx, LEADER_END_INSET, p.series == null ? -1 : lineEnds.series.indexOf(p.series));
      // The nearest of these to that place on the line, within the clearance a marker keeps.
      const nearest = <T extends { x: number; y: number }>(of: T[]): T | undefined =>
        of
          .map((m) => ({ m, d: Math.hypot(m.x - near!.x, m.y - near!.y) }))
          .filter(({ d }) => d <= LEADER_END_INSET)
          .sort((a, b) => a.d - b.d)[0]?.m;
      // On or just off a line, the callout stands for the line: its leader, and its placement, go to the
      // point marker the chart draws near there, or to the point itself where it is on the line (within
      // half a px), or to the line's data point by the place on it nearest the
      // point, or to that place.
      const drawn = near ? nearest(markersPx) : undefined;
      const end = !near || drawn || near.d < 0.5 ? drawn : (nearest(linesPx[near.line]!.flat().map(([x, y]) => ({ x, y }))) ?? near);
      const marker = atPoint ?? drawn;
      if (end) leaderTo.set(i, [end.x - px, end.y - py]);
      // The label is placed around the place on the line itself, whichever point of the line its leader
      // ends at.
      const [tx, ty] = near && near.d >= 0.5 ? [near.x - px, near.y - py] : [0, 0];
      if (tx || ty) placedFrom.set(i, [tx, ty]);
      if (near && !drawn) endsOnLine.set(i, lineEnds!.series[near.line]!);
      if (!marker && !near && !calloutMarks?.onFill?.(calloutX(p)!, p.y as number, (ON_MARK_PX * Math.abs(yDomain[1] - yDomain[0])) / (horizontal ? frame.x1 - frame.x0 : frame.y1 - frame.y0), p.series) && !onReference(px, py)) bare.add(i);
      const pos = positioned.get(i);
      const pinned = p.dx != null || p.dy != null || pos != null;
      let dx = pos ? pos[0] : (p.dx ?? 0);
      let dy = pos ? pos[1] : defaultDy(p);
      if (!pinned && horizontal) [dx, dy] = sideOffset("right", lines, marker?.reach);
      else if (!pinned) {
        // The default clears the point's own marker: further up than its usual offset where it must.
        if (marker) {
          const b = calloutDrawnBox(lines, 0, dy, "middle", TBL.size.annotation);
          if (b.y1 > -markerReachOn(marker.reach, "above")) [, dy] = sideOffset("above", lines, marker.reach);
        }
        // Flip a label that runs off ONE side: anchor it away from that side, LABEL_FLIP_DX to the
        // inside of its point. Two ways to decline: a box that overruns both limits is wider than the
        // space available, and a flipped box that would overrun the OPPOSITE limit has only traded
        // which end is cut off. Both keep the centred default.
        const w = Math.max(...lines.map((l) => l.length)) * LABEL_CHAR_PX;
        const rightLimit = frame.x1 + effMarginRight; // the canvas edge (= width)
        const overRight = px + w / 2 > rightLimit;
        const overLeft = px - w / 2 < frame.x0; // the y-tick-label gutter
        if (overRight !== overLeft) {
          const flipped = overRight ? -LABEL_FLIP_DX : LABEL_FLIP_DX;
          const fLeft = flipped < 0 ? px + flipped - w : px + flipped;
          if (fLeft >= frame.x0 && fLeft + w <= rightLimit) dx = flipped;
        }
      }
      const anchor = anchorOf(dx);
      const [sx, sy] = holdShift(lines, px + dx, py + dy, anchor, frame);
      const g = calloutGlyphBox(lines, 0, 0, "middle", TBL.size.annotation);
      // On a numeric or date x a pinned label's leader stops LEADER_END_INSET from its marker's centre
      // whatever the symbol, so inside a triangle's, diamond's or star's tip.
      const reach = marker ? Math.max(MARK_POINT_R, widest(marker.reach)) : MARK_POINT_R;
      const plainEnd = pinned && !horizontal && typeof xOpts.markerToX({ x: p.x! }) !== "string";
      const base = { x: px + tx, y: py + ty, ...(end ? { end: { x: end.x, y: end.y } } : {}), w: g.x1 - g.x0, up: -g.y0, down: g.y1, rows: lines.length, clear: plainEnd ? LEADER_END_INSET : reach + POSITION_AIR, marked: marker != null || (near != null && p.connector !== false && (!pinned || p.connector === true)) };
      // A callout on a line has no mark of its own to sit beside, so its label always has a leader. Any other
      // the engine places has one where its label is moved out past the places that touch its point. A
      // `position` label off every mark has none: at a bar's end it would run through the label it moved for.
      const onLine = near != null || (spec.chartType === "line" && marker != null && onALine(px, py, linesPx, LEADER_END_INSET));
      const leader = p.connector === true || (p.connector !== false && (marker != null || onLine || !pinned));
      // A `position` label where that puts it stands at its point: a shaft there would be a stub a few px
      // long. One the frame hold moved has a leader once there is room for it short of the point's marker.
      const held = { dx: dx + sx - tx, dy: dy + sy - ty };
      const stands =
        pos == null ||
        ((sx !== 0 || sy !== 0) &&
          Math.hypot(held.dx, held.dy) - leaderLabelInset(held.dx, held.dy, anchor, Math.max(...lines.map((l) => calloutLineWidth(l, TBL.size.annotation))), lines.length, CALLOUT_ROW_H) - base.clear > 0);
      const home: CalloutSpot = { ...held, anchor, leader: pinned && p.connector === true && stands, soft: 0 };
      // Two `position` callouts on one point that would overprint: the first keeps its side.
      const moves =
        !pinned ||
        (pos != null &&
          items.some((o, k) => {
            if (pointsAnn[itemOf[k]!]!.position == null || Math.hypot(o.x - px, o.y - py) > 0.5) return false;
            const at0 = o.spots[0]!;
            const a = calloutDrawnBox(textLines[itemOf[k]!]!, o.x + at0.dx, o.y + at0.dy, at0.anchor, TBL.size.annotation);
            const b = calloutDrawnBox(lines, px + home.dx, py + home.dy, anchor, TBL.size.annotation);
            return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
          }));
      // A dumbbell's callout stands by its own dot and has no leader, unless its author placed it.
      if (spec.chartType === "dumbbell" && moves) {
        const mates = markersPx.filter((m) => (horizontal ? Math.abs(m.y - py) : Math.abs(m.x - px)) <= ON_MARK_PX);
        const outer = (horizontal ? (["right", "left"] as const) : (["up", "down"] as const)).filter((side) =>
          !mates.some((m) => (side === "right" ? m.x > px + 1 : side === "left" ? m.x < px - 1 : side === "up" ? m.y < py - 1 : m.y > py + 1)),
        );
        items.push({ ...base, pinned: false, spots: dumbbellSpots({ ...base, pinned: false }, { horizontal, outer, frame }) });
        itemOf.push(i);
        return;
      }
      let free = moves
        ? calloutSpots({ ...base, pinned: false }, { home: !pinned && onLine && leader ? null : home, leader, sideways: horizontal, beside: pos != null, frame })
        : [home];
      // A waterfall's callout whose first place is on a bar, too near one, or on a level: wrapped, and off to the
      // places by its own bar, or, for a point off its bar, to the usual ones.
      const first = moves && !pinned && stepsPx.length ? calloutDrawnBox(lines, px + home.dx, py + home.dy, anchor, TBL.size.annotation) : null;
      const blocked = first != null && (stepsPx.some((b) => boxesMeet(inflate(first, BAR_CLEAR - 1e-6, BAR_CLEAR - 1e-6), b)) || levelsPx.some((l) => boxesMeet(inflate(first, LABEL_AIR_X, 0), l.box)));
      if (blocked) {
        const forms = waterfallCalloutWraps(p, drawnCategories!).map((w) => calloutForm(barCalloutBlock(p.label, w, TBL.size.annotation).text.split("\n")));
        if (forms.length > 1 && forms[1]!.lines.join("\n") === forms[0]!.lines.join("\n")) forms.pop();
        const own = steps.find((s) => s.x === calloutX(p) && py >= s.box.y0 - AT_LEVEL_PX && py <= s.box.y1 + AT_LEVEL_PX);
        const level = levelsPx.find((l) => l.level.cat === calloutX(p));
        const levelEnd = level?.level.side === "above" ? "top" : level ? "bottom" : null;
        if (own) {
          const [up, down] = [Math.abs(py - own.box.y0), Math.abs(py - own.box.y1)];
          free = [home, ...ownBarSpots({ ...base, pinned: false }, {
            box: own.box,
            end: Math.abs(up - down) < 1e-6 ? (levelEnd ?? "top") : up < down ? "top" : "bottom",
            pastLevel: (end, form) => (level && end === levelEnd ? pastLevelDy(level.level, form.up, form.down) + level.at[1] - (end === "top" ? own.box.y0 : own.box.y1) : null),
          }, forms, p.connector === true ? "always" : p.connector === false ? "never" : "far", frame),
          // On its own bar rather than on another, where no place is clear: moved into the frame, or left out where it is
          // larger than that. The unmoved place always stands, so the callout is drawn whatever is left out.
          ...forms.flatMap((form): CalloutSpot[] => {
            const s: CalloutSpot = { ...home, dx: (own.box.x0 + own.box.x1) / 2 - px, dy: -BAR_CALLOUT_GAP - form.down, anchor: "middle", leader: false, form, soft: 2 * (form.rows - forms[0]!.rows) };
            const b = boxAt({ ...base, pinned: false, spots: [] }, s);
            if (b.x1 - b.x0 > frame.x1 - frame.x0 || b.y1 - b.y0 > frame.y1 - frame.y0) return [];
            return [{ ...s, dx: s.dx + Math.max(0, frame.x0 - b.x0) - Math.max(0, b.x1 - frame.x1), dy: s.dy + Math.max(0, frame.y0 - b.y0) - Math.max(0, b.y1 - frame.y1) }];
          })];
        } else {
          free = [home, ...forms.flatMap((form) =>
            calloutSpots({ ...base, ...form, pinned: false }, { home, leader, sideways: false, beside: false, frame }).slice(1).map((s) => ({ ...s, form, soft: s.soft + 2 * (form.rows - forms[0]!.rows) })),
          )];
        }
      }
      items.push({ ...base, pinned: !moves, spots: free.length ? free : [home], ...(stepsPx.length ? { keepOff: stepsPx } : {}), ...(blocked && usualLabels.length ? { texts: usualLabels } : {}) });
      itemOf.push(i);
      // A marker at the point: the leader stops clear of it. None: it runs to the point itself (the
      // placement above still tests it only as far as `clear`, so leaders to one point do not count as
      // crossing there).
      leaderEnd.set(i, marker || near ? base.clear : 0);
    });
    // Crowds are set in columns first; everything else is placed around them.
    if (!horizontal && spec.chartType !== "dumbbell" && items.length <= PLACED_MAX) {
      const own = (j: number): ResolvedPointCallout => pointsAnn[itemOf[j]!]!;
      const fans = [...new Set(items.flatMap((_, j) => own(j).fan ?? []))].map((n) => items.flatMap((_, j) => (own(j).fan === n ? [j] : [])));
      const crowds = calloutCrowds(items, (j) => !items[j]!.pinned && own(j).position == null && own(j).connector !== false && own(j).fan == null);
      if (fans.length || crowds.length) {
        const lines = linesPx.map((runs) => new LineIndex(segsOf(runs)));
        const taken = [...texts, ...items.filter((c) => c.pinned).map((c) => boxAt(c, c.spots[0]!))];
        const drawnMarkers = markersPx.map((m) => ({ x: m.x, y: m.y, r: widest(m.reach) }));
        for (const group of [...fans, ...crowds]) {
          const crowd = group.map((j) => items[j]!);
          const spots = crowdColumns(crowd, {
            frame,
            lines,
            // A fan's labels stand over the bins, not on them.
            texts: own(group[0]!).fan != null ? [...taken, ...binsPx] : [...taken, ...stepsPx],
            dots: [...drawnMarkers, ...items.flatMap((c) => (c.marked ? [{ ...endOf(c), r: c.clear - 2 }] : []))],
          });
          if (!spots) continue;
          group.forEach((j, k) => {
            items[j] = { ...items[j]!, spots: [spots[k]!], pinned: true };
            taken.push(boxAt(items[j]!, spots[k]!));
          });
        }
      }
    }
    placeCallouts(items, {
      lines: linesPx,
      bars: barsPx,
      texts,
      dots: calloutMarks?.avoidMarkers ? markersPx.map((m) => ({ x: m.x, y: m.y, r: widest(m.reach) })) : [],
    }).forEach((k, j) => {
      const s = items[j]!.spots[k]!;
      const [tx, ty] = placedFrom.get(itemOf[j]!) ?? [0, 0];
      if (s.form) textLines[itemOf[j]!] = s.form.lines;
      const c = items[j]!;
      if (!c.pinned && c.keepOff?.some((b) => boxesMeet(inflate(boxAt(c, s), BAR_CLEAR - 1e-6, BAR_CLEAR - 1e-6), b))) {
        measureOnly?.(labelOnBarWarning("annotations.points", pointsAnn[itemOf[j]!]!.label, String(pointsAnn[itemOf[j]!]!.x), paneFacetValue));
      }
      if (s.to) {
        leaderTo.set(itemOf[j]!, [s.to.x, s.to.y]);
        leaderEnd.set(itemOf[j]!, 0);
      }
      placedAt.set(itemOf[j]!, { ...s, dx: s.dx + tx, dy: s.dy + ty });
    });
  }

  // 6c. Point callouts: a label at a data coordinate (x, y); y is explicit or resolved by pane.ts
  //     (series-snap), drawn at the spot 6b chose, with a plain leader LINE to its point where the
  //     spot has one. No arrowhead: at these offsets the head was most of the mark, and the label's
  //     own proximity already says which point is meant.
  for (let pi = 0; pi < pointsAnn.length; pi++) {
    const p = pointsAnn[pi]!;
    // `px` is a number/Date on a numeric/temporal axis, or the CATEGORY STRING on a band scale
    // (Plot positions it at the bar center) — so point callouts now land on bar-type charts too.
    // A `point:` callout arrives with `x` filled in by pane.ts (or was dropped there); one that
    // reaches this loop without `x` has no anchor and draws nothing.
    if (p.x == null) continue;
    const px = p._row ?? xOpts.markerToX({ x: p.x });
    if (px == null || !Number.isFinite(p.y as number)) continue;
    // Horizontal grouped bars draw no callouts, as vertical ones do not.
    if (horizontal && ((layers.yScaleOpts as { domain?: unknown[] }).domain?.length ?? 0) > 1 && fyFaceted) continue;
    const py = p.y as number;
    // A callout that belongs to a series takes that series' colour, so the label reads as part of
    // the data it names rather than as detached chrome; an explicit `color:` still wins. A plain
    // `x` + `y` callout has no series to inherit from and keeps the neutral heading colour. This is
    // the same map the marks are painted from, so a label cannot disagree with its own point.
    const pSeriesColor = p.series != null ? colors.get(p.series) : undefined;
    const pColor = resolveColorOr(p.color, pSeriesColor ?? TBL.color.heading);
    // A bar chart's callout, laid out by pane.ts (O31/D3): drawn at its anchor value, its near edge
    // `off` px from it (on a vertical chart the last line's descender, growing up, or the first line's
    // cap height, growing down).
    const bar = p.barSpot;
    const spot = placedAt.get(pi);
    const pos = positioned.get(pi);
    let dx: number;
    let dy: number;
    let anchor: CalloutAnchor;
    let barLineAnchor: "top" | "bottom" | undefined;
    if (bar && horizontal) {
      dx = -bar.off;
      dy = bar.dx;
      anchor = bar.dir < 0 ? "start" : "end";
    } else if (bar) {
      dx = bar.dx;
      dy = bar.dir < 0 ? bar.off - DESCENDER_EM * TBL.size.annotation : bar.off;
      anchor = "middle";
      barLineAnchor = bar.dir < 0 ? "bottom" : "top";
    } else if (spot) ({ dx, dy, anchor } = spot);
    else {
      // No px geometry: the default offset. dy is + = UP, so the user's value is negated for SVG.
      dx = pos ? pos[0] : (p.dx ?? (horizontal ? LEADER_END_INSET : 0));
      dy = pos?.[1] ?? (horizontal && p.dy == null ? 0 : defaultDy(p));
      anchor = anchorOf(dx);
    }
    // The value the text is drawn at: the bar callout's anchor (its bar's end, or the bar or block it
    // clears), else the point.
    const ty = bar ? bar.anchor : py;
    const labelLines = bar ? barCalloutBlock(p.label, bar.wrapPx, TBL.size.annotation).text.split("\n") : textLines[pi]!;
    const labelText = labelLines.join("\n");
    // Where the mark at (`v`, the callout's x) binds: a horizontal chart's value is on x and its row
    // on y, or on the `fy` row facet with its one inner slot. On grouped bars the category is the `fx` facet
    // and the series its place inside; without one Plot centres the mark in the facet.
    const bind = (v: number): { data: Record<string, unknown>; channels: Record<string, unknown> } =>
      !horizontal
        ? faceted
          ? { data: { group: px, x: p.series, y: v }, channels: { fx: "group", ...(p.series != null ? { x: "x" } : {}), y: "y" } }
          : { data: { x: px, y: v }, channels: { x: "x", y: "y" } }
        : fyFaceted
          ? { data: { x: v, row: px, slot: (layers.yScaleOpts as { domain: unknown[] }).domain[0] }, channels: { x: "x", fy: "row", y: "slot" } }
          : { data: { x: v, row: px }, channels: { x: "x", y: "row" } };
    // Its leader and the marker or dot that ends in, px from the point.
    let shaft: DrawnText["leader"];
    let end: DrawnText["end"];
    // A straight line `length` px long from (`fromX`, `fromY`) px off the callout's point, toward
    // (`ux`, `uy`): for a scale with no data coordinate between its categories.
    const pxLine = (v: number, fromX: number, fromY: number, ux: number, uy: number, length: number): void => {
      const b = bind(v);
      shaft = [fromX, fromY, fromX + ux * length, fromY + uy * length];
      marks.push(
        Plot.vector([b.data], {
          ...b.channels,
          dx: fromX,
          dy: fromY,
          length,
          rotate: (Math.atan2(ux, -uy) * 180) / Math.PI,
          anchor: "start",
          shape: {
            draw(context: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }, l: number) {
              context.moveTo(0, 0);
              context.lineTo(0, -l);
            },
          },
          stroke: pColor,
          strokeWidth: 1,
          strokeLinecap: "butt",
        }),
      );
    };
    // The small dot a leader ends on where the chart draws nothing at the point.
    const pointDot = (): void => {
      const b = bind(py);
      end = { x: 0, y: 0, r: CALLOUT_POINT_R };
      marks.push(Plot.dot([b.data], { ...b.channels, r: CALLOUT_POINT_R, fill: pColor, className: CALLOUT_POINT_CLASS }));
    };
    if (bar) {
      // From the block's near edge, 2px clear, straight to the point.
      if (bar.toPoint && bar.leader != null) {
        pxLine(py, 0, bar.dir * bar.leader, 0, -bar.dir, bar.leader);
        const q = calloutPx(p);
        if (!calloutMarks?.onFill?.(calloutX(p)!, py, 0, p.series) && !(q && onReference(q[0], q[1]))) pointDot();
      } else if (bar.leader != null) pxLine(ty, dx + (bar.dir < 0 ? -2 : 2), bar.dx, bar.dir < 0 ? -1 : 1, 0, bar.leader);
    } else if (spot?.leader) {
      // From the label's box, 2px clear (leaderLabelInset), to just short of the point. No room
      // between the two ⇒ no shaft: the label is already touching its point.
      const [tx, ty] = leaderTo.get(pi) ?? [0, 0];
      const startInset = leaderLabelInset(dx - tx, dy - ty, anchor, Math.max(...labelLines.map((l) => calloutLineWidth(l, TBL.size.annotation))), labelLines.length, CALLOUT_ROW_H);
      const endInset = leaderEnd.get(pi) ?? LEADER_END_INSET;
      const len = Math.hypot(dx - tx, dy - ty);
      const length = len - startInset - endInset;
      if (length > 0 && !tx && !ty && typeof px !== "string" && xAxisDomain != null && innerWForPx != null && innerHForPx != null) {
        // Label position in DATA space: shift the point by the px offset using the per-px data deltas.
        const dppx = (xAxisDomain[1] - xAxisDomain[0]) / innerWForPx;
        const dppy = (yDomain[1] - yDomain[0]) / innerHForPx;
        const baseN = typeof px === "number" ? px : px.getTime();
        const labelN = baseN + dx * dppx;
        const labelX = typeof px === "number" ? labelN : new Date(labelN);
        const labelY = py - dy * dppy;
        shaft = [dx - (dx / len) * startInset, dy - (dy / len) * startInset, (dx / len) * endInset, (dy / len) * endInset];
        marks.push(
          Plot.arrow([{ x1: labelX, y1: labelY, x2: px, y2: py }], {
            x1: "x1",
            y1: "y1",
            x2: "x2",
            y2: "y2",
            stroke: pColor,
            strokeWidth: 1,
            // `Plot.arrow` with no head rather than `Plot.link`: only the arrow mark carries
            // `insetEnd`, and the inset is the whole point of the gap. At headLength 0 Plot's arrow
            // renderer emits the bare `M x1,y1 L x2,y2` shaft and skips the head segment entirely.
            headLength: 0,
            insetStart: startInset, // start clear of the label's own text
            insetEnd: endInset, // stop clear of the marker's outline, not inside it
          }),
        );
      } else if (length > 0) {
        const [ux, uy] = [(tx - dx) / len, (ty - dy) / len];
        pxLine(py, dx + ux * startInset, dy + uy * startInset, ux, uy, length);
      }
      if (length > 0 && bare.has(pi)) pointDot();
      const lineSeries = endsOnLine.get(pi);
      const [ex, ey] = calloutPx(p) ?? [NaN, NaN];
      if (length > 0 && lineSeries != null) end = { x: tx, y: ty, r: calloutMarks!.lineEnds!.r };
      // One marker to a place on a line, however many leaders end there.
      if (length > 0 && lineSeries != null && !endMarkers.some((m) => m.series === lineSeries && Math.hypot(m.x - ex - tx, m.y - ey - ty) < 0.5)) {
        const b = bind(py);
        endMarkers.push({
          x: ex + tx,
          y: ey + ty,
          series: lineSeries,
          // The line chart's `points` marker (marks/line.ts), always a circle: no legend keys a symbol here.
          mark: Plot.dot([b.data], {
            ...b.channels,
            dx: tx,
            dy: ty,
            r: calloutMarks!.lineEnds!.r,
            fill: colors.get(lineSeries) ?? TBL.color.heading,
            stroke: "#ffffff",
            strokeWidth: 1,
            className: CALLOUT_MARKER_CLASS,
          }),
        });
      }
    } else if (!spot && p.connector === true && (p.dx != null || p.dy != null || p.position != null)) {
      // No px geometry to draw a leader with: a pinned callout's point is marked with a dot instead.
      const b = bind(py);
      end = { x: 0, y: 0, r: 3 };
      marks.push(Plot.dot([b.data], { ...b.channels, r: 3, fill: pColor }));
    }
    // One its author placed, over a bar: its ink reads on every colour under its text, as a laid-out one's
    // does. An explicit `color` stays where it reads there.
    let ink: { ink: string; halo: boolean } | undefined = bar?.ink;
    const own = calloutPx(p);
    const over = own && !bar && (paintedPx || layers.paintedBands) ? calloutGlyphBox(labelLines, own[0] + dx, own[1] + dy, anchor, TBL.size.annotation) : null;
    if (over && (layers.paintedBands || p.dx != null || p.dy != null || p.position != null)) {
      const fills = layers.paintedBands ? paintedUnder(over) : fillsUnder(over, paintedPx!());
      if (fills) {
        const best = p.color == null ? calloutInk(fills) : ownInk(pColor, fills);
        if (p.color != null && best.ink !== pColor) measureOnly?.(calloutColorWarning(p.label, String(p.x), paneFacetValue, fills, pColor, best));
        else if (best.score < READS_AT) measureOnly?.(calloutInkWarning(p.label, String(p.x), paneFacetValue, fills, best));
        ink = best;
      }
    }
    // Off the bars a series' colour is darkened until it reads on the card, and an author's light one has no halo,
    // which would eat into its letters.
    ink ??= p.color == null ? { ink: cardInk(pColor), halo: true } : { ink: pColor, halo: readsOnCard(pColor) };
    const noHalo = (bar?.inside && !layers.segmentGap) || !ink.halo;
    // Into `labelMarks`, not `marks`: these are pushed after every line and rect (see the
    // declaration), so a LATER callout's leader cannot paint over an EARLIER callout's text.
    const b = bind(ty);
    const cat = calloutX(p);
    const isValue = typeof cat === "string" && (spec.chartType === "bar" || spec.chartType === "stacked") && printsValue((points ?? ann.points)[pi]!.label, py, valueAxisFormat(spec)?.scale(py));
    labelMarks.push(
      Plot.text([{ ...b.data, t: labelText }], {
        ...b.channels,
        // The hover emphasizes the text of one that prints its bar's value.
        ...(isValue
          ? {
              render: (i: unknown, s: unknown, v: unknown, d: unknown, c: unknown, next: (...args: unknown[]) => SVGGElement | null) => {
                const g = next(i, s, v, d, c);
                if (g) printedValues.push({ cat, series: p.series, value: py, el: g });
                return g;
              },
            }
          : {}),
        text: "t",
        dx,
        dy,
        textAnchor: anchor,
        ...(barLineAnchor ? { lineAnchor: barLineAnchor } : {}),
        fill: ink.ink,
        fontSize: TBL.size.annotation,
        fontWeight: 600,
        ...(bar?.inside ? { className: `${INSIDE_CLASS}-${pi}` } : {}),
        // On a bar's fill the ink is picked to read without the white halo.
        ...(noHalo ? {} : LABEL_HALO),
      }),
    );
    const at = calloutPx({ ...p, y: ty });
    if (at) drawnBoxes.push(bar ? barBlockBox(p, at) : calloutDrawnBox(labelLines, at[0] + dx, at[1] + dy, anchor, TBL.size.annotation));
    if (drawnTexts && !horizontal && typeof px !== "string") {
      let box: PxBox;
      if (bar) {
        // The halo on all four sides; a block printed on its bar's fill has none.
        const b0 = barBlockBox(p, [0, 0]);
        const r = CALLOUT_HALO_RIM;
        box = noHalo ? { ...b0, x0: b0.x0 + r, x1: b0.x1 - r } : { ...b0, y0: b0.y0 - r, y1: b0.y1 + r };
      } else box = (noHalo ? calloutGlyphBox : calloutDrawnBox)(labelLines, dx, dy, anchor, TBL.size.annotation);
      drawnTexts.push({ x: px, y: ty, leaderY: py, box, ...(shaft ? { leader: shaft } : {}), ...(end ? { end } : {}) });
    }
  }

  if (dataMarks) {
    const markEnd = marks.length;
    const textEnd = labelMarks.length;
    const drawnEnd = drawnTexts?.length ?? 0;
    const groupEnd = annotationGroups.length;
    drawHorizontalReferences();
    marks.splice(referenceMarkAt, 0, ...marks.splice(markEnd));
    labelMarks.splice(referenceTextAt, 0, ...labelMarks.splice(textEnd));
    if (drawnTexts) drawnTexts.splice(referenceDrawnAt, 0, ...drawnTexts.splice(drawnEnd));
    annotationGroups.splice(referenceGroupAt, 0, ...annotationGroups.splice(groupEnd));
  }

  // The value labels' ink, on the final geometry and before Plot reads the marks.
  let labelNotes: ValueLabelNote[] = [];
  let segmentLabelsDropped = false;
  let labelsAt: AssembleResult["labelsAt"];
  if (layers.valueLabels && valueGeo) {
    const { uniform } = layers.valueLabels;
    const { changed, dropped, notes, kept, painted } = inkValueLabels(layers.valueLabels, valueGeo, paneFacetValue);
    if (kept.some((l) => l.kind !== "segment")) labelsAt = { boxes: labelBoxes(kept, valueGeo), bars: painted, frame: valueGeo.frame };
    labelNotes = notes;
    segmentLabelsDropped = dropped;
    if (changed && uniform && marks.includes(uniform.mark)) marks[marks.indexOf(uniform.mark)] = uniform.inked();
  }

  if (measureOnly) return { svg: {} as SVGSVGElement, seriesHatches: new Map(), seriesPainted: new Map(), seriesPaints: new Map(), labelNotes, segmentLabelsDropped, tickValues, ...(lineLabelRoom ? { lineLabelRoom } : {}), ...(labelsAt ? { labelsAt } : {}), ...(labelsPast.length ? { labelsPast } : {}), ...(markerRoom ? { markerRoom } : {}) };

  // The markers leaders end in, over every leader and under every label.
  marks.push(...endMarkers.map((m) => m.mark));

  // 7. Annotation labels LAST — on top of every band rect, gridline, axis rule, data line and
  //    reference line, so no later stroke paints over them.
  marks.push(...labelMarks);

  const sectionGaps = drawnSectionGaps(layers, height, heightFromModel, xOpts.marginBottom);
  const sectionGapTotal = sectionGaps ? sectionGaps.before.length * sectionGaps.px : 0;
  const plotOpts: Record<string, unknown> = {
    ...tblPlotDefaults({
      // Horizontal bars override marginBottom (the value-tick row is short; the inherited
      // categorical-label bottom margin would leave a big empty band under the axis).
      marginBottom: layers.marginBottom ?? xOpts.marginBottom,
      // A sectioned fy band renders its section gaps after Plot (spreadSections), so Plot gets the
      // height without them and the finished chart is exactly `height` tall.
      ...(height != null ? { height: height - sectionGapTotal } : {}),
      ...(marginRight != null ? { marginRight } : {}),
      // Horizontal bars supply a responsive left gutter sized to their longest category
      // label (axes.horizontalLeftGutter); vertical charts leave it undefined → default. The
      // shared-mode small-multiples `marginLeft` override wins when present (the label-less
      // columns' small gutter); it applies to vertical panes (line/bar/stacked) — horizontal
      // bars carry a category gutter and aren't used in shared mode.
      ...(marginLeft != null
        ? { marginLeft }
        : layers.marginLeft != null
          ? { marginLeft: layers.marginLeft }
          : {}),
      // Sectioned horizontal bars request extra top margin for the first section's header.
      ...(layers.marginTop != null ? { marginTop: layers.marginTop } : {}),
    }),
    ...(width ? { width } : {}),
    className: classNameSuffix ? `${PLOT_CLASS}-${classNameSuffix}` : PLOT_CLASS,
    // Vertical: y carries the value domain. Horizontal: the value domain moves to x and
    // the layer supplies a band y (yScaleOpts).
    y: horizontal
      ? { label: null, axis: null, grid: false, ...(layers.yScaleOpts ?? {}) }
      : { label: null, axis: null, grid: false, domain: yDomain },
    color: { domain: seriesNames, range: seriesNames.map((s) => colors.get(s)) },
    marks,
  };
  if (horizontal) {
    // x is the value (linear) axis; merge any layer x opts (none needed today) over the
    // computed value domain.
    plotOpts.x = { label: null, axis: null, grid: false, domain: yDomain, ...(layers.xScaleOpts ?? {}) };
  } else if (layers.xScaleOpts) {
    // X-scale opts: adapter supplies the base; a mark layer that owns the x-scale (bars)
    // merges over it (mark-layer wins on conflict). Line leaves xScaleOpts undefined, so
    // the original `plotOpts.x = xOpts.xPlotOpts` path is taken unchanged.
    plotOpts.x = { ...(xOpts.xPlotOpts ?? {}), ...layers.xScaleOpts };
  } else if (xOpts.xPlotOpts) {
    plotOpts.x = xOpts.xPlotOpts;
  }
  if (layers.fxScaleOpts) plotOpts.fx = layers.fxScaleOpts;
  if (layers.fyScaleOpts) plotOpts.fy = layers.fyScaleOpts;
  // Per-series marker symbols (line point markers). axis:null suppresses Plot's symbol legend
  // (the engine renders its own legend).
  if (layers.symbolScaleOpts) plotOpts.symbol = { ...layers.symbolScaleOpts, axis: null };
  if (document) plotOpts.document = document;

  const svg = Plot.plot(plotOpts) as SVGSVGElement;

  // Invariant guard (Task 16 / D1): in Observable Plot, ANY mark carrying an fx/fy channel
  // facets the WHOLE plot — unfaceted marks silently replicate into every facet, and an
  // undeclared facet scale falls back to Plot's own default facet-axis chrome (raw domain
  // values rendered as text) instead of the engine's collapsed chrome. This is exactly how the
  // fig09/fig10 defect happened: a mark builder pushed fy-bound header marks without ever
  // declaring `fyScaleOpts`. Every facet scale a layer declares sets `axis: null` (passed through
  // as `plotOpts.fx`/`plotOpts.fy` above), so Plot's default facet-axis groups appearing in the
  // rendered SVG are a reliable, deterministic tell that a mark carries a facet channel the
  // layer never accounted for. Fail loudly here — at the one chokepoint every chart renders
  // through — instead of shipping a silently-broken chart.
  if (svg.querySelector('g[aria-label^="fy-axis"]') && layers.fyScaleOpts == null) {
    throw new Error(
      "assemblePlot: the rendered SVG carries Plot's default fy-axis chrome, but the mark " +
        "layer declared no `fyScaleOpts`. A mark carries a facet channel (fy) the builder " +
        "didn't account for — ANY fy-bound mark facets the whole plot, so every category- " +
        "band mark must route through `layers.fyScaleOpts` (see bar.ts's horizontal grouped/" +
        "sectioned path) or the facet chrome renders as Plot's raw, uncollapsed defaults.",
    );
  }
  if (svg.querySelector('g[aria-label^="fx-axis"]') && layers.fxScaleOpts == null && layers.xScaleField !== "fx") {
    throw new Error(
      "assemblePlot: the rendered SVG carries Plot's default fx-axis chrome, but the mark " +
        "layer declared neither `fxScaleOpts` nor `xScaleField: \"fx\"`. A mark carries a " +
        "facet channel (fx) the builder didn't account for — ANY fx-bound mark facets the " +
        "whole plot, so every category-band mark must route through `layers.fxScaleOpts` " +
        "(see bar.ts's vertical grouped path) or the facet chrome renders as Plot's raw, " +
        "uncollapsed defaults.",
    );
  }

  const sectionGapRanges = sectionGaps ? spreadSections(svg, { before: sectionGaps.before, gapPx: sectionGaps.px }) : [];

  // Not one of the chart's own dots, which the tagging below finds by their label.
  svg.querySelectorAll(`.${CALLOUT_POINT_CLASS}`).forEach((g) => g.setAttribute("aria-label", "callout point"));
  // A marker on a line dims with its series, as the line does.
  svg.querySelectorAll(`.${CALLOUT_MARKER_CLASS}`).forEach((g, i) => {
    g.setAttribute("aria-label", "callout marker");
    g.querySelector("circle")?.setAttribute("data-series", endMarkers[i]!.series);
  });
  setCalloutBoxes(svg, drawnBoxes);
  setPrintedValues(svg, printedValues);

  // tblPlotDefaults always sets all four margins, so plotOpts carries a number for each.
  svg.dataset.marginLeft = String(plotOpts.marginLeft as number);
  svg.dataset.marginRight = String(plotOpts.marginRight as number);
  svg.dataset.marginTop = String(plotOpts.marginTop as number);
  svg.dataset.marginBottom = String(plotOpts.marginBottom as number);

  // Facet-aware chrome collapse: when the layer faceted the categories onto `fx` (grouped
  // bars), Plot repeated the gridlines / zero baseline / y-tick labels inside every facet.
  // Collapse them to continuous full-width gridlines + one left y-axis. No-op for all other
  // chart types (the pass only fires when xScaleField === "fx").
  if (faceted) {
    // Read width from the rendered SVG so the right plot edge is correct regardless of
    // whether an explicit width was passed (Plot defaults it otherwise).
    const svgWidth = Number(svg.getAttribute("width")) || (plotOpts.width as number) || 640;
    collapseFacetChrome(svg, { width: svgWidth });
  } else if (fyFaceted) {
    // Horizontal grouped: collapse the per-row-facet value chrome to continuous full-height
    // vertical gridlines + one value-axis tick-label row at the bottom.
    const svgHeight =
      Number(svg.getAttribute("height")) || (plotOpts.height as number) + sectionGapTotal || 400;
    collapseFacetChromeY(svg, {
      height: svgHeight,
      marginTop: plotOpts.marginTop as number,
      marginBottom: plotOpts.marginBottom as number,
      topTickExtra,
      ...(sectionGapRanges.length ? { sectionGaps: sectionGapRanges } : {}),
      ...(blockLines.length
        ? { lineSpans: new Map(blockLines.map((b) => [b.className, blockRowSpan(svg, b.first, b.last)] as const)) }
        : {}),
    });
  }

  // Tag data-series for legend hover-dim. Each mark layer declares a selector + the series
  // order its matched elements appear in (DOM order); tag by index. For lines this is the
  // flat dashed-then-solid path order, matching the old per-group loop byte-for-byte.
  // `series_patterns` textures. The ground is read from the fill each element is ACTUALLY painted,
  // not from a series colour map — `bar_color`, `category_colors` and the title-selector accent all
  // override the fill per mark, and grounding in the series map painted the override back out (an
  // amber bar came out blue). Taking the element's own fill makes every override correct by
  // construction, and gives a category_colors bar its own pattern. Falls back to the series map only
  // when the element carries no fill attribute. Empty unless the spec declares textures, so
  // untextured output stays byte-identical.
  const hatchChars = spec.series_patterns ?? {};
  const seriesColorMap = layers.seriesColors ?? colors;
  const hatchDefs = new Map<string, SeriesHatch>();
  // Series → the colours its marks are ACTUALLY painted, each with its hatch, handed back for the
  // legend/tooltip/export key to draw from (see AssembleResult). Keyed by series rather than by
  // pattern id, which is what `hatchDefs` is for: two series over the same ground share one <pattern>
  // but need one entry each. `highlightSeries` dims through a literal per-mark fill that
  // never enters the colour map, so a dimmed series' chip showed its palette colour beside grey bars;
  // `bar_color`, `category_colors` and the title-selector accent override the same way. Filled layers
  // only — a line's colour is its STROKE and its key is a line swatch, which the colour map describes
  // correctly. Every colour is kept: a series keys the one it is painted in, or its own (series-key.ts).
  const seriesPaints = new Map<string, SeriesPaint>();

  // The waterfall's hollow branch box is a Plot bar, labelled "bar" like the data bars; relabel it
  // before tagging and before any cursor runs, so no `g[aria-label="bar"] rect` selector sees it.
  svg.querySelectorAll("g.tbl-branch-box").forEach((g) => g.setAttribute("aria-label", "branch box"));

  for (const { selector, seriesOrder, shapeOrder, categoryOrder, annotationOrder, categoryPainted, fill } of layers.tagging) {
    svg.querySelectorAll(selector).forEach((el, i) => {
      // Sparse, like `annotationOrder` below: an undefined slot holds the element's POSITION (so
      // later indices don't shift) without giving it a `data-series`. Writing SINGLE_SERIES_KEY
      // ("") there instead is not equivalent — legend.ts matches `[data-series]` by presence, so ""
      // is reached by the dim walk and matches no selection, dimming a mark that has no legend
      // identity against every real series.
      if (i < seriesOrder.length && seriesOrder[i] !== undefined) {
        el.setAttribute("data-series", seriesOrder[i] as string);
      }
      if (shapeOrder && i < shapeOrder.length) el.setAttribute("data-shape", shapeOrder[i] as string);
      if (categoryOrder && i < categoryOrder.length) el.setAttribute("data-category", categoryOrder[i] as string);
      // Sparse: only the elements whose spec entry is keyed in the legend carry an annotation key.
      const ann = annotationOrder?.[i];
      if (ann) el.setAttribute("data-annotation", ann);
      // Texture goes on `style`, which beats Plot's own `fill` ATTRIBUTE without rewriting it — so
      // the flat colour survives underneath as the ground we just read, and hover/legend dimming
      // keeps working because it toggles an opacity class rather than repainting fill.
      const series = seriesOrder[i] as string | undefined;
      // Read once, before any texture is written over it: the walk is the expensive part, and after
      // `style.fill` becomes a `url(#…)` the flat colour underneath is no longer what it returns.
      const char = fill && series !== undefined ? ownValue(hatchChars, series) : undefined;
      const painted = fill && series !== undefined ? paintedFill(el, svg) : null;
      let hatch: SeriesHatch | undefined;
      if (char && isHatchChar(char) && series !== undefined) {
        const ground = painted ?? seriesColorMap.get(series);
        if (ground) {
          hatch = resolveHatch(char, ground);
          (el as SVGElement).style.fill = `url(#${hatch.id})`;
          if (!hatchDefs.has(hatch.id)) hatchDefs.set(hatch.id, hatch);
        }
      }
      // A texture covers the fill, so a mark with none of its own is painted in the texture's ground.
      const color = painted ?? hatch?.ground ?? (fill && inheritsPageInk(el, svg) ? PAGE_INK : null);
      if (color && series !== undefined) {
        const paint: SeriesPaint = seriesPaints.get(series) ?? { own: new Map(), category: new Map() };
        seriesPaints.set(series, paint);
        const of = categoryPainted?.[i] ? paint.category : paint.own;
        if (!of.has(color)) of.set(color, hatch);
      }
      // Keep the complete bar palette separately from the legacy tooltip key. An empty fill is
      // meaningful here; excluding it would invent a coloured legend chip for an unfilled bar.
      if (fill && series !== undefined && el.tagName.toLowerCase() === "rect" &&
          Number(el.getAttribute("width")) > 0 && Number(el.getAttribute("height")) > 0) {
        const inherited = (attr: string): string | undefined => {
          for (let n: Element | null = el; n && n !== svg; n = n.parentElement) {
            const value = n.getAttribute(attr);
            if (value != null) return value;
          }
          return undefined;
        };
        const raw = inherited("fill");
        const actual = hatch?.ground ?? (raw == null || raw === "currentColor" ? PAGE_INK : raw);
        const stroke = inherited("stroke");
        const fillOpacity = Number(inherited("fill-opacity") ?? 1);
        const paint: SeriesPaint = seriesPaints.get(series) ?? { own: new Map(), category: new Map() };
        seriesPaints.set(series, paint);
        let position = Number(el.getAttribute(horizontal ? "y" : "x"));
        // Sectioned horizontal bars can share a local y in different translated facet groups.
        for (let n: Element | null = el; n && n !== svg; n = n.parentElement) {
          const translate = /translate\(\s*([-+\d.e]+)(?:[ ,]+([-+\d.e]+))?\s*\)/i.exec(n.getAttribute("transform") ?? "");
          if (translate) position += Number(translate[horizontal ? 2 : 1] ?? 0);
        }
        (paint.bars ??= []).push({
          color: actual,
          ...(fillOpacity !== 1 ? { fillOpacity } : {}),
          ...(ann ? { categoryKey: ann } : {}),
          ...(hatch ? { hatch } : {}),
          ...(actual === "none" && stroke && stroke !== "none" ? { stroke: stroke === "currentColor" ? PAGE_INK : stroke } : {}),
          position,
        });
      }
    });
  }

  for (const paint of seriesPaints.values()) paint.bars?.sort((a, b) => a.position - b.position);

  const { colors: seriesPainted, hatches: seriesHatches } = seriesKeys([seriesPaints], (s) => seriesColorMap.get(s));

  // A declared texture that reached NO mark. On a FILLED chart type — the only kind validation lets
  // carry `series_patterns`, and the only kind whose layers tag their marks `fill: true` — a named
  // series that is in the data has to come out textured, unless its marks were never drawn at all.
  // (An unvalidated line spec is left alone: a 7px hatch on a 2px stroke is noise, so the engine
  // deliberately draws none, and the key now shows none either.) A missing mark is a real and silent
  // failure — an unreadable `series_colors` entry makes Plot drop the ENTIRE mark (measured: zero
  // <rect>s, an empty frame) — and until the keys were grounded in the paint the LEGEND was the only
  // surface that noticed, because it resolved its own hatch from the colour map and refused there.
  // With keys now taking what was painted, that refusal has to live here or an empty chart would
  // quietly key an untextured chip and say nothing. The re-resolve below exists ONLY to raise
  // `resolveHatch`'s message, which names the offending colour; nothing drawn is derived from it.
  for (const [series, char] of FILLED_CHART_TYPES.has(spec.chartType) ? Object.entries(hatchChars) : []) {
    if (!isHatchChar(char) || seriesHatches.has(series) || !seriesNames.includes(series)) continue;
    const ground = seriesColorMap.get(series);
    if (ground) resolveHatch(char, ground);
    throw new Error(
      `series_patterns: "${series}" declares a "${char}" texture, but no mark was painted with it — ` +
        `the chart drew no filled mark for that series` +
        (ground ? ` (its colour resolved to "${ground}")` : "") +
        `.`,
    );
  }

  if (hatchDefs.size) {
    const doc = svg.ownerDocument;
    let defs = svg.querySelector("defs");
    if (!defs) {
      defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
      svg.insertBefore(defs, svg.firstChild);
    }
    // Insertion order follows DOM order, which is deterministic for a given spec + data, so repeat
    // renders are byte-identical (the golden gate depends on it).
    for (const hatch of hatchDefs.values()) {
      if (!defs.querySelector(`pattern[id="${hatch.id}"]`)) {
        defs.appendChild(hatchSvgPattern(doc, hatch.char, hatch.ground, hatch.stroke));
      }
    }
  }

  const frameAlongValue = (): [number, number] =>
    horizontal
      ? [plotOpts.marginLeft as number, Number(svg.getAttribute("width")) - (plotOpts.marginRight as number)]
      : [plotOpts.marginTop as number, Number(svg.getAttribute("height")) - (plotOpts.marginBottom as number)];
  if (layers.segmentGap && layers.segmentGapSelector) {
    applySegmentGap(
      svg,
      layers.segmentGapSelector,
      layers.segmentGap,
      layers.yScaleOpts != null,
      layers.segmentLabelSelector ? { selector: layers.segmentLabelSelector } : undefined,
      frameAlongValue(),
    );
  }

  // Keyed bands + reference lines: tag the group Plot stamped with our deterministic class.
  for (const { className, key } of annotationGroups) {
    svg.querySelectorAll(`g.${className}`).forEach((g) => g.setAttribute("data-annotation", key));
  }

  // X-axis rug, LAST: a strip of solid interval blocks in the bottom margin, between the frame's
  // bottom edge and the tick labels. renderPane already grew `marginBottom` (and pushed the labels
  // down) by `rugAllowance(spec)` to open that gap — this only fills it, and must not re-add the
  // allowance. `parseX` resolves the tracks' x strings on this chart's own axis; a categorical
  // chart's band scale is unreadable as a linear scale, so drawRug no-ops there (validation rejects
  // that combination anyway).
  // A band's rug block covers what the band covers: on annual data, half a year either side (D2).
  const rugTracks = resolveRugTracks(spec);
  drawRug(svg, xOpts.annualData && xAxisDomain ? rugTracks.map((tr) => (tr.origin === "bands" ? { ...tr, intervals: tr.intervals.map((iv) => annualRugInterval(iv, xOpts, xAxisDomain)) } : tr)) : rugTracks, {
    height: rugHeight(spec),
    ...(spec.rug?.rows ? { rows: spec.rug.rows } : {}),
    // A keyed track's blocks carry its annotation key, so the strip participates in legend
    // hover-dim in both directions.
    keyFor: (track) => (track.legend ? annotationKey(track.label) : undefined),
    // The SAME resolution the legend chip uses, so a block and its key always match.
    colorFor: (track) => rugBlockColor(track, colors),
    parseX: (v: string) => xOpts.markerToX({ x: v }),
  });

  return { svg, seriesHatches, seriesPainted, seriesPaints, labelNotes, segmentLabelsDropped, tickValues, ...(lineLabelRoom ? { lineLabelRoom } : {}), ...(labelsAt ? { labelsAt } : {}), ...(labelsPast.length ? { labelsPast } : {}), ...(markerRoom ? { markerRoom } : {}) };
}
