// The single-frame (pane) render pipeline: parse rows -> series order/colors -> y-axis -> x-adapter
// -> markBuilder -> assemblePlot. renderChart (index.ts) wraps one pane with its legend metadata;
// renderFigure (figure.ts) composes N of them. Below index.ts in the module graph, so figure.ts
// imports it directly rather than back through the entry point.
import type { ChartSpec, PointCallout, ValueAffixes } from "../spec/types";
import type { RenderHooks } from "../spec/hooks";
import { resolveColumns, isPreBinned, SINGLE_SERIES_KEY, categoryOrderFor } from "../spec/columns";
import type { ResolvedColumns } from "../spec/columns";
import { resolveAnnotations, filterAnnotationsByFacet } from "../spec/annotations";
import { clampSpanToPinnedX, pinnedXBounds, xPastPinnedBound } from "../spec/x-bounds";
import { ownValue } from "../spec/own-key";
import { sectionKeyer, categoryText, rowsInSectionOrder } from "../spec/section-key";
import { valueAxisIsX } from "../spec/dumbbell-orientation";
import type { TidyRow } from "../data/index";
import { buildColorMap, seriesGroupColors } from "./color-map";
import {
  computeYAxis,
  niceDomain,
  computeBarYExtent,
  computeWaterfallSteps, computeWaterfallYExtent,
  computeDumbbellValueExtent,
  computeDrawnValueExtent,
  openCollapsedDomain,
  resolveHardDomain,
  fittedExtent,
  stackedExtent,
  areaStackKey,
  domainBounds,
  makeTickFormatter,
  isReversedDomain,
  roomForOuterLabels,
  waterfallValueDecimals,
} from "./scales";
import { barCalloutBlock } from "./annotation-paint";
import { drawnBand } from "./drawn-band";
import { READS_AT, calloutInk, calloutInkWarning, fillsUnder, type PaintedBox, type PaintedMark } from "./callout-ink";
import { gappedStackBoxes } from "./segment-gap";
import { handPlacedOnBars } from "./callout-hand";
import { BAR_CLEAR, drawsLinesOrDots, labelOnBarWarning, labelOnMarkWarning, paintedBar, topLabelsOverMarks, type ChartBar } from "./bar-clear";
import { calloutForm } from "./callout-bars";
import { CALLOUT_HALO_RIM, CAP_EM, DESCENDER_EM, HBAR_CALLOUT_WRAP_SHARE, barCalloutLeaders, layoutBarCallouts, barCalloutFits, atBarEnd, histogramCalloutLeaders, insideBarSpot, barCalloutDomain, boxesMeet, inflate, pxOf, LEADER_DODGE_MAX, BAR_CALLOUT_GAP, BAR_CALLOUT_STACK_GAP, BAR_CALLOUT_MIN_WRAP, BAR_CALLOUT_WRAP_PITCHES, type BarCalloutIn, type BarCalloutSpot, type BarFrame, type BarSlot, type HandObstacle } from "./callout-placement";
import { d3 } from "./vendor";
import { TBL_VALUE_LABEL, MARK_POINT_R, MARK_POINT_PANE_R, MARK_LINE_POINT_R, MARK_LINE_POINT_PANE_R } from "./theme";
import { pointDodgeOffsets, pointMarkerReach, symbolReach, type MarkerReach } from "./marks/point";
import { dumbbellDotRadius } from "./marks/dumbbell";
import { makeValueFormatter, stackLabelDecimals } from "./marks/stacked";
import { resolveNetMode } from "../spec/bar-stack";
import { UNSIZED_HEIGHT, UNSIZED_WIDTH, bandLabelMode, listedTicksWarning, measuredLabelWidth, valueTickExtraPx, wrapToWidth } from "./axes";
import { VBAND_PADDING_INNER, VBAND_PADDING_OUTER } from "./marks/category-band";
import type { BandLabelMode, PxBox } from "./axes";
import { makeXAdapter, numericAxisDomain, drawnDateDomain, type SidewaysLeader } from "./x-adapter";
import type { XAdapter, SharedXDomain } from "./x-adapter";
import { parseDate } from "../spec/parse-time";
import { binValues, histogramThresholds, normalizeBinned } from "./histogram-bin";
import type { BinInput, BinnedRow } from "./histogram-bin";
import { markBuilderFor } from "./marks/index";
import type { PreparedRow, MarkLayers, MarkContext } from "./marks/index";
import { isBarValue, type StrayValue } from "./grouped-values";
import { assemblePlot, calloutLabelPrinter, waterfallCalloutWraps, layoutValueMarkers, valueMarkerLabelBoxes, withMarkerRoom, valueTokenPrinter, sidewaysLeaderDx, type CalloutMarks, type MarkerRoom, type ResolvedPointCallout } from "./assemble-plot";
import { TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT, TBL_MARGIN_TOP } from "./theme";
import { resolveValueAffixes, resolveXValueAffixes, isTruthyFlag, formatNumericX, normalizeSpec, minMax } from "./util";
import { hatchedFills, type SeriesHatch } from "./hatch";
import type { SeriesPaint } from "./series-key";
import { rugAllowance } from "../spec/rug";
import {
  resolveOverlays,
  overlayColumnValues,
  overlayDrawsInPane,
  overlayTooltipLines,
} from "./overlays";
import type { OverlayTooltipLine } from "./overlays";
import { PLATE_PAD_PX, drawsOverTicks, firstBarOnBands, tickRoomOf, type TickRoom } from "./tick-room";
import type { LineLabelRoom } from "./line-label";
import { paints, resolveColor } from "./palette";
import { marksUnderLabel, tickMarksRoom, type TickMarks, type TickScene } from "./tick-marks";
import { horizontalRows } from "./horizontal-rows";
import type { ValueLabelNote } from "./label-ink";
import { LABEL_AIR_PX, LINE_AIR_PX, labelRoomOf, type LabelPlan, type LabelRoom } from "./label-room";
import { AT_LEVEL_PX, joinLines, lineCount, marginForTotals, pastLevelDy, wrapLabel, type OuterLabel } from "./marks/outer-label";
import { connectorWidth, dotReach, gapAsideRoom, gapLabelChart, gapRowTop, type GapLabelChart, type GapRowLines } from "./marks/dumbbell-gap";
import { encounterCategories } from "./marks/category-band";
import { buildOverlayMarks, buildOverlayLabelMarks, overlayLoneDots, type DrawnText, type OverlayLabelMarks } from "./marks/overlay";
import { lonePoints, lonePointRadius } from "./marks/line";
import { endLabelsMarginRight } from "./marks/line";
import { netDotsDrawn } from "./marks/stacked";
import { emptyPickerMessage } from "../spec/controls";
import { renderEmptyPane } from "./empty-pane";
import { valueAxisFormat } from "./number-words";
import { areaLayout, type AreaLayout, stackRank, stackSequence, drawnStackOrder, areaBandRuns, onBandRun } from "./marks/stack-order";
import { areaVisibleExtent, lineBoundaryYs } from "./pinned-x-extent";

export interface RenderOptions {
  width?: number;
  height?: number;
  /** `height` was chosen by the engine's own height model, not the host: a live mount or PNG export
   *  at auto height. A sectioned chart's gaps then stay the full sectionGapPx; only a host-supplied
   *  height too small for the rows shrinks them (axes.ts fittedSectionGapPx). Absent → a given
   *  `height` is the host's. */
  heightFromModel?: boolean;
  /** Treemap only: cap the treemap area's height at this instead of TM_GEOM.maxHeight (its height
   *  is otherwise its width's aspect height, at most 460px). Only a framed PNG export passes it, so
   *  the tiles and their labels are laid out in the region the frame reserved. Absent → the default
   *  cap, as live. */
  treemapMaxHeight?: number;
  /** Horizontal panes only (renderFigure), without a `height`: fit the engine-picked pane height under
   *  this by compressing the row pitch (horizontalPanesHeight's `maxHeight`). Only a PNG export with
   *  `frame.fitRows` passes it. Absent → the rows' own height, as live. */
  rowsMaxHeight?: number;
  marginRight?: number;
  /** Headless rendering: the document Plot should build into (jsdom in tests/SSR). */
  document?: Document;
  /** Lay the chart out and draw nothing, so no DOM is needed: `svg` comes back empty. Called with a
   *  warning for each callout printed over bars in an ink that does not read on them (`tbl-chart
   *  validate`: figure.ts calloutInkWarnings). */
  measureOnly?: (warning: string) => void;
  /** Programmatic render hooks (see spec/hooks.ts). Threaded to the builders; the export passes
   *  the SAME object, which is what makes a static hook's output identical in the download. */
  hooks?: RenderHooks;
  /** Small-multiples: this pane is one cell of a figure, so line marks render with the
   *  thinner pane stroke (TBL.strokeWidth.pane). Set by renderFigure for BOTH shared- and
   *  per-pane panes; absent → single chart → default stroke. Threaded into MarkContext.pane. */
  pane?: boolean;
  /** Small-multiples: override the figure's grid column count (else spec.small_multiples.columns
   *  or the ≈ceil(sqrt(n)) default). The live layer passes this for responsive col reflow. */
  columns?: number;
  /** Shared-mode small multiples: force this hard y-domain (computed once over ALL in-scope
   *  rows by the orchestrator) instead of the per-pane/auto domain. Fed to computeYAxis as the
   *  domain so every pane shares one scale; overrides the line auto-domain AND the bar extent.
   *  Ticks are computed against it. Absent → per-pane/auto domain (unchanged). */
  yDomain?: [number, number];
  /** Shared-mode small multiples, non-leftmost columns: keep the y gridlines but drop the
   *  y-tick LABEL text marks (so only the left column shows values; left margin stays for
   *  alignment). Threaded to assemblePlot. Absent → labels emitted (unchanged). */
  hideYAxisLabels?: boolean;
  /** Shared-mode small multiples: override the plot's LEFT margin (default TBL_MARGIN_LEFT).
   *  Threaded to assemblePlot's tblPlotDefaults marginLeft AND the gridline insetLeft / y-label
   *  dx so gridlines + (when shown) labels use the same margin. The leftmost (labeled) pane
   *  keeps TBL_MARGIN_LEFT; the label-less columns pass a small margin so they don't reserve the
   *  ~44px label gutter. Absent → TBL_MARGIN_LEFT (single-chart + per-pane byte-identical). */
  marginLeft?: number;
  /** The live card draws the value ticks on plates over the plot, a few px wider than their text. */
  tickPlates?: boolean;
  /** Set by grouped-values.ts withBarValues on the layouts it asks for, which ask for no other. */
  barValuesSettled?: boolean;
  /** Set by tick-room.ts withTickRoom on the layouts it asks for, which ask for no other. */
  measuresTicks?: boolean;
  /** Under `pane_formats`, the spec of every pane drawn, whose affixes can take more lines than this one's: all
   *  leave the most top margin any needs, so their plots stay level. */
  paneSpecs?: readonly ChartSpec[];
  /** Set by line-label.ts withLineLabelRoom on the layouts it asks for: the right margin before it grew. */
  lineLabelMargin?: number;
  /** Set by tick-room.ts withTickRoom: the px of plot the left margin it grew has taken. */
  plotLost?: number;
  /** Set there too: how net totals and levels are drawn where their usual form runs into something. */
  labelPlan?: LabelPlan;
  /** Small multiples (figure orchestrator only): the TOTAL inner width the row of panes spans.
   *  renderFigure uses it (with `gridGap`) to compute the per-column OUTER widths: in shared mode
   *  always (sharedColumnWidths), in per-pane mode only with a non-"equal" `pane_widths`
   *  (perPaneColumnWidths). Absent → `opts.width` is treated as the total grid width. */
  gridWidth?: number;
  /** Small multiples: the inter-column gap (px) used by the per-column width math (see gridWidth).
   *  Must match the live grid's column-gap. Absent → 0. */
  gridGap?: number;
  /** Area charts: visual stack order bottom→top (overrides series_order for stacking only —
   *  legend order + colors stay series_order). The live layer passes a reordered list when series
   *  are selected (selected-to-bottom in click order) so a user can read a series against zero. */
  stackOrder?: string[];
  /** Shared-mode small multiples (vertical bars): force the categorical x-axis label layout
   *  ("single"/"wrap"/"rotate") instead of deciding it per-pane. The figure computes the worst-case
   *  mode across all panes so every pane's labels look consistent. */
  xLabelMode?: BandLabelMode;
  /** Shared-mode small multiples (vertical bars): force the bottom margin (px) — the figure passes
   *  the MAX across panes so every pane reserves the same space and their baselines align. */
  marginBottom?: number;
  /** Small multiples: this pane's facet value, used to scope `annotations.xAxis`/`yAxis` markers
   *  that carry a `facet` key (see `filterAnnotationsByFacet`) — both the y-extent/x-extent
   *  folding below AND the drawn rule/label in assemblePlot read the filtered set. Absent (single
   *  chart, or a faceted chart's figure orchestrator omitting it) → every marker renders,
   *  unchanged from today. */
  paneFacetValue?: string;
  /** Small multiples on a continuous x-axis: the x range every pane shares, computed by the figure
   *  from per-pane probes. Absent → the axis fits this pane's own rows. */
  sharedX?: SharedXDomain;
  /** Small multiples on a date axis: the plot width every pane fits its ticks to — see
   *  `BuildXOptsOptions.tickWidth`. */
  xTickWidth?: number;
  /** Panes on one x range, side by side: each fits listed ticks as one right of another does. */
  xTickBeside?: boolean;
  /** Small multiples with `x_ticks: data`: every pane's x values together, so all panes draw the same
   *  ticks. Absent → this pane's own x values. */
  xTickValues?: number[];
  /** Inline title-selector color accent: an already-resolved
   *  CSS color (`palette.resolveAccentColor`) applied as the sole series'
   *  color WHEN the chart resolves to exactly one series (after `series_order` filtering). A
   *  multi-series chart ignores this — its distinct palette/`series_colors` stay untouched, because
   *  one accent colour can only stand for one line. render-live.ts recomputes this from the active
   *  title-selector option on every selection change and re-renders; export-png.ts resolves it
   *  from `selections` for each of its two render passes. Absent (the common case — no
   *  title_selectors, or a multi-series chart) ⇒ byte-identical to before this field existed.
   *  Validation treats the accent as painted whenever a title selector colours every option, so it
   *  accepts a textured single series whose own colour (`series_colors`, a bar's `bar_color`) the
   *  hatch cannot read, the accent being its only readable ground. Rendering such a spec through
   *  `renderChart`/`renderFigure` directly needs this field, or the hatch throws; `mountChart`,
   *  `mountFigure` and `buildExportSvg` supply it. */
  accentColor?: string;
  /** Small multiples: the FIGURE's series order, resolved once over ALL panes' rows. A series takes
   *  its palette colour from its index HERE rather than from its index in this pane's own series
   *  list — otherwise a pane that lacks a series shifts every later series one slot down the palette
   *  and paints it a colour the figure legend contradicts (a pane missing the first of two series
   *  painted the second one blue while the legend said amber). Absent (single chart) → the pane's
   *  own list, unchanged. */
  paletteSeries?: string[];
  /** Small multiples, point charts with a SEPARATE shape channel: the FIGURE's shape list, resolved
   *  once over all panes' rows. A shape takes its marker symbol from its index here, as a series
   *  takes its colour from `paletteSeries`; the pane's own shape list still decides what it draws.
   *  Absent (single chart) → the pane's own list, unchanged. */
  paletteShapes?: string[];
  /** A mono stack (`barStack.mono.base`): the rows its shades are ranked over, when they are not just
   *  the ones drawn. Small multiples pass every drawn pane's rows, so a series has one shade in all of
   *  them and in the legend; a filtering title selector passes the rows of every option, so it keeps
   *  that shade under each. Absent → this chart's own rows (with every section, when section_order
   *  leaves one out). Ignored by every other chart. */
  monoBasisRows?: TidyRow[];
  /** The series `monoBasisRows` are ranked over, in order (the narrow fallback of horizontal panes: the
   *  figure's, under every selection; its own `series_order` lists only those drawn).
   *  Absent → `series_order`, or the order the rows reach them. */
  monoBasisSeries?: string[];
  /** Small multiples: how many DISTINCT series the figure draws (rows in its drawn panes, through
   *  series_order). A pane's own list can undercount it. Read by the stacked builder's net dot
   *  (spec/bar-stack.ts drawsNetDots). Absent (single chart) → the pane's own distinct count. */
  chartSeriesCount?: number;
  /** Vertical dumbbell panes whose gap labels stand over the plot: the lines every pane keeps for
   *  them, so the panes' plots align (figure.ts). */
  gapRowLines?: GapRowLines;
  /** Horizontal panes: the most room any pane's stacked marker labels take above its rows, left in
   *  every pane so their rows line up (figure.ts). */
  markerRoom?: MarkerRoom;
  /** Histogram small multiples (shared mode): the bin thresholds computed ONCE by the figure
   *  orchestrator over ALL in-scope rows, so every pane bins to the SAME edges (and therefore
   *  shares one continuous x-domain). Threaded into `binValues`/`computeThresholds` as the
   *  explicit thresholds. Absent → the pane computes its own thresholds from its own rows
   *  (single chart, or per-pane mode where each pane bins independently). Ignored by non-histogram
   *  chart types and by pre-binned histograms (which read x0/x1 directly). */
  binThresholds?: number[];
  /** hooks.afterRender's ctx.phase (spec/hooks.ts): "export" for buildExportSvg's re-render of the
   *  PNG download; absent (⇒ "live") for every other caller — mountChart, or renderChart/renderFigure
   *  called directly. Threaded straight through; has no other effect on rendering. NOT set on the
   *  metadata-only pre-renders (mountChart's series-count probe, buildExportSvg's legend-metadata
   *  probe) — those callers omit `afterRender` from the hooks object they pass instead, so the hook
   *  never sees a discarded SVG (see the call sites in render-live.ts / export-png.ts). */
  phase?: "live" | "export";
  /** Inline title selectors: the active option ids (`spec/title.ts resolveSelections`; absent ⇒ the
   *  spec's defaults). Read by `renderChart` and `renderFigure` only, and only when a selector has a
   *  `column`: they draw the rows `filterRowsBySelections` keeps, with a continuous x-axis and the
   *  colours taken from every row and the value axis from every selection (see
   *  `selectorFilterOptions` and `SelectionDomains` in figure.ts).
   *  `renderPane` ignores it. With no filtering selector it changes nothing. */
  selections?: Record<string, string>;
  /** Timeline only: render this orientation instead of the authored one. Set by the live mount's
   *  auto-switch (resolveTimelineOrientation); absent everywhere else, so the PNG export and every
   *  other caller render the authored orientation. */
  timelineOrientation?: "horizontal" | "vertical";
  /** Timeline only, vertical: budget the layout's columns at this width and centre the block in
   *  `width` (TimelineLayoutInput.budgetWidth). Set by the PNG export's portrait frame
   *  (timelineExportFrame); absent everywhere else. */
  timelineBudgetWidth?: number;
  /** Horizontal panes (figure.ts), every pane but the leftmost: omit the category labels, which the
   *  leftmost pane's label column carries for the row. Threaded into MarkContext.hideCategoryLabels.
   *  Absent → labels drawn. */
  hideCategoryLabels?: boolean;
  /** Horizontal panes: the figure's width (px), which a section header wraps to. Every pane is given it,
   *  so each opens the same room above its rows for the extra lines. Absent → headers stay on one line. */
  sectionHeaderWidth?: number;
  /** Horizontal panes: the left gutter (px) this pane's plot starts at, the figure's shared label column
   *  in the leftmost pane (horizontal-panes.ts horizontalPanesGutter) and the label-less margin in the
   *  others. Threaded into MarkContext.categoryGutter. Absent → the builder sizes its own. */
  categoryGutter?: number;
  /** Horizontal panes: the FIGURE's row order (category keys, horizontal-panes.ts sharedPaneRowOrder),
   *  computed once over every drawn pane's rows. The pane draws its rows in it whatever order its own
   *  data reaches them, so every bar sits on the row the leftmost pane labels (the A38 defect). Absent
   *  → the pane's own order. */
  sharedRowOrder?: string[];
  /** Horizontal panes with sections: whether rows are keyed by section and category, decided ONCE for
   *  the figure (horizontal-panes.ts sharedPaneRowOrder.sectionKeyed). The pane keys its rows by it, not
   *  by whether its own rows repeat a label, so its keys are the ones `sharedRowOrder` holds. Absent →
   *  the pane decides over its own rows. */
  sharedSectionKeyed?: boolean;
  /** Horizontal panes with sections: each `sharedRowOrder` key's section (sharedPaneRowOrder.sectionOf).
   *  The bar and stack builders group the rows into sections by it, so every pane opens its section
   *  gaps before the same rows. Absent → each category's section is read off the pane's own rows. */
  sharedSectionOf?: Map<string, string>;
  /** Horizontal panes: the series every pane lays its rows out for (horizontal-panes.ts
   *  sharedPaneSeries), so a grouped row's sub-row slots and the grouped-or-single decision are the
   *  same in every pane. Absent → the pane's own series. */
  sharedSeries?: string[];
  /** The horizontal-panes "blocks" fallback (horizontal-panes.ts FallbackChart.paneOf): a block (the
   *  `columns.section` value) -> the pane it stands for, so a stack's legend order and net dots are
   *  its panes', made over each pane's own rows as the panes make them. Engine-internal: set
   *  by the live narrow fallback only. Absent → over the whole chart. */
  stackPaneOf?: (section: string) => string;
}

/** What renderFigure's and selectorFilterOptions' measuring passes add (figure.ts `withLabelRoom`). Not an option of a
 *  chart: with `yDomain`, the axis starts there and is made longer for the labels past the bars, as an axis of the
 *  chart's own is (`true`), or a chart's own axis is left as it is without them (`false`). */
export type MeasuringOptions = RenderOptions & { growYDomain?: boolean };

function uniqueSeries(rows: PreparedRow[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) if (!seen.has(r.series)) { seen.add(r.series); out.push(r.series); }
  return out;
}

/** Single rendered pane (frame): the SVG plus everything `renderChart`'s legend-decision
 *  block and `RenderResult` need. The Phase B figure orchestrator renders N of these (each
 *  with a distinct `classNameSuffix`) and composes them. */
