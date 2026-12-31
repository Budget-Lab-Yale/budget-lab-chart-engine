// Mark-builder registry, keyed on chartType. v1 has `line` only; adding bar/stacked/
// small-multiples later means writing a builder and registering it here — the rest of
// the engine (data prep, axes, assemble, render) is chart-type agnostic.
import type { GapLabelChart } from "./dumbbell-gap";
import type { DrawnDot } from "./drawn-dots";
import type { LevelLabel, OuterLabel } from "./outer-label";
import type { ValueLabelLayer } from "../label-ink";
import type { PaintedBands, PaintedMark } from "../callout-ink";
import type { BandRun } from "./stack-order";
import type { ChartSpec, ChartType } from "../../spec/types";
import type { NetMode } from "../../spec/bar-stack";
import type { BandLabelMode, BandRoom, NameBox } from "../axes";
import type { RenderHooks } from "../../spec/hooks";
import { buildLineMarks } from "./line";
import { buildAreaMarks } from "./area";
import { buildBarMarks } from "./bar";
import { buildStackedMarks } from "./stacked";
import { buildPointMarks } from "./point";
import { buildWaterfallMarks } from "./waterfall";
import { buildHistogramMarks } from "./histogram";
import { buildDumbbellMarks } from "./dumbbell";

/** A data row after parsing: canonical series/time plus the engine's derived fields. */
export interface PreparedRow {
  series: string;
  time: string;
  _y: number | null;
  /** Parsed numeric x (numeric axis). */
  _xn?: number;
  /** Parsed date x (temporal/quarterly axis). */
  _xd?: Date | null;
  /** Parsed categorical x (band axis) — the raw string category key. */
  _xc?: string;
  /** Histogram bin edges (numeric, or epoch-ms for temporal). Present on binned/pre-binned rows. */
  _x0?: number;
  _x1?: number;
  /** Confidence-band bounds, when the row's series has a band. */
  _lo?: number;
  _hi?: number;
  /** Point charts (scatter / dotplot): the raw shape-encoding value (from columns.shape).
   *  Drives the marker symbol independently of `series` (color). Absent ⇒ no shape channel. */
  _shape?: string;
  /** Scatter: the row's identity label (from columns.point_label), shown verbatim in the hover
   *  card's header. Encodes nothing — it names the observation. Absent ⇒ no point-label channel,
   *  and empty ⇒ this row contributes no token. */
  _pointLabel?: string;
  /** Scatter: the RAW `columns.point_label` cell, the key an `annotations.points[].point` callout
   *  matches. Kept apart from `_pointLabel` because resolveColumns NULLS a point_label that repeats
   *  the series/shape column (a hover-header dedupe), and a keyed callout must still find its row
   *  then. Present iff `columns.point_label` is configured. */
  _pointKey?: string;
  /** Horizontal sectioned bars, stacks and dumbbells: the row's section value (from columns.section). Drives the
   *  section-ordered category band + section headers. Absent ⇒ no sections. */
  _section?: string;
  /** Small-multiples (shared mode): the pane's facet value (distinct value of the configured
   *  facet_field that splits this row's pane). */
  _facet?: string;
  /** Waterfall charts: the row's step kind from `columns.kind` — "total"/"skip"/"branch"/else delta.
   *  Absent when the column isn't mapped (⇒ every row is a delta). */
  _kind?: string;
  /** Set when `spec.projected_field` is configured: true when this row's flag column parsed
   *  truthy (`1`/`true`/`yes`, case-insensitive, trimmed). Absent when the field isn't
   *  configured. Drives the line dashed-run split (marks/projected.ts) and the area fade veil. */
  _projected?: boolean;
  /** Values of any columns named by `overlays[].column`, keyed by column name. Populated only when
   *  the spec declares such an overlay — the data loader maps a fixed set of ROLES onto canonical
   *  fields, and an overlay column is author-named, so it cannot have one. Absent ⇒ no `column`
   *  overlay on this chart, and the row is byte-identical to before. */
  _overlayCols?: Record<string, number>;
}