export interface PaneResult {
  svg: SVGSVGElement;
  /** Series order (also the filter when spec.series_order is set). */
  seriesNames: string[];
  colors: Map<string, string>;
  valueAffixes: ValueAffixes;
  /** The y-domain this pane was rendered against (after the auto/hard/bar-extent resolution,
   *  or the forced opts.yDomain). The shared-mode orchestrator probe-renders over all rows and
   *  reads this to obtain the one shared domain. */
  yDomain: [number, number];
  /** Set only when a lone `yAxisPolicy` bound had nothing fitted on its open side in THIS pane's
   *  rows, so its own domain took resolveHardDomain's ascending fallback: the domain the pane would
   *  have had without it, nice'd as `yDomain` is (reversed or [b, b]). Shared-mode probes read it:
   *  whenever another pane ascends on its own, the figure unions this in place of `yDomain`. */
  yDomainWithoutFallback?: [number, number];
  /** Set only when this pane's own value axis had no span (every value zero) and was opened to be
   *  drawn (scales.ts openCollapsedDomain): the [v, v] it had before. Shared-mode probes read it, so an
   *  all-zero pane adds its value to the figure's axis and not the opened end. */
  yDomainCollapsed?: [number, number];
  /** Set only under a pinned numeric x bound (`xAxisPolicy.min`/`max`) when nothing this pane fits
   *  its value axis to is left visible: every row past the bound, no line or area crossing it, and no
   *  marker, callout or overlay value. Its `yDomain` is then a fallback that says nothing about the
   *  data, so a shared axis (figure.ts unionValueDomain) leaves the pane out, as it does a selection
   *  that draws no row. */
  yNothingVisible?: true;
  /** Set when the value axis has a callout, marker or band label, net total or level to make room for in px, so that it can be longer at one
   *  size than at another, whether or not it had to be at this one. An axis measured over several charts is then
   *  kept per size (figure.ts keptDomains), and else for every size. */
  axisInPx?: true;
  /** Set when marker or band labels stand at the top of its plot, over or beside bars or not, and its value axis may run
   *  on for them. */
  topLabelsPlaced?: true;
  /** The series list this pane's colours and per-series markers index: `opts.paletteSeries` when
   *  given (or resolved before section scoping), else `seriesNames`. A filtering title selector's
   *  probe reads it, so the filtered chart colours its series as the unfiltered one does. */
  paletteSeries: string[];
  /** Formats a value the way this pane's value AXIS does (decimal places derived from its tick
   *  set, plus the chart's affixes). Carried so a `{value}` token in a keyed annotation's legend
   *  label reads exactly as the in-frame label would have. */
  formatValue: (v: number) => string;
  /** Set when stacked marker labels took room above a horizontal chart's rows (see markerRoom above). */
  markerRoom?: MarkerRoom;
  /** Set when gap labels stand over or beside the plot: the lines they take (see gapRowLines above). */
  gapRowLines?: GapRowLines;
  dataInScope: PreparedRow[];
  /** Continuous x-axis only: the extent of this pane's parsed x values, and the domain Plot drew
   *  its x scale over (wider when a marker or band reaches past the data). Small-multiples probes
   *  union them into the figure's `SharedXDomain`. Epoch ms on a date axis. */
  xDataExtent?: [number, number];
  xScaleDomain?: [number, number];
  /** The chart-type-specific mark layers — legend decision reads dashedNames /
   *  seriesColors / legendExtras / legendVisualOrder / netMode off this. */
  layers: MarkLayers;
  /** Series → the `series_patterns` texture this pane's marks were ACTUALLY PAINTED. The ONLY
   *  source a key may take a hatch from — see `AssembleResult.seriesHatches` for why re-deriving
   *  one from the colour map was a divergence waiting to happen. */
  seriesHatches: Map<string, SeriesHatch>;
  /** Its value labels no ink reads under (label-ink.ts). */
  labelNotes: ValueLabelNote[];
  /** The room its value ticks need beside its bars (tick-room.ts); unset where it draws none of either. */
  tickRoom?: TickRoom;
  /** The right margin its horizontal reference lines' labels need beside its bars (line-label.ts). */
  lineLabelRoom?: LineLabelRoom;
  /** What its net totals or levels run into (label-room.ts); unset where it draws none. */
  labelRoom?: LabelRoom;
  /** The warnings for its net totals and levels left out, or on a category name, at a pinned axis end (label-room.ts). */
  labelsPast?: string[];
  /** The values of its bars that could not stand at them (grouped-values.ts); only with its switch on. */
  strayValues?: StrayValue[];
  /** Series → the flat colour its FILLED marks were painted. Same purpose as `seriesHatches`: the
   *  render is the only thing that knows what a per-mark override produced. */
  seriesPainted: Map<string, string>;
  /** As AssembleResult.seriesPaints, for the figure's key. */
  seriesPaints: Map<string, SeriesPaint>;
  tooltipXParse?: (v: string) => number;
  tooltipXFormat?: (v: number) => string;
  /** `overlays[].tooltip: true` lines that draw in THIS pane, already cropped to their `domain` and
   *  filtered by `facet`. Carried out of the render rather than recomputed by the live layer for the
   *  same reason `seriesHatches` is: the resolved x-domain that decides where a `domain: "axis"` line
   *  starts and stops is settled here and nowhere else, and a tooltip row for a line that is not on
   *  screen at that x is the defect this whole field exists to avoid. */
  overlayTooltips: OverlayTooltipLine[];
}

/** `x_ticks` → the candidate tick positions the x adapter places and thins, in its units (epoch ms on
 *  a date axis): the data's own x values (or the figure's, `figureValues`), or the listed values
 *  parsed in the axis' grammar. Undefined when the spec leaves the ticks to the axis. */
function xTickCandidates(
  spec: ChartSpec,
  adapter: XAdapter,
  rows: PreparedRow[],
  figureValues: number[] | undefined,
): { tickValues: number[]; tickList?: true } | undefined {
  const ticks = spec.x_ticks;
  if (ticks == null) return undefined;
  if (ticks === "data") return { tickValues: figureValues ?? paneXValues(rows) };
  return { tickValues: ticks.map((v) => +adapter.parseX(String(v))), tickList: true };
}

/** A pane's distinct x values on a continuous axis, in the axis' units (epoch ms on a date axis). */
export function paneXValues(rows: PreparedRow[]): number[] {
  const out = new Set<number>();
  for (const r of rows) {
    const v = r._xd != null ? +r._xd : r._xn;
    if (Number.isFinite(v)) out.add(v as number);
  }
  return [...out];
}

/** `height` raised, if need be, so the plot area between `marginTop` and `marginBottom` is at least
 *  `floor` px (`min_plot_height`). Never lowers a height; no floor, no change. */
export function applyMinPlotHeight(height: number, marginTop: number, marginBottom: number, floor?: number): number {
  return floor == null ? height : Math.max(height, floor + marginTop + marginBottom);
}

/** Render the single-frame pipeline: parse rows → series order/colors → y-axis (incl. the
 *  bar y-extent pre-pass) → x-adapter/xOpts → markBuilder → assemblePlot. No legend or
 *  RenderResult assembly — that stays in renderChart. `classNameSuffix` is threaded into
 *  assemblePlot for unique-but-deterministic clip-path ids per pane (absent → "tblchart"). */
/** renderPane's (and so renderChart's and renderFigure's) error for a `statemap` spec. */
export const STATEMAP_NOT_A_PANE =
  'chartType "statemap" is not drawn by renderChart or renderFigure: mount it with mountChart, and export it with buildExportSvg';

export function renderPane(
  spec: ChartSpec,
  rows: TidyRow[],
  opts: RenderOptions = {},
  classNameSuffix?: string,
): PaneResult {
  const emptyMessage = emptyPickerMessage(spec);
  if (emptyMessage) return renderEmptyPane(spec, rows, opts, classNameSuffix, emptyMessage, renderPane);
  spec = normalizeSpec(spec);
  // A state map is no pane: it has no axes, and draws through renderStatemap (marks/statemap.ts),
  // which mountChart and buildExportSvg call for it.
  if (spec.chartType === "statemap") throw new Error(STATEMAP_NOT_A_PANE);
  const xType = spec.xAxisType;
  if (!xType) throw new Error("No xAxisType.");
  const cols = resolveColumns(spec, rows);

  // Histogram: raw rows are binned (or pre-binned x0/x1/value read directly) into `_x0/_x1/_y`
  // PreparedRows, then rendered through the shared pane tail with a continuous histogram adapter.
  if (spec.chartType === "histogram") {
    return renderHistogramPane(spec, rows, opts, classNameSuffix, cols, xType);
  }

  const adapter = makeXAdapter(
    xType,
    spec.xAxisPolicy,
    undefined,
    spec.tooltip_x_format,
    resolveXValueAffixes(spec),
    opts.hooks?.positionTickLabel,
  );
  const data = prepareRows(spec, rows, cols, adapter, opts.sharedSectionKeyed);

  if (!data.length) throw new Error("No data.");

  const monoStack = spec.chartType === "stacked" && spec.barStack?.mono?.base != null;
  const allSections =
    !opts.paletteSeries || monoStack ? rowsWithEverySection(spec, rows, cols, adapter, data, opts.sharedSectionKeyed) : undefined;
  const paletteSeries = opts.paletteSeries ?? seriesBeforeSectionScope(spec, allSections, data);
  const paneOpts = paletteSeries ? { ...opts, paletteSeries } : opts;
  const monoRows =
    monoStack && opts.monoBasisRows
      ? prepareRows({ ...spec, section_order: undefined }, opts.monoBasisRows, cols, adapter, opts.sharedSectionKeyed)
      : allSections;
  // Not a horizontal pane's own list where the caller gives the rows: one coloured by its facet lists
  // only its own series.
  const monoSeries = opts.monoBasisRows ? opts.monoBasisSeries : opts.sharedSeries;
  const monoScope = opts.monoBasisRows && opts.monoBasisSeries ? { ...spec, series_order: opts.monoBasisSeries } : spec;
  const monoBasis = monoStack && monoRows ? inSharedSeriesOrder(scopeToSeries(monoScope, monoRows), monoSeries) : undefined;
  // In the row order the full render sums them (assemblePaneResult sorts its rows the same way): a
  // series' sign is a float sum, so a different order can flip a near-cancelling one and swap shades.
  if (monoBasis) {
    sortByCategoryOrder(spec, monoBasis.dataInScope);
    if (opts.sharedRowOrder) sortToSharedRows(monoBasis.dataInScope, opts.sharedRowOrder, monoSeries);
  }
  return assemblePaneResult(spec, paneOpts, classNameSuffix, adapter, cols, data, monoBasis);
}

/** Every x (epoch ms) at which assemblePlot draws an annotation mark on a continuous axis, under the
 *  same conditions it draws them: an x marker's rule, both edges of a band, and a point callout with a
 *  finite y. Keep in step with assemblePlot — a mark drawn there and missed here falls off the frame. */