export interface MarkContext {
  /** In-memory field holding the parsed x value (`_xn`, `_xd`, or `_xc`). */
  xField: string;
  /** series key → resolved color. */
  colors: Map<string, string>;
  /** Resolved, ordered series names (for bar builders that need positional info). */
  seriesNames?: string[];
  /** Small multiples: the FIGURE's series list (RenderOptions.paletteSeries). Per-series marker
   *  symbols index it, as colours do, so every pane keys a series as the figure legend does. Absent
   *  (single chart) → markers index `seriesNames`. */
  paletteSeries?: string[];
  /** Small multiples: the FIGURE's shape list (RenderOptions.paletteShapes). A separate shape
   *  channel's symbols index it, so every pane keys a shape as the figure's shape legend does.
   *  Absent (single chart) → symbols index `shapeNames`. */
  paletteShapes?: string[];
  /** Stacked `barStack.mono`: the series and series-scoped rows the shades are ranked over, when they
   *  are more than the rows drawn (RenderOptions.monoBasisRows, or the sections `section_order` leaves
   *  out). Absent: ranked over the drawn rows. */
  monoBasis?: { seriesNames: string[]; dataInScope: PreparedRow[] };
  /** The horizontal-panes "blocks" fallback (RenderOptions.stackPaneOf): a row's `_section` (its
   *  block) -> the pane it stands for. The stacked builder then makes each sign-derived choice over
   *  each pane's rows alone. Absent: over the whole chart. */
  stackPaneOf?: (section: string) => string;
  /** Inner plot width in px (outer width minus left+right margins). Approximate — bar
   *  builders use this for px-based label-suppression logic. */
  plotWidth?: number;
  /** Inner plot height in px (outer height minus top+bottom margins). Approximate. */
  plotHeight?: number;
  /** Small-multiples (either mode): this mark belongs to a (small) pane, so line marks render
   *  with the thinner pane stroke (TBL.strokeWidth.pane). Set by the figure orchestrator for
   *  BOTH shared- and per-pane panes; absent → single chart → default solid stroke. */
  pane?: boolean;
  /** How many DISTINCT series the whole CHART draws: on a small-multiples figure, the figure's
   *  (RenderOptions.chartSeriesCount), which a pane's own `seriesNames` can undercount. Absent ⇒ the
   *  distinct entries of `seriesNames` (a standalone chart). Read by
   *  the stacked builder, whose net dot needs a second series to net (spec/bar-stack.ts drawsNetDots). */
  chartSeriesCount?: number;
  /** Dumbbell: the gap labels it draws (dumbbell-gap.ts gapLabelChart). Absent: none. */
  gapLabels?: GapLabelChart;
  /** A vertical chart's top margin when it is not the default: a dumbbell's gap labels over the plot, here or in
   *  another pane, or a stack's or waterfall's labels of several lines at a pinned end. */
  marginTop?: number;
  /** A horizontal stack's rows are too thin for net totals of several lines (pane.ts): draw each on one line. */
  joinNetLines?: boolean;
  /** A vertical chart's net totals and levels broken into lines no wider than this (label-room.ts). */
  labelWrapPx?: number;
  /** They are left out, no layout having room for them. */
  labelsOut?: boolean;
  /** The plot's left margin where the caller sets it (a shared pane's); absent: TBL_MARGIN_LEFT. */
  marginLeft?: number;
  /** The plot's right margin where it is not TBL_MARGIN_RIGHT. */
  marginRight?: number;
  /** Categorical x-axis label layout ("wrap" → two lines, "rotate" → 45°), decided in renderChart
   *  from width + labels to avoid collision. Grouped bars use it for their `fx` group labels. */
  xLabelMode?: BandLabelMode;
  /** With `xLabelMode`: the room the labels have across (axes.ts bandAxisLines). */
  xLabelRoom?: BandRoom;
  /** Point charts: the PreparedRow field holding the shape value (`"_shape"`) when a shape
   *  channel is active. Absent ⇒ single shape (circle). */
  shapeField?: string;
  /** Point charts: the ordered distinct shape values driving the symbol scale + shape legend
   *  (from spec.shape_order, else data-encounter order). */
  shapeNames?: string[];
  /** Point charts: true when the shape column IS the series column (redundant color+shape
   *  encoding) — the symbol scale then keys off series identity and the legend is combined. */
  shapeIsSeries?: boolean;
  /** Clip the data marks to the plot frame. Set by assemblePaneResult when the resolved value
   *  domain is narrower than the geometry this chart type paints (see `computeDrawnValueExtent`) —
   *  a hard `yAxisPolicy.min`/`max`, or a shared figure domain that cuts into the data. Honored by
   *  EVERY chart type — a builder that ignores it silently stops clipping. Value labels, gap
   *  annotations and reference markers are deliberately never clipped: a half-cut label reads worse
   *  than one sitting past the axis. A gap label whose dots are not both on the axis is not drawn. */
  clipMarks?: boolean;
  /** Area: visual stack order bottom→top, overriding series_order for stacking only (legend +
   *  colors stay series_order). Set by the live layer for selected-to-bottom restacking. */
  stackOrder?: string[];
  /** Inline-title-selector color accent (already palette-resolved). When present on a single-
   *  series OR no-series bar chart, it becomes the bar fill — winning over `bar_color`/default so
   *  the bars match the selector's tinted label (`category_colors` still overrides per-category).
   *  Absent → bars keep bar_color/palette. Set from RenderOptions.accentColor. */
  accentColor?: string;
  /** Horizontal panes, every pane but the leftmost: draw no category labels (RenderOptions
   *  .hideCategoryLabels). The rows still align: every pane draws `sharedRowOrder`. */
  hideCategoryLabels?: boolean;
  /** Horizontal panes: the width (px) a section header wraps to (RenderOptions.sectionHeaderWidth). */
  sectionHeaderWidth?: number;
  /** Horizontal panes: the left gutter (px) the bar and stack builders use instead of sizing their own
   *  (RenderOptions.categoryGutter). */
  categoryGutter?: number;
  /** Horizontal panes: the figure's row order, category keys (RenderOptions.sharedRowOrder). The bar
   *  and stack builders take it as their category band. */
  sharedRowOrder?: string[];
  /** Horizontal panes with sections: each `sharedRowOrder` key's section (RenderOptions.sharedSectionOf).
   *  The bar and stack builders group the band into sections by it (category-band.ts categoryBand). */
  sharedSectionOf?: Map<string, string>;
  /** Horizontal panes: the series every pane lays its rows out for (RenderOptions.sharedSeries). A
   *  grouped bar's inner series band takes it as its domain, and a bar decides grouped or single from
   *  it, so both are the same in every pane. */
  sharedSeries?: string[];
  /** The x-adapter's `parseX` — turns a spec x STRING into the value the x scale uses (number,
   *  Date, or the category itself), honoring the chart's xAxisType including quarterly. Threaded so
   *  a builder can resolve author-supplied x bounds (line `shading` from/to) without reaching for
   *  the adapter itself. Throws on a malformed date (spec/parse-time.ts); a non-number on a
   *  numeric axis is NaN. */
  parseXValue?: (v: string) => number | Date | string;
  /** The pane's final computed y-domain (post auto/hard/bar-extent resolution, or the forced
   *  shared-mode override) — the SAME value assemblePlot uses for the value axis. The area
   *  builder's projected-range veil rect needs it to span the full plot height ([y1,y2] =
   *  yDomain) without recomputing the axis. Other builders may ignore it. */
  yDomain?: [number, number];
  /** This pane's facet value, when the chart is one pane of a small-multiples figure (set by the
   *  figure orchestrator from `RenderOptions.paneFacetValue`). Absent → single chart, or a pane
   *  with no facet identity. Threaded so builders can populate `ValueLabelHookCtx.facet`. */
  facet?: string;
  /** Programmatic render hooks (see spec/hooks.ts). Only `valueLabel` is consumed by mark
   *  builders today. Absent/`{}` ⇒ every builder's own text stands unchanged. */
  hooks?: RenderHooks;
}

export interface MarkLayers {
  /** Settled series text: data anchors (null x means the right frame edge), with px offsets. */
  seriesTexts?: Array<{ x: number | string | null; y: number; box: { x0: number; x1: number; y0: number; y1: number } }>;
  /** Marks painted behind the gridlines (e.g. confidence bands). */
  underlay: unknown[];
  /** The filled marks of a waterfall or an area as painted, for the ink of the text over them. Bars, stacks and bins say
   *  theirs with `rectFill`. */
  painted?: PaintedMark[];
  /** Stacked marks' full data-space segments, in paint order, before gaps and clipping.
   *  Gapped marks and their ink consumers share these extents; legacy ungapped ink stays unchanged. */
  stackSegments?: () => Array<PaintedMark & { row: PreparedRow }>;
  paintedBands?: () => PaintedBands;
  /** Marks painted on top of the chrome (the lines). */
  overlay: unknown[];
  /** Bars, stacks and bins: the fill (and its opacity, where not 1) a row's rect is painted, before any
   *  texture. The marks' own rule, for the ink of a callout printed over them (pane.ts). */
  rectFill?: { of: (d: PreparedRow) => string; opacity?: number };
  /** Optional: a "veil" layer painted immediately above `overlay` — currently only the area
   *  builder's projected-range fade rect(s), which must paint over the area fill but UNDER the
   *  xAxis marker rules (fix-wave I1: painting it as part of `overlay` washed a marker rule
   *  drawn inside the veiled range out to the veil's fill-opacity). assemblePlot pushes this
   *  right after `overlay` and, only when present, defers the vertical xAxis marker-rule push
   *  until after both — absent veil (the overwhelming majority of charts) keeps today's exact
   *  push order, so non-area / non-projected output stays byte-identical. */
  veil?: unknown[];
  /** Marks painted right after `veil`, at full strength over it: the in-frame overlay labels
   *  (pane.ts). The overlays' lines stay in `overlay`, under it. */
  overVeil?: unknown[];
  /** Post-render data-series tagging. For each entry, the elements matched by `selector`
   *  (in DOM order) are tagged data-series from `seriesOrder` by index. When `shapeOrder` is
   *  present (point charts), the same elements are ALSO tagged data-shape by index, so the shape
   *  legend can dim by shape value independently of the color (series) legend. `annotationOrder`
   *  (sparse) additionally tags an element with the ANNOTATION key of the spec entry that produced
   *  it — a `shading` fill keyed in the legend carries both, so it dims with its own line AND
   *  lights up when its annotation row is hovered. */
  tagging: {
    selector: string;
    /** SPARSE, like `annotationOrder`: an `undefined` slot leaves that element with NO
     *  `data-series` attribute at all. That is not the same as SINGLE_SERIES_KEY (""), which IS an
     *  attribute — legend.ts's dim walk matches `[data-series]` by PRESENCE, so "" is reached and
     *  never matches a selection, i.e. the element dims against every real series. One selector
     *  can therefore span marks with and without a legend identity (mixed `overlays`), which a
     *  layer-wide "tag or don't" flag cannot express: keep the slot so later indices don't shift,
     *  and leave it undefined so the element stays out of the walk entirely. */
    seriesOrder: Array<string | undefined>;
    shapeOrder?: string[];
    categoryOrder?: string[];
    annotationOrder?: Array<string | undefined>;
    /** Whether each element's fill is its category's own (`category_colors`), which does not key its series (series-key.ts). */
    categoryPainted?: boolean[];
    /** These elements are area FILLS (bar rects, area paths) rather than strokes or markers, so a
     *  `series_patterns` texture applies to them. Set it on every filled-mark tagging entry; a
     *  builder that omits it silently renders flat. Deliberately NOT set on lines, dots and
     *  category labels — a 7px hatch inside a 2px stroke or an 8px dot is noise, not a channel. */
    fill?: true;
  }[];
  /** Series rendered dashed (drives legend swatches + tooltip styling). */
  dashedNames: Set<string>;
  /** Optional: a mark layer that owns its x-scale (bars) supplies band-scale options here;
   *  merged over the adapter's x options in assemblePlot. */
  xScaleOpts?: Record<string, unknown>;
  /** Optional: per-series symbol scale (line point markers) — {domain: series, range: shapes}.
   *  Threaded to plotOpts.symbol so each series gets a distinct marker shape. */
  symbolScaleOpts?: { domain: string[]; range: string[] };
  /** Point charts: the ordered distinct shape values (symbol-scale domain), for the shape
   *  legend. Absent for non-point layers / when no shape channel is active. */
  shapeNames?: string[];
  /** Point charts: true when shape encodes the same field as color (series) — the legend is
   *  then a single combined group of colored shapes rather than two groups. */
  shapeIsSeries?: boolean;
  /** Point charts: the rows that actually produced DOM markers, in marker order. Anything pairing
   *  rows to markers by index MUST use this, never the unfiltered row list — a blank value or a
   *  shape outside the symbol domain renders nothing, and indexing the unfiltered list shifts every
   *  later marker onto the wrong row. */
  pointOrder?: PreparedRow[];
  /** Every dot this layer draws (drawn-dots.ts), for callouts. */
  dots?: DrawnDot[];
  /** The pieces of band an area draws, for callouts: what a leader may end on. */
  bandRuns?: BandRun[];
  /** The x of each projected stretch of an area whose fade leaves nothing to see (`projected_style.fillOpacity: 0`). */
  unseen?: Array<Array<number | string>>;
  /** Optional: faceted-group band scale options (vertical grouped bars use `fx`). */
  fxScaleOpts?: Record<string, unknown>;
  /** Optional: faceted-group band scale options for HORIZONTAL grouped bars, which facet
   *  the categories onto `fy` (row facets) with the inner series band on `y`. Presence of
   *  this signals assemblePlot to run the fy-oriented facet-chrome collapse (continuous
   *  full-height vertical gridlines + one value-axis label row at the bottom). */
  fyScaleOpts?: Record<string, unknown>;
  /** Sectioned `fy` band: the first category of every non-first section (`before`) and the fixed px
   *  each of those sections moves down by after Plot renders (facet-chrome.ts spreadSections), so a
   *  section gap does not scale with the row pitch. assemblePlot carves the gaps out of the
   *  requested height, so the chart still renders exactly that tall. */
  sectionGaps?: { before: string[]; px: number };
  /** Sectioned `fy` band: each section's value → its categories in drawn order. Read only for a
   *  block-scoped value line (spec/annotations.ts InternalXMarker `_block`), whose rule spans its
   *  section's rows. */
  sectionRows?: ReadonlyMap<string, string[]>;
  /** Optional: a mark layer that owns the y-scale (horizontal bars put the category band
   *  on `y`) supplies y-scale options here; merged over assemblePlot's value-axis y. When
   *  present, assemblePlot treats the chart as horizontal: it skips the vertical value
   *  chrome (horizontal gridlines / y-tick labels) and the layer supplies its own. */
  yScaleOpts?: Record<string, unknown>;
  /** Which Plot scale carries the category band ("x" default, "fx" for grouped bars). */
  xScaleField?: "x" | "fx";
  /** Optional: a responsive LEFT margin (px) the layer wants applied. Horizontal bars set
   *  this to a gutter wide enough for their longest y-axis category label (see
   *  axes.horizontalLeftGutter); assemblePlot passes it to the Plot marginLeft so the labels
   *  are not clipped. Left undefined by vertical charts (they keep the default margin). */
  marginLeft?: number;
  /** Optional: a TOP margin (px) the layer wants applied. Sectioned horizontal bars set this to
   *  make room for the first section's header (which sits in the top margin, above the first bar).
   *  Left undefined otherwise → assemblePlot keeps the default marginTop. */
  marginTop?: number;
  /** Net totals or waterfall levels, when any has several lines, and every net total beside a horizontal stack:
   *  the value axis or the margin leaves room for them (pane.ts). */
  outerLabels?: OuterLabel[];
  /** Its value labels and the bars they may run onto, for their ink (label-ink.ts). */
  valueLabels?: ValueLabelLayer;
  /** A waterfall's printed levels, for callouts. */
  levels?: LevelLabel[];
  /** Optional: a BOTTOM margin (px) the layer wants applied. Horizontal bars set this small (the
   *  category axis is on the LEFT, so the inherited categorical-label bottom margin is wasted —
   *  only the value-tick row needs room). Left undefined otherwise → default marginBottom. */
  marginBottom?: number;
  /** Optional: x-axis label marks supplied by the layer (grouped bars label the `fx`
   *  group scale, not the adapter's `x` scale). When present, used INSTEAD of the
   *  adapter's `xOpts.axisMarks` in assemblePlot. */
  xAxisMarks?: unknown[];
  /** A horizontal stack's category names as drawn. */
  rowNames?: () => NameBox[];
  /** Optional: extra legend rows beyond the per-series swatches (diverging stacked bars
   *  emit a "Total" row with a dot marker). `series` is the row's selection key — for the
   *  diverging Total it is TOTAL_SERIES_KEY, shared with the net dot/label `data-series` so
   *  the row and the chart markers pin/hover/dim together. Line/bar leave it undefined. */
  legendExtras?: { series: string; label: string; markerShape: "dot" }[];
  /** Optional: series → resolved fill color, when the mark layer is the source of truth
   *  for series colors (stacked bars: mono tonal tiers, else the categorical map). When
   *  present, renderChart uses these for the legend swatches so the legend matches the
   *  bars. Line/grouped-bar leave it undefined (the engine color map already matches). */
  seriesColors?: Map<string, string>;
  /** Optional: the visual top-to-bottom stack order of the interactive series, for the
   *  RIGHT (vertical) legend. For a diverging stack this is [positives reversed] ++
   *  [negatives in declaration order]; the non-interactive Total row is appended by the
   *  renderer. Non-stacked / top-legend charts leave it undefined. */
  legendVisualOrder?: string[];
  /** Stacked bars: `barStack.segmentGap` — px of whitespace to open BETWEEN adjacent segments.
   *  Carried here rather than applied as a Plot option because Plot's bar insets are scalars, not
   *  channels (the vendored 0.6.16 coerces `insetTop=+T`), so one inset cannot separate the
   *  interior boundaries while leaving the bar's outer ends alone. assemblePlot applies it as a
   *  geometric pass with a 0.5px positive-extent floor over `segmentGapSelector`.
   *  The floor can enlarge a sub-0.5px segment. Absent/0 ⇒ no pass ⇒ byte-identical. */
  segmentGap?: number;
  /** The selector matching the segments `segmentGap` applies to. Set alongside it. */
  segmentGapSelector?: string;
  /** The selector matching the in-segment value labels. Handed to the gap pass because the labels
   *  are placed pre-render at the segment's data-space midpoint, which does not know the segment is
   *  about to shrink underneath them; the pass re-centres each on the rect it just changed. Only
   *  the selector travels — whether a label is drawn AT ALL stays the label builder's decision,
   *  made on the segment's share of the data (see the threshold note in applySegmentGap). Set in
   *  the same literal as `segmentGap`. */
  segmentLabelSelector?: string;
  /** Stacked bars: the net (sum) callout the stack resolved to — what it painted, except that a
   *  single-series stack reports "dot" with no dot drawn (see spec/bar-stack.ts). The single field
   *  the hover path needs; the tooltip's Total row, the hover treatment and the pills' net-dot flag
   *  are all DERIVED from this plus the spec, at the sites that read them, rather than forwarded
   *  alongside it. Absent ⇒ not a stacked chart. */
  netMode?: NetMode;
  /** Stacked bars: did the label builder refuse at least one segment's in-bar value label for being
   *  thinner than the fit threshold? The pill DEFAULT reads it (spec/bar-stack.ts resolveValuePills):
   *  a chart whose labels do not cover every segment must keep its hover pills, or the refused
   *  segments carry no number anywhere — the crosshair behind painted labels is `emitOnly`, so there
   *  is no tooltip either. This is a REPORT of what was painted, not a second derivation of the rule;
   *  the threshold lives in exactly one place and only the builder can see the frame geometry it
   *  needs. Absent ⇒ no segment labels were attempted (not a stacked chart, or they were gated off). */
  segmentLabelsDropped?: boolean;
}

export type MarkBuilder = (data: PreparedRow[], spec: ChartSpec, ctx: MarkContext) => MarkLayers;

const REGISTRY: Partial<Record<ChartType, MarkBuilder>> = {
  line: buildLineMarks,
  area: buildAreaMarks,
  bar: buildBarMarks,
  stacked: buildStackedMarks,
  // Both point types share one builder; it branches on x-scale (numeric vs categorical point).
  scatter: buildPointMarks,
  dotplot: buildPointMarks,
  waterfall: buildWaterfallMarks,
  histogram: buildHistogramMarks,
  dumbbell: buildDumbbellMarks,
};

export function markBuilderFor(chartType: ChartType): MarkBuilder {
  const builder = REGISTRY[chartType];
  if (!builder) throw new Error(`No mark builder registered for chartType: ${chartType}`);
  return builder;
}