function annotationXs(
  ann: ReturnType<typeof resolveAnnotations>,
  points: PointCallout[],
  parseX: (v: string) => number | Date | string,
): number[] {
  const ms = (v: string): number | null => {
    const x = parseX(v);
    const n = x instanceof Date ? x.getTime() : typeof x === "number" ? x : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const xs: Array<number | null> = [
    ...ann.xAxis.map((m) => ms(m.x)),
    ...ann.bands.flatMap((b) => {
      const [s, e] = [ms(b.start), ms(b.end)];
      return s != null && e != null ? [s, e] : [];
    }),
    ...points.filter((p) => p.x != null && Number.isFinite(p.y as number)).map((p) => ms(p.x as string)),
  ];
  return xs.filter((x): x is number => x != null);
}

/** A callout with the row it is drawn on, on a horizontal chart: the category's key (`_xc`). */
type RowCallout = PointCallout & { _row?: string };

/** The point callouts whose connector reaches sideways (`sidewaysLeaderDx`), as `{x, dxPx}` for
 *  `drawnDateDomain`. Same drawn-point filter as `annotationXs`. */
function sidewaysLeaders(points: PointCallout[], parseX: (v: string) => number | Date | string): SidewaysLeader[] {
  const out: SidewaysLeader[] = [];
  for (const p of points) {
    if (p.x == null || !Number.isFinite(p.y as number)) continue;
    const dxPx = sidewaysLeaderDx(p);
    const x = parseX(p.x);
    if (dxPx != null && x instanceof Date && Number.isFinite(x.getTime())) out.push({ x: x.getTime(), dxPx });
  }
  return out;
}

/** This pane's rows with every section drawn, when `section_order` leaves some of them out; else
 *  undefined. Colours are resolved over these, so no drawn series changes colour (Ruling 79). */
function rowsWithEverySection(
  spec: ChartSpec,
  rows: TidyRow[],
  cols: ResolvedColumns,
  adapter: XAdapter,
  data: PreparedRow[],
  sectionKeyed?: boolean,
): PreparedRow[] | undefined {
  if (!cols.section || !spec.section_order?.length) return undefined;
  const all = prepareRows({ ...spec, section_order: undefined }, rows, cols, adapter, sectionKeyed);
  // section_order only removes rows, so an equal count means it removed none.
  return all.length === data.length ? undefined : all;
}

/** The series list a chart resolves with every section drawn (`allSections`), when `section_order`
 *  leaving a section out drops a series from it; else undefined. Colours and markers index this list
 *  (as a figure's panes index RenderOptions.paletteSeries), so a series found only in an excluded
 *  section takes no legend row but keeps its palette position, and no drawn series changes colour. */
function seriesBeforeSectionScope(spec: ChartSpec, allSections: PreparedRow[] | undefined, data: PreparedRow[]): string[] | undefined {
  if (!allSections) return undefined;
  const all = scopeToSeries(spec, allSections).seriesNames;
  const drawn = scopeToSeries(spec, data).seriesNames;
  return all.length === drawn.length && all.every((s, i) => s === drawn[i]) ? undefined : all;
}

/** renderPane's row prep: parse + validate rows into the engine's in-memory shape. Shared with
 *  `shapeDomainOver`, which must read the rows exactly as a pane does. */
function prepareRows(
  spec: ChartSpec,
  rows: TidyRow[],
  cols: ResolvedColumns,
  adapter: XAdapter,
  sectionKeyed?: boolean,
): PreparedRow[] {
  // `overlays[].column` names an author-chosen data column, so no canonical PreparedRow field can
  // hold it — carry the ones this spec actually asks for, keyed by name. No overlays ⇒ no field ⇒
  // byte-identical rows.
  const overlayCols = Array.from(
    new Set((spec.overlays ?? []).map((o) => o.column).filter((c): c is string => !!c)),
  );

  // Parse + validate rows into the engine's in-memory shape. Input columns are mapped onto the
  // engine's canonical fields (series / time / _y) via the resolved `columns` role map; a null
  // series column ⇒ a single implicit series.
  // Sectioned axis: a row's category is its section + category key (spec/section-key.ts), so a
  // label repeated across sections stays two rows. Bare category when nothing repeats (in the
  // figure, when a small-multiples figure has decided for all its panes: `sectionKeyed`, from
  // RenderOptions.sharedSectionKeyed on horizontal panes).
  const sectionField = cols.section;
  rows = rowsInSectionOrder(rows, spec.section_order, sectionField ? (r) => r[sectionField] : null);
  const keyOf =
    sectionField && adapter.xField === "_xc"
      ? sectionKeyer(rows, (r) => r[cols.x] ?? "", (r) => r[sectionField] ?? "", sectionKeyed)
      : null;
  return rows
    .map((r) => {
      const xRaw = r[cols.x] ?? "";
      const valRaw = r[cols.value];
      const row = {
        series: cols.series ? (r[cols.series] ?? "") : SINGLE_SERIES_KEY,
        time: xRaw,
        _y: valRaw === "" || valRaw == null ? null : +valRaw,
      } as PreparedRow;
      // Point charts: the independent shape-encoding value (drives marker symbol). When the shape
      // column IS the series column (redundant encoding) this simply mirrors `series`.
      if (cols.shape) row._shape = r[cols.shape] ?? "";
      // Verbatim: this names an observation, so it is not a number to format or a key to look up.
      if (cols.point_label) row._pointLabel = r[cols.point_label] ?? "";
      // The RAW cell, read past the resolver's series/shape dedupe, so a `point:` callout keyed to
      // such a column still finds its row. Same exact-match contract as validateChartData.
      if (spec.columns?.point_label) row._pointKey = r[spec.columns.point_label] ?? "";
      if (cols.section) row._section = r[cols.section] ?? "";
      // Waterfall step kind (delta/total/skip/branch).
      if (cols.kind) row._kind = r[cols.kind] ?? "";
      if (spec.projected_field) {
        row._projected = isTruthyFlag(r[spec.projected_field]);
      }
      (row as unknown as Record<string, unknown>)[adapter.xField] = keyOf ? keyOf(r) : adapter.parseX(xRaw);
      for (const band of spec.confidence_bands ?? []) {
        if (row.series === band.series) {
          const lo = r[band.lower];
          const hi = r[band.upper];
          row._lo = lo !== "" && lo != null ? +lo : undefined;
          row._hi = hi !== "" && hi != null ? +hi : undefined;
        }
      }
      if (overlayCols.length) {
        const bag: Record<string, number> = {};
        for (const c of overlayCols) {
          const raw = r[c];
          // Blank and null are ABSENT, not zero. `Number("")` is 0, which would draw a fitted line
          // diving to the baseline wherever the column is sparse — and, since a `column` overlay folds
          // into yForAxis, drag the value axis down with it. This is the same guard the
          // confidence_bands `_lo`/`_hi` prep applies four lines below.
          if (raw === "" || raw == null) continue;
          const v = +raw;
          if (Number.isFinite(v)) bag[c] = v;
        }
        if (Object.keys(bag).length) row._overlayCols = bag;
      }
      return row;
    })
    .filter((r) => adapter.validate(r as unknown as Record<string, unknown>));
}

/** [min(_x0), max(_x1)] over binned rows — the continuous bin-edge span the histogram x-scale
 *  must cover (the already-binned counts must NOT drive the x domain). */
function histogramDomainOf(binned: PreparedRow[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of binned) {
    if (r._x0 != null && r._x0 < lo) lo = r._x0;
    if (r._x1 != null && r._x1 > hi) hi = r._x1;
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : [0, 1];
}

/** Histogram pane: transform raw rows into binned `_x0/_x1/_y` PreparedRows (or read pre-binned
 *  edges directly), build a CONTINUOUS x-adapter whose domain spans the bin edges, then hand off
 *  to the shared pane tail. Binning is driven off the RAW rows (so the weight column is in hand)
 *  using the same numeric/temporal x-parse the adapter uses. Shared-mode facet thresholds arrive
 *  via `opts.binThresholds` (computed once over all rows by the figure orchestrator). */
function renderHistogramPane(
  spec: ChartSpec,
  rows: TidyRow[],
  opts: RenderOptions,
  classNameSuffix: string | undefined,
  cols: ResolvedColumns,
  xType: NonNullable<ChartSpec["xAxisType"]>,
): PaneResult {
  const binned = histogramPaneRows(spec, rows, cols, xType, opts.binThresholds);
  if (!binned.length) throw new Error("No data.");

  // A forced x range (a filtering title selector's, from every row) wins over the bins drawn here; no
  // other caller hands a histogram `sharedX` (small multiples share its bin edges instead).
  const adapter = makeXAdapter(
    xType,
    spec.xAxisPolicy,
    opts.sharedX?.scale ?? histogramDomainOf(binned),
    spec.tooltip_x_format,
    resolveXValueAffixes(spec),
    opts.hooks?.positionTickLabel,
  );
  return assemblePaneResult(spec, opts, classNameSuffix, adapter, cols, binned);
}

/** The bin-edge span a histogram of `rows` draws its x-axis over, binned at `binThresholds` (else its
 *  own). A filtering title selector forces it (as `sharedX`) from every row. */
export function histogramXDomain(spec: ChartSpec, rows: TidyRow[], binThresholds?: number[]): [number, number] {
  spec = normalizeSpec(spec);
  const xType = spec.xAxisType;
  if (!xType) throw new Error("No xAxisType.");
  return histogramDomainOf(histogramPaneRows(spec, rows, resolveColumns(spec, rows), xType, binThresholds));
}

/** A histogram pane's binned `_x0/_x1/_y` rows: pre-binned rows read directly, raw rows binned at
 *  `binThresholds` (the figure's shared thresholds) or their own. */
function histogramPaneRows(
  spec: ChartSpec,
  rows: TidyRow[],
  cols: ResolvedColumns,
  xType: NonNullable<ChartSpec["xAxisType"]>,
  binThresholds: number[] | undefined,
): PreparedRow[] {
  const isTemporal = xType === "temporal";
  let binned: PreparedRow[];

  if (isPreBinned(cols)) {
    // Pre-binned: each row already carries a bin's lower/upper edge + its bar height (value).
    // No engine binning; still honor `normalize` (validation forbids bins/binWidth/domain/weight
    // here, but not normalize) so a pre-binned proportion/density histogram scales the same way.
    const preRows: BinnedRow[] = rows.map((r) => {
      const valRaw = r[cols.value];
      const row: BinnedRow = {
        series: cols.series ? String(r[cols.series] ?? "") : SINGLE_SERIES_KEY,
        _x0: +r[cols.x0!]!,
        _x1: +r[cols.x1!]!,
        _y: valRaw === "" || valRaw == null ? 0 : +valRaw,
      };
      if (cols.facet) row._facet = String(r[cols.facet] ?? "");
      return row;
    });
    binned = normalizeBinned(preRows, spec.histogram?.normalize) as PreparedRow[];
  } else {
    // Raw: parse x the SAME way the adapter would (numeric `+v`, temporal `parseDate` → epoch-ms),
    // read the optional weight column off the raw row (blank ⇒ 0 contribution), and drop non-finite x.
    const weightCol = spec.histogram?.weight;
    const inputs: BinInput[] = rows
      .map((r) => {
        const xRaw = r[cols.x] ?? "";
        const x = isTemporal ? parseDate(xRaw).getTime() : +xRaw;
        const wRaw = weightCol ? r[weightCol] : undefined;
        const weight =
          weightCol != null ? (wRaw === "" || wRaw == null ? 0 : Number(wRaw)) : undefined;
        const input: BinInput = {
          series: cols.series ? String(r[cols.series] ?? "") : SINGLE_SERIES_KEY,
          x,
        };
        if (weight !== undefined) input.weight = weight;
        if (cols.facet) input._facet = String(r[cols.facet] ?? "");
        return input;
      })
      .filter((r) => Number.isFinite(r.x));
    const values = inputs.map((r) => r.x);
    const thresholds = binThresholds ?? histogramThresholds(values, spec.histogram, isTemporal);
    binned = binValues(inputs, {
      thresholds,
      normalize: spec.histogram?.normalize,
    }) as PreparedRow[];
  }
  return binned;
}

/** The [min, max] of the value cells `rows` hold as one pane, after renderPane's own row prep and
 *  series scope (`series_order` filters); a histogram's values are its bin heights, binned at
 *  `binThresholds`. A statement about the DATA, not the drawing: `tbl-chart validate` reads it, and
 *  what the axis then draws also answers to headroom, markers, nice rounding and shared domains.
 *  Pure, no DOM. Null when no value is finite. */
export function paneValueExtent(
  spec: ChartSpec,
  rows: TidyRow[],
  binThresholds?: number[],
): { min: number; max: number } | null {
  spec = normalizeSpec(spec);
  const xType = spec.xAxisType;
  if (!xType) return null;
  const cols = resolveColumns(spec, rows);
  const data =
    spec.chartType === "histogram"
      ? histogramPaneRows(spec, rows, cols, xType, binThresholds)
      : prepareRows(spec, rows, cols, makeXAdapter(xType, spec.xAxisPolicy, undefined, spec.tooltip_x_format));
  let min = Infinity;
  let max = -Infinity;
  for (const r of scopeToSeries(spec, data).dataInScope) {
    const y = r._y as number;
    if (!Number.isFinite(y)) continue;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return min <= max ? { min, max } : null;
}

/** One pane's bars, stacks or waterfall steps, as the value range each covers. Pure, no DOM. */
export function paneBars(spec: ChartSpec, rows: TidyRow[]): ChartBar[] {
  if (!spec.xAxisType) return [];
  const cols = resolveColumns(spec, rows);
  const data = prepareRows(spec, rows, cols, makeXAdapter(spec.xAxisType, spec.xAxisPolicy, undefined, spec.tooltip_x_format));
  const inScope = scopeToSeries(spec, data).dataInScope;
  if (spec.chartType !== "stacked" || spec.barStack?.normalize !== true) return barsOf(spec, inScope);
  // In percent of the category's positive total, as marks/stacked.ts draws them: nothing where that is 0.
  return barsOf({ ...spec, barStack: { ...spec.barStack, normalize: false } }, inScope).flatMap((b) => (b.hi > 0 ? [{ ...b, lo: (b.lo / b.hi) * 100, hi: 100 }] : []));
}

/** The bars of `data`: a category's bar or whole stack, each series' bar of a group, a waterfall's steps. */
function barsOf(spec: ChartSpec, data: PreparedRow[]): ChartBar[] {
  if (spec.chartType === "waterfall") return computeWaterfallSteps(data).flatMap((s) => (s.base !== s.top ? [{ cat: s.cat, lo: Math.min(s.base, s.top), hi: Math.max(s.base, s.top) }] : []));
  if (spec.chartType === "stacked") return [...barExtentsOf(spec, data)].map(([cat, [lo, hi]]) => ({ cat, lo, hi }));
  if (spec.chartType !== "bar") return [];
  // Rows of one category and series add up, as Plot stacks them.
  const bars = new Map<string, ChartBar>();
  for (const r of data) {
    if (r._xc == null || !Number.isFinite(r._y as number)) continue;
    const key = JSON.stringify([r._xc, r.series]);
    const b = bars.get(key) ?? { cat: r._xc, slot: r.series, lo: 0, hi: 0 };
    if ((r._y as number) < 0) b.lo += r._y as number;
    else b.hi += r._y as number;
    bars.set(key, b);
  }
  return [...bars.values()];
}

/** The value range each category's bar covers, or its whole stack. */
function barExtentsOf(spec: ChartSpec, data: PreparedRow[]): Map<string, [number, number]> {
  const ext = new Map<string, [number, number]>();
  for (const r of data) {
    const c = r._xc;
    const v = r._y;
    if (c == null || v == null || !Number.isFinite(v)) continue;
    const e = ext.get(c) ?? [0, 0];
    if (spec.chartType === "stacked") {
      if (spec.barStack?.normalize === true) e[1] = 100;
      else if (v >= 0) e[1] += v;
      else e[0] += v;
    } else {
      e[0] = Math.min(e[0], v);
      e[1] = Math.max(e[1], v);
    }
    ext.set(c, e);
  }
  return ext;
}

/** Whether a SINGLE stacked chart of these rows draws net dots: renderPane's own row prep and series
 *  scope (blank series names and `series_order`'s filter included), then the builder's own predicate
 *  (marks/stacked.ts netDotsDrawn) over the series count renderChart gives it. The fitted row-pitch
 *  floor (figure.ts) reads it. Pure, no DOM. */
export function singleChartDrawsNetDots(spec: ChartSpec, rows: TidyRow[]): boolean {
  spec = normalizeSpec(spec);
  if (spec.chartType !== "stacked" || !spec.xAxisType) return false;
  const cols = resolveColumns(spec, rows);
  const data = prepareRows(spec, rows, cols, makeXAdapter(spec.xAxisType, spec.xAxisPolicy, undefined, spec.tooltip_x_format));
  const { seriesNames, dataInScope } = scopeToSeries(spec, data);
  return netDotsDrawn(spec, dataInScope, seriesNames.length);
}

/** The lines each net total of a SINGLE horizontal stack prints, by the chart's prefix and suffix, or 1 where it
 *  prints none (a pane, a net dot). The height model (figure.ts netTotalRowPx) reads it. Pure, no DOM. */
export function singleChartNetTotalLines(spec: ChartSpec, rows: TidyRow[]): number {
  spec = normalizeSpec(spec);
  const lines = affixLines(spec);
  if (lines === 1 || spec.chartType !== "stacked" || spec.orientation !== "horizontal" || !spec.xAxisType) return 1;
  const cols = resolveColumns(spec, rows);
  if (cols.facet) return 1;
  const data = prepareRows(spec, rows, cols, makeXAdapter(spec.xAxisType, spec.xAxisPolicy, undefined, spec.tooltip_x_format));
  return resolveNetMode(spec, scopeToSeries(spec, data).dataInScope.some((r) => (r._y ?? 0) < 0)) === "text" ? lines : 1;
}

/** The lines the chart's own prefix and suffix give each value it prints. */
function affixLines(spec: ChartSpec): number {
  const { prefix, suffix } = resolveValueAffixes(spec);
  return lineCount(`${prefix}${suffix}`);
}

function dumbbellGapLabels(
  spec: ChartSpec,
  seriesNames: string[],
  dataInScope: PreparedRow[],
  opts: Parameters<typeof gapLabelChart>[5],
): GapLabelChart | null {
  return gapLabelChart(dataInScope, spec, seriesNames, encounterCategories(dataInScope, "_xc"), (r) => r._xc, opts);
}

/** The label a SINGLE chart prints for each callout it draws, tokens filled in, for the height model
 *  (figure.ts calloutRowPx): renderPane's own row prep, resolved points and value axis, stopped before
 *  anything is drawn. A tick-label hook is not run: it runs once, on the chart returned. */
export function singleChartCallouts(spec: ChartSpec, rows: TidyRow[]): PrintedCallout[] {
  return singleChartPrinted(spec, rows)?.callouts ?? [];
}

function singleChartPrinted(spec: ChartSpec, rows: TidyRow[]): PrintedLabels | null {
  spec = normalizeSpec(spec);
  if (!spec.xAxisType || emptyPickerMessage(spec)) return null;
  const cols = resolveColumns(spec, rows);
  const adapter = makeXAdapter(spec.xAxisType, spec.xAxisPolicy, undefined, spec.tooltip_x_format, resolveXValueAffixes(spec));
  const data = prepareRows(spec, rows, cols, adapter);
  return data.length ? assemblePaneResult(spec, {}, undefined, adapter, cols, data, undefined, true) : null;
}

/** The top margin (px) the header of a SINGLE horizontal dumbbell's gap column needs, or 0 without one,
 *  for the height model (figure.ts), from the labels renderPane would draw. Pure, no DOM. */
export function singleChartGapHeaderPx(spec: ChartSpec, rows: TidyRow[]): number {
  if (spec.chartType !== "dumbbell" || !spec.gap_annotation) return 0;
  return gapAsideRoom(singleChartPrinted(spec, rows)?.gapLabels).top;
}

/** Series order. When series_order is set it acts as both filter and order. Mirrored by
 *  validateChartData's keyed-callout "drawn nowhere" rules (src/spec/validate.ts) — change both. */
function scopeToSeries(spec: ChartSpec, data: PreparedRow[]): { seriesNames: string[]; dataInScope: PreparedRow[] } {
  const seriesNames =
    spec.series_order && spec.series_order.length
      ? spec.series_order.filter((s) => data.some((r) => r.series === s))
      : uniqueSeries(data);
  const seriesSet = new Set(seriesNames);
  return { seriesNames, dataInScope: data.filter((r) => seriesSet.has(r.series)) };
}

/** Categorical x render order, IN PLACE. Every downstream consumer (the band scale via
 *  adapter.buildXOpts, the mark builders, the x-label collision check) reads the category order from
 *  dataInScope's row order, so a single stable sort fixes the order everywhere. Listed categories
 *  first in x_order; unlisted ones keep their encounter order after (order-only — unlike
 *  series_order, x_order does NOT filter). Stable sort preserves within-category row order. No-op
 *  off the categorical axis.
 *
 *  A sectioned axis then takes the row order `sectionedRowOrder` states. The marks group the sorted rows by section in the order they reach each section,
 *  so the x_order sort alone moved a section whose category x_order lists above one the data reaches
 *  first. The rows are re-sorted only when the band they would draw differs from that order, so a
 *  chart already drawn in it keeps its row order, and its bytes. */
function sortByCategoryOrder(spec: ChartSpec, dataInScope: PreparedRow[]): void {
  const catOrder = categoryOrderFor(spec);
  const sectioned = isSectionedAxis(spec, dataInScope);
  const target = sectioned && catOrder?.length ? sectionedRowOrder(spec, dataInScope, true) : null;
  if (spec.xAxisType === "categorical" && catOrder && catOrder.length) {
    const rank = new Map(catOrder.map((c, i) => [c, i] as const));
    const last = catOrder.length;
    // A bare name ranks every section's row of that name (spec/section-key.ts).
    const rankOf = (r: PreparedRow): number => rank.get(categoryText(r._xc ?? "")) ?? last;
    dataInScope.sort((a, b) => rankOf(a) - rankOf(b));
  }
  if (!target) return;
  const drawn = sectionedRowOrder(spec, dataInScope, false);
  const present = new Set(drawn);
  const want = target.filter((c) => present.has(c));
  if (want.length === drawn.length && want.every((c, i) => c === drawn[i])) return;
  const rank = new Map(want.map((c, i) => [c, i] as const));
  const rankOf = (r: PreparedRow): number => rank.get(r._xc ?? "") ?? want.length;
  dataInScope.sort((a, b) => rankOf(a) - rankOf(b));
}

/** Horizontal panes: a pane's series list in the figure's series order (`shared`), the pane's own
 *  series the figure does not list after them in their own order. Everything that reads a pane's
 *  series order (a stack's segment order, mono shades and legend order, the colour scale's domain)
 *  then agrees across panes whatever order each pane's rows reach the series in. No `shared` (every
 *  other chart): returned as is. */
function inSharedSeriesOrder<T extends { seriesNames: string[] }>(scoped: T, shared: string[] | undefined): T {
  if (!shared) return scoped;
  const own = new Set(scoped.seriesNames);
  const listed = new Set(shared);
  const seriesNames = [...shared.filter((s) => own.has(s)), ...scoped.seriesNames.filter((s) => !listed.has(s))];
  return { ...scoped, seriesNames };
}

/** Horizontal panes: `dataInScope` IN PLACE in the figure's row order (`rows`, category keys), and
 *  within a row in the figure's series order (`series`), so every pane's band, stacks and DOM order
 *  follow one order whatever order its own data arrives in. Stable: rows the orders do not name keep
 *  their place after the named ones. */
function sortToSharedRows(dataInScope: PreparedRow[], rows: string[], series: string[] | undefined): void {
  const rowRank = new Map(rows.map((c, i) => [c, i] as const));
  const seriesRank = new Map((series ?? []).map((s, i) => [s, i] as const));
  const rank = (r: PreparedRow): number => rowRank.get(r._xc ?? "") ?? rows.length;
  const sRank = (r: PreparedRow): number => seriesRank.get(r.series) ?? seriesRank.size;
  dataInScope.sort((a, b) => rank(a) - rank(b) || sRank(a) - sRank(b));
}

/** The rows a horizontal bar, stack or dumbbell draws over `rows`, in drawn order, as category keys
 *  (`_xc`): renderPane's own row prep, series scope and category order, then the band's grouping
 *  (sections in `section_order`, else as reached; within one, as sorted). `sectionOf` maps each key to
 *  its section (the section of its first row, as the marks read it), null when no row has one.
 *  `sectionKeyed` as prepareRows. horizontal-panes.ts sharedPaneRowOrder runs it over every drawn pane's
 *  rows, with the figure's keying. Pure, no DOM. */
export function drawnRowOrder(
  spec: ChartSpec,
  rows: TidyRow[],
  sectionKeyed?: boolean,
): { categories: string[]; sectionOf: Map<string, string> | null } {
  spec = normalizeSpec(spec);
  const xType = spec.xAxisType;
  if (!xType) throw new Error("No xAxisType.");
  const cols = resolveColumns(spec, rows);
  const adapter = makeXAdapter(xType, spec.xAxisPolicy, undefined, spec.tooltip_x_format);
  const { dataInScope } = scopeToSeries(spec, prepareRows(spec, rows, cols, adapter, sectionKeyed));
  sortByCategoryOrder(spec, dataInScope);
  const sectioned = isSectionedAxis(spec, dataInScope);
  const categories = sectioned
    ? sectionedRowOrder(spec, dataInScope, false)
    : [...new Set(dataInScope.map((r) => r._xc).filter((c): c is string => !!c))];
  if (!sectioned) return { categories, sectionOf: null };
  const sectionOf = new Map<string, string>();
  for (const r of dataInScope) if (r._xc && !sectionOf.has(r._xc)) sectionOf.set(r._xc, r._section ?? "");
  return { categories, sectionOf };
}

/** Whether these rows draw a sectioned category axis: a horizontal bar, stack or dumbbell (the
 *  charts whose marks group rows into sections — marks/category-band.ts, marks/dumbbell.ts) with a
 *  section on some row. */
function isSectionedAxis(spec: ChartSpec, rows: readonly PreparedRow[]): boolean {
  return spec.xAxisType === "categorical" && valueAxisIsX(spec) && rows.some((r) => r._section != null);
}

/** The row order of a sectioned category axis, as category keys (`_xc`): sections in
 *  `section_order`, else in the order `rows` first reach them; within a section, x_order /
 *  category_order (when `withCategoryOrder`), then the order `rows` reach its categories. A
 *  category belongs to the section of its first row, as in the marks. Without `withCategoryOrder`
 *  this is the order the marks draw `rows` in as they stand. */
function sectionedRowOrder(spec: ChartSpec, rows: readonly PreparedRow[], withCategoryOrder: boolean): string[] {
  const sectionOf = new Map<string, string>();
  const categories: string[] = [];
  for (const r of rows) {
    const cat = r._xc;
    if (!cat || sectionOf.has(cat)) continue;
    sectionOf.set(cat, r._section ?? "");
    categories.push(cat);
  }
  const encountered = [...new Set(categories.map((c) => sectionOf.get(c) as string))];
  const sections = spec.section_order?.length ? spec.section_order.filter((s) => encountered.includes(s)) : encountered;
  const catOrder = withCategoryOrder ? categoryOrderFor(spec) : undefined;
  // As sortByCategoryOrder: unlisted ranks at the list's length. A repeated entry makes the
  // distinct count smaller than a listed index, which tied the two.
  const rank = new Map((catOrder ?? []).map((c, i) => [c, i] as const));
  const unlisted = catOrder?.length ?? 0;
  const rankOf = (c: string): number => rank.get(categoryText(c)) ?? unlisted;
  return sections.flatMap((s) => categories.filter((c) => sectionOf.get(c) === s).sort((a, b) => rankOf(a) - rankOf(b)));
}

/** Point charts: the shape domain. Distinct shape values in spec.shape_order (filter + order; a
 *  listed blank value counts) else data-encounter order over the (category-sorted) rows, blanks
 *  left out. This domain is an inclusion filter, mirrored by validateChartData's keyed-callout
 *  "drawn nowhere" rules (src/spec/validate.ts) — change both. */
function resolveShapeNames(spec: ChartSpec, dataInScope: readonly PreparedRow[]): string[] {
  return spec.shape_order && spec.shape_order.length
    ? spec.shape_order.filter((s) => dataInScope.some((r) => r._shape === s))
    : Array.from(new Set(dataInScope.map((r) => r._shape).filter((s): s is string => s != null && s !== "")));
}

/** The shape domain a pane resolves when it draws `rows`: renderPane's own row prep, series scope,
 *  category order and shape rule, run over these rows. Small multiples call it over every DRAWN
 *  pane's rows for the figure's one shape list (RenderOptions.paletteShapes). Being the pane rule
 *  itself is what leaves an already-consistent figure unchanged: each pane's rows, in the order the
 *  pane reads them, are a subsequence of these, so where every pane's list is a prefix of the
 *  longest (the panes agreed with each other and with that list as legend) this returns it. A rule
 *  of the figure's own (dropping a listed blank value, reading rows before x_order sorts them,
 *  counting rows no pane draws) returned another list and moved those figures' markers. */
export function shapeDomainOver(spec: ChartSpec, rows: TidyRow[]): string[] {
  spec = normalizeSpec(spec);
  const xType = spec.xAxisType;
  if (!xType) throw new Error("No xAxisType.");
  const cols = resolveColumns(spec, rows);
  const adapter = makeXAdapter(xType, spec.xAxisPolicy, undefined, spec.tooltip_x_format);
  const { dataInScope } = scopeToSeries(spec, prepareRows(spec, rows, cols, adapter));
  sortByCategoryOrder(spec, dataInScope);
  return resolveShapeNames(spec, dataInScope);
}

/** Shared pane-assembly tail: series order/colors → annotations → y-axis → x-opts → markBuilder →
 *  assemblePlot → PaneResult. Consumed by BOTH the standard parse path (line/bar/…, which passes a
 *  data-fitted adapter) and the histogram path (which passes binned `_x0/_x1/_y` rows + a
 *  bin-edge-domain adapter). The y-extent block branches per chartType (histograms: `_y`, include 0). */
type PrintedCallout = { point: PointCallout; label: string };
type PrintedLabels = { callouts: PrintedCallout[]; gapLabels: GapLabelChart | null };
type PaneArgs = [ChartSpec, RenderOptions, string | undefined, XAdapter, ResolvedColumns, PreparedRow[], MarkContext["monoBasis"]?];
function assemblePaneResult(...args: PaneArgs): PaneResult;
/** `labelsOnly`: the callouts it would draw, with the label each prints, and a dumbbell's gap labels;
 *  nothing drawn. */
function assemblePaneResult(spec: ChartSpec, opts: RenderOptions, suffix: undefined, adapter: XAdapter, cols: ResolvedColumns, data: PreparedRow[], monoBasis: undefined, labelsOnly: true): PrintedLabels;
function assemblePaneResult(
  spec: ChartSpec,
  opts: RenderOptions,
  classNameSuffix: string | undefined,
  adapter: XAdapter,
  cols: ResolvedColumns,
  data: PreparedRow[],
  monoBasis?: MarkContext["monoBasis"],
  labelsOnly?: boolean,
): PaneResult | PrintedLabels {
  const { seriesNames, dataInScope } = inSharedSeriesOrder(scopeToSeries(spec, data), opts.sharedSeries);
  // Groups resolved over the figure's list too: a member this pane lacks must still give up its
  // palette position, or the pane's colours would shift against the figure legend's.
  const groups = seriesGroupColors(spec, opts.paletteSeries ? [...opts.paletteSeries, ...seriesNames] : seriesNames);
  const colors = buildColorMap(seriesNames, spec.series_colors, opts.paletteSeries, { palette: spec.palette, ramp: spec.series_ramp, groups });
  // Single-series charts driven by a colored inline title selector (e.g. a by-industry picker)
  // adopt the selector's color, so the line matches the selector's tinted label. Multi-series
  // charts keep their distinct palette/series_colors untouched — see RenderOptions.accentColor.
  // A `series_groups` member keeps its group's colour: the group's legend row names the group.
  if (opts.accentColor && seriesNames.length === 1 && !groups?.has(seriesNames[0]!)) {
    colors.set(seriesNames[0]!, opts.accentColor);
  }

  sortByCategoryOrder(spec, dataInScope);
  if (opts.sharedRowOrder) sortToSharedRows(dataInScope, opts.sharedRowOrder, opts.sharedSeries);
  // `end_labels`: the right margin holds the widest line-end name, over every series the chart can
  // draw (`paletteSeries`: a filtering selector's every option, a figure's every pane), so the frame
  // does not move between options. Undefined (every other chart) leaves the caller's margin as it was.
  const baseMarginRight =
    endLabelsMarginRight(spec, opts.paletteSeries ?? seriesNames, opts.marginRight ?? TBL_MARGIN_RIGHT) ?? opts.marginRight;

  // Y-axis: fold CI band bounds into the computed range when present, plus any horizontal
  // reference-line (yAxisPolicy.markers) values so a marker at/beyond the data extent gets a
  // little headroom instead of sitting flush against the axis edge.
  // Small multiples: scope markers with a `facet` key to THIS pane before anything below reads
  // `ann` — the extent folding a few lines down (markerYs / yForAxis) must see the FILTERED set
  // so a marker beyond one pane's own range doesn't widen every pane's domain. Undefined
  // paneFacetValue (single chart) returns `ann` unchanged (byte-identical).
  const ann = filterAnnotationsByFacet(resolveAnnotations(spec), opts.paneFacetValue);

  // Point callouts. A `point:` callout takes BOTH coordinates from the one row whose raw
  // `columns.point_label` cell equals it (validateChartData guaranteed exactly one across all rows).
  // No match in THIS pane's rows ⇒ dropped here: on a faceted chart the row lives in exactly one
  // pane, and a callout without `facet:` reaches every pane, so this drop is what makes it appear
  // only where its observation is. `x` is the raw string because markerToX re-parses it.
  // Otherwise resolve a y for any callout that gives a `series` but omits `y` — snap to that
  // series' value at x. For a stacked chart (area/stacked) that's the cumulative TOP of the series'
  // band; otherwise the series' own value. Rows are matched at x by the raw time / numeric key.
  // A8: ranked in the order the builder stacks under an override (`barStack.stackOrder`, or the live
  // area restack), else series_order (a stacked bar's rows are assumed to arrive in it: see
  // stack-order.ts), and summed over the target's own sign only, since Plot stacks positives up and
  // negatives down from zero separately.
  const chartType = spec.chartType;
  const stackedChart = chartType === "area" || chartType === "stacked";
  const seriesSet = new Set(seriesNames);
  const seriesRank = stackRank(
    seriesNames,
    drawnStackOrder(spec, opts.stackOrder)?.filter((s) => seriesSet.has(s)),
  );
  // An area's drawn stack, where it is not the plain sum per sign that Plot makes.
  const areaPlaces = ((): AreaLayout | undefined => {
    if (chartType !== "area" || !ann.points.some((p) => p.series && p.y == null)) return undefined;
    const layout = areaLayout(dataInScope, stackSequence(seriesNames, opts.stackOrder), adapter.xField);
    return layout.tapered ? layout : undefined;
  })();
  const resolvedPoints: RowCallout[] = [];
  // The single row each entry of `resolvedPoints` came from, by index — undefined for an explicit
  // x+y callout and for the stacked cumulative snap (a sum has no row). Read by the row-token
  // substitution below, which has to wait for xOpts (the `{x}` formatter lives there).
  const pointRows: Array<PreparedRow | undefined> = [];
  // A horizontal chart's callout names its row by the category a reader sees, as `category_colors`
  // does, so where that label repeats across sections it is drawn on each such row (`_row` is the
  // row's key). On the horizontal panes' narrow fallback a `facet` keeps the rows of its own pane.
  const annPoints: RowCallout[] = !valueAxisIsX(spec)
    ? ann.points
    : ann.points.flatMap((p): RowCallout[] => {
        const keys = new Set<string>();
        for (const r of dataInScope) {
          if (r._xc == null || categoryText(r._xc) !== p.x) continue;
          if (p.facet != null && opts.stackPaneOf && opts.stackPaneOf(r._section ?? "") !== p.facet) continue;
          keys.add(r._xc);
        }
        return [...keys].map((k) => ({ ...p, _row: k }));
      });
  for (const p of annPoints) {
    // Past a pinned xAxisPolicy bound a callout is dropped like an unmatched one: the bound is hard,
    // so its dot, connector and label would sit off the frame (and it folds into no axis).
    if (p.point != null) {
      const row = dataInScope.find((r) => r._pointKey === p.point);
      if (!row || !Number.isFinite(row._y as number)) continue;
      if (xPastPinnedBound(spec, row.time)) continue;
      // `series` rides along so the label can take its series' colour by default (assemblePlot).
      // Validation forbids an AUTHORED `series` beside `point:`; this is the resolved row's own,
      // set after that check, and nothing downstream re-snaps on it.
      resolvedPoints.push({ ...p, x: row.time, y: row._y as number, series: row.series });
      pointRows.push(row);
      continue;
    }
    if (xPastPinnedBound(spec, p.x)) continue;
    if (Number.isFinite(p.y as number) || !p.series) {
      resolvedPoints.push(p);
      pointRows.push(undefined);
      continue;
    }
    const atX = dataInScope.filter((r) => (p._row != null ? r._xc === p._row : r.time === p.x || String(r._xn ?? "") === p.x));
    const targetRank = seriesRank.get(p.series);
    let y: number | undefined;
    let snapped: PreparedRow | undefined;
    if (targetRank == null) {
      // unknown series: the callout stays as written (no y ⇒ assemblePlot draws nothing)
    } else if (stackedChart) {
      // Plot stacks a zero or missing value at the positive stack's top, so only a negative value
      // takes the negative side. An area whose bands taper has its own places for them.
      const own = atX.find((r) => r.series === p.series && Number.isFinite(r._y as number));
      const negativeSide = own != null && (own._y as number) < 0;
      let sum = 0;
      let found = false;
      for (const r of atX) {
        const rr = seriesRank.get(r.series);
        if (rr != null && rr <= targetRank && Number.isFinite(r._y as number)) {
          if (((r._y as number) < 0) === negativeSide) sum += r._y as number;
          found = true;
        }
      }
      if (found) y = sum;
      const place = areaPlaces?.rows.filter((r) => r.series === p.series && (r.time === p.x || String(r._xn ?? "") === p.x)).at(-1);
      if (place) y = areaPlaces!.stack.get(place)!.y2;
    } else {
      const row = atX.find((r) => r.series === p.series);
      if (row && Number.isFinite(row._y as number)) {
        y = row._y as number;
        snapped = row;
      }
    }
    resolvedPoints.push(y != null ? { ...p, y } : p);
    pointRows.push(snapped);
  }

  // Numeric extent of the parsed x values (numeric/temporal axes only; categorical → undefined).
  // Computed HERE, above the y-extent block, because the `column` overlay fold a few lines down
  // needs it to crop by the entry's `domain` (see below) — xOpts, which the draw-time overlay
  // resolution prefers, is not built until much later. Everything that measures against the DRAWN
  // axis reads `xAxisDomain` instead (built once xOpts exists); this is only its fallback.
  const xExtentVals = dataInScope
    .map((r) =>
      adapter.xField === "_xd" ? r._xd?.getTime() : adapter.xField === "_xn" ? r._xn : undefined,
    )
    .filter((v): v is number => Number.isFinite(v as number));
  const xExtent: [number, number] | undefined = xExtentVals.length
    ? minMax(xExtentVals)
    : undefined;

  // Y-axis: fold CI band bounds into the computed range when present, plus any horizontal
  // reference-line (yAxis markers) values + point-callout y values so an annotation at/beyond the
  // data extent gets a little headroom instead of sitting flush against the axis edge.
  // A `column` overlay is real per-row data — the same kind of thing as the CI bounds below — so it
  // folds into the value extent rather than being clipped. The CONSTRUCTED kinds (method, fun,
  // slope+intercept) deliberately do not: `domain: axis` extrapolates as far as the frame goes, and
  // letting a steep fit dictate the axis is what the clip exists to prevent.
  //
  // Scoped to what THIS pane draws — `facet` and `domain` both, via the same code the geometry uses
  // (overlays.ts#overlayColumnValues). An unscoped fold widened every pane's axis to the overlay's
  // range, and in `mode: "shared"` the unioned domain then flattened the lot. `xDomain` is the DATA
  // extent, not xOpts' resolved axis domain (unavailable this early): unpinned, they differ only in
  // that the axis domain is the WIDER of the two (x-adapter fits the data, or anchors at zero), and
  // every value this reads sits at the x of a row — inside the data extent either way — so
  // `domain: "axis"` crops identically. A pinned bound can make the axis narrower; see below.
  //
  // Hoisted out of `yForAxis` because it is needed TWICE: chart types that resolve a `hardDomain`
  // never reach `yForAxis` at all (computeYAxis returns on the supplied domain without reading the
  // values), so the AREA branch below has to fold this in itself. Empty for every spec without a
  // `column` overlay, which is what keeps that fold a no-op everywhere else.
  //
  // A pinned numeric x bound (`xAxisPolicy.min`/`max`) clips the marks at the frame, so under one the
  // value axis fits only what is left visible: rows inside the bounds and, where a line, a band edge,
  // an area or a `column` overlay crosses a bound, its value there (pinned-x-extent.ts). Null
  // otherwise, which leaves every unpinned chart on the rows as they were. A `domain: "axis"` column
  // crops to the pinned axis, which holds the same rows as the data extent cut at the bounds.
  const xBounds = pinnedXBounds(spec);
  const yRows = xBounds ? dataInScope.filter((r) => !xPastPinnedBound(spec, r._xn)) : dataInScope;
  const overlayXDomain = xExtent && xBounds ? clampSpanToPinnedX(spec, xExtent[0], xExtent[1]) : xExtent;
  const overlayColumnYs = overlayColumnValues(spec, dataInScope, {
    xField: adapter.xField,
    seriesNames,
    ...(opts.paneFacetValue != null ? { paneFacetValue: opts.paneFacetValue } : {}),
    ...(overlayXDomain ? { xDomain: overlayXDomain } : {}),
    ...(xBounds ? { xClip: xBounds } : {}),
  });
  // annotations.yAxis markers on a chart whose value axis is x draw nothing (they sit on the
  // categorical y scale), so they reach no value domain (Ruling 78; validation rejects them).
  const yAxisMarkerYs = valueAxisIsX(spec) ? [] : ann.yAxis.map((m) => m.y);
  const yForAxis: Array<number | null | undefined> = [
    ...yRows.map((d) => d._y),
    ...yRows.map((d) => d._lo).filter(Number.isFinite),
    ...yRows.map((d) => d._hi).filter(Number.isFinite),
    ...(xBounds && chartType === "line" ? lineBoundaryYs(dataInScope, xBounds) : []),
    ...yAxisMarkerYs,
    ...resolvedPoints.map((p) => p.y).filter((v): v is number => Number.isFinite(v as number)),
    // See overlayColumnYs above for why a `column` overlay folds in and the constructed kinds do not.
    ...overlayColumnYs,
  ];
  const policy = spec.yAxisPolicy ?? {};
  const tickCount = policy.tickCount ?? 5;

  // A LONE pinned bound (`min` or `max`, the other unset) pins only its own end. The branches that
  // have no extent of their own fill the open end with what computeYAxis fits from `yForAxis` when
  // given no domain (the same `fittedExtent`). Without it resolveHardDomain returned null and the
  // lone bound was silently dropped. Undefined when the values hold nothing finite, which keeps the
  // axis on computeYAxis' own fallback.
  const loneBound = (policy.min == null) !== (policy.max == null);
  const fittedOpenEnd = (zero: boolean): { auto?: { min: number; max: number } } => {
    const auto = loneBound ? fittedExtent(yForAxis, zero) : null;
    return auto ? { auto } : {};
  };

  let hardDomain: [number, number] | null;
  let includeZero: boolean;
  // Set when a lone bound took resolveHardDomain's ascending fallback: the hard domain it replaced
  // (see PaneResult.yDomainWithoutFallback).
  let hardDomainWithoutFallback: [number, number] | undefined;
  const hardOpts = {
    tickCount,
    onLoneFallback: (d: [number, number]) => void (hardDomainWithoutFallback = d),
  };

  // A pinned area's visible stack extent (null when nothing is visible), kept for yNothingVisible.
  let pinnedAreaExtent: { min: number; max: number } | null = null;

  // Value-axis reference markers, for the branches that fold them in so a marker stays visible.
  // The value axis is x on a horizontal chart, so annotations.xAxis plays the yAxis role there
  // (see assemblePlot's horizontal xAxis marker path), and annotations.yAxis plays none.
  const valueAxisMarkers = (): number[] =>
    [...yAxisMarkerYs, ...(valueAxisIsX(spec) ? ann.xAxis.map((m) => Number(m.x)) : [])].filter(Number.isFinite);

  if (chartType === "bar" || chartType === "stacked") {
    // Bar/stacked: zero baseline by default (axis extent from stacked totals + value-label
    // headroom). An explicit yAxisPolicy.min OPTS OUT of the forced zero — a truncated bar axis
    // (use sparingly; e.g. a level series whose variation is small relative to its magnitude).
    // Reference-line (markers) values are folded into the extent so a marker stays visible.
    includeZero = policy.min == null;
    hardDomain = resolveHardDomain({
      min: policy.min,
      max: policy.max,
      ...hardOpts,
      auto: computeBarYExtent(dataInScope, spec, chartType),
      fold: valueAxisMarkers(),
    });
  } else if (chartType === "dumbbell") {
    // Dumbbell: dots are POSITIONS, so the value axis fits the padded data extent and does NOT
    // force zero (see computeDumbbellValueExtent) unless the author sets yAxisPolicy.includeZero.
    // That has to widen the auto extent itself: this branch always resolves a hard domain, and
    // computeYAxis never applies its own includeZero to one. A pinned min/max still wins on its side.
    // Orientation is handled by the mark (horizontal puts the value on x via yScaleOpts).
    includeZero = policy.includeZero === true;
    const fitted = computeDumbbellValueExtent(dataInScope.map((d) => d._y));
    hardDomain = resolveHardDomain({
      min: policy.min,
      max: policy.max,
      ...hardOpts,
      auto: includeZero ? { min: Math.min(0, fitted.min), max: Math.max(0, fitted.max) } : fitted,
      fold: valueAxisMarkers(),
    });
  } else if (chartType === "histogram") {
    // Histogram: the value axis is the (possibly normalized) bin height `_y`, which yForAxis
    // already carries. Zero baseline by default (bars grow from 0); a pinned min/max sets its own
    // end, and a lone one leaves the other auto-fitted from zero.
    includeZero = true;
    hardDomain = resolveHardDomain({ min: policy.min, max: policy.max, ...hardOpts, ...fittedOpenEnd(true) });
  } else if (chartType === "waterfall") {
    // Waterfall: the value axis must span the running CUMULATIVE path (bar bases/tops, including
    // total bars), not the raw deltas — computed by the same stepper the mark builder uses so the
    // axis and bars agree. Zero baseline; reference-line (yAxis) values fold in for headroom.
    includeZero = policy.min == null;
    hardDomain = resolveHardDomain({
      min: policy.min,
      max: policy.max,
      ...hardOpts,
      auto: computeWaterfallYExtent(dataInScope),
      fold: ann.yAxis.map((m) => m.y).filter(Number.isFinite),
    });
  } else if (chartType === "area") {
    // Stacked area: zero baseline; the axis extent comes from the per-x STACKED TOTAL (the
    // cumulative top), not individual series values. Annotation y values are folded in for headroom.
    includeZero = true;
    // `overlayColumnYs` is folded in HERE as well as into `yForAxis`, because this branch always
    // resolves a non-null `hardDomain` (its `auto` is unconditional), and computeYAxis returns on a
    // supplied domain without ever reading `yForAxis`. Without this the axis kept the stack's own
    // range and a `column` overlay above the stack was drawn hundreds of px off-frame and clipped
    // invisible, while its `fit` labels still painted. Empty array for every spec without a `column`
    // overlay, so the fold is a no-op there and no existing figure moves.
    const markerYs = [
      ...ann.yAxis.map((m) => m.y),
      ...resolvedPoints.map((p) => p.y).filter((v): v is number => Number.isFinite(v as number)),
      ...overlayColumnYs,
    ].filter(Number.isFinite);
    // The floor and ceiling are the stacked NEGATIVE and POSITIVE extents: each sign stacks away
    // from 0 on its own, so two negatives at one x reach their sum, not the lower of the two, and
    // positives reach theirs whatever negatives share the x (Ruling 72). Keyed by the parsed x, as
    // Plot stacks, and the same computation as the clip gate's (computeDrawnValueExtent).
    hardDomain = resolveHardDomain({
      min: policy.min,
      max: policy.max,
      ...hardOpts,
      // Areas fill from 0, so the baseline is on the axis whatever the sign of the stack: an
      // all-negative area's ceiling is 0 (Ruling 70), as a bar's or a stack's is.
      auto:
        (xBounds
          ? (pinnedAreaExtent = areaVisibleExtent(dataInScope, seriesNames, opts.stackOrder, xBounds))
          : stackedExtent(dataInScope, areaStackKey)) ?? { min: 0, max: 0 },
      fold: markerYs,
    });
  } else {
    // Line (and future non-bar types): unchanged behavior.
    includeZero = policy.includeZero === true;
    // A reversed request (min > max) carries the numeric FLOOR in `max`, so autoWiden — "round the
    // bound the data overflows out to a clean multiple of `step`" — extends it DOWNWARD there,
    // where on an ascending axis the same rule raises the ceiling.
    const reversed = policy.min != null && policy.max != null && policy.min > policy.max;
    let yMax = policy.max;
    if (policy.autoWiden && yMax != null) {
      const step = policy.autoWiden.step || 1;
      const finite = yForAxis.filter(Number.isFinite) as number[];
      // Validation requires step > 0, but a tiny one overflows v / step to Infinity (and an
      // unvalidated negative one rounds the wrong way): a multiple that is not finite or does not
      // reach v falls back to v itself, so the bound always covers what overflowed it.
      const widen = (v: number, round: (x: number) => number, reaches: (m: number) => boolean): number => {
        const m = round(v / step) * step;
        return Number.isFinite(m) && reaches(m) ? m : v;
      };
      if (finite.length) {
        if (reversed) {
          const dataMin = minMax(finite)[0];
          if (dataMin < yMax) yMax = widen(dataMin, Math.floor, (m) => m <= dataMin);
        } else {
          const dataMax = minMax(finite)[1];
          if (dataMax > yMax) yMax = widen(dataMax, Math.ceil, (m) => m >= dataMax);
        }
      }
    }
    hardDomain = resolveHardDomain({ min: policy.min, max: yMax, ...hardOpts, ...fittedOpenEnd(includeZero) });
  }

  // Under a pinned x bound, nothing left visible to fit (see PaneResult.yNothingVisible). Every value
  // the area branch folds in is in `yForAxis` too, so only its stack extent needs checking apart.
  const yNothingVisible =
    xBounds != null &&
    !yForAxis.some((v) => Number.isFinite(v)) &&
    (chartType !== "area" || pinnedAreaExtent == null);

  // Shared-mode small multiples: opts.yDomain is the ONE domain the orchestrator computed over
  // all in-scope rows. It overrides both the line auto-domain and the bar extent so every pane
  // shares one scale; ticks are computed against it.
  let { domain: yDomain, ticks: yTicks } = computeYAxis(yForAxis, {
    includeZero,
    domain: opts.yDomain ?? hardDomain,
    tickCount,
  });
  // An axis with no span is opened before anything is drawn on it, a shared one included: the union
  // of all-zero panes is itself [0, 0].
  const openedDomain = openCollapsedDomain(yDomain, chartType);
  const yDomainCollapsed = openedDomain ? yDomain : undefined;
  if (openedDomain) ({ domain: yDomain, ticks: yTicks } = computeYAxis(yForAxis, { domain: openedDomain, tickCount }));

  // A dumbbell's gap labels: with three or more series they take a column of the right margin, or
  // lines of the top one. Built once the value axis is final, which no margin moves: a pair the axis
  // cuts has no label, and the room kept is for the labels that are left.
  const gapsOfRows =
    spec.chartType === "dumbbell"
      ? dumbbellGapLabels(spec, seriesNames, dataInScope, {
          axis: yDomain,
          seriesCount: opts.chartSeriesCount ?? seriesNames.length,
          plot: { width: opts.width ?? 720, marginLeft: opts.marginLeft ?? TBL_MARGIN_LEFT, marginRight: baseMarginRight ?? TBL_MARGIN_RIGHT },
          ...(opts.gapRowLines ? { lines: opts.gapRowLines } : {}),
        })
      : null;
  // The highest value tick stands at the plot's top: its lines past the first take the top margin too.
  const paneSpecs = opts.paneSpecs ?? [spec];
  const tickRoom = valueAxisIsX(spec) ? 0 : Math.max(...paneSpecs.map(valueTickExtraPx));
  const gapLabels = gapsOfRows && tickRoom ? { ...gapsOfRows, lift: tickRoom } : gapsOfRows;
  const gapRoom = gapAsideRoom(gapLabels);
  let marginRight = gapRoom.right ? (baseMarginRight ?? TBL_MARGIN_RIGHT) + gapRoom.right : baseMarginRight;
  /** A vertical chart's top margin. */
  // Net totals and waterfall levels of several lines stand taller over their bars than the default margin
  // allows. An axis end the engine chose moves up for them (roomForOuterLabels, below); one the author pinned
  // cannot, so the margin holds the further lines. The same in every pane, so their plots stay level.
  const labelsPastBars = (chartType === "stacked" && !opts.pane) || (chartType === "waterfall" && spec.valueLabels?.show === true);
  const pinnedLabelRoom =
    labelsPastBars && !valueAxisIsX(spec) && policy.max != null &&
    (chartType !== "stacked" || resolveNetMode(spec, dataInScope.some((r) => (r._y ?? 0) < 0)) === "text")
      ? (Math.max(...paneSpecs.map(affixLines), opts.labelPlan?.kind === "wrap" ? opts.labelPlan.lines : 1) - 1) * TBL_VALUE_LABEL.fontSize
      : 0;
  const marginTop = (opts.gapRowLines ? gapRowTop(opts.gapRowLines) : Math.max(TBL_MARGIN_TOP, gapRoom.top)) + Math.max(pinnedLabelRoom, tickRoom);

  // Categorical x-axis: when horizontal labels would collide at this width, wrap multi-word
  // labels to two lines, or (if even wrapped labels overlap) rotate to 45°. Uses the DATA width
  // (outer width minus the ACTUAL margins) so the decision is identical across a shared figure's
  // panes (which share one data width). Non-categorical → no categories → "single".
  const catsForX =
    spec.xAxisType === "categorical"
      ? Array.from(new Set(dataInScope.map((r) => r._xc).filter((c): c is string => !!c)))
      : [];
  const sideMargins = { left: opts.marginLeft ?? TBL_MARGIN_LEFT, right: marginRight ?? TBL_MARGIN_RIGHT };
  const dataWidthForX = (opts.width ?? 720) - sideMargins.left - sideMargins.right;
  // A figure-forced mode (worst case across panes) wins, so every pane reserves the same bottom
  // margin and their baselines align; otherwise decide per-pane from this pane's width + categories.
  const xLabelMode = opts.xLabelMode ?? bandLabelMode(catsForX, dataWidthForX);

  // A date axis' drawn range. A small-multiples pane arrives with it (`opts.sharedX`); a single chart
  // computes it here, before anything reads it: Plot fits the scale over every mark, so an x marker,
  // band, point callout or sideways connector past the data widens it, and the ticks, overlay
  // `domain: "axis"`, label stagger and callout geometry must all measure against that same span.
  // The x-axis rug is drawn after the render and clamped to the frame, so it widens nothing. A
  // histogram's span is its bin edges, which its adapter already holds. A connector is drawn only
  // with a width and a height (assemblePlot 6c), so only then does it count.
  const dateAxis = spec.xAxisType === "temporal" || spec.xAxisType === "quarterly";
  const leaderGeometry = opts.width != null && opts.height != null;
  const sharedX =
    opts.sharedX ??
    (dateAxis && chartType !== "histogram" && xExtent
      ? drawnDateDomain(
          xExtent,
          annotationXs(ann, resolvedPoints, adapter.parseX),
          leaderGeometry ? sidewaysLeaders(resolvedPoints, adapter.parseX) : [],
          leaderGeometry ? dataWidthForX : undefined,
        )
      : undefined);

  // tagCategoryLabels: the hover-accent hook (task 17) is bar/stacked-only — categorical-x line
  // and dot-plot charts share this same adapter path and stay byte-identical.
  // X-axis rug: the strip occupies space between the plot frame and the tick labels. Handed to the
  // adapter as a bottom GUTTER, which it adds to both its marginBottom and its tick-label dy — so
  // the room made and the offset taken are one number applied in one place. assemblePlot draws the
  // strip into that gap and must NOT re-add it. 0 when the chart has no rug tracks.
  // The labels of ticks along x may run into the gap left of a pane that has another there. A figure drawn without its
  // gap leaves them be.
  const rowGap = opts.gridGap ?? Infinity;
  const besidePane = opts.hideCategoryLabels || opts.hideYAxisLabels ? { paneGap: rowGap } : {};
  const xOpts = adapter.buildXOpts(dataInScope, {
    labelMode: xLabelMode,
    tagCategoryLabels: chartType === "bar" || chartType === "stacked",
    bottomGutter: rugAllowance(spec),
    dataWidth: dataWidthForX,
    sideMargins,
    ...(opts.xTickWidth != null ? { tickWidth: opts.xTickWidth } : {}),
    ...besidePane,
    ...(opts.xTickBeside ? { tickGap: rowGap } : {}),
    ...(xTickCandidates(spec, adapter, dataInScope, opts.xTickValues) ?? {}),
    ...(sharedX ? { sharedX } : {}),
  });
  // Faceted vertical bars: the figure forces a shared bottom margin (the max across panes) so every
  // pane's baseline lines up regardless of its own label length. Flows to plotHeight + assemblePlot.
  if (opts.marginBottom != null) xOpts.marginBottom = opts.marginBottom;

  // `min_plot_height`, on a height the engine picked (a host's is never raised). Raised here, before
  // the mark builders read plotHeight, from the margins assemblePlot will use: the default top and
  // the adapter's bottom. A row-sized chart's builder sets its own margins, so its height model
  // (figure.ts horizontalBarChartHeight) carries the floor instead.
  const height =
    opts.heightFromModel && opts.height != null && !valueAxisIsX(spec)
      ? applyMinPlotHeight(opts.height, marginTop, xOpts.marginBottom, spec.min_plot_height)
      : opts.height;

  // Row-token VALUES for point-callout labels, computed HERE (the rows and the x formatter are
  // here) and applied by assemblePlot in one pass together with `{value}`, whose y-tick fallback
  // formatter lives there. `{x}` on a numeric axis goes through `formatNumericX` (util.ts) with the
  // chart's `x_value_prefix`/`x_value_suffix`, as the ticks and hover readings do — see its
  // docstring for the grouping rule and the explicit "en-US" locale. Temporal and quarterly x
  // still take the adapter's date format (`tooltip_x_format`) and a category still takes its
  // `x_labels` display name; neither is a number to round.
  // `{series}` reads the `series_labels` name, which may name the implicit single series too
  // (SINGLE_SERIES_KEY = ""); unmapped, that nameless series and a blank point_label cell are
  // `undefined`, which leaves the token literal rather than printing nothing.
  // Own-property lookups (ownValue): a data key like "toString" must fall through to the raw key,
  // not to Object.prototype (the publish boundary rebuilds these maps as ordinary objects).
  const seriesLabelFor = (key: string | undefined): string | undefined =>
    key == null ? undefined : (ownValue(spec.series_labels, key) ?? (key || undefined));
  const xTokenFor = (x: string | undefined): string | undefined => {
    if (x == null) return undefined;
    const mx = xOpts.markerToX({ x });
    if (typeof mx === "string") return ownValue(spec.x_labels, mx) ?? x;
    if (typeof mx === "number") return Number.isFinite(mx) ? formatNumericX(mx, resolveXValueAffixes(spec)) : x;
    const n = mx instanceof Date ? mx.getTime() : NaN;
    return Number.isFinite(n) && xOpts.tooltipXFormat ? xOpts.tooltipXFormat(n) : x;
  };
  // The value labels this chart prints, whose decimals a `{value}` token follows.
  const printedLabelDecimals: number | undefined =
    chartType === "stacked" ? stackLabelDecimals(dataInScope, spec, opts.pane === true)
    : chartType !== "waterfall" || spec.valueLabels?.show !== true ? undefined
    : waterfallValueDecimals(dataInScope, spec.valueLabels.decimals, valueAxisFormat(spec)?.scale);
  const pointsForPlot: ResolvedPointCallout[] = resolvedPoints.map((p, i) => {
    const row = pointRows[i];
    return {
      ...p,
      rowTokens: {
        point_label: row?._pointKey || undefined,
        x: xTokenFor(p.x),
        series: seriesLabelFor(row?.series ?? p.series),
      },
    };
  });

  if (labelsOnly) {
    const printed = calloutLabelPrinter(spec, yTicks, resolveValueAffixes(spec), undefined, printedLabelDecimals);
    const callouts = pointsForPlot.filter((p) => Number.isFinite(p.y as number)).map((point) => ({ point, label: printed(point) }));
    return { callouts, gapLabels };
  }

  // Callouts on a vertical bar or stacked chart (O31/D3): each is laid out against its bar here,
  // where the rows and the value domain are (layoutBarCallouts), and the value axis grows a nice
  // step at a time until every block sits inside the plot frame (barCalloutDomain): never over the
  // title, legend or logo above the svg, nor the category labels under the frame. Only the axis ends
  // the engine chose move: not one pinned by `yAxisPolicy`, nor a shared small-multiples pane's
  // (`opts.yDomain`), whose figure builds the shared domain from probe panes that grow here. A waterfall
  // keeps its own placement. A callout with its own `dx`,
  // `dy` or `position` is placed as written and takes no part. A `{value}` token is measured as written.
  //
  // On vertical GROUPED bars each series' bar is a slot of its own: the group's band split among the series as
  // marks/bar.ts splits it. A callout that names a `series` is laid out against that bar and clears the others in
  // its group as it does any bar; one that names none is centred on the group, clears every bar its lines span or
  // come near, and has no bar to go inside. Horizontal grouped bars draw no callouts.
  //
  // A HISTOGRAM takes it too, its bins the bars: the callout stays centred on its own x, which may
  // fall anywhere in a bin, and clears every bin its lines span.
  //
  // A HORIZONTAL bar or stacked chart takes the same layout turned on its side: its frame is handed
  // over with "up" pointing at the larger values (the px of a value is minus its svg x) and "across"
  // running down the rows, so a callout sits beyond its bar's end, level with its row, and dodges
  // sideways past a longer bar or another callout its lines reach. One moved out that way gets a
  // leader back to its bar (barCalloutLeaders). A callout there starts at its own row's bar end,
  // whatever its `y`: one `y` serves every row a repeated category names. Horizontal panes do not
  // grow their shared axis; a callout that does not fit goes inside its bar. The rows come from the mark layer, built here once
  // for its margins and band alone.
  const groupedBars = chartType === "bar" && seriesNames.length > 1;
  /** A bar's key: its category, and on grouped bars its series too. */
  const barKey = (cat: string, series: string | undefined): string => (groupedBars ? JSON.stringify([cat, series]) : cat);
  // Each category's bar as drawn: [min(0, v), max(0, v)], or a stack's [negative sum, positive sum]
  // ([0, 100] on a normalized stack).
  const barExtents = (): Map<string, [number, number]> => barExtentsOf(spec, dataInScope);
  // The values [near zero, far end] each row's rect spans: the whole bar, or a stack's segment, stacked
  // from zero in the order drawn, each side on its own. Grouped rows of one category and series stack as well.
  const barSegments = (): ((r: PreparedRow) => [number, number]) => {
    if (groupedBars) {
      const ends = new Map<string, number>();
      const spans = new Map<PreparedRow, [number, number]>();
      for (const r of dataInScope) {
        if (r._xc == null || !Number.isFinite(r._y as number)) continue;
        const key = JSON.stringify([r._xc, r.series, (r._y as number) < 0]);
        const from = ends.get(key) ?? 0;
        ends.set(key, from + (r._y as number));
        spans.set(r, [from, from + (r._y as number)]);
      }
      return (r) => spans.get(r) ?? [0, 0];
    }
    if (chartType !== "stacked") return (r) => [0, r._y as number];
    const ext = barExtents();
    const order = drawnStackOrder(spec, opts.stackOrder);
    const rank = order?.length ? stackRank(seriesNames, order) : null;
    const parts = new Map<PreparedRow, [number, number]>();
    for (const [cat, e] of ext) for (const up of [true, false]) {
      const rows = dataInScope.filter((r) => r._xc === cat && Number.isFinite(r._y as number) && (up ? (r._y as number) > 0 : (r._y as number) < 0));
      if (rank) rows.sort((a, b) => (rank.get(a.series) ?? 0) - (rank.get(b.series) ?? 0));
      const total = rows.reduce((t, r) => t + (r._y as number), 0);
      let done = 0;
      for (const r of rows) {
        const from = done;
        done += r._y as number;
        parts.set(r, [((up ? e[1] : e[0]) * from) / total, ((up ? e[1] : e[0]) * done) / total]);
      }
    }
    return (r) => parts.get(r) ?? [0, 0];
  };
  // The outermost part of a category's bar on the side `up` (values above zero) names, [near zero, far
  // end]: the whole bar, or a stack's last segment. Null where a stack prints its segments' values.
  const barEndSegments = (): ((cat: string, up: boolean) => [number, number] | null) => {
    const ext = barExtents();
    if (groupedBars) return (key, up) => { const b = chartBars.find((o) => barKey(o.cat!, o.slot) === key); return b ? (up ? [0, b.hi] : [0, b.lo]) : null; };
    if (chartType !== "stacked") return (cat, up) => { const e = ext.get(cat); return e ? (up ? [0, e[1]] : [0, e[0]]) : null; };
    if (spec.valueLabels?.show === true) return () => null;
    const order = drawnStackOrder(spec, opts.stackOrder);
    const rank = order?.length ? stackRank(seriesNames, order) : null;
    return (cat, up) => {
      const rows = dataInScope.filter((r) => r._xc === cat && Number.isFinite(r._y as number) && (up ? (r._y as number) > 0 : (r._y as number) < 0));
      if (rank) rows.sort((a, b) => (rank.get(a.series) ?? 0) - (rank.get(b.series) ?? 0));
      const last = rows.at(-1);
      const e = ext.get(cat);
      if (!last || !e) return null;
      const total = rows.reduce((t, r) => t + (r._y as number), 0);
      const end = up ? e[1] : e[0];
      return [end * (1 - (last._y as number) / total), end];
    };
  };
  const barSpotFor = new Map<number, BarCalloutSpot & { wrapPx: number }>();
  // Histogram callouts set in columns beside their points (assemblePlot), by the group they are in.
  const fanOf = new Map<number, number>();
  // The bars, segments or bins as painted, in svg px: what lies under a callout its author placed.
  let paintedPx: (() => PaintedBox[]) | undefined;
  // The values of a grouped chart's bars that the last layout set away from them (grouped-values.ts).
  let strayValues: StrayValue[] = [];
  // What `measureOnly` is told of the laid-out callouts' ink: the last layout's, the one drawn.
  let inkWarnings: string[] = [];
  const onItsSide = valueAxisIsX(spec);
  const plainBand = (o: unknown): Record<string, unknown> => {
    const { axis: _axis, label: _label, ...rest } = (o ?? {}) as Record<string, unknown>;
    return rest;
  };
  // Every bar drawn, each side of zero of a stack as one: what a label the engine places keeps clear of.
  const chartBars = ((): ChartBar[] => {
    if (chartType === "histogram") {
      return dataInScope.flatMap((r) => (r._x0 != null && r._x1 != null && Number.isFinite(r._y as number) ? [{ x0: +r._x0, x1: +r._x1, lo: Math.min(0, r._y as number), hi: Math.max(0, r._y as number) }] : []));
    }
    return barsOf(spec, dataInScope);
  })();
  // What label-room.ts asks of the net totals and levels.
  const labelWrapPx = ((): number | undefined => {
    if (opts.labelPlan?.kind !== "wrap" || !labelsPastBars || onItsSide || !catsForX.length) return undefined;
    const { axis: _axis, label: _label, ...bandOpts } = (xOpts.xPlotOpts ?? {}) as Record<string, unknown>;
    const right = (opts.width || UNSIZED_WIDTH) - sideMargins.right;
    const band = drawnBand({ domain: catsForX, ...bandOpts, paddingInner: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER }, [sideMargins.left, right]);
    return Math.max(1, (band.step ?? 0) - LABEL_AIR_PX);
  })();
  const labelForm = { ...(labelWrapPx != null ? { labelWrapPx } : {}), ...(opts.labelPlan?.kind === "out" ? { labelsOut: true } : {}) };
  // Point charts: the shape-encoding channel (resolveShapeNames); `shapeIsSeries` flags the
  // redundant case (shape column == series column) so the symbol scale + legend collapse to a
  // single combined group.
  const hasShape = cols.shape != null;
  const shapeNames = hasShape ? resolveShapeNames(spec, dataInScope) : undefined;
  const shapeIsSeries = hasShape && cols.shape === cols.series;
  // The mark layer alone, for what it says of the chart: its rows and margins, its net dots and labels.
  const buildLayers = (hooks?: RenderHooks): MarkLayers =>
    markBuilderFor(chartType)(dataInScope, spec, {
      xField: adapter.xField,
      colors,
      seriesNames,
      yDomain,
      ...(opts.pane ? { pane: true } : {}),
      ...(opts.chartSeriesCount != null ? { chartSeriesCount: opts.chartSeriesCount } : {}),
      ...(opts.hideCategoryLabels ? { hideCategoryLabels: true } : {}),
      ...(opts.sectionHeaderWidth != null ? { sectionHeaderWidth: opts.sectionHeaderWidth } : {}),
      ...(opts.categoryGutter != null ? { categoryGutter: opts.categoryGutter } : {}),
      ...(opts.sharedRowOrder ? { sharedRowOrder: opts.sharedRowOrder } : {}),
      ...(opts.sharedSectionOf ? { sharedSectionOf: opts.sharedSectionOf } : {}),
      ...(opts.sharedSeries ? { sharedSeries: opts.sharedSeries } : {}),
      ...(opts.stackPaneOf ? { stackPaneOf: opts.stackPaneOf } : {}),
      ...(monoBasis ? { monoBasis } : {}),
      ...(opts.accentColor ? { accentColor: opts.accentColor } : {}),
      ...(joinNetLines ? { joinNetLines } : {}),
      ...labelForm,
      ...(hasShape ? { shapeField: "_shape", shapeNames, shapeIsSeries } : {}),
      ...(opts.paletteShapes ? { paletteShapes: opts.paletteShapes } : {}),
      ...(hooks ? { hooks } : {}),
    });
  // A horizontal stack whose rows are too thin for its net totals' lines prints each on one line.
  let joinNetLines = false;
  const severalLines = affixLines(spec) > 1 || opts.hooks?.valueLabel != null || labelWrapPx != null;
  const levelCallouts = chartType === "waterfall" ? pointsForPlot.filter((p) => p.dx == null && p.dy == null && p.position == null && Number.isFinite(p.y as number)) : [];
  const grow = (opts as MeasuringOptions).growYDomain;
  const printsLevels = chartType === "waterfall" && !onItsSide;
  // Whether anything asks for room on the value axis in px (PaneResult.axisInPx). Without a size it is not known.
  const asksForRoom = labelsPastBars && (severalLines || onItsSide || printsLevels);
  let axisInPx = asksForRoom;
  if (asksForRoom && (opts.width != null || printsLevels) && height != null) {
    let probe = buildLayers(opts.hooks);
    const stacked = (): OuterLabel[] => (probe.outerLabels ?? []).filter((l) => l.lines > 1);
    if (stacked().length && onItsSide) {
      const { room } = layoutValueMarkers({ spec, layers: probe, yDomain, width: opts.width!, marginLeft: opts.marginLeft, marginRight, paneFacetValue: opts.paneFacetValue, markerRoom: opts.markerRoom, height, heightFromModel: opts.heightFromModel, marginBottom: xOpts.marginBottom, chartBars });
      const roomy = withMarkerRoom(probe, height, opts.heightFromModel, room);
      const rows = horizontalRows(roomy.layers, roomy.height, opts.heightFromModel, xOpts.marginBottom);
      const tops = (rows?.categories ?? []).flatMap((c) => rows!.row(c)?.[0] ?? []);
      // The px each row's total has: the rows' pitch, or the plot's height for a row on its own.
      const pitch = tops.length > 1 ? Math.min(...tops.slice(1).map((y, i) => y - tops[i]!)) : rows ? rows.bottom - rows.top : 0;
      const lines = Math.max(...stacked().map((l) => l.lines));
      if (pitch < lines * TBL_VALUE_LABEL.fontSize) {
        joinNetLines = true;
        probe = buildLayers(opts.hooks);
      }
    }
    const span = onItsSide
      ? opts.width! - (opts.marginLeft ?? probe.marginLeft ?? TBL_MARGIN_LEFT) - (marginRight ?? TBL_MARGIN_RIGHT)
      : height - marginTop - xOpts.marginBottom;
    const free = { raise: policy.max == null, lower: policy.min == null };
    const runOn = (labels: OuterLabel[]): void => {
      const roomy = (grow ?? opts.yDomain == null) && labels.length ? roomForOuterLabels(yDomain, labels, span, free, tickCount) : null;
      if (roomy) ({ domain: yDomain, ticks: yTicks } = roomy);
    };
    // The room a callout that goes past its step's level needs (assemblePlot places it). Only its lines count, so
    // `{value}` is read without the `tickLabel` hook, which would be called once more.
    const printed = levelCallouts.length ? calloutLabelPrinter(spec, yTicks, resolveValueAffixes(spec), undefined, printedLabelDecimals) : null;
    const levelBand = drawnBand({ ...plainBand(xOpts.xPlotOpts), ...(probe.xScaleOpts ?? {}) }, [opts.marginLeft ?? TBL_MARGIN_LEFT, (opts.width || UNSIZED_WIDTH) - (marginRight ?? TBL_MARGIN_RIGHT)]);
    const bandPx = levelBand.bandwidth ?? 0;
    const pastLevels = levelCallouts.flatMap((p): OuterLabel[] => {
      const cat = xOpts.markerToX({ x: p.x! });
      const level = probe.levels?.find((l) => l.cat === cat);
      if (!level || (Math.abs((p.y as number) - level.value) / Math.abs(yDomain[1] - yDomain[0])) * span > AT_LEVEL_PX) return [];
      // Where it stands past the level in the wide wrapping, or, that one near a bar beside its own, the narrow.
      const px = (v: number): number => marginTop + ((yDomain[1] - v) / (yDomain[1] - yDomain[0])) * span;
      const past = waterfallCalloutWraps(p, { band: bandPx, step: levelBand.step ?? bandPx }).map((w) => {
        const form = calloutForm(barCalloutBlock(printed!(p), w, TBL.size.annotation).text.split("\n"));
        const dy = pastLevelDy(level, form.up, form.down);
        const [y0, y1] = [dy - form.up - CALLOUT_HALO_RIM, dy + form.down + CALLOUT_HALO_RIM];
        const [x, y, half] = [levelBand.apply(level.cat) ?? NaN, px(level.value), form.w / 2 + CALLOUT_HALO_RIM + BAR_CLEAR];
        const near = chartBars.some((b) => {
          const x0 = levelBand.apply(b.cat) ?? NaN;
          const bar = paintedBar(b, yDomain, marginTop, span);
          return bar != null && b.cat !== level.cat && boxesMeet(
            { x0: x + bandPx / 2 - half, x1: x + bandPx / 2 + half, y0: y + y0 - BAR_CLEAR, y1: y + y1 + BAR_CLEAR },
            { x0, x1: x0 + bandPx, y0: bar[0], y1: bar[1] },
          );
        });
        return { near, lines: form.rows, reach: level.side === "above" ? -y0 : y1 };
      });
      const { lines, reach } = past.find((f) => !f.near) ?? past[past.length - 1]!;
      return [{ value: level.value, toward: level.toward, lines, reach }];
    });
    // A level under its bar that would stand on the category names, by more than the px label-room.ts lets one.
    const lowLevels = (probe.levels ?? []).flatMap((l): OuterLabel[] =>
      l.side === "below" ? [{ value: l.value, toward: l.toward, lines: 1, reach: l.bottom - LINE_AIR_PX, belowZero: true }] : []);
    runOn([...stacked(), ...pastLevels, ...lowLevels]);
    // Every callout at a level counts, near it at this size or not, and every total beside a horizontal stack.
    axisInPx = stacked().length + levelCallouts.length + lowLevels.length > 0 || (onItsSide && (probe.outerLabels?.length ?? 0) > 0);
    // A net total still cut at the image's edge: the axis runs on for it where it may, and the margin holds
    // what is left, at an end the author pinned. For a pinned end alone: `onItsSide && policy.max != null`.
    const keepTotalsInside = onItsSide;
    if (keepTotalsInside && probe.outerLabels && !isReversedDomain(yDomain)) {
      const left = opts.marginLeft ?? probe.marginLeft ?? TBL_MARGIN_LEFT;
      const need = (): number => marginForTotals(probe.outerLabels!, yDomain, opts.width!, left, marginRight ?? TBL_MARGIN_RIGHT);
      if (need() > (marginRight ?? TBL_MARGIN_RIGHT)) runOn(probe.outerLabels);
      const margin = need();
      if (margin > (marginRight ?? TBL_MARGIN_RIGHT)) marginRight = margin;
    }
  }
  // How far the marker drawn at a row reaches on each side (its symbol, at the radius this chart or
  // pane draws it), so labels clear a triangle's or star's tips and not only a circle.
  const markerReachOn = (layers: MarkLayers, row: PreparedRow | undefined, series: string | undefined): MarkerReach | undefined => {
    if (chartType === "scatter" || chartType === "dotplot") {
      const key = row == null || !hasShape ? undefined : shapeIsSeries ? row.series : (row._shape ?? "");
      return pointMarkerReach(layers.symbolScaleOpts, key, opts.pane ? MARK_POINT_PANE_R : MARK_POINT_R);
    }
    if (chartType === "line" && spec.points) {
      return pointMarkerReach(layers.symbolScaleOpts, row?.series ?? series, opts.pane ? MARK_LINE_POINT_PANE_R : MARK_LINE_POINT_R);
    }
    if (chartType === "dumbbell") return symbolReach("circle", dumbbellDotRadius(spec));
    return undefined;
  };

  const xOf = (r: PreparedRow): number | string | null => (adapter.xField === "_xc" ? (r._xc ?? null) : adapter.xField === "_xd" ? (r._xd?.getTime() ?? null) : (r._xn ?? null));
  /** A line series' unbroken stretches. */
  const lineRuns = (s: string): Array<Array<[number | string, number]>> => {
    const runs: Array<Array<[number | string, number]>> = [[]];
    for (const r of dataInScope) {
      if (r.series !== s) continue;
      const x = xOf(r);
      if (x == null || !Number.isFinite(r._y as number)) runs.push([]);
      else runs[runs.length - 1]!.push([x, r._y as number]);
    }
    return runs.filter((run) => run.length);
  };
  // What the value ticks and the marker labels at the top of the plot must not cover (tick-marks.ts). An area's bands count at their top outlines, not their fill;
  // shading, confidence bands and overlays are not the data's own marks. A mark that paints nothing covers nothing. An
  // area defaults to its canonical order so restacking does not move the plot. Horizontal-reference
  // placement supplies the drawn stack order: its labels must avoid the edges actually on screen.
  const tickMarks = (layers: MarkLayers, stackOrder?: string[]): TickMarks => {
    const paths: TickMarks["paths"] = [];
    const shows = (s: string): boolean => paints(colors.get(s));
    if (chartType === "line") {
      for (const s of seriesNames.filter(shows)) {
        const half = TBL.strokeWidth[spec.series_styles?.[s]?.bold ? "bold" : spec.series_styles?.[s]?.dashed ? "dashed" : "solid"] / 2;
        for (const points of lineRuns(s)) paths.push({ points, half });
      }
    }
    if (chartType === "area") {
      // A projected stretch faded to nothing.
      const unseen = (layers.unseen ?? []).map((xs) => new Set(xs));
      const layout = areaLayout(dataInScope, stackSequence(seriesNames, stackOrder), adapter.xField);
      const rows = layout.rows.filter((r) => shows(r.series) || ownValue(spec.series_patterns ?? {}, r.series) != null);
      for (const run of areaBandRuns({ ...layout, rows }, adapter.xField)) {
        let points: Array<[number | string, number]> = [];
        run.forEach((q, i) => {
          if (i && unseen.some((xs) => xs.has(q.x) && xs.has(run[i - 1]!.x))) {
            paths.push({ points, half: 0 });
            points = [];
          }
          points.push([q.x, q.y2]);
        });
        paths.push({ points, half: 0 });
      }
    }
    const dodge = chartType === "dotplot" && seriesNames.length > 1 ? pointDodgeOffsets(seriesNames, !!opts.pane) : null;
    const at = (x: Date | number | string): number | string => (x instanceof Date ? x.getTime() : x);
    const dots = (layers.dots ?? []).flatMap((d): TickMarks["dots"] => {
      const reach = chartType === "dumbbell" ? symbolReach("circle", dotReach(spec)) : d.r != null ? symbolReach("circle", d.r) : markerReachOn(layers, d.row, d.row?.series);
      // An "ink" dot is not painted in its series' colour. The white rim of a dot on the white card is no mark.
      const seen = d.row == null || shows(d.row.series) || (chartType === "dumbbell" && ownValue(spec.series_marker ?? {}, d.row.series) === "ink");
      return reach && seen ? [{ x: at(d.x), y: d.y, dx: dodge?.get(d.row?.series ?? "") ?? 0, left: reach.left, right: reach.right, up: reach.up, down: reach.down }] : [];
    });
    if (chartType === "dumbbell" && connectorWidth(spec) > 0 && paints(spec.connector?.color && resolveColor(spec.connector.color))) {
      const stems = new Map<number | string, number[]>();
      for (const { x, y } of layers.dots ?? []) stems.set(at(x), [...(stems.get(at(x)) ?? []), y]);
      for (const [x, ys] of stems) if (ys.length > 1) paths.push({ points: [[x, Math.min(...ys)], [x, Math.max(...ys)]], half: connectorWidth(spec) / 2 });
    }
    return { paths, dots };
  };
  // A vertical chart's top marker and band labels stand in the plot, where a tall bar reaches them. The value axis
  // runs on until every bar under or beside one ends BAR_CLEAR px below it, where its high end may move. So it does for a
  // line or dot, but only where the label's letters cover one.
  let labelsOnBars: Array<[at: string, label: string]> = [];
  let topLabelsPlaced = false;
  const underLabels = chartBars.length > 0 || drawsLinesOrDots(chartType);
  if (underLabels && (opts.width == null || height == null) && topLabelsOverMarks(spec)) axisInPx = true;
  if (!onItsSide && underLabels && opts.width != null && height != null && (ann.xAxis.length || ann.bands.length)) {
    const probe = buildLayers();
    if (marginTop !== TBL_MARGIN_TOP) probe.marginTop = marginTop;
    const span = height - marginTop - xOpts.marginBottom;
    const xDomain = numericAxisDomain(xOpts.xPlotOpts?.domain) ?? xExtent;
    const lines = chartBars.length ? null : tickMarks(probe);
    const band = plainBand({ ...(xOpts.xPlotOpts ?? {}), ...(probe.xScaleOpts ?? {}) });
    const x = adapter.xField === "_xc" ? (Array.isArray(band.domain) ? { band } : null) : xDomain && xDomain[1] > xDomain[0] ? { domain: xDomain } : null;
    const plot = { x0: opts.marginLeft ?? TBL_MARGIN_LEFT, x1: opts.width - (marginRight ?? TBL_MARGIN_RIGHT), y0: marginTop, y1: height - xOpts.marginBottom };
    for (let k = 0; k < 4; k++) {
      const { topLabels = [] } = assemblePlot({
        layers: probe, yDomain, yTicks, valueAffixes: resolveValueAffixes(spec), xOpts, seriesNames, colors, spec, points: [],
        width: opts.width, height, marginRight, document: opts.document, classNameSuffix, hooks: undefined, chartBars, topLabelsOnly: true,
        ...(xDomain ? { xAxisDomain: xDomain } : {}),
        ...(opts.marginLeft != null ? { marginLeft: opts.marginLeft } : {}),
        ...(opts.paneFacetValue != null ? { paneFacetValue: opts.paneFacetValue } : {}),
      });
      if (topLabels.length && policy.max == null) topLabelsPlaced = axisInPx = true;
      const near = topLabels.flatMap((l) =>
        (lines && x ? (marksUnderLabel(l, { marks: lines, yDomain, frame: plot, x, clipped: true }, BAR_CLEAR) ?? []).map((m): OuterLabel & { of: string; text: string; dot?: true } => ({ of: l.of, text: l.text, toward: "larger", lines: 1, ...m })) : []).concat(l.bars.flatMap((b): Array<OuterLabel & { of: string; text: string; dot?: true }> => {
          const bar = paintedBar(b, yDomain, marginTop, span);
          return bar && bar[0] < l.y1 + BAR_CLEAR - 1e-6 && bar[1] > l.y0 - BAR_CLEAR + 1e-6 ? [{ of: l.of, text: l.text, value: b.hi, toward: "larger", lines: 1, reach: l.y1 + BAR_CLEAR - marginTop + (b.r ?? 0), ...(b.r != null ? { dot: true } : {}) }] : [];
        })),
      );
      // The bars first: with room for those, a net dot may be clear too.
      const over = near.some((l) => !l.dot) ? near.filter((l) => !l.dot) : near;
      const roomy = (grow ?? opts.yDomain == null) && over.length ? roomForOuterLabels(yDomain, over, span, { raise: policy.max == null, lower: false }, tickCount) : null;
      labelsOnBars = [...new Map(over.map((l) => [`${l.of} ${l.text}`, [`annotations.${l.of}`, l.text] as [string, string]])).values()];
      if (!roomy) break;
      ({ domain: yDomain, ticks: yTicks } = roomy);
    }
  }
  if (classNameSuffix !== "probe") for (const [at, text] of labelsOnBars) opts.measureOnly?.(chartBars.length ? labelOnBarWarning(at, text, undefined, opts.paneFacetValue) : labelOnMarkWarning(at, text, opts.paneFacetValue));
  // `room` is what stacked marker labels take above a horizontal chart's rows. Returns that chart's mark
  // layer as probed, or null for a chart that lays no callouts out here.
  const barCallouts =
    (((chartType === "stacked" || (chartType === "bar" && !(groupedBars && onItsSide))) && spec.xAxisType === "categorical") || chartType === "histogram") &&
    resolvedPoints.length > 0;
  if (barCallouts) axisInPx = true;
  // The callouts are laid out without a look at the marker and band labels, and again around them only where one
  // then covers a label, so a chart with none covered is drawn as it was.
  let aroundLabels = false;
  let coversLabel = false;
  // Those with a marker or band label within the gap of their place past the bar, as first laid out.
  let blocked = new Set<number>();
  const layOutBarCallouts = (room: MarkerRoom | undefined): MarkLayers | null => {
    if (
      !barCallouts ||
      opts.width == null ||
      height == null ||
      yDomain[1] === yDomain[0]
    ) return null;
    inkWarnings = [];
    strayValues = [];
    coversLabel = false;
    // Built for a horizontal chart's rows and margins, and for a stack's net dots.
    const probe = onItsSide || chartType === "stacked" ? buildLayers() : null;
    const roomy = probe && onItsSide ? withMarkerRoom(probe, height, opts.heightFromModel, room) : null;
    const rows = roomy && horizontalRows(roomy.layers, roomy.height, opts.heightFromModel, xOpts.marginBottom);
    const mLeft = opts.marginLeft ?? probe?.marginLeft ?? TBL_MARGIN_LEFT;
    const mRight = marginRight ?? TBL_MARGIN_RIGHT;
    const bandOpts = plainBand(xOpts.xPlotOpts);
    const nCats = Array.isArray(bandOpts.domain) ? bandOpts.domain.length : 0;
    // The band the bars draw on.
    const band = !onItsSide && nCats > 0
      ? drawnBand({ ...bandOpts, paddingInner: VBAND_PADDING_INNER, paddingOuter: VBAND_PADDING_OUTER }, [mLeft, opts.width - mRight])
      : null;
    const bw = band?.bandwidth ?? 0;
    // Grouped bars: a series' place in its group, touching the next (marks/bar.ts innerBandOpts).
    const inGroup = band && groupedBars ? drawnBand({ domain: seriesNames, padding: 0 }, [0, bw]) : null;
    // A category's bar across the value axis: its left and right edges, or its row's top and bottom. On grouped
    // bars the bar of `series`, or the whole group without one.
    const acrossOf = (cat: string, series: string | undefined): [number, number] | null => {
      if (rows) return rows.row(cat);
      const x0 = band?.apply(cat) ?? NaN;
      const slot = inGroup && series != null ? (inGroup.apply(series) ?? NaN) : 0;
      return Number.isFinite(x0 + slot) ? [x0 + slot, x0 + slot + (inGroup && series != null ? (inGroup.bandwidth ?? 0) : bw)] : null;
    };
    // A histogram: its bins as drawn, one per series and bin, on the continuous x the plot spans.
    const binSpan = chartType === "histogram" ? numericAxisDomain(xOpts.xPlotOpts?.domain) : undefined;
    const binPx = (x: number): number => mLeft + ((x - binSpan![0]) / (binSpan![1] - binSpan![0])) * (opts.width! - mRight - mLeft);
    const bins = !binSpan
      ? []
      : dataInScope.flatMap((r) =>
          r._x0 != null && r._x1 != null && Number.isFinite(r._y as number)
            ? [{ from: +r._x0, to: +r._x1, x0: binPx(+r._x0), x1: binPx(+r._x1), lo: Math.min(0, r._y as number), hi: Math.max(0, r._y as number) }]
            : [],
        );
    const entries = resolvedPoints.flatMap((p, i) => {
      if (p.dx != null || p.dy != null || p.position != null || p.x == null || !Number.isFinite(p.y as number)) return [];
      const cat = p._row ?? xOpts.markerToX({ x: p.x });
      if (binSpan && cat != null && typeof cat !== "string") {
        const x = binPx(+cat);
        return Number.isFinite(x) ? [{ i, key: "", at: [x, x] as [number, number] }] : [];
      }
      const at = typeof cat === "string" ? acrossOf(cat, p.series) : null;
      return at ? [{ i, key: barKey(cat as string, p.series), at }] : [];
    });
    // The callouts placed by hand, each with its point's px across the bars.
    const byHand = resolvedPoints.flatMap((_, i) => {
      const p = pointsForPlot[i]!;
      if ((p.dx == null && p.dy == null && p.position == null) || p.x == null || !Number.isFinite(p.y as number)) return [];
      const cat = p._row ?? xOpts.markerToX({ x: p.x });
      const at = typeof cat === "string" ? acrossOf(cat, p.series) : null;
      const across = binSpan && cat != null && typeof cat !== "string" ? binPx(+cat) : at ? (at[0] + at[1]) / 2 : NaN;
      return Number.isFinite(across) ? [{ p, across }] : [];
    });
    // Whether callouts keep the full gap from the side of a bar that reaches past them (settled below).
    let beside = true;
    // A vertical chart's marker and band labels, which the callouts keep clear of. They stand at the same px whatever
    // the axis, but for the rows they leave to the reference lines' labels.
    const labelsOn = new Map<string, PxBox[]>();
    let labelLayers: MarkLayers | undefined;
    const labelsAt = (domain: [number, number]): PxBox[] => {
      if (onItsSide || !entries.length || ![...ann.xAxis, ...ann.bands].some((a) => a.label)) return [];
      const key = domain.join();
      if (!labelsOn.has(key)) {
        if (!labelLayers) {
          labelLayers = probe ?? buildLayers();
          if (marginTop !== TBL_MARGIN_TOP) labelLayers.marginTop = marginTop;
        }
        const xDomain = numericAxisDomain(xOpts.xPlotOpts?.domain) ?? xExtent;
        labelsOn.set(key, assemblePlot({
          layers: labelLayers, yDomain: domain, yTicks, valueAffixes: resolveValueAffixes(spec), xOpts, seriesNames, colors, spec, points: [],
          width: opts.width!, height: height!, marginRight, document: opts.document, classNameSuffix, hooks: undefined, chartBars, topLabelsOnly: true,
          ...(xDomain ? { xAxisDomain: xDomain } : {}),
          ...(opts.lineLabelMargin != null ? { lineLabelMargin: opts.lineLabelMargin } : {}),
          ...(opts.plotLost != null ? { plotLost: opts.plotLost } : {}),
          ...(opts.marginLeft != null ? { marginLeft: opts.marginLeft } : {}),
          ...(opts.paneFacetValue != null ? { paneFacetValue: opts.paneFacetValue } : {}),
        }).markerLabels ?? []);
      }
      return labelsOn.get(key)!;
    };
    const frameAt = (domain: [number, number]): BarFrame =>
      rows
        ? { left: rows.top, right: rows.bottom, top: mRight - opts.width!, bottom: -mLeft, domain, beside }
        : { left: mLeft, right: opts.width! - mRight, top: marginTop, bottom: height - xOpts.marginBottom, domain, beside, labels: aroundLabels ? labelsAt(domain) : [] };
    // The bars, segments or bins as painted, across and along the value axis.
    let painted: PaintedBox[] | undefined;
    const paintedBars = (): PaintedBox[] => {
      if (painted) return painted;
      const { rectFill, seriesColors, stackSegments } = probe ?? buildLayers();
      const ownColor = (s: string): string | undefined => (seriesColors ?? colors).get(s);
      const f = frameAt(yDomain);
      const gap = chartType === "stacked" ? spec.barStack?.segmentGap ?? 0 : 0;
      // Gap the full rect before clipping, just as the SVG pass does. Horizontal
      // callout layout uses minus screen x, so turn it back before opening gaps.
      const along = gap > 0
        ? (v: number): number => f.top + ((f.domain[1] - v) / (f.domain[1] - f.domain[0])) * (f.bottom - f.top)
        : (v: number): number => pxOf(v, f);
      const box = (x0: number, x1: number, a: number, b: number, r: PreparedRow): PaintedBox => {
        const fill = rectFill!.of(r);
        return {
          x0, x1, y0: Math.min(along(a), along(b)), y1: Math.max(along(a), along(b)),
          fills: hatchedFills(spec.series_patterns, r.series, fill, ownColor(r.series)),
          ...(rectFill!.opacity != null ? { opacity: rectFill!.opacity } : {}),
        };
      };
      const drawn = (r: PreparedRow): boolean => Number.isFinite(r._y as number);
      // Series over series, as the marks are drawn.
      if (binSpan) return painted = seriesNames.flatMap((s) => dataInScope.filter((r) => r.series === s && drawn(r) && r._x0 != null && r._x1 != null).map((r) => box(binPx(+r._x0!), binPx(+r._x1!), 0, r._y as number, r)));
      const part = barSegments();
      const boxes = gap && stackSegments ? stackSegments().flatMap(b => {
        const at = b.cat == null ? null : acrossOf(b.cat, b.row.series);
        return at ? [box(at[0], at[1], b.lo, b.hi, b.row)] : [];
      }) : dataInScope.flatMap((r) => {
        const at = r._xc != null && drawn(r) ? acrossOf(r._xc, r.series) : null;
        return at ? [box(at[0], at[1], ...part(r), r)] : [];
      });
      if (!gap) return painted = boxes;
      const screen = rows ? boxes.map(b => ({ ...b, x0: -b.y1, x1: -b.y0, y0: b.x0, y1: b.x1 })) : boxes;
      const gapped = gappedStackBoxes(screen, gap, !!rows);
      const layout = rows ? gapped.map(b => ({ ...b, x0: b.y0, x1: b.y1, y0: -b.x1, y1: -b.x0 })) : gapped;
      const cut = (v: number): number => Math.max(f.top, Math.min(f.bottom, v));
      return painted = layout.map(b => ({ ...b, y0: cut(b.y0), y1: cut(b.y1) }));
    };
    paintedPx = () => paintedBars().map((b) => (rows ? { ...b, x0: -b.y1, x1: -b.y0, y0: b.x0, y1: b.x1 } : b));
    if (entries.length) {
      // A histogram's step is its widest bin; on grouped bars it is a bar's width, since they touch.
      const step = binSpan ? Math.max(0, ...bins.map((b) => b.x1 - b.x0)) : inGroup ? (inGroup.bandwidth ?? 0) : (band?.step ?? bw / (1 - VBAND_PADDING_INNER));
      const autoWrap = Math.max(BAR_CALLOUT_MIN_WRAP, onItsSide ? (opts.width - mRight - mLeft) * HBAR_CALLOUT_WRAP_SHARE : BAR_CALLOUT_WRAP_PITCHES * step);
      const ext = barExtents();
      const bars: BarSlot[] = bins.map(({ x0, x1, lo, hi }) => ({ x0, x1, lo, hi }));
      const ownEnd = new Map<string, BarSlot>();
      for (const { cat, slot: series, lo, hi } of groupedBars ? chartBars : [...ext].map(([cat, [lo, hi]]): ChartBar => ({ cat, lo, hi }))) {
        const at = acrossOf(cat!, series);
        if (!at) continue;
        const slot: BarSlot = { x0: at[0], x1: at[1], lo, hi };
        bars.push(slot);
        ownEnd.set(barKey(cat!, series), slot);
      }
      // A stack's net total printed above it (stacked.ts, `netDisplay` resolving to text, outside a
      // figure pane) is an obstacle too: 12px bold text centred `TBL_VALUE_LABEL.gap` px past the
      // stack's end, or `gapBelow` px on a reversed axis.
      const ascending = yDomain[1] >= yDomain[0];
      if (chartType === "stacked" && !opts.pane && opts.labelPlan?.kind !== "out" && resolveNetMode(spec, dataInScope.some((r) => (r._y ?? 0) < 0)) === "text") {
        const netByCat = new Map<string, number>();
        for (const r of dataInScope) if (r._xc != null && Number.isFinite(r._y as number)) netByCat.set(r._xc, (netByCat.get(r._xc) ?? 0) + (r._y as number));
        const netFmt = makeValueFormatter([...netByCat.values()], resolveValueAffixes(spec), true, spec.valueLabels?.decimals, spec.thousands_separator === true, valueAxisFormat(spec));
        const nfs = TBL_VALUE_LABEL.fontSize;
        const printedNet = (net: number): string => (joinNetLines ? joinLines(netFmt(net)) : wrapLabel(netFmt(net), labelWrapPx, nfs));
        // The lines past the first run on from the stack, or down its row.
        const moreOf = (text: string): number => (lineCount(text) - 1) * nfs;
        // From the stack's end to the text's far edge: its cap height above, its descender below.
        // Beside a horizontal stack: its width past the gap, measured per label below.
        const pad = ascending ? TBL_VALUE_LABEL.gap + (0.71 - 0.32) * nfs : TBL_VALUE_LABEL.gapBelow + (0.32 + 0.21) * nfs;
        for (const [c, net] of netByCat) {
          const at = acrossOf(c, undefined);
          if (!at) continue;
          const mid = (at[0] + at[1]) / 2;
          const top = ext.get(c)?.[1] ?? 0;
          const text = printedNet(net);
          const more = moreOf(text);
          const w = Math.max(...text.split("\n").map((l) => measuredLabelWidth(l, nfs))) * 1.08;
          const across = onItsSide ? (CAP_EM + DESCENDER_EM) * nfs + more : w;
          const reach = onItsSide ? TBL_VALUE_LABEL.gap + w : pad + more;
          const slot: BarSlot = { x0: mid - across / 2, x1: mid + across / 2, lo: top, hi: top, pad: reach, padDir: ascending ? -1 : 1 };
          bars.push(slot);
          const own = ownEnd.get(c);
          if (own) ownEnd.set(c, { ...own, pad: reach, padDir: ascending ? -1 : 1 });
        }
      }
      // A stack's net dots, as painted (whole, past a pinned end of the axis too: stacked.ts clips the segments alone): a callout keeps its gap from one as from a bar's end, above it and below.
      const netDots = (chartType === "stacked" ? (probe?.dots ?? []) : []).flatMap((d) => {
        const at = d.r == null ? null : acrossOf(d.x as string, undefined);
        return at ? [{ cat: d.x as string, across: (at[0] + at[1]) / 2, value: d.y, r: d.r! }] : [];
      });
      for (const { across, value, r } of netDots) for (const padDir of [-1, 1] as const) bars.push({ x0: across - r, x1: across + r, lo: value, hi: value, pad: r, padDir, dot: true });
      // Each block is measured from the label as drawn, `{value}` included, which formats through
      // the value-axis ticks when it has no `value_format`, so it is measured again when they change.
      const affixes = resolveValueAffixes(spec);
      // Where a horizontal callout starts: its own bar's end. A stack with parts either side of zero has
      // two, and the sign of the callout's `y` picks one.
      const startOf = (cat: string, y: number): number => {
        const own = ext.get(cat);
        if (!own) return y;
        return own[0] === 0 || (own[1] !== 0 && y >= 0) ? own[1] : own[0];
      };
      // The width each label wraps at, narrowed below for one that fits nowhere at its own.
      const wraps = entries.map(({ i }) => pointsForPlot[i]!.maxWidth ?? autoWrap);
      // Whether its author put it at its own bar's end, so it may go inside the bar. On a horizontal chart every callout
      // starts at its bar's end.
      const atOwnEnd = (k: number, fr: BarFrame): boolean => {
        const own = ownEnd.get(entries[k]!.key);
        const y = pointsForPlot[entries[k]!.i]!.y as number;
        return !binSpan && own != null && (onItsSide || atBarEnd(y, y >= 0 ? Math.max(0, own.hi) : Math.min(0, own.lo), fr));
      };
      // A callout whose place past its bar is taken by a marker label goes inside the bar, and past the label only where
      // it has no place there. On a vertical chart its room past the bar ends at the label.
      const mayPass = new Set(entries.flatMap((_, k) => (atOwnEnd(k, frameAt(yDomain)) ? [] : [k])));
      const insideFirst = new Set(rows && aroundLabels ? entries.flatMap(({ i }, k) => (blocked.has(i) && atOwnEnd(k, frameAt(yDomain)) ? [k] : [])) : []);
      const sizeCallouts = (ticks: number[]): BarCalloutIn[] => {
        const printed = calloutLabelPrinter(spec, ticks, affixes, opts.hooks, printedLabelDecimals);
        return entries.map(({ i, at, key }, k) => {
          const p = pointsForPlot[i]!;
          const { w, h } = barCalloutBlock(printed(p), wraps[k]!, TBL.size.annotation);
          const cx = (at[0] + at[1]) / 2;
          // On its side: the lines (halo included) run across the rows, the text along the value axis.
          return onItsSide
            ? { cx, y: startOf(key, p.y as number), w: h + 2 * CALLOUT_HALO_RIM, h: w - 2 * CALLOUT_HALO_RIM }
            : { cx, y: p.y as number, w, h, ...(groupedBars && p.series == null ? { last: true as const } : {}), ...(mayPass.has(k) ? { mayPass: true as const } : {}) };
        });
      };
      // The axis grows only at an end the engine chose, and to at most twice the span it had: past
      // that the bars would flatten. Callouts that still do not fit are clamped inside the frame.
      const free = opts.yDomain == null && !(onItsSide && opts.pane);
      const can = { raise: policy.max == null && free, lower: policy.min == null && free };
      const [lo0, hi0] = yDomain;
      const span0 = hi0 - lo0;
      const step0 = d3.tickStep(lo0, hi0, tickCount);
      const grown = (need: [number, number]): { domain: [number, number]; ticks: number[] } => {
        let [lo, hi] = [can.lower ? Math.min(need[0], lo0) : lo0, can.raise ? Math.max(need[1], hi0) : hi0];
        const extra = lo0 - lo + (hi - hi0);
        if (extra > span0) {
          // Shared out in proportion, each end's share rounded in to the axis' own tick step.
          const k = span0 / extra;
          lo = lo0 - Math.floor(((lo0 - lo) * k) / step0 + 1e-9) * step0;
          hi = hi0 + Math.floor(((hi - hi0) * k) / step0 + 1e-9) * step0;
        } else if (can.lower && can.raise) {
          [lo, hi] = niceDomain([lo, hi], tickCount);
        } else {
          // One free end: nice it alone, so the pinned one stays exactly where it was.
          const s = d3.tickStep(lo, hi, tickCount);
          if (can.lower) lo = Math.floor(lo / s) * s;
          else hi = Math.ceil(hi / s) * s;
        }
        if (hi - lo > 2 * span0 + 1e-9) [lo, hi] = [lo0 - (can.lower ? span0 / (can.raise ? 2 : 1) : 0), hi0 + (can.raise ? span0 / (can.lower ? 2 : 1) : 0)];
        return { domain: [lo, hi], ticks: d3.scaleLinear().domain([lo, hi]).ticks(tickCount) };
      };
      // On a horizontal chart the marker labels are such obstacles too: each moves with its line's value.
      const markersOn = new Map<string, HandObstacle[]>();
      const markersAt = (domain: [number, number]): HandObstacle[] => {
        if (!rows || !ann.xAxis.some((m) => m.label)) return [];
        const key = domain.join();
        if (!markersOn.has(key)) {
          markersOn.set(key, valueMarkerLabelBoxes({
            spec, layers: probe!, yDomain: domain, width: opts.width!, marginLeft: opts.marginLeft, marginRight, paneFacetValue: opts.paneFacetValue,
            markerRoom: room, height: height!, heightFromModel: opts.heightFromModel, marginBottom: xOpts.marginBottom, chartBars,
          }, rows).map(({ value, box }) => ({
            anchor: value,
            box: { x0: box.y0, x1: box.y1, y0: CALLOUT_HALO_RIM - box.x1, y1: -box.x0 - CALLOUT_HALO_RIM },
          })));
        }
        return markersOn.get(key)!;
      };
      // The callouts placed by hand stay put, and the laid-out ones keep clear of them: their labels and
      // leaders as this axis would draw them, turned as the frame is.
      const handAt = (domain: [number, number], ticks: number[], leaders: boolean): HandObstacle[] => {
        const f = frameAt(domain);
        const frame: PxBox = rows ? { x0: -f.bottom, x1: -f.top, y0: f.left, y1: f.right } : { x0: f.left, x1: f.right, y0: f.top, y1: f.bottom };
        const printed = calloutLabelPrinter(spec, ticks, affixes, opts.hooks, printedLabelDecimals);
        const placed = byHand.map(({ p, across }) => {
          const along = ((p.y as number) - domain[0]) / (domain[1] - domain[0]);
          const label = printed(p);
          return {
            p,
            at: (rows ? [frame.x0 + along * (frame.x1 - frame.x0), across] : [across, frame.y1 - along * (frame.y1 - frame.y0)]) as [number, number],
            lines: (p.maxWidth != null ? wrapToWidth(label, p.maxWidth, TBL.size.annotation) : label).split("\n"),
          };
        });
        return (aroundLabels ? markersAt(domain) : []).concat(handPlacedOnBars(placed, frame).map(({ p, box, leader }) => {
          const leg = leaders && leader ? leader : undefined;
          const turned = rows ? { x0: box.y0, x1: box.y1, y0: -box.x1, y1: -box.x0 } : box;
          return {
            anchor: p.y as number,
            // As a block's: the halo across, the glyphs alone along the value axis.
            box: { ...turned, y0: turned.y0 + CALLOUT_HALO_RIM, y1: turned.y1 - CALLOUT_HALO_RIM },
            leader: leg && rows ? [leg[1], -leg[0], leg[3], -leg[2]] : leg,
          };
        }));
      };
      const [domain0, ticks0] = [yDomain, yTicks];
      const layOut = (leaders: boolean, clearBeside = beside) => {
        beside = clearBeside;
        let [domain, ticks] = [domain0, ticks0];
        let callouts = sizeCallouts(ticks);
        let hand = handAt(domain, ticks, leaders);
        // Those to go inside their bars take no part.
        const out = entries.flatMap((_, k) => (insideFirst.has(k) ? [] : [k]));
        const laidAt = (): BarCalloutSpot[] => layoutBarCallouts(out.map((k) => callouts[k]!), bars, frameAt(domain), false, [], hand);
        let spots = laidAt();
        if (ascending && span0 > 0 && (can.raise || can.lower)) {
          for (let k = 0; k < 6; k++) {
            const need = barCalloutDomain(out.map((k) => callouts[k]!), spots, frameAt(domain), can);
            if (need == null) break;
            const next = grown(need);
            if (next.domain[0] === domain[0] && next.domain[1] === domain[1]) break;
            ({ domain, ticks } = next);
            callouts = sizeCallouts(ticks);
            hand = handAt(domain, ticks, leaders);
            spots = laidAt();
          }
        }
        const f = frameAt(domain);
        // Whether each stands past its bar's end with room, and how far off its own value.
        const fits = spots.map((s, n) => barCalloutFits(callouts[out[n]!]!, s, f));
        const off = spots.map((s, n) => s.dir * (pxOf(s.anchor, f) + s.off - pxOf(callouts[out[n]!]!.y, f)));
        return { domain, ticks, callouts, hand, fits, off, beside };
      };
      type Laid = ReturnType<typeof layOut>;
      const costs = (to: Laid, than: Laid): boolean => than.fits.some((ok, k) => ok && (!to.fits[k] || to.off[k]! - than.off[k]! > LEADER_DODGE_MAX));
      const settle = (): Laid => {
        beside = true;
        // Clear of the hand-placed leaders too, unless that costs a callout more than the line under it does:
        // the room it had past its bar (it would go inside, or be held at the frame's edge), or
        // LEADER_DODGE_MAX px of distance from the bar. Leaders are painted under every label.
        let laidOut = layOut(true);
        if (laidOut.hand.some((o) => o.leader)) {
          const over = layOut(false);
          if (costs(laidOut, over)) laidOut = over;
        }
        // Clear of a longer bar's side by the full gap on the same terms; else just clear of the bar.
        const close = layOut(laidOut.hand.some((o) => o.leader), false);
        if (costs(laidOut, close)) laidOut = close;
        beside = laidOut.beside;
        ({ domain: yDomain, ticks: yTicks } = laidOut);
        return laidOut;
      };
      let { callouts, hand } = settle();
      let spots: BarCalloutSpot[];
      // A bar's callout stands wholly outside its bar's end, or, where the frame has no room for it there,
      // wholly inside; one that fits neither way is wrapped narrower, a step at a time, until it does.
      // Only one that fits at no width is held at the frame's edge, over its bar's end if need be.
      const insideSpots = new Map<number, BarCalloutSpot>();
      let f = frameAt(yDomain);
      const insideBlocks = () => [...insideSpots].map(([k, spot]) => ({ c: callouts[k]!, spot }));
      const outside = (sizes: BarCalloutIn[]): Map<number, BarCalloutSpot> => {
        const ks = sizes.flatMap((_, k) => (insideSpots.has(k) ? [] : [k]));
        const laid = layoutBarCallouts(ks.map((k) => sizes[k]!), bars, f, false, insideBlocks(), hand);
        return new Map(ks.map((k, n) => [k, laid[n]!]));
      };
      const placeInside = (): void => {
        const fits = (k: number, sizes: BarCalloutIn[], laid: Map<number, BarCalloutSpot>): boolean => barCalloutFits(sizes[k]!, laid.get(k)!, f);
        const segmentOf = barEndSegments();
        const within = (k: number, size: BarCalloutIn): BarCalloutSpot | null => {
          const own = ownEnd.get(entries[k]!.key);
          const seg = segmentOf(entries[k]!.key, callouts[k]!.y >= 0);
          if (!own || !seg) return null;
          // Past the callouts already inside this end of the bar.
          const past = [...insideSpots.keys()].filter((j) => entries[j]!.key === entries[k]!.key && callouts[j]!.y >= 0 === callouts[k]!.y >= 0);
          const taken = past.map((j) => Math.abs(insideSpots.get(j)!.off) - BAR_CALLOUT_GAP + callouts[j]!.h + BAR_CALLOUT_STACK_GAP);
          const inside = (o: HandObstacle[]): BarCalloutSpot | null => insideBarSpot(size, own, seg, f, onItsSide, Math.max(0, ...taken), netDots, [...o, ...(f.labels ?? []).map((box) => ({ anchor: 0, box }))]);
          return inside(hand) ?? (hand.some((o) => o.leader) ? inside(hand.map(({ anchor, box }) => ({ anchor, box }))) : null);
        };
        // `k` wrapped a step narrower at a time, until `take` finds it a place.
        const narrower = (k: number, take: (sizes: BarCalloutIn[]) => boolean): boolean => {
          const from = wraps[k]!;
          let was = `${callouts[k]!.w} ${callouts[k]!.h}`;
          for (let w = Math.floor(from) - 2; w >= 20; w -= 2) {
            wraps[k] = w;
            const sizes = sizeCallouts(yTicks);
            const now = `${sizes[k]!.w} ${sizes[k]!.h}`;
            if (now === was) continue;
            was = now;
            if (!take(sizes)) continue;
            callouts = sizes;
            return true;
          }
          wraps[k] = from;
          return false;
        };
        for (const k of insideFirst) {
          const into = (sizes: BarCalloutIn[]): boolean => {
            const spot = within(k, sizes[k]!);
            if (spot) insideSpots.set(k, spot);
            return spot != null;
          };
          if (into(callouts) || narrower(k, into)) continue;
          // No place inside: past the label, on an axis laid out for it.
          insideFirst.delete(k);
          insideSpots.clear();
          entries.forEach(({ i }, j) => { wraps[j] = pointsForPlot[i]!.maxWidth ?? autoWrap; });
          ({ callouts, hand } = settle());
          f = frameAt(yDomain);
          return placeInside();
        }
        for (let k = 0; k < entries.length; k++) {
          if (insideSpots.has(k)) continue;
          const laid = outside(callouts);
          if (fits(k, callouts, laid)) continue;
          // One its author put further out than its bar's end stays by its own `y`.
          if (ownEnd.has(entries[k]!.key) && !atOwnEnd(k, f)) continue;
          const asIs = within(k, callouts[k]!);
          if (asIs) {
            insideSpots.set(k, asIs);
            continue;
          }
          const others = [...laid.keys()].filter((j) => j !== k && fits(j, callouts, laid));
          const done = narrower(k, (sizes) => {
            const next = outside(sizes);
            const clear = fits(k, sizes, next) && others.every((j) => fits(j, sizes, next));
            const spot = clear ? null : within(k, sizes[k]!);
            if (spot) insideSpots.set(k, spot);
            return clear || spot != null;
          });
          if (!done && f.labels?.length) {
            mayPass.add(k);
            callouts = sizeCallouts(yTicks);
          }
        }
      };
      if (!binSpan) placeInside();
      const outKs = entries.flatMap((_, k) => (insideSpots.has(k) ? [] : [k]));
      const held = layoutBarCallouts(outKs.map((k) => callouts[k]!), bars, f, true, insideBlocks(), hand);
      spots = entries.map((_, k) => insideSpots.get(k) ?? held[outKs.indexOf(k)]!);
      if (binSpan) {
        const { leaders, fans } = histogramCalloutLeaders(callouts, spots, f, (k) => pointsForPlot[entries[k]!.i]!.connector, [...hand.map((o) => o.box), ...(f.labels ?? [])]);
        spots = spots.map((s, k) => (leaders.has(k) ? { ...s, toPoint: true as const, leader: leaders.get(k)! } : s));
        fans.forEach((group, n) => group.forEach((k) => fanOf.set(entries[k]!.i, n)));
      }
      if (onItsSide) {
        const wanted = (k: number): boolean => pointsForPlot[entries[k]!.i]!.connector !== false && !insideSpots.has(k);
        const ends = entries.map(({ key, at }, k): BarSlot => {
          const own = ownEnd.get(key) ?? { x0: at[0], x1: at[1], lo: callouts[k]!.y, hi: callouts[k]!.y };
          // From the edge of its bar's net dot, where that is past the bar's end.
          const { dir } = spots[k]!;
          const dot = netDots.find((d) => d.cat === key);
          const past = dot ? dir * pxOf(dot.value, f) + dot.r - Math.max(dir * pxOf(own.lo, f), dir * pxOf(own.hi, f)) : 0;
          return past > 0 ? { ...own, pad: past, padDir: dir } : own;
        });
        spots = barCalloutLeaders(callouts, spots, ends, bars, frameAt(yDomain), hand.map((o) => o.box)).map((s, k) => (wanted(k) ? s : spots[k]!));
      }
      if (inGroup) {
        const printed = calloutLabelPrinter(spec, yTicks, affixes, opts.hooks, printedLabelDecimals);
        strayValues = entries.flatMap(({ i, key }, k) => {
          const [p, s, c, own] = [resolvedPoints[i]!, spots[k]!, callouts[k]!, ownEnd.get(key)];
          if (!own || s.inside || !isBarValue(p)) return [];
          // Its place at its own bar: past its end, or past its own `y` where that is further out, and centred on it.
          const ends = [own.lo, own.hi, c.y].map((v) => s.dir * pxOf(v, f));
          const off = s.dir * (pxOf(s.anchor, f) + s.off) - Math.max(...ends) - BAR_CALLOUT_GAP;
          return Math.abs(off) < 0.5 && Math.abs(s.dx) < 0.5 ? [] : [{ text: printed(pointsForPlot[i]!), cat: String(p.x), series: p.series!, ...(opts.paneFacetValue != null ? { pane: opts.paneFacetValue } : {}) }];
        });
      }
      if (!aroundLabels) {
        const labels = rows ? markersAt(yDomain).map((m) => m.box) : labelsAt(yDomain);
        blocked = new Set();
        if (labels.length) entries.forEach(({ i }, k) => {
          const [s, c] = [spots[k]!, callouts[k]!];
          // Letters over letters, no halo counted; those of a row's callout stand 0.77px under its middle at any size.
          const [near, mid, half] = [pxOf(s.anchor, f) + s.off, c.cx + s.dx + (rows ? 0.77 : 0), c.w / 2 - CALLOUT_HALO_RIM];
          const glyphs = { x0: mid - half, x1: mid + half, y0: Math.min(near, near + s.dir * c.h), y1: Math.max(near, near + s.dir * c.h) };
          if (fanOf.has(i)) return;
          coversLabel ||= labels.some((l) => boxesMeet({ ...l, x0: l.x0 + CALLOUT_HALO_RIM, x1: l.x1 - CALLOUT_HALO_RIM }, glyphs));
          if (!s.inside && labels.some((l) => boxesMeet(inflate(l, BAR_CALLOUT_STACK_GAP - 1e-6, BAR_CALLOUT_STACK_GAP - 1e-6), glyphs))) blocked.add(i);
        });
      }
      // The ink of a callout with a bar under it: printed inside one, or held over its end (callout-ink.ts).
      entries.forEach(({ i }, k) => {
        if (fanOf.has(i)) return;
        const [s, c] = [spots[k]!, callouts[k]!];
        const near = pxOf(s.anchor, f) + s.off;
        const half = c.w / 2 - CALLOUT_HALO_RIM;
        const glyphs: PxBox = { x0: c.cx + s.dx - half, x1: c.cx + s.dx + half, y0: Math.min(near, near + s.dir * c.h), y1: Math.max(near, near + s.dir * c.h) };
        const onBar = s.inside || bars.some((b) => !b.dot && boxesMeet(glyphs, { x0: b.x0, x1: b.x1, y0: Math.min(pxOf(b.lo, f), pxOf(b.hi, f)), y1: Math.max(pxOf(b.lo, f), pxOf(b.hi, f)) }));
        const said = (): string => calloutLabelPrinter(spec, yTicks, affixes, opts.hooks, printedLabelDecimals)(pointsForPlot[i]!);
        // Held over a bar, or its net dot, for want of any other place.
        const onDot = netDots.some((d) => boxesMeet(glyphs, { x0: d.across - d.r, x1: d.across + d.r, y0: pxOf(d.value, f) - d.r, y1: pxOf(d.value, f) + d.r }));
        if ((onBar || onDot) && !s.inside && opts.measureOnly && classNameSuffix !== "probe") inkWarnings.push(labelOnBarWarning("annotations.points", said(), String(pointsForPlot[i]!.x), opts.paneFacetValue));
        const fills = onBar ? fillsUnder(glyphs, paintedBars()) : null;
        const ink = fills ? calloutInk(fills) : null;
        if (fills && ink!.score < READS_AT && classNameSuffix !== "probe") {
          inkWarnings.push(calloutInkWarning(said(), String(pointsForPlot[i]!.x), opts.paneFacetValue, fills, ink!));
        }
        barSpotFor.set(i, { ...s, wrapPx: wraps[k]!, ...(ink ? { ink: { ink: ink.ink, halo: ink.halo } } : {}) });
      });
    }
    return onItsSide ? probe : null;
  };
  // The stack's room moves the rows the callouts are laid out on, and a value axis grown for the callouts
  // moves the marker lines the stack is laid out on. So: with the room given, then again with the room the
  // markers need on that axis, until it is enough. It only grows, through the few heights a stack can have.
  let markerRoom = opts.markerRoom;
  const [domainBefore, ticksBefore] = [yDomain, yTicks];
  for (;;) {
    const probed = layOutBarCallouts(markerRoom);
    const room = probed
      ? layoutValueMarkers({ spec, layers: probed, yDomain, width: opts.width, marginLeft: opts.marginLeft, marginRight, paneFacetValue: opts.paneFacetValue, markerRoom, height, heightFromModel: opts.heightFromModel, marginBottom: xOpts.marginBottom, chartBars }).room
      : markerRoom;
    if ((room?.top ?? 0) === (markerRoom?.top ?? 0) && (room?.gap ?? 0) === (markerRoom?.gap ?? 0)) {
      if (aroundLabels || !coversLabel) break;
      aroundLabels = true;
      markerRoom = opts.markerRoom;
    } else markerRoom = room;
    [yDomain, yTicks] = [domainBefore, ticksBefore];
    barSpotFor.clear();
    fanOf.clear();
  }
  for (const w of inkWarnings) opts.measureOnly?.(w);
  for (const [i, spot] of barSpotFor) pointsForPlot[i] = { ...pointsForPlot[i]!, barSpot: spot };
  for (const [i, fan] of fanOf) pointsForPlot[i] = { ...pointsForPlot[i]!, fan };

  // The resolved x-axis domain as a numeric span, for anything that maps px <-> data against the
  // DRAWN axis: annotation-label stagger geometry and point-callout connectors (assemblePlot), and
  // overlay `domain: "axis"` cropping below. Every continuous adapter supplies one: numeric fits
  // the data (or anchors at zero), a histogram's is the bin-edge span (Dates on a temporal axis —
  // convert), and a date axis takes `sharedX.scale` (computed above). The categorical band domain
  // is a list of categories, not a span — never a candidate, so `xExtent` remains the fallback.
  const xAxisDomain = numericAxisDomain(xOpts.xPlotOpts?.domain) ?? xExtent;

  const valueAffixes = resolveValueAffixes(spec);

  // Approximate inner plot dimensions for bar-builder label-suppression logic.
  // Approximation: uses TBL_MARGIN_TOP (matches tblPlotDefaults default) and the adapter's
  // marginBottom; bar builders should treat these as rough guidance, not pixel-perfect.
  const effWidth = opts.width ?? 720;
  const effHeight = height ?? 320;
  const plotWidth = effWidth - TBL_MARGIN_LEFT - TBL_MARGIN_RIGHT;
  const plotHeight = effHeight - marginTop - xOpts.marginBottom;


  // Truncated value axis (a hard yAxisPolicy.min/max, or a shared-mode figure domain, narrower than
  // the data): clip the data marks so they stop at the frame instead of spilling over the title and
  // legend. Compared against the PAINTED extent rather than the padded axis extent so a chart whose
  // data fits stays unclipped — and therefore byte-identical, since Plot's `clip` wraps the mark in
  // an extra <g>. Fires in both directions and either sign, which `yDomain[0] > 0` did not — and
  // against the domain's NUMERIC bounds, so a reversed axis is judged on real overflow rather than
  // clipping unconditionally.
  const drawnExtent = computeDrawnValueExtent(dataInScope, spec, chartType);
  const [clipLo, clipHi] = domainBounds(yDomain);
  const domainEps = Math.abs(clipHi - clipLo) * 1e-9;
  // A pinned numeric x bound (`xAxisPolicy.min`/`max`) narrower than the data clips the same way.
  // Gated on the pin: an unpinned numeric x domain always holds the data, and the gate keeps every
  // spec without one off this path entirely.
  const xPinned =
    spec.xAxisType === "numeric" &&
    chartType !== "histogram" &&
    (spec.xAxisPolicy?.min != null || spec.xAxisPolicy?.max != null);
  const xEps = xAxisDomain ? Math.abs(xAxisDomain[1] - xAxisDomain[0]) * 1e-9 : 0;
  const clipX =
    xPinned &&
    xExtent != null &&
    xAxisDomain != null &&
    (xExtent[0] < xAxisDomain[0] - xEps || xExtent[1] > xAxisDomain[1] + xEps);
  const clipMarks =
    (drawnExtent != null &&
      (drawnExtent.min < clipLo - domainEps || drawnExtent.max > clipHi + domainEps)) ||
    clipX;

  // Chart-type-specific marks, then assemble the Plot.
  const layers = markBuilderFor(spec.chartType)(dataInScope, spec, {
    xField: adapter.xField,
    colors,
    seriesNames,
    plotWidth,
    plotHeight,
    // Final resolved y-domain (post auto/hard/bar-extent/shared-mode override) — the area
    // builder's projected-range veil needs it to span the full plot height.
    yDomain,
    // Lets a builder resolve author-supplied x strings (line `shading` from/to) on this chart's axis.
    parseXValue: adapter.parseX,
    ...(clipMarks ? { clipMarks: true } : {}),
    ...(hasShape ? { shapeField: "_shape", shapeNames, shapeIsSeries } : {}),
    // Pane stroke flag: thins line marks for figure panes (both modes). renderFigure sets it.
    ...(opts.pane ? { pane: true } : {}),
    // The figure's distinct drawn series (set only by renderFigure): a count a pane can undercount.
    ...(opts.chartSeriesCount != null ? { chartSeriesCount: opts.chartSeriesCount } : {}),
    ...(gapLabels ? { gapLabels } : {}),
    ...(marginTop !== TBL_MARGIN_TOP ? { marginTop } : {}),
    ...(joinNetLines ? { joinNetLines } : {}),
    ...labelForm,
    ...(opts.marginLeft != null ? { marginLeft: opts.marginLeft } : {}),
    ...(marginRight != null ? { marginRight } : {}),
    // The figure's series list (set only by renderFigure): per-series marker symbols index it.
    ...(opts.paletteSeries ? { paletteSeries: opts.paletteSeries } : {}),
    ...(opts.paletteShapes ? { paletteShapes: opts.paletteShapes } : {}),
    ...(monoBasis ? { monoBasis } : {}),
    // Grouped bars label their categories on `fx`; pass the layout mode so those labels match
    // the single-band/line labels (the adapter handles the `x` band path).
    ...(xLabelMode !== "single" ? { xLabelMode, ...(dataWidthForX > 0 && catsForX.length ? { xLabelRoom: { slot: dataWidthForX / catsForX.length, ...sideMargins } } : {}) } : {}),
    // Dynamic stack order (area): the live layer passes a reordered list when a series is selected
    // (selected-to-bottom); the mark stacks in this order while legend/colors stay series_order.
    ...(opts.stackOrder ? { stackOrder: opts.stackOrder } : {}),
    // Inline-selector accent: let a no-series/single-series bar chart recolor its bars to the
    // active option's color (the bar analogue of the single-series line recolor above). The bar
    // mark makes it win over bar_color/default; multi-series charts keep their palette.
    ...(opts.accentColor ? { accentColor: opts.accentColor } : {}),
    // This pane's facet identity (per-pane small multiples) — for hooks.valueLabel's ctx.facet.
    ...(opts.paneFacetValue != null ? { facet: opts.paneFacetValue } : {}),
    // Horizontal panes: the figure's label column, row order and series (see RenderOptions).
    ...(opts.hideCategoryLabels ? { hideCategoryLabels: true } : {}),
    ...(opts.sectionHeaderWidth != null ? { sectionHeaderWidth: opts.sectionHeaderWidth } : {}),
    ...(opts.categoryGutter != null ? { categoryGutter: opts.categoryGutter } : {}),
    ...(opts.sharedRowOrder ? { sharedRowOrder: opts.sharedRowOrder } : {}),
    ...(opts.sharedSectionOf ? { sharedSectionOf: opts.sharedSectionOf } : {}),
    ...(opts.sharedSeries ? { sharedSeries: opts.sharedSeries } : {}),
    ...(opts.stackPaneOf ? { stackPaneOf: opts.stackPaneOf } : {}),
    // Programmatic render hooks (spec/hooks.ts) — only `valueLabel` is consumed by mark builders.
    ...(opts.hooks ? { hooks: opts.hooks } : {}),
  });

  // A vertical chart's builders that size no top margin of their own take the ticks' room here.
  if (tickRoom && layers.marginTop == null) layers.marginTop = marginTop;

  const markerReachFor = (row: PreparedRow | undefined, series: string | undefined): MarkerReach | undefined => markerReachOn(layers, row, series);

  // Overlay lines — fits, equations, stated slopes, precomputed columns. Built HERE rather than in a
  // mark builder because they apply to every numeric/temporal-x chart type, and this is the one site
  // every chart type passes through. Pushing them into `layers` is also what gets them into the PNG:
  // buildExportSvg re-renders through renderChart (or renderFigure for small multiples), so anything
  // derived from spec + rows reaches the download with no second code path to keep in step.
  // `overlays[].tooltip: true` lines for the live hover card, populated inside the block below (the
  // one place the pane-filtered, domain-cropped lines exist). Empty on every chart with no overlays.
  let overlayTooltips: OverlayTooltipLine[] = [];
  let overlayRuns: Array<Array<[number, number]>> = [];
  let overlayDots: Array<{ x: number; y: number; r: number }> = [];
  // Filled by assemblePlot, read by the overlay labels when Plot renders.
  const drawnTexts: DrawnText[] = [];
  let overlayLabelsOnBins: OverlayLabelMarks["onBins"] | undefined;
  let reserveOverlayLabels: OverlayLabelMarks["reserve"] | undefined;
  if (spec.overlays?.length && adapter.xField !== "_xc") {
    // `domain: "axis"` means the drawn x-scale domain. See `xAxisDomain` above.
    const resolvedOverlays = resolveOverlays(spec, dataInScope, {
      xField: adapter.xField as "_xn" | "_xd",
      colors,
      seriesNames,
      legendActive: spec.legend !== false,
      ...(xAxisDomain ? { xDomain: xAxisDomain } : {}),
    }).filter((o) => overlayDrawsInPane(o.facet, opts.paneFacetValue));
    overlayRuns = resolvedOverlays.flatMap((o) => {
      const runs: Array<Array<[number, number]>> = [[]];
      for (const q of o.points) {
        if (q.y == null) runs.push([]);
        else runs.at(-1)!.push([q.x, q.y]);
      }
      return runs.filter((run) => run.length > 1);
    });
    overlayTooltips = overlayTooltipLines(spec.overlays, resolvedOverlays);
    const overlayFrame = {
      xField: adapter.xField as "_xn" | "_xd",
      // The visible frame, so a label anchors on the part of the line that is on screen and a lone
      // point past it draws no dot.
      ...(xAxisDomain ? { xDomain: xAxisDomain } : {}),
      yDomain,
      ...(opts.pane ? { pane: true } : {}),
    };
    // The chart's own dots, which the overlay labels keep off: a scatter's markers, a line chart's
    // `points`, or else the dots at its lone points (marks/line.ts).
    const definedY = (r: PreparedRow): boolean => Number.isFinite(r._y);
    const dotRows =
      chartType === "scatter"
        ? (layers.pointOrder ?? [])
        : chartType !== "line"
          ? []
          : spec.points
            ? dataInScope.filter(definedY)
            : lonePoints(dataInScope, definedY);
    // Each at the size and symbol it is drawn with, worked out once per series and shape.
    const sizes = new Map<string, { r: number; reach?: MarkerReach }>();
    const sizeOf = (r: PreparedRow): { r: number; reach?: MarkerReach } => {
      const key = JSON.stringify([r.series, r._shape ?? ""]);
      let size = sizes.get(key);
      if (!size) {
        const reach = markerReachFor(r, r.series);
        size = !reach ? { r: lonePointRadius(spec, r.series) } : reach.round ? { r: reach.up } : { r: reach.up, reach };
        sizes.set(key, size);
      }
      return size;
    };
    const dots = dotRows.map((r) => ({
      x: adapter.xField === "_xd" ? +(r._xd as Date) : (r._xn as number),
      y: r._y as number,
      ...sizeOf(r),
    }));
    overlayDots = overlayLoneDots(resolvedOverlays, overlayFrame, spec.overlays);
    const om = buildOverlayMarks(resolvedOverlays, spec.overlays ?? [], overlayFrame);
    layers.underlay.push(...om.underlay);
    layers.overlay.push(...om.overlay);
    // Labels last within the overlay layer, so they paint over their own lines; over an area's
    // projected fade, which covers that layer, they go in the layer above it. Either way they sit
    // BELOW assemblePlot's annotation labels (pushed at its step 8) — correct precedence: an
    // `annotations` placement is the more deliberate one, and both are nudgeable.
    const { marks: overlayLabels, onBins, reserve } = buildOverlayLabelMarks(resolvedOverlays, { ...overlayFrame, plotWidth, plotHeight, dots, texts: drawnTexts, ...(chartType === "histogram" ? { bins: chartBars } : {}) }, spec.overlays ?? []);
    overlayLabelsOnBins = onBins;
    reserveOverlayLabels = reserve;
    if (layers.veil?.length) (layers.overVeil ??= []).push(...overlayLabels);
    else layers.overlay.push(...overlayLabels);
    layers.tagging.push(...om.tagging);
  }

  // `position` callouts take the reach of the marker drawn at their point. Unset where nothing marks
  // the point; only `position` reads it.
  pointsForPlot.forEach((p, i) => {
    if (p.position == null) return;
    const markerReach = markerReachFor(pointRows[i], p.series);
    if (markerReach) pointsForPlot[i] = { ...p, markerReach };
  });

  // What a callout must not cover, in data coordinates: a line chart's lines, a dumbbell's stems and
  // dots; and the markers that may sit under a callout's own point.
  const calloutMarks = ((): CalloutMarks | undefined => {
    if (!pointsForPlot.length) return undefined;
    const marks: CalloutMarks = { lines: [], markers: [], bars: [], avoidMarkers: chartType === "dumbbell", overlays: overlayRuns };
    // The filled marks a leader may end on: bars, stacks, a waterfall's steps, bins and areas.
    const spans = new Map<string, Array<[number, number]>>();
    if (chartType === "stacked" || (chartType === "bar" && !groupedBars)) for (const [x, e] of barExtents()) spans.set(x, [e]);
    if (groupedBars) {
      // A callout that names no series stands at the middle of its group: on the middle bar, or between two.
      const middle = [Math.floor((seriesNames.length - 1) / 2), Math.ceil((seriesNames.length - 1) / 2)].map((k) => seriesNames[k]);
      for (const b of chartBars) {
        spans.set(barKey(b.cat!, b.slot), [[b.lo, b.hi]]);
        if (middle.includes(b.slot!)) spans.set(b.cat!, [...(spans.get(b.cat!) ?? []), [b.lo, b.hi]]);
      }
    }
    if (chartType === "waterfall") for (const s of computeWaterfallSteps(dataInScope)) spans.set(s.cat, [[Math.min(s.base, s.top), Math.max(s.base, s.top)]]);
    if (chartType === "waterfall") {
      if (layers.levels) marks.levels = layers.levels;
      marks.steps = [...spans].flatMap(([x, [e]]) => (e![1] > e![0] ? [{ x, lo: e![0], hi: e![1] }] : []));
    }
    if (chartType === "histogram") {
      marks.bins = dataInScope.flatMap((r) => (r._x0 != null && r._x1 != null && Number.isFinite(r._y as number) ? [{ x0: +r._x0, x1: +r._x1, lo: Math.min(0, r._y as number), hi: Math.max(0, r._y as number) }] : []));
    }
    marks.onFill = (x, v, tol, series) => {
      const inSpan = ([lo, hi]: [number, number]): boolean => v >= lo - tol && v <= hi + tol;
      if (typeof x === "string" && spans.get(groupedBars && series != null ? barKey(x, series) : x)?.some(inSpan)) return true;
      if (marks.bins?.some((b) => typeof x === "number" && x >= b.x0 && x <= b.x1 && inSpan([b.lo, b.hi]))) return true;
      return onBandRun(layers.bandRuns ?? [], x, v, tol);
    };
    if (groupedBars) for (const { cat, slot, lo, hi } of chartBars) marks.bars.push({ x: cat!, slot: slot!, lo, hi });
    else if (chartType === "stacked" || chartType === "bar") {
      for (const [x, [lo, hi]] of barExtents()) marks.bars.push({ x, lo, hi });
    }
    // The markers a leader stops short of: every dot drawn, the chart's own and the overlays' lone points.
    const at = (x: Date | number | string): number | string => (x instanceof Date ? x.getTime() : x);
    const reaches = new Map<string, MarkerReach | undefined>();
    for (const d of layers.dots ?? []) {
      const key = d.r != null ? String(d.r) : JSON.stringify([d.row?.series, d.row?._shape ?? ""]);
      if (!reaches.has(key)) reaches.set(key, d.r != null ? symbolReach("circle", d.r) : markerReachFor(d.row, d.row?.series));
      const reach = reaches.get(key);
      if (reach) marks.markers.push({ x: at(d.x), y: d.y, reach });
    }
    for (const d of overlayDots) marks.markers.push({ x: d.x, y: d.y, reach: symbolReach("circle", d.r) });
    if (chartType === "line") {
      marks.lineEnds = { series: seriesNames, r: opts.pane ? MARK_LINE_POINT_PANE_R : MARK_LINE_POINT_R };
      for (const s of seriesNames) marks.lines.push(lineRuns(s));
    }
    if (chartType === "dumbbell") {
      const stems = new Map<string, Array<[number | string, number]>>();
      for (const d of layers.dots ?? []) stems.set(String(d.x), [...(stems.get(String(d.x)) ?? []), [at(d.x), d.y]]);
      if (gapLabels) marks.gapLabels = gapLabels;
      for (const stem of stems.values()) if (stem.length > 1) marks.lines.push([stem.sort((a, b) => a[1] - b[1])]);
    }
    return marks;
  })();

  const marksScale = ((): TickScene["x"] | null => {
    if (onItsSide || !drawsLinesOrDots(chartType) || !ann.yAxis.some((m) => m.label)) return null;
    const band = plainBand({ ...(xOpts.xPlotOpts ?? {}), ...(layers.xScaleOpts ?? {}) });
    return adapter.xField === "_xc" ? (Array.isArray(band.domain) ? { band } : null) : xAxisDomain && xAxisDomain[1] > xAxisDomain[0] ? { domain: xAxisDomain } : null;
  })();

  // The bars, segments or bins as painted, or a waterfall's steps, in the order drawn: what lies under the text over them.
  const paintedMarks = (): PaintedMark[] => {
    const { rectFill, painted } = layers;
    if (!rectFill) return painted ?? [];
    const of = (r: PreparedRow, [a, b]: [number, number], at: Partial<PaintedMark>): PaintedMark => ({
      ...at, lo: Math.min(a, b), hi: Math.max(a, b), fills: hatchedFills(spec.series_patterns, r.series, rectFill.of(r), (layers.seriesColors ?? colors).get(r.series)),
      ...(rectFill.opacity != null ? { opacity: rectFill.opacity } : {}),
    });
    if (layers.segmentGap && layers.stackSegments) return layers.stackSegments().map(b => of(b.row, [b.lo, b.hi], { cat: b.cat }));
    const drawn = dataInScope.filter((r) => Number.isFinite(r._y as number));
    if (chartType === "histogram") return seriesNames.flatMap((s) => drawn.filter((r) => r.series === s && r._x0 != null && r._x1 != null).map((r) => of(r, [0, r._y as number], { x0: +r._x0!, x1: +r._x1! })));
    const part = barSegments();
    return drawn.flatMap((r) => (r._xc == null ? [] : [of(r, part(r), { cat: r._xc, ...(groupedBars ? { slot: r.series } : {}) })]));
  };

  const { svg, seriesHatches, seriesPainted, seriesPaints, labelNotes, segmentLabelsDropped, labelsAt, labelsPast, tickValues, lineLabelRoom, markerRoom: drawnRoom } = assemblePlot({
    layers,
    ...(opts.lineLabelMargin != null ? { lineLabelMargin: opts.lineLabelMargin } : {}),
    ...(opts.plotLost != null ? { plotLost: opts.plotLost } : {}),
    ...(markerRoom ? { markerRoom } : {}),
    ...(opts.measureOnly ? { measureOnly: classNameSuffix === "probe" ? () => {} : opts.measureOnly } : {}),
    ...(paintedPx ? { paintedPx } : {}),
    ...(layers.rectFill || layers.painted ? { paintedMarks } : {}),
    ...(marksScale ? { dataMarks: { marks: tickMarks(layers, opts.stackOrder), x: marksScale, clipped: clipMarks } } : {}),
    ...(chartBars.length ? { chartBars } : {}),
    ...(calloutMarks ? { calloutMarks } : {}),
    ...(spec.overlays?.length ? { drawnTexts } : {}),
    ...(reserveOverlayLabels ? { reserveOverlayLabels } : {}),
    ...(gapLabels ? { referenceGapLabels: gapLabels } : {}),
    yDomain,
    yTicks,
    valueAffixes,
    xOpts,
    seriesNames,
    colors,
    spec,
    points: pointsForPlot,
    ...(xAxisDomain ? { xAxisDomain } : {}),
    width: opts.width,
    height,
    ...(opts.heightFromModel ? { heightFromModel: true } : {}),
    marginRight,
    document: opts.document,
    classNameSuffix,
    hooks: opts.hooks,
    ...(printedLabelDecimals != null ? { printedLabelDecimals } : {}),
    ...(opts.hideYAxisLabels ? { hideYAxisLabels: true } : {}),
    ...(opts.marginLeft != null ? { marginLeft: opts.marginLeft } : {}),
    ...(opts.paneFacetValue != null ? { paneFacetValue: opts.paneFacetValue } : {}),
    ...besidePane,
    ...(opts.pane && valueAxisIsX(spec) ? { rowGap } : {}),
  });

  if (segmentLabelsDropped) layers.segmentLabelsDropped = true;
  // The overlay labels are placed as Plot renders, which a layout that draws nothing never does.
  if (opts.measureOnly && classNameSuffix !== "probe" && overlayLabelsOnBins && opts.width != null && height != null) {
    const frame = { x0: opts.marginLeft ?? TBL_MARGIN_LEFT, x1: opts.width - (marginRight ?? TBL_MARGIN_RIGHT), y0: marginTop, y1: height - xOpts.marginBottom };
    for (const w of overlayLabelsOnBins(frame, opts.paneFacetValue)) opts.measureOnly(w);
  }

  // Bars start at their band, a histogram's at its first bin; lines, areas and dots wherever their data do.
  let ownTickRoom: TickRoom | undefined;
  const plates = opts.tickPlates === true;
  const printedTicks = (): string[] => yTicks.map(makeTickFormatter(yTicks, valueAffixes, spec.thousands_separator === true, valueAxisFormat(spec)));
  const drawnTicks = (): Array<{ value: number; text: string }> => printedTicks().flatMap((text, i) => (tickValues.includes(yTicks[i]!) ? [{ value: yTicks[i]!, text }] : []));
  const labelRoom = labelsAt && labelRoomOf(labelsAt.boxes, {
    horizontal: onItsSide, width: opts.width || UNSIZED_WIDTH, frame: labelsAt.frame, bars: labelsAt.bars, domain: yDomain, wrapped: labelWrapPx != null, pane: opts.paneFacetValue,
    ticks: opts.hideYAxisLabels || onItsSide ? [] : drawnTicks(),
    plate: plates ? PLATE_PAD_PX : 0,
  });
  if (!opts.hideYAxisLabels && drawsOverTicks(spec)) {
    const right = (opts.width || UNSIZED_WIDTH) - (marginRight ?? TBL_MARGIN_RIGHT);
    const margin = opts.marginLeft ?? TBL_MARGIN_LEFT;
    const bars = chartType === "bar" || chartType === "stacked" || chartType === "waterfall" || chartType === "histogram";
    const bins = dataInScope.flatMap((r) => (Number.isFinite(Number(r._x0)) ? [Number(r._x0)] : []));
    const { axis: _axis, label: _label, ...band } = { ...(xOpts.xPlotOpts ?? {}), ...(layers.xScaleOpts ?? {}) } as Record<string, unknown>;
    const x = adapter.xField === "_xc" ? (Array.isArray(band.domain) ? { band } : null) : xAxisDomain && xAxisDomain[1] > xAxisDomain[0] ? { domain: xAxisDomain } : null;
    if (!bars && x) {
      ownTickRoom = tickMarksRoom({
        marks: tickMarks(layers), ticks: drawnTicks(), yDomain, x, plates, clipped: clipMarks,
        frame: { x0: margin, x1: right, y0: layers.marginTop ?? TBL_MARGIN_TOP, y1: (height ?? UNSIZED_HEIGHT) - (layers.marginBottom ?? xOpts.marginBottom) },
      }) ?? undefined;
    }
    const firstBar = !bars
      ? null
      : chartType !== "histogram"
        ? firstBarOnBands(layers, (xOpts.xPlotOpts ?? {}) as Record<string, unknown>)
        : bins.length && xAxisDomain && xAxisDomain[1] > xAxisDomain[0]
          ? (from: number, to: number) => from + ((Math.min(...bins) - xAxisDomain[0]) / (xAxisDomain[1] - xAxisDomain[0])) * (to - from)
          : null;
    if (firstBar) {
      ownTickRoom = tickRoomOf(printedTicks(), firstBar, margin, right - margin, plates);
    }
  }

  return {
    svg,
    ...(ownTickRoom ? { tickRoom: ownTickRoom } : {}),
    ...(lineLabelRoom ? { lineLabelRoom } : {}),
    ...(labelRoom ? { labelRoom } : {}),
    ...(strayValues.length ? { strayValues } : {}),
    ...(labelsPast || xOpts.droppedTicks ? { labelsPast: [...(labelsPast ?? []), ...(xOpts.droppedTicks ? [listedTicksWarning(xOpts.droppedTicks, opts.paneFacetValue)] : [])] } : {}),
    seriesNames,
    paletteSeries: opts.paletteSeries ?? seriesNames,
    colors,
    valueAffixes,
    yDomain,
    ...(yDomainCollapsed ? { yDomainCollapsed } : {}),
    ...(hardDomainWithoutFallback
      ? { yDomainWithoutFallback: niceDomain(hardDomainWithoutFallback, tickCount) }
      : {}),
    ...(yNothingVisible ? { yNothingVisible: true as const } : {}),
    ...(axisInPx ? { axisInPx: true as const } : {}),
    ...(topLabelsPlaced ? { topLabelsPlaced: true as const } : {}),
    // Wrapped with the SAME tickLabel hook + ctx assemblePlot used internally for the in-frame
    // annotation label (valueTokenPrinter) — this is what buildLegendItems passes through as
    // pane.formatValue for a keyed annotation's LEGEND row token. Left un-wrapped, the two would
    // resolve `{value}` differently under a `tickLabel` hook: see annotation-legend.ts's invariant
    // comment on why that can never be allowed to happen.
    formatValue: valueTokenPrinter("line", spec, yTicks, valueAffixes, opts.hooks, printedLabelDecimals),
    dataInScope,
    ...(drawnRoom ? { markerRoom: drawnRoom } : {}),
    ...(gapLabels?.aside ? { gapRowLines: { rows: gapLabels.aside.rows, headerRows: gapLabels.aside.headerRows } } : {}),
    ...(xExtent ? { xDataExtent: xExtent } : {}),
    ...(xExtent ? { xScaleDomain: numericAxisDomain((svg as any).scale?.("x")?.domain) ?? xExtent } : {}),
    layers,
    labelNotes,
    seriesHatches,
    seriesPainted,
    seriesPaints,
    tooltipXParse: xOpts.tooltipXParse,
    tooltipXFormat: xOpts.tooltipXFormat,
    overlayTooltips,
  };
}
