// Figure-level orchestrator for small-multiples specs. Turns a spec carrying
// `small_multiples` into a multi-panel figure of N independent mini-SVGs laid out on a
// (col,row) grid. BOTH modes use the SAME per-pane composition (each pane is its own single
// frame with its own crosshair / dimming / selection). They differ only in the y-scale:
//   - per-pane: each pane computes its own y-domain (and shows its own y-tick labels).
//   - shared:   ALL panes use ONE y-domain (the union of the per-pane domains), and y-tick
//               LABELS show only on the leftmost column (col>0 panes hide them; gridlines +
//               plot area + left margin stay so panes remain aligned).
// BOTH modes support line/bar/stacked (each pane is an independent single frame, so grouped
// bars' own `fx` faceting never collides with the grid — the grid is CSS-composed).
import type { ChartSpec, ValueAffixes } from "../spec/types";
import { emptyPickerMessage } from "../spec/controls";
import { applyViewState, defaultViewState } from "../spec/view-state";
import type { ChartBar } from "./bar-clear";
import type { NetMode } from "../spec/bar-stack";
import { resolveColumns, isPreBinned, categoryOrderFor, SINGLE_SERIES_KEY } from "../spec/columns";
import { parseDate } from "../spec/parse-time";
import { ownValue } from "../spec/own-key";
import { isBlankTitle } from "./title-lines";
import { sectionKeyer, categoryText, rowsInSectionOrder } from "../spec/section-key";
import { isHorizontalDumbbell as isHorizontalDumbbellSpec } from "../spec/dumbbell-orientation";
import { figurePaneValues } from "../spec/panes";
import { pinnedXBounds } from "../spec/x-bounds";
import { horizontalPanes, horizontalPaneCount } from "../spec/facet-groups";
import { hasRowFilter, filterRowsBySelections, filteringSelections, resolveSelections, selectionCount, SELECTOR_COMBINATION_LIMIT } from "../spec/title";
import { histogramThresholds } from "./histogram-bin";
import { domainBounds, isReversedDomain } from "./scales";
import type { TidyRow } from "../data/index";
import type { PreparedRow, MarkLayers } from "./marks/index";
import { withBarValues, type StrayValue } from "./grouped-values";
import { renderPane, paneXValues, singleChartDrawsNetDots, singleChartNetTotalLines, singleChartGapHeaderPx, singleChartCallouts, shapeDomainOver, paneBars, paneValueExtent, histogramXDomain, applyMinPlotHeight, STATEMAP_NOT_A_PANE } from "./pane";
import type { MeasuringOptions, RenderOptions, PaneResult } from "./pane";
import type { MarkerRoom } from "./assemble-plot";
import { sharedMarkerRises } from "./marker-stack";
import { resolveAnnotations } from "../spec/annotations";
import { paneRowKeys, type PaneValue } from "./annotation-legend";
import { figureSeriesColors } from "./color-map";
import { buildLegendItems, buildSeriesKeyRows, buildShapeLegendItems } from "./legend-items";
import { endLabelsMarginRight } from "./marks/line";
import type { LegendItem, ShapeLegendItem } from "./legend-items";
import type { SharedXDomain } from "./x-adapter";
import { resolveValueAffixes, normalizeSpec } from "./util";
import {
  sharedPaneRowOrder,
  sharedPaneSeries,
  horizontalPanesGutter,
  horizontalPaneTitleDx,
  HPANE_GAP,
  type PaneRowOrder,
} from "./horizontal-panes";
import { dumbbellRowExtent } from "./marks/dumbbell-gap";
import { dumbbellCalloutRowPx } from "./callout-crowd";
import { CAP_EM, DESCENDER_EM } from "./callout-placement";
import { NET_DOT_ROW_PX } from "./marks/stacked";
import { rowBandGeometry, sectionHeaderRoom, HBAND_PADDING_INNER, VBAND_PADDING_INNER, VBAND_PADDING_OUTER } from "./marks/category-band";
import type { ValueLabelNote } from "./label-ink";
import { horizontalLeftGutter, labelLineCount, wrapToWidth, GUTTER_TEXT_PAD, FACETED_CAT_LABEL_PX, bandLabelMode, bandLabelMarginBottom, sectionGapPx, SECTION_LABEL_INDENT, valueTickExtraPx } from "./axes";
import type { BandLabelMode } from "./axes";
import { TBL, TBL_MARGIN_LEFT, TBL_MARGIN_RIGHT, SHARED_LABELLESS_MARGIN_LEFT, TBL_VALUE_LABEL } from "./theme";
import type { LabelRoom } from "./label-room";
import { withTickRoom, type TickRoom } from "./tick-room";
import { hasPaneFormats, paneSpec } from "../spec/pane-formats";
import { withLineLabelRoom, type LineLabelRoom } from "./line-label";
import { seriesKeys, type SeriesPaint } from "./series-key";
import type { OverlayTooltipLine } from "./overlays";


type PaneValueFormat = { spec: ChartSpec; format: (v: number) => string };
/** How `panes` print a value on their axes, one entry per distinct format, each its first pane's: two panes of one
 *  format can print other decimals (their ticks'), and that is no other value. */
function valueFormats(panes: readonly string[], of: ReadonlyMap<string, PaneValueFormat>): PaneValueFormat[] {
  const first = new Map<string, PaneValueFormat>();
  for (const pane of panes) {
    const f = of.get(pane);
    if (!f) continue;
    const s = f.spec;
    const key = JSON.stringify([s.value_prefix ?? "", s.value_suffix ?? "", s.thousands_separator === true, s.axis_units ?? null, s.axis_decimals ?? null]);
    if (!first.has(key)) first.set(key, f);
  }
  return [...first.values()];
}

/** Whether a horizontal chart's marker labels may take room above its rows, which only a render tells: it has one at
 *  `top`. One alone is enough, when it has more than one line and rises off the first bar. */
export function mayLiftRows(spec: ChartSpec): boolean {
  return resolveAnnotations(spec).xAxis.some((m) => m.label && (m.labelPosition ?? "top") === "top");
}

/** Default grid-column count for `n` panes: ≈ ceil(sqrt(n)), capped at 4. */
function defaultColumns(n: number): number {
  return Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n))));
}

// Horizontal-bar height model (computeChartHeight and the PNG export). A horizontal bar chart grows with the number of category band SLOTS so the bars stay
// legible and the rows aren't cramped; the stakeholder blessed very tall horizontals.
/** Per-bar vertical budget (px): a grouped category reserves this PER SERIES, a single/stacked
 *  category reserves one. Tuned for legible-but-compact rows in tall horizontal charts. */
export const HORIZONTAL_PX_PER_BAR = 22;
/** Top/bottom margins + value-axis label row + a little slack. */
export const HORIZONTAL_CHROME_PX = 80;
/** Extra top margin reserved for a sectioned chart's first section header (sits above the first bar). */
export const SECTION_HEADER_TOP_PX = 16;
/** Estimated wrapped-label line height (px), sized for the faceted category-label font. */
const HORIZONTAL_LABEL_LINE_PX = 16;
/** A row-sized chart whose chrome-estimate height (horizontalBarHeight) is at least this keeps
 *  that height, byte for byte: these are the charts the old 400px floor never touched, every one
 *  already published among them. A shorter one is fitted to its rendered row band instead
 *  (fitRowsHeight), so its rows sit at exactly the slot pitch rather than spreading the estimate's
 *  spare chrome over a few rows. */
const CHROME_ESTIMATE_KEPT_PX = 400;

/** The chrome-estimate height (px) of a horizontal bar chart: each category band
 *  slot is tall enough for its bars (grouped → nSeries bars) OR its wrapped label, whichever is
 *  taller; each section break adds the fixed section gap; HORIZONTAL_CHROME_PX covers the rest
 *  (generously — the real margins are about half of it). */
export function horizontalBarHeight(opts: {
  nCategories: number;
  nSeries: number;
  grouped: boolean;
  /** Section breaks (sections − 1): each adds `sectionGapPx()`, not a band slot. */
  nSectionBreaks: number;
  maxLabelLines: number;
  /** The least a row may be, for what is drawn on it (calloutRowPx). */
  rowPx?: number;
  /** Extra top-margin px (sectioned charts reserve room for the first section header). */
  extraTopPx?: number;
}): number {
  const { nCategories, nSeries, grouped, nSectionBreaks, maxLabelLines, extraTopPx = 0 } = opts;
  // Uniform band → every category slot is the same height; size it to the taller of the bar budget
  // and the wrapped-label budget so neither is clipped.
  const slotPx = Math.max(opts.rowPx ?? 0, rowSlotPx(grouped ? Math.max(1, nSeries) : 1, maxLabelLines));
  // The rows get at least as much as the gaps, so the render never shrinks a gap at this height
  // (axes.ts fittedSectionGapPx).
  const gapsPx = Math.max(0, nSectionBreaks) * sectionGapPx();
  const inner = Math.max(nCategories * slotPx, gapsPx) + gapsPx;
  return Math.round(inner + HORIZONTAL_CHROME_PX + extraTopPx);
}

type RowBand = { margins: number; inner: number; outer: number };

/** Plot's band-step divisor for `nRows` rows (rowBandGeometry). */
const bandSteps = (nRows: number, band: RowBand): number => Math.max(1, nRows - band.inner + 2 * band.outer);

/** The rows px at which a band of `nRows` rows renders exactly `pitch` (whole) px apart: the step
 *  is then under a px over `pitch` and wastes under a px in all, so Plot rounds it down to it. */
function rowsPxAtPitch(pitch: number, nRows: number, band: RowBand): number {
  return Math.ceil(pitch * bandSteps(nRows, band) - 1e-9);
}

/** Height of a row-sized chart. `estimate` (horizontalBarHeight) is kept from
 *  CHROME_ESTIMATE_KEPT_PX up; below that the height is the real margins + the section gaps +
 *  exactly `slotPx` per row, the rows taking at least as much as the gaps (as horizontalBarHeight). */
function fitRowsHeight(estimate: number, nRows: number, slotPx: number, gapsPx: number, band: RowBand): number {
  if (estimate >= CHROME_ESTIMATE_KEPT_PX) return estimate;
  return band.margins + gapsPx + Math.max(rowsPxAtPitch(slotPx, nRows, band), gapsPx);
}

/** The row slot (px) of a row-sized chart: one bar budget per bar in a category (a grouped bar has
 *  nSeries, a stack or dumbbell one), or the wrapped-label budget, whichever is taller. */
function rowSlotPx(barsPerCat: number, maxLabelLines: number): number {
  return Math.max(barsPerCat * HORIZONTAL_PX_PER_BAR, Math.max(1, maxLabelLines) * HORIZONTAL_LABEL_LINE_PX + 6);
}

/** The floors of a FITTED row slot (horizontalBarChartHeight's `maxHeight`, a framed export's
 *  `fitRows`), which compresses the pitch toward these and never past them.
 *
 *  Per label line: HORIZONTAL_LABEL_LINE_PX, without rowSlotPx's 6px pad. A wrapped label's lines
 *  are drawn 1em (FACETED_CAT_LABEL_PX, 13px) apart, so 16px a line still leaves 3px clear between
 *  neighbouring labels. With the pad, a one-line label's floor would be 22px, the unfitted pitch
 *  itself, and no single-series chart could be fitted at all. */
export const FIT_LABEL_LINE_PX = HORIZONTAL_LABEL_LINE_PX;
/** Per bar: a bar at least as thick as its value label is tall (TBL_VALUE_LABEL.fontSize), so labels
 *  beside neighbouring bars cannot overlap. A bar is the slot less the band's inner padding
 *  (HBAND_PADDING_INNER), and a grouped row splits its slot among its bars: 12 / 0.8 = 15px a bar. */
export const FIT_MIN_PX_PER_BAR = Math.ceil(TBL_VALUE_LABEL.fontSize / (1 - HBAND_PADDING_INNER));

/** Clear space a fitted row keeps between its own marks and its neighbours' (px): what the label floor
 *  leaves between neighbouring one-line labels, 16px a line less the 13px font. */
export const FIT_ROW_CLEAR_PX = FIT_LABEL_LINE_PX - FACETED_CAT_LABEL_PX;

/** The pitch (px) a row-sized chart's per-row MARKS need beyond its bars and labels, or 0: a horizontal
 *  dumbbell's dots, connector and lifted gap labels (dumbbellRowExtent), and a stack's net dot when it draws
 *  one (pane.ts singleChartDrawsNetDots: the renderer's own row prep, series scope and predicate). Each row's marks are centred on the row, so a row needs its own reach above
 *  the centre plus the reach below the centre of the row before it, plus FIT_ROW_CLEAR_PX. */
function rowMarksPx(spec: ChartSpec, rows: TidyRow[], gapLabelsLifted = false): number {
  if (isHorizontalDumbbellSpec(spec)) {
    const { above, below } = dumbbellRowExtent(spec, gapLabelsLifted);
    return Math.ceil(above + below + FIT_ROW_CLEAR_PX);
  }
  if (singleChartDrawsNetDots(spec, rows)) return Math.ceil(NET_DOT_ROW_PX + FIT_ROW_CLEAR_PX);
  return netTotalRowPx(spec, [rows]);
}

/** The row pitch (px) a horizontal stack's net totals of several lines need, so that a block centred on its row
 *  reaches neither a neighbouring row's bar nor its total, or 0: a line's height each, plus FIT_ROW_CLEAR_PX. */
function netTotalRowPx(spec: ChartSpec, rowSets: TidyRow[][]): number {
  const lines = Math.max(1, ...rowSets.map((rows) => singleChartNetTotalLines(spec, rows)));
  return lines > 1 ? lines * TBL_VALUE_LABEL.fontSize + FIT_ROW_CLEAR_PX : 0;
}

/** The row pitch (px) a horizontal dumbbell needs for the callouts the engine places on it (none with their
 *  own `dx`, `dy` or `position`), measured on the labels as printed, or 0: a label that cannot stand past its dot goes over or under it
 *  (callout-crowd.ts dumbbellSpots). Whether one must depends on the width, which the live height does not
 *  have, so the room is kept for every such chart, live and exported alike. A chart fitted to a frame gives it
 *  up as far as the frame needs (rowSizedHeight). */
function calloutRowPx(spec: ChartSpec, rows: TidyRow[], nRows: number): number {
  if (!isHorizontalDumbbellSpec(spec) || !spec.annotations?.points?.length) return 0;
  const placed = singleChartCallouts(spec, rows).filter(({ point: p }) => p.dx == null && p.dy == null && p.position == null);
  if (!placed.length) return 0;
  const lines = Math.max(...placed.map(({ point: p, label }) => (p.maxWidth != null ? wrapToWidth(label, p.maxWidth, TBL.size.annotation) : label).split("\n").length));
  return dumbbellCalloutRowPx(lines, TBL.size.annotation, CAP_EM + DESCENDER_EM, dumbbellRowExtent(spec).above, nRows, FIT_ROW_CLEAR_PX);
}

/** The smallest row slot (px) a fitted chart may compress to (FIT_LABEL_LINE_PX, FIT_MIN_PX_PER_BAR,
 *  and the row's own marks, rowMarksPx). */
function minRowSlotPx(barsPerCat: number, maxLabelLines: number, marksPx: number): number {
  return Math.max(barsPerCat * FIT_MIN_PX_PER_BAR, Math.max(1, maxLabelLines) * FIT_LABEL_LINE_PX, marksPx);
}

/** A row-sized chart of `natural` height fitted under `maxHeight` by compressing its row pitch only:
 *  margins and section gaps keep their size. A chart that already fits is unchanged (never
 *  expanded). The rows never compress below `minSlotPx` (Plot rounds a fractional step down to whole
 *  px, and the floor is whole, so the rendered pitch is at least the floor) nor below the gaps' total
 *  (as fitRowsHeight); when that floor binds, the height is the floor's and exceeds `maxHeight`. */
function fitRowsUnder(
  natural: number,
  maxHeight: number,
  nRows: number,
  minSlotPx: number,
  gapsPx: number,
  band: RowBand,
): number {
  if (natural <= maxHeight) return natural;
  const floorPx = band.margins + gapsPx + Math.max(rowsPxAtPitch(minSlotPx, nRows, band), gapsPx);
  return Math.min(natural, Math.max(maxHeight, floorPx));
}

/** The on-screen height (px) of a single chart whose height does not follow its content. */
export const FIXED_CHART_HEIGHT = 400;

/** Whether a chart's height grows with its category rows: horizontal bar/stacked, and a horizontal
 *  dumbbell (orientation omitted included). The one predicate the live mount (computeChartHeight)
 *  and the PNG export (buildExportSvg) both ask, so the two cannot drift apart. With `columns.facet`
 *  a horizontal bar or stack is horizontal panes, each pane sized by horizontalPanesHeight; a
 *  horizontal dumbbell rejects `columns.facet` (spec/facet-groups.ts). */
export function growsWithRows(spec: ChartSpec): boolean {
  return (
    ((spec.chartType === "bar" || spec.chartType === "stacked") && spec.orientation === "horizontal") ||
    isHorizontalDumbbellSpec(spec)
  );
}

/** Intrinsic px height of a SINGLE chart whose height grows with its rows (`growsWithRows`:
 *  horizontal bar/stacked or horizontal dumbbell — a dumbbell is never grouped, so it sizes like a
 *  single-series bar). Single source of truth shared by the live mount (computeChartHeight) and the
 *  PNG export (buildExportSvg), so per-row height, section-gap reservation and the export frame
 *  all agree. No floor but the spec's own: a chart with few rows is short, its rows at the slot
 *  pitch (fitRowsHeight), unless `min_plot_height` raises its plot area. Caller must confirm
 *  `growsWithRows(spec)` before calling.
 *
 *  `maxHeight` (a framed export's `fitRows`; the live mount never passes it) compresses the row
 *  pitch of a chart taller than it so the chart is exactly `maxHeight` tall, down to the floor of
 *  minRowSlotPx (fitRowsUnder). It never makes a chart taller; `min_plot_height` still can.
 *  `gapLabelsLifted` (dumbbell.ts, read from a render at the drawn width) has that floor clear a
 *  dumbbell's gap labels above their rows. */
export function horizontalBarChartHeight(spec: ChartSpec, rows: TidyRow[], opts: { maxHeight?: number; gapLabelsLifted?: boolean } = {}): number {
  spec = normalizeSpec(spec);
  const cols = resolveColumns(spec, rows);
  rows = inSectionOrder(spec, cols, rows);
  const keyOf = rowCategoryKey(rows, cols);
  const categories = orderedCategories(rows, keyOf, spec);
  const series = new Set<string>();
  for (const r of rows) {
    const s = cols.series ? (r[cols.series] as string) : "";
    if (s) series.add(s);
  }
  const nSeries =
    spec.series_order && spec.series_order.length ? spec.series_order.length : Math.max(1, series.size);
  const nSections = cols.section ? countSections(rows, keyOf, cols.section, spec, categories) : 0;
  return rowSizedHeight(spec, [rows], { categories, nSeries, nSections, indented: Boolean(cols.section) }, opts);
}

/** The height (px) of every pane of a horizontal-panes figure (renderFigure, which the live mount and
 *  the PNG export draw through): a row-sized chart of ONE pane's rows, the figure's shared rows
 *  (`order`, horizontal-panes.ts sharedPaneRowOrder) at that chart's pitch. Not multiplied by the
 *  panes: they sit side by side. A grouped row holds one bar per series of `sharedPaneSeries` (a blank
 *  series cell's series "" included, as the panes draw it, where horizontalBarChartHeight counts only
 *  named series), so a figure whose panes are coloured by their facet sizes one bar a row, never one
 *  per pane. The spec's
 *  `min_plot_height` floors each pane's plot area (horizontalBarChartHeight's floor), and `maxHeight`
 *  fits the rows as it does there, down to a floor that clears the row marks of EVERY drawn pane (a
 *  pane with negatives may draw net dots where the leftmost draws none). */
export function horizontalPanesHeight(
  spec: ChartSpec,
  rows: TidyRow[],
  order: PaneRowOrder,
  opts: { maxHeight?: number } = {},
): number {
  spec = normalizeSpec(spec);
  const cols = resolveColumns(spec, rows);
  const facet = cols.facet as string;
  const paneValues = figurePaneValues(spec, rows, facet);
  const first = paneValues[0] ?? "";
  const paneRows = paneValues.map((v) => inSectionOrder(spec, cols, rows.filter((r) => (r[facet] as string) === v)));
  const sectionOf = order.sectionOf;
  const nSections = sectionOf ? new Set(order.categories.map((c) => sectionOf.get(c))).size : 0;
  return rowSizedHeight(
    spec,
    paneRows,
    {
      categories: order.categories,
      nSeries: Math.max(1, sharedPaneSeries(spec, rows, first).length),
      nSections,
      indented: Boolean(cols.section),
    },
    opts,
  );
}

/** The height (px) the figure's section headers add to every pane of horizontal panes `width` px wide:
 *  the lines past the first of a header too long for that width (category-band.ts sectionHeaderRoom). */
function sectionHeadersPx(spec: ChartSpec, order: PaneRowOrder, width: number): number {
  if (!order.sectionOf) return 0;
  const sections = [...new Set(order.categories.map((c) => order.sectionOf!.get(c) ?? ""))];
  const room = sectionHeaderRoom(sections.map((s) => ownValue(spec.section_labels, s) ?? s), width);
  return room.top + room.gap * (sections.length - 1);
}

/** The row-sized height model over a chart's drawn rows (`categories`, in order), `nSeries` bars to a
 *  grouped bar's row and `nSections` sections; `indented` when its labels sit under section headers.
 *  `rowSets` are the rows of each chart drawn at this height (one, or each horizontal pane's), read only
 *  for the fitted floor, which clears the widest-reaching row marks among them (rowMarksPx). */
function rowSizedHeight(
  spec: ChartSpec,
  rowSets: TidyRow[][],
  shape: { categories: string[]; nSeries: number; nSections: number; indented: boolean },
  opts: { maxHeight?: number; gapLabelsLifted?: boolean },
): number {
  const { categories, nSeries, nSections } = shape;
  const nCats = Math.max(1, categories.length);
  const grouped = spec.chartType === "bar" && nSeries > 1;
  // Sectioned labels are indented; the gutter grows by the indent, so the text width is unchanged.
  const indent = shape.indented ? SECTION_LABEL_INDENT : 0;
  const gutter = horizontalLeftGutter(categories, { fontSize: FACETED_CAT_LABEL_PX, indent });
  const maxLabelLines = categories.reduce(
    (m, c) => Math.max(m, labelLineCount(categoryText(c), gutter - GUTTER_TEXT_PAD - indent, FACETED_CAT_LABEL_PX)),
    1,
  );
  const nSectionBreaks = Math.max(0, nSections - 1);
  // A dumbbell's gap-column header taller than the top margin adds the difference, not squeezed rows.
  const minTop = Math.max(0, ...rowSets.map((rows) => singleChartGapHeaderPx(spec, rows)));
  const tickExtra = valueTickExtraPx(spec);
  const band = rowBandGeometry(spec.chartType, spec.x_axis_ticks, nSections > 0, minTop, tickExtra);
  // What a gap-column header and value ticks of several lines add to the margins.
  const extraMarginPx = band.margins - rowBandGeometry(spec.chartType, spec.x_axis_ticks, nSections > 0).margins;
  const rowPx = Math.max(calloutRowPx(spec, rowSets.flat(), nCats), netTotalRowPx(spec, rowSets));
  const estimate = horizontalBarHeight({
    rowPx,
    nCategories: nCats,
    nSeries,
    grouped,
    nSectionBreaks,
    maxLabelLines,
    extraTopPx: (nSections > 0 ? SECTION_HEADER_TOP_PX : 0) + extraMarginPx,
  });
  const barsPerCat = grouped ? nSeries : 1;
  const gapsPx = nSectionBreaks * sectionGapPx();
  const natural = fitRowsHeight(estimate, nCats, Math.max(rowPx, rowSlotPx(barsPerCat, maxLabelLines)), gapsPx, band);
  // `min_plot_height` (renderPane leaves a row-sized chart to this model): the plot area is the
  // height less the band's margins, the ones its builder hands assemblePlot. It wins over `maxHeight`.
  const floored = (h: number): number => applyMinPlotHeight(h, band.margins, 0, spec.min_plot_height);
  if (opts.maxHeight === undefined) return floored(natural);
  // Not `rowPx`: the frame wins over a callout's room, whose label then takes its least bad place.
  const marksPx = Math.max(0, ...rowSets.map((rows) => rowMarksPx(spec, rows, opts.gapLabelsLifted)));
  return floored(fitRowsUnder(natural, opts.maxHeight, nCats, minRowSlotPx(barsPerCat, maxLabelLines, marksPx), gapsPx, band));
}

/** Per-pane px height for a small-multiples figure — the single source of truth shared by the live
 *  figure mount (render-live) and the PNG export (export-png), so the two can't drift (the export
 *  previously omitted waterfall's taller pane, squashing it to 240). Fixed by chart type, except that
 *  horizontal panes are row-sized (horizontalPanesHeight) and need the `rows`. A horizontal dumbbell is
 *  never a figure (`columns.facet` is rejected on it), so a dumbbell pane here is a vertical one. */
export function figurePaneHeight(spec: ChartSpec, rows?: TidyRow[]): number {
  if (horizontalPanes(spec)) {
    if (!rows) throw new Error("figurePaneHeight: horizontal panes are sized to their rows; pass the rows.");
    return horizontalPanesHeight(spec, rows, sharedPaneRowOrder(spec, rows));
  }
  if (spec.chartType === "waterfall") return 420;
  if (spec.chartType === "dotplot" || spec.chartType === "bar" || spec.chartType === "stacked" || spec.chartType === "dumbbell") return 320;
  return 240;
}

/** Each raw row's category key, as renderPane's row prep assigns it (spec/section-key.ts): section +
 *  category when a label repeats across sections, else the category. Height and gutter sizing
 *  count rows by this key, so a repeated label is counted once per section, as it is drawn. */
function rowCategoryKey(rows: TidyRow[], cols: { x: string; section?: string | null }): (r: TidyRow) => string {
  const sectionField = cols.section;
  if (!sectionField) return (r) => (r[cols.x] as string) ?? "";
  return sectionKeyer(rows, (r) => r[cols.x] as string, (r) => r[sectionField] as string);
}

/** `rows` without those of a section `section_order` leaves out, as a pane's row prep drops them. */
function inSectionOrder(spec: ChartSpec, cols: { section?: string | null }, rows: TidyRow[]): TidyRow[] {
  const sectionField = cols.section;
  return rowsInSectionOrder(rows, spec.section_order, sectionField ? (r) => r[sectionField] as string : null);
}

/** Count the distinct sections present (filtered + ordered by section_order, else encounter order)
 *  — one more than the number of fixed section gaps a sectioned horizontal axis opens. */
function countSections(
  rows: TidyRow[],
  keyOf: (r: TidyRow) => string,
  sectionField: string,
  spec: ChartSpec,
  categories: string[],
): number {
  const sectionOf = new Map<string, string>();
  for (const r of rows) {
    const cat = keyOf(r);
    const sec = r[sectionField] as string;
    if (cat && sec != null && !sectionOf.has(cat)) sectionOf.set(cat, sec);
  }
  const present = new Set<string>();
  for (const c of categories) present.add(sectionOf.get(c) ?? "");
  if (spec.section_order && spec.section_order.length) {
    return spec.section_order.filter((s) => present.has(s)).length;
  }
  return present.size;
}

/** A row-sized chart's category (band) values in render order, for its gutter and height: x_order
 *  first when set, then data-encounter order. */
function orderedCategories(rows: TidyRow[], keyOf: (r: TidyRow) => string, spec: ChartSpec): string[] {
  const seen: string[] = [];
  const set = new Set<string>();
  for (const r of rows) {
    const v = keyOf(r);
    if (v != null && v !== "" && !set.has(v)) {
      set.add(v);
      seen.push(v);
    }
  }
  const order = categoryOrderFor(spec);
  if (order && order.length) {
    const rank = new Map(order.map((c, i) => [c, i] as const));
    const rankOf = (c: string): number => rank.get(categoryText(c)) ?? order.length;
    seen.sort((a, b) => rankOf(a) - rankOf(b));
  }
  return seen;
}

/** SHARED-mode small-multiples per-row width math (the single source of truth, reused by the
 *  live grid and the PNG export). Given the TOTAL inner grid width `availW` (the width the row
 *  of panes spans, minus inter-column gaps already accounted for by the caller), the column
 *  count and the inter-column gap, compute:
 *   - `colWidths[c]`: each column's OUTER width — the leftmost (labeled) column is wider (it
 *     carries the full TBL_MARGIN_LEFT label gutter), the label-less columns are narrower (they
 *     only reserve SHARED_LABELLESS_MARGIN_LEFT);
 *   - `marginLeft[c]`: the per-column left margin (TBL_MARGIN_LEFT for col 0, the small margin
 *     otherwise) to thread into renderPane.
 *
 *  Width identity, where `dataW` is the inner DATA/plot width, IDENTICAL for every column when
 *  unweighted (so the series renders at the same apparent width in every pane):
 *    dataW    = (availW − LM − (C−1)·lm − C·R − (C−1)·G) / C
 *    colW[0]  = dataW + LM + R
 *    colW[c>0]= dataW + lm + R
 *  For C=1 there is no label-less column, so dataW = availW − LM − R.
 *  The colWidths sum to availW − (C−1)·G (i.e. they tile the row exactly, leaving the gaps). */
export function sharedColumnWidths(
  availW: number,
  columns: number,
  gap: number,
  leftMargin: number = TBL_MARGIN_LEFT,
  weights?: number[],
): { colWidths: number[]; marginLeft: number[] } {
  // The leftmost (labeled) column's left margin: the y-label gutter (TBL_MARGIN_LEFT) unless the
  // caller passes another.
  const LM = leftMargin;
  const lm = SHARED_LABELLESS_MARGIN_LEFT;
  const R = TBL_MARGIN_RIGHT;
  const C = Math.max(1, columns);
  // Total DATA width the row's columns share (after the left gutter, per-column right margins and
  // inter-column gaps). Split it by `weights` (default all-ones ⇒ equal ⇒ byte-identical to before).
  const totalDataW =
    C === 1 ? availW - LM - R : availW - LM - (C - 1) * lm - C * R - (C - 1) * gap;
  const w = weights && weights.length === C ? weights : Array.from({ length: C }, () => 1);
  const sumW = w.reduce((a, b) => a + (b > 0 ? b : 0), 0) || C;
  const colWidths: number[] = [];
  const marginLeft: number[] = [];
  for (let c = 0; c < C; c++) {
    const isLeft = c === 0;
    const ml = isLeft ? LM : lm;
    const dataW = (totalDataW * Math.max(0, w[c] as number)) / sumW;
    marginLeft.push(ml);
    colWidths.push(dataW + ml + R);
  }
  return { colWidths, marginLeft };
}

/** PER-PANE-mode column widths. Unlike shared mode, EVERY pane draws its own y-axis, so every
 *  column reserves the full label gutter (TBL_MARGIN_LEFT) — not just col 0. The inner DATA width
 *  is split among the columns by `weights` (default all-ones ⇒ equal). Columns tile `availW`
 *  exactly, leaving the inter-column gaps:
 *    totalDataW = availW − C·LM − C·R − (C−1)·G
 *    colW[c]    = totalDataW·(w[c]/Σw) + LM + R
 *  For C=1 there is a single column: colW[0] = availW. */
export function perPaneColumnWidths(
  availW: number,
  columns: number,
  gap: number,
  weights?: number[],
  LM: number = TBL_MARGIN_LEFT,
): { colWidths: number[] } {
  const R = TBL_MARGIN_RIGHT;
  const C = Math.max(1, columns);
  const totalDataW = availW - C * LM - C * R - (C - 1) * gap;
  const w = weights && weights.length === C ? weights : Array.from({ length: C }, () => 1);
  const sumW = w.reduce((a, b) => a + (b > 0 ? b : 0), 0) || C;
  const colWidths: number[] = [];
  for (let c = 0; c < C; c++) {
    const dataW = (totalDataW * Math.max(0, w[c] as number)) / sumW;
    colWidths.push(dataW + LM + R);
  }
  return { colWidths };
}

/** A pane's identity + its standalone SVG and per-pane interaction metadata. BOTH modes
 *  populate every field the same way (each pane is its OWN single-frame SVG with its own
 *  crosshair / dimming / selection); shared mode only forces a common y-domain and hides the
 *  y-tick labels on non-leftmost columns. */
export interface FigurePane {
  value: string;
  title: string;
  /** The line under its title (`pane_subtitles`); unset for none. */
  subtitle?: string;
  /** This pane's standalone SVG. */
  svg?: SVGSVGElement;
  /** Its value labels no ink reads under (label-ink.ts valueLabelWarnings); unset for none. */
  labelNotes?: ValueLabelNote[];
  /** What its levels run into (label-room.ts); unset where it draws none. */
  labelRoom?: LabelRoom;
  /** As PaneResult.labelsPast. */
  labelsPast?: string[];
  /** As PaneResult.strayValues. */
  strayValues?: StrayValue[];
  /** The room its value ticks need beside its bars (tick-room.ts); unset where it draws none of either. */
  tickRoom?: TickRoom;
  /** The right margin its horizontal reference lines' labels need beside its bars (line-label.ts). */
  lineLabelRoom?: LineLabelRoom;
  /** Rows actually rendered in this pane (series-filtered), for the crosshair. */
  dataInScope?: PreparedRow[];
  /** This pane's series → resolved color map. */
  colors?: Map<string, string>;
  /** This pane's resolved series order. */
  seriesOrder?: string[];
  /** This pane's dashed series. */
  dashedNames?: Set<string>;
  /** This pane's value prefix/suffix. Every pane resolves the same chart-level fields, so these
   *  are identical across a figure; kept per-pane because each pane renders independently. */
  valueAffixes?: ValueAffixes;
  /** This pane's x-value parse/format for the crosshair. */
  tooltipXParse?: (v: string) => number;
  tooltipXFormat?: (v: number) => string;
  /** Scatter panes: the symbol scale THIS pane's marks were drawn with, and its rows in marker
   *  order. Both are per-pane on purpose — a pane's shape domain is filtered to the values in its
   *  own scope, so a figure-level scale would assign a different symbol to the same value in
   *  different panes. */
  symbolScale?: { domain: string[]; range: string[] } | undefined;
  shapeIsSeries?: boolean;
  pointOrder?: PreparedRow[];
  /** Stacked panes: mirrors MarkLayers.netMode — line/bar panes leave this undefined. */
  netMode?: NetMode;
  /** Stacked panes: visual top→bottom stack order, for the band crosshair's
   *  Total/series ordering. Line/bar panes leave this undefined. */
  legendVisualOrder?: string[];
  /** `overlays[].tooltip: true` lines that draw in THIS pane — see PaneResult.overlayTooltips.
   *  Per-pane because `facet` scoping and the pane's own x-domain both decide it. */
  overlayTooltips?: OverlayTooltipLine[];
  /** This pane's key row per series, INCLUDING the ones the figure legend suppresses — a
   *  single-series figure draws no legend but still tooltips. Per-pane, not figure-level, because
   *  per-pane mode resolves colours independently. See legend-items.ts buildSeriesKeyRows. */
  seriesKeyRows?: LegendItem[];
  /** Horizontal panes only: the figure's row order (category keys, top to bottom), the same in every
   *  pane (horizontal-panes.ts sharedPaneRowOrder). Undefined on every other figure. */
  rowOrder?: string[];
  /** Horizontal panes with sections only: each `rowOrder` key's section (raw value), the figure's one
   *  assignment (sharedPaneRowOrder.sectionOf), the same in every pane. Undefined otherwise. */
  rowSectionOf?: Map<string, string>;
  /** Horizontal panes only: the x (px) within the pane's cell where its title starts, the pane's plot
   *  edge: the label column's width in the leftmost pane, the label-less margin in the others.
   *  Undefined on every other figure. */
  titleDx?: number;
}

export interface FigureRenderResult {
  mode: "shared" | "per-pane";
  panes: FigurePane[];
  /** What it left out or could not place of its levels: why (label-room.ts). */
  labelWarnings?: string[];
  columns: number;
  rows: number;
  /** The per-column OUTER pixel widths (length === `columns`) the panes were rendered at. SHARED
   *  mode: always set — col 0 carries the y-label gutter and col>0 do not, the inner data width
   *  split equally or by `pane_widths`. With equal weights, col 0 is wider by its label gutter;
   *  with unequal `pane_widths` any column can be the widest (e.g. `[1, 7]` on a 920px row with a
   *  20px gap: 162.75 / 737.25). PER-PANE mode: set only with a non-"equal" `pane_widths`
   *  (perPaneColumnWidths, every column keeping its own label gutter); undefined otherwise (equal
   *  `1fr` columns). The live grid sets `grid-template-columns` to these px widths and the PNG
   *  export places each pane in a cell of this width. */
  columnWidths?: number[];
  /** Horizontal panes only: each pane's px height (length === panes.length), one value for every
   *  pane, since they sit side by side: horizontalPanesHeight, or the caller's `height`. Undefined on
   *  every other figure, whose panes take the caller's height. */
  paneHeights?: number[];
  legendItems: LegendItem[] | null;
  /** Point-chart figures with dual color/shape encoding: the SHAPE legend rows (else null). */
  shapeLegendItems?: ShapeLegendItem[] | null;
  colorLegendTitle?: string;
  shapeLegendTitle?: string;
  seriesLabels: Record<string, string>;
  // Fields render-live / export read (mirrors RenderResult's interaction surface).
  colors: Map<string, string>;
  seriesOrder: string[];
  dashedNames: Set<string>;
  valueAffixes: ValueAffixes;
  xAxisTitle: string | null;
  dataInScope: PreparedRow[];
  tooltipXParse?: (v: string) => number;
  tooltipXFormat?: (v: number) => string;
  /** Visual top-to-bottom stack order of the interactive series (stacked panes only; line
   *  panes leave this undefined). Mirrors RenderResult.legendVisualOrder. */
  legendVisualOrder?: string[];
  /** Stacked panes only; line panes leave this undefined. Mirrors RenderResult.netMode. */
  netMode?: NetMode;
}

/** `series` (a figure's series list) narrowed to the ones `rows` carry, in `series`' order. */
function seriesPresentIn(series: string[], rows: TidyRow[], seriesCol: string | null | undefined): string[] {
  const present = new Set(rows.map((r) => (seriesCol ? (r[seriesCol] ?? "") : SINGLE_SERIES_KEY)));
  return series.filter((s) => present.has(s));
}

/** A horizontal-panes figure's layout, decided once over the rows it draws: the one row order, the
 *  label column's width and each pane's series (horizontal-panes.ts). */
function horizontalPanesLayout(
  spec: ChartSpec,
  rows: TidyRow[],
): { order: PaneRowOrder; gutter: number; series: (paneValue: string) => string[] } {
  const order = sharedPaneRowOrder(spec, rows);
  return { order, gutter: horizontalPanesGutter(spec, order), series: (v) => sharedPaneSeries(spec, rows, v) };
}

/** Whether a figure's panes share one x range: every continuous axis, in both modes, unless
 *  `small_multiples.x_range: per-pane` asks for each pane's own. A categorical axis keeps each
 *  pane's own categories (panes may legitimately hold different ones), and a histogram already
 *  shares its bin edges (`figureBinThresholds`). */
function sharesXRange(spec: ChartSpec): boolean {
  if (spec.small_multiples?.x_range === "per-pane") return false;
  return spec.xAxisType !== "categorical" && spec.chartType !== "histogram";
}

/** The x range every pane is drawn over: the union of the probes' own ranges, so no pane loses a
 *  point, marker or band it would have drawn alone. Undefined when no probe has a continuous x. */
function figureSharedX(probes: PaneResult[]): SharedXDomain | undefined {
  const union = (spans: Array<[number, number] | undefined>): [number, number] | undefined => {
    const present = spans.filter((s): s is [number, number] => s != null);
    if (!present.length) return undefined;
    return [Math.min(...present.map((s) => s[0])), Math.max(...present.map((s) => s[1]))];
  };
  const data = union(probes.map((p) => p.xDataExtent));
  const scale = union(probes.map((p) => p.xScaleDomain));
  return data && scale ? { data, scale } : undefined;
}

/** `x_ticks: data` in small multiples: every pane's x values together, so every pane draws the same
 *  ticks, including where it has no data of its own. */
function figureXTickValues(spec: ChartSpec, probes: PaneResult[]): number[] | undefined {
  if (spec.x_ticks !== "data" || !probes.length) return undefined;
  return [...new Set(probes.flatMap((p) => paneXValues(p.dataInScope)))];
}

/** The narrowest pane's data width, which every pane fits its ticks to, so unequal pane widths cannot
 *  give panes different ticks or bottom margins: on a date axis (any chart type, histograms included),
 *  and on a numeric axis with `x_ticks` (without it Plot picks numeric ticks itself). `marginLeft` is
 *  one value or one per column, as the caller renders them. Undefined where ticks are not fitted. */
function paneTickWidth(
  spec: ChartSpec,
  colWidths: number[],
  marginLeft: number | number[],
  opts: RenderOptions,
): number | undefined {
  const fitted =
    spec.xAxisType === "temporal" || spec.xAxisType === "quarterly" || (spec.xAxisType === "numeric" && spec.x_ticks != null);
  if (!fitted) return undefined;
  const right = opts.marginRight ?? TBL_MARGIN_RIGHT;
  return Math.min(
    ...colWidths.map((w, c) => w - (Array.isArray(marginLeft) ? (marginLeft[c] as number) : marginLeft) - right),
  );
}

/** Histogram shared mode: the ONE set of bin thresholds every pane bins to, computed over all rows.
 *  Undefined in per-pane mode (each pane bins its own rows), for pre-binned data (the edges are in
 *  the data), and off histograms. */
function figureBinThresholds(
  spec: ChartSpec,
  rows: TidyRow[],
  cols: ReturnType<typeof resolveColumns>,
  mode: "shared" | "per-pane",
): number[] | undefined {
  if (spec.chartType !== "histogram" || mode === "per-pane" || isPreBinned(cols)) return undefined;
  const isTemporal = spec.xAxisType === "temporal";
  const values = rows
    .map((r) => (isTemporal ? parseDate(r[cols.x] ?? "").getTime() : +(r[cols.x] ?? "")))
    .filter((v) => Number.isFinite(v));
  return histogramThresholds(values, spec.histogram, isTemporal);
}

/** A stacked chart shaded by stack position (`barStack.mono.base`) rather than by palette. */
function isMonoStack(spec: ChartSpec): boolean {
  return spec.chartType === "stacked" && spec.barStack?.mono?.base != null;
}

/** ONE value-axis domain over several probes' own: the union of their domains. A lone yAxisPolicy
 *  bound's ascending fallback is decided over the whole set (Ruling 74): whenever another probe
 *  ascends on its own, a probe whose own axis needed it (nothing on the bound's open side) contributes
 *  the domain it had before the fallback existed (reversed or [b, b]), not its fallback domain. That
 *  keeps its pinned end as its own markers extend it (a facet-scoped marker beyond a bar's ceiling),
 *  and leaves those figures exactly as they were before the fallback. Dropping the probe instead lost
 *  such a marker's extent and drew it off the frame. Only when every probe needs the fallback does
 *  the set take it, as the union of their fallback domains.
 *  A REVERSED axis (both bounds pinned, min > max) gives descending domains: those are unioned on
 *  their numeric bounds and the union re-oriented, since min-of-firsts / max-of-seconds over
 *  [top, floor] pairs is their intersection. The lone-bound pairs above are unioned as written.
 *  A probe left with nothing visible under a pinned x bound (`yNothingVisible`) has a fallback
 *  domain that says nothing about the data, so it is left out, as a selection that draws no row is;
 *  only when every probe is empty does the set take their fallback.
 *  A probe whose axis had no span contributes its one value, not the axis opened to draw it
 *  (`yDomainCollapsed`): an all-zero pane beside one that reaches 0.2 shares a 0 to 0.2 axis. When
 *  every probe is all-zero the union is [0, 0], which each pane opens as it draws. */
function unionValueDomain(
  all: Array<Pick<PaneResult, "yDomain" | "yDomainCollapsed" | "yDomainWithoutFallback" | "yNothingVisible">>,
): [number, number] {
  const visible = all.filter((p) => !p.yNothingVisible);
  const probes = visible.length ? visible : all;
  const anyAscends = probes.some((p) => !p.yDomainWithoutFallback);
  let yLo = Infinity;
  let yHi = -Infinity;
  let reversed = false;
  for (const p of probes) {
    const withoutFallback = anyAscends && p.yDomainWithoutFallback;
    if (!withoutFallback && isReversedDomain(p.yDomain)) reversed = true;
    const [lo, hi] = withoutFallback || domainBounds(p.yDomainCollapsed ?? p.yDomain);
    if (lo < yLo) yLo = lo;
    if (hi > yHi) yHi = hi;
  }
  return reversed ? [yHi, yLo] : [yLo, yHi];
}

/** Ruling R15: under a filtering title selector the value axis is the UNION of the axes each
 *  selection (`filteringSelections`: one combination of the filtering selectors' options, `all`
 *  included) draws on its own. Measuring every row at once instead summed rows that no option draws
 *  together (a stack's totals, an area's stacked top, a waterfall's running path, a histogram's bin
 *  counts) and inflated the axis, or missed a path that one option's rows alone push past every
 *  row's (a waterfall bar drawn above the frame); a normalized histogram re-normalizes over each
 *  selection's rows. The union fits every option and does not move between them.
 *
 *  It is measured with one probe render per selection (per selection and pane on small multiples),
 *  which is too costly to repeat on every draw, and it depends only on the spec and the rows, never on
 *  the active selection, and on the size only where a label or callout makes the axis longer by px
 *  (PaneResult.axisInPx). So it is kept per rows array and spec object (identity), once for every size
 *  or, there, per size (`sizeKey`): a live mount redraws, resizes and reselects over the same two, and
 *  its PNG export re-renders them, so each measures it once. A render that forces an option the probes
 *  inherit measures afresh and keeps nothing (forcesValueDomain). */
interface SelectionDomains {
  chart?: [number, number];
  figure?: { shared?: [number, number]; panes: Map<string, [number, number]> };
  /** A probe's `axisInPx`: these are the axes of one size. */
  inPx: boolean;
}
interface KeptDomains {
  everySize?: SelectionDomains;
  bySize: Map<string, SelectionDomains>;
}
const selectionDomainCache = new WeakMap<TidyRow[], WeakMap<ChartSpec, Record<"chart" | "figure", KeptDomains>>>();
/** The sizes one chart's axes are kept at: a page's, its image's two passes, and a few of a resize. */
const SIZES_KEPT = 8;
function keptDomains(kind: "chart" | "figure", rows: TidyRow[], spec: ChartSpec, opts: RenderOptions, measure: () => SelectionDomains): SelectionDomains {
  let bySpec = selectionDomainCache.get(rows);
  if (!bySpec) selectionDomainCache.set(rows, (bySpec = new WeakMap()));
  let both = bySpec.get(spec);
  if (!both) bySpec.set(spec, (both = { chart: { bySize: new Map() }, figure: { bySize: new Map() } }));
  const kept = both[kind];
  const key = sizeKey(opts);
  const found = kept.everySize ?? kept.bySize.get(key);
  if (found) return found;
  const measured = measure();
  if (!measured.inPx) return (kept.everySize = measured);
  if (kept.bySize.size >= SIZES_KEPT) kept.bySize.delete(kept.bySize.keys().next().value!);
  kept.bySize.set(key, measured);
  return measured;
}

/** The size options a value axis measured in px depends on. */
const sizeKey = (o: RenderOptions): string =>
  JSON.stringify([
    o.width, o.height, o.heightFromModel, o.rowsMaxHeight, o.gridWidth, o.gridGap, o.columns,
    o.marginLeft, o.marginRight, o.marginBottom, o.xLabelMode, o.sectionHeaderWidth, o.categoryGutter,
  ].map((v) => v ?? null));

/** The caller forced an option the selection probes inherit and that can move a value axis: a
 *  domain (`yDomain`), bins (`binThresholds`), an x range (`sharedX`, which crops a `column`
 *  overlay), a pane (`paneFacetValue`, which scopes markers), or, on an area under a pinned x bound,
 *  a restack (`stackOrder`). What such a render measures is not the spec's and rows' own union, so it
 *  is measured afresh and never cached: cached, a later render or PNG export of the same two kept it.
 *  Unpinned, `stackOrder` moves only a callout's snap, which stays inside the stack's own extent.
 *  Pinned, the axis fits the stack's top and bottom where they cross the bound, and those depend on
 *  the order when a series changes sign across it (pinned-x-extent.ts areaVisibleExtent). Nothing
 *  else the probes inherit reaches the value axis. */
function forcesValueDomain(spec: ChartSpec, opts: RenderOptions): boolean {
  return (
    opts.yDomain != null ||
    opts.binThresholds != null ||
    opts.sharedX != null ||
    opts.paneFacetValue != null ||
    (opts.stackOrder != null && spec.chartType === "area" && pinnedXBounds(spec) != null)
  );
}

/** A value-axis probe of `rows` (`renderPane`, SVG discarded, hooks withheld), or undefined when they
 *  draw nothing: a selection that keeps no drawn row adds nothing to the union (validation rejects
 *  such a spec, and that selection's own render throws when it is chosen). */
function selectionProbe(spec: ChartSpec, rows: TidyRow[], opts: RenderOptions): PaneResult | undefined {
  if (!rows.length) return undefined;
  try {
    return renderPane(spec, rows, { ...opts, hooks: undefined }, "probe");
  } catch (e) {
    if (e instanceof Error && e.message === "No data.") return undefined;
    throw e;
  }
}

/** A value axis several charts share (a figure's panes, a chart's selections), made longer until the printed labels past
 *  the bars have their room in every one of them: `drawnOn` lays each out on `domain`, and the axis runs on as far as
 *  the one that needs most. A waterfall takes room so for levels of several lines, levels over the category names and callouts
 *  past a level, and any vertical chart with bars for the marker and band labels its `probes` place at the top; every other chart keeps `domain`. The page and the
 *  PNG both come through here, so their axes cannot differ but by the plot's height. */
function withLabelRoom(spec: ChartSpec, probes: PaneResult[], domain: [number, number], drawnOn: (opts: MeasuringOptions) => Array<PaneResult | undefined>): [number, number] {
  const levels = spec.chartType === "waterfall" && spec.valueLabels?.show === true;
  if (!(levels || probes.some((p) => p.topLabelsPlaced)) || isReversedDomain(domain)) return domain;
  let [lo, hi] = domain;
  let first: [number, number] | undefined;
  for (let k = 0; k < 6; k++) {
    const own = drawnOn({ yDomain: [lo, hi], growYDomain: true, measureOnly: () => {} }).flatMap((p) => (p ? [p.yDomain] : []));
    const next: [number, number] = [Math.min(lo, ...own.map((d) => d[0])), Math.max(hi, ...own.map((d) => d[1]))];
    if (next[0] === lo && next[1] === hi) return [lo, hi];
    [lo, hi] = next;
    first ??= next;
  }
  // A plot too small for its labels asks for more every time, until its bars are gone.
  return first!;
}

/** Every selection a value axis is measured over (R15), or none past SELECTOR_COMBINATION_LIMIT,
 *  which validation refuses; the caller then falls back to the axis over every row. A spec with
 *  explorer `controls` measures only the active selection (`opts.selections`, else the defaults):
 *  its value axis fits the rows drawn. */
function measuredSelections(spec: ChartSpec, opts: RenderOptions): Iterable<Record<string, string>> {
  if (spec.controls?.length) return [resolveSelections(spec, opts.selections)];
  return selectionCount(spec) > SELECTOR_COMBINATION_LIMIT ? [] : filteringSelections(spec);
}

/** Whether a render measures its selections' value axes afresh rather than reading or filling the
 *  per rows-and-spec cache (SelectionDomains): when it forces an option the probes inherit, and
 *  under explorer `controls`, whose axis follows the active selection (measuredSelections). */
function measuresAfresh(spec: ChartSpec, opts: RenderOptions): boolean {
  return forcesValueDomain(spec, opts) || !!spec.controls?.length || opts.labelPlan != null;
}

/**
 * A single chart under a filtering title selector (`title_selectors.<key>.column`): the rows it draws
 * (`filterRowsBySelections` under `opts.selections`, else the defaults) and the options that tie
 * everything but its categories to EVERY row, so nothing but the drawn rows moves between options.
 * One probe render over all rows (its SVG discarded, hooks withheld) supplies, the way a
 * small-multiples figure's probes do: a continuous x range (`sharedX`), `x_ticks: data` positions,
 * and the series list colours and markers index (`paletteSeries`, so a series keeps its palette, ramp
 * and group position). A point chart's separate shape channel takes its marker list from every row
 * the same way, a mono stack ranks its shades over every row (`monoBasisRows`), and a raw histogram
 * bins at thresholds over every row. The value-axis domain
 * (`yDomain`) is the union of the selections' own (R15, see SelectionDomains; explicit `yAxisPolicy`
 * bounds are already in each). A categorical axis is left to the filtered rows. Undefined when no
 * selector filters, which leaves every other chart's render untouched.
 */
export function selectorFilterOptions(
  spec: ChartSpec,
  rows: TidyRow[],
  opts: RenderOptions,
): { rows: TidyRow[]; opts: RenderOptions } | undefined {
  spec = normalizeSpec(spec);
  if (!hasRowFilter(spec)) return undefined;
  const kept = filterRowsBySelections(spec, rows, opts.selections ?? {});
  const cols = resolveColumns(spec, rows);
  const binThresholds = opts.binThresholds ?? figureBinThresholds(spec, rows, cols, "shared");
  const binned = binThresholds ? { binThresholds } : {};
  const probe = renderPane(spec, rows, { ...opts, hooks: undefined, ...binned }, "probe");
  // A histogram's x span is its bin edges, which the probe's data extent does not carry.
  const histX = spec.chartType === "histogram" ? histogramXDomain(spec, rows, binThresholds) : undefined;
  const sharedX = histX
    ? { data: histX, scale: histX }
    : spec.xAxisType !== "categorical"
      ? figureSharedX([probe])
      : undefined;
  const xTickValues = figureXTickValues(spec, [probe]);
  const paletteShapes =
    cols.shape && cols.shape !== cols.series && (spec.chartType === "scatter" || spec.chartType === "dotplot")
      ? shapeDomainOver(spec, rows)
      : undefined;
  // The x options every selection is drawn with, so each selection's probe measures what it draws.
  const xOpts: Partial<RenderOptions> = {
    ...binned,
    ...(sharedX && !opts.sharedX ? { sharedX } : {}),
    ...(xTickValues && !opts.xTickValues ? { xTickValues } : {}),
  };
  let yDomain = opts.yDomain;
  if (!yDomain) {
    const measure = (): SelectionDomains => {
      const probes = [...measuredSelections(spec, opts)].flatMap(
        (sel) => selectionProbe(spec, filterRowsBySelections(spec, rows, sel), { ...opts, ...xOpts }) ?? [],
      );
      if (!probes.length) return { chart: probe.yDomain, inPx: probe.axisInPx === true };
      const chart = withLabelRoom(spec, probes, unionValueDomain(probes), (o) =>
        [...measuredSelections(spec, opts)].map((sel) => selectionProbe(spec, filterRowsBySelections(spec, rows, sel), { ...opts, ...xOpts, ...o })),
      );
      return { chart, inPx: probes.some((p) => p.axisInPx) };
    };
    // A caller's own bins, x range or pane can move the axis, and so can the selection under
    // `controls`: such a render measures afresh (measuresAfresh).
    yDomain = (measuresAfresh(spec, opts) ? measure() : keptDomains("chart", rows, spec, opts, measure)).chart;
  }
  return {
    rows: kept,
    opts: {
      ...opts,
      ...xOpts,
      yDomain,
      paletteSeries: opts.paletteSeries ?? probe.paletteSeries,
      ...(paletteShapes && !opts.paletteShapes ? { paletteShapes } : {}),
      ...(isMonoStack(spec) && !opts.monoBasisRows ? { monoBasisRows: rows } : {}),
    },
  };
}

/**
 * `tbl-chart validate` warnings for a LONE `yAxisPolicy.min` strictly above every value in the data,
 * or a lone `max` strictly below every value (Ruling 74): per pane on a small-multiples figure,
 * naming the pane. A statement about the DATA only (`paneValueExtent`), never about what the chart
 * shows, which also answers to headroom, markers, nice rounding, autoWiden and shared domains. A
 * value exactly on the bound is not past it. Both bounds or neither: none. Horizontal panes are a
 * figure with `small_multiples` omitted too (normalizeSpec fills it), so they warn per pane.
 */
export function loneBoundWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  return loneBounds(spec, rows).map((w) => w.said);
}

/** `loneBoundWarnings`, each with the pane it is about (none on a chart without panes). */
function loneBounds(spec: ChartSpec, rows: TidyRow[]): Array<{ pane?: string; said: string }> {
  spec = normalizeSpec(spec);
  const { min, max } = spec.yAxisPolicy ?? {};
  if ((min == null) === (max == null)) return [];
  const past = (ext: { min: number; max: number } | null): boolean =>
    ext != null && (min != null ? min > ext.max : (max as number) < ext.min);
  const noun = spec.chartType === "histogram" ? "bin height" : "value";
  const what = min != null ? `yAxisPolicy.min (${min}) is above every ${noun}` : `yAxisPolicy.max (${max}) is below every ${noun}`;
  const cols = resolveColumns(spec, rows);
  if (!spec.small_multiples || !cols.facet) {
    return past(paneValueExtent(spec, rows)) ? [{ said: `${what} in the data` }] : [];
  }
  const facetField = cols.facet;
  const binThresholds = figureBinThresholds(spec, rows, cols, spec.small_multiples.mode ?? "shared");
  return figurePaneValues(spec, rows, facetField)
    .filter((v) => past(paneValueExtent(spec, rows.filter((r) => (r[facetField] as string) === v), binThresholds)))
    .map((v) => ({ pane: v, said: `${what} in pane "${v}"` }));
}

/**
 * `tbl-chart validate`'s warning for the bars, stacks and waterfall steps that run past an end of the value axis pinned by
 * `yAxisPolicy`, and are cut there: one for each pinned end, in the chart's opening view. None in a pane where
 * `loneBoundWarnings` already says that every value is past it. The print port prints it word for word.
 */
export function cutBarWarnings(spec: ChartSpec, rows: TidyRow[]): string[] {
  spec = normalizeSpec(spec);
  const { min, max } = spec.yAxisPolicy ?? {};
  if ((min == null && max == null) || !["bar", "stacked", "waterfall"].includes(spec.chartType) || emptyPickerMessage(spec)) return [];
  const told = loneBounds(spec, rows);
  if (told.some((w) => w.pane === undefined)) return [];
  ({ spec, rows } = applyViewState(spec, rows, defaultViewState(spec)));
  rows = filterRowsBySelections(spec, rows, resolveSelections(spec));
  const facet = spec.small_multiples ? resolveColumns(spec, rows).facet : null;
  const panes = facet ? figurePaneValues(spec, rows, facet) : [undefined];
  const bars = panes.flatMap((pane) => paneBars(spec, pane == null ? rows : rows.filter((r) => (r[facet!] as string) === pane)).map((b) => ({ ...b, pane })));
  const grouped = new Set(bars.map((b) => b.slot)).size > 1;
  // `min` above `max` turns the axis over, and each is then the other's end.
  const over = min != null && max != null && min > max;
  const said = (key: "min" | "max", bound: number | undefined, end: (b: ChartBar) => number, past: (v: number) => boolean): string[] => {
    const cut = bound == null ? [] : bars.filter((b) => end(b) !== 0 && past(end(b)) && !told.some((w) => w.pane === b.pane));
    if (!cut.length) return [];
    const names = cut.map((b) =>
      `${JSON.stringify(categoryText(b.cat!))}${grouped && b.slot != null ? ` of ${JSON.stringify(b.slot)}` : ""}${b.pane != null ? `, pane ${JSON.stringify(b.pane)}` : ""} (${+end(b).toPrecision(12)})`);
    return [
      `the value axis is pinned (yAxisPolicy.${key}: ${bound}) short of the end of ${cut.length === 1 ? "this bar, which is" : "these bars, which are"} cut there: ` +
      `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`,
    ];
  };
  const [top, foot] = over ? (["min", "max"] as const) : (["max", "min"] as const);
  const bound = { min, max };
  return [
    ...said(top, bound[top], (b) => b.hi, (v) => v > bound[top]! + 1e-9 * Math.abs(v)),
    ...said(foot, bound[foot], (b) => b.lo, (v) => v < bound[foot]! - 1e-9 * Math.abs(v)),
  ];
}

/**
 * Render a small-multiples figure. Requires `spec.small_multiples`.
 *
 * Both modes: partition + order panes → grid layout → render N independent single-frame panes.
 * Shared mode (default) additionally probe-renders over all in-scope rows for ONE shared
 * y-domain, then forces it on every pane and hides the y-tick labels on non-leftmost columns.
 */
export function renderFigure(
  spec: ChartSpec,
  rows: TidyRow[],
  opts: RenderOptions = {},
): FigureRenderResult {
  // Throws for a horizontal dumbbell's columns.facet (spec/facet-groups.ts).
  spec = normalizeSpec(spec);
  // A state map has no panes (pane.ts renderPane refuses it too).
  if (spec.chartType === "statemap") throw new Error(STATEMAP_NOT_A_PANE);
  const sm = spec.small_multiples;
  if (!sm) throw new Error("renderFigure called without spec.small_multiples.");
  if (!opts.barValuesSettled) {
    return withBarValues(
      spec, opts, (s, o) => renderFigure(s, rows, o), (f) => f.panes.flatMap((p) => p.strayValues ?? []),
      (f, w) => ({ ...f, labelWarnings: [...(f.labelWarnings ?? []), w] }),
    );
  }
  // The panes that draw value ticks take one left margin, at which each one's bars are clear of its ticks.
  if (!opts.measuresTicks) {
    const labelWarnings: string[] = [];
    const drawn = withTickRoom(
      spec, opts,
      (o) => renderFigure(spec, rows, { ...o, measuresTicks: true }),
      (f) => ({ ticks: f.panes.flatMap((p) => p.tickRoom ?? []), labels: f.panes.flatMap((p) => p.labelRoom ?? []) }),
      (w) => labelWarnings.push(w),
    );
    labelWarnings.push(...drawn.panes.flatMap((p) => p.labelsPast ?? []));
    return labelWarnings.length ? { ...drawn, labelWarnings } : drawn;
  }
  // Nor do its panes differ in their right margin, which a reference line's label may need more of.
  if (opts.lineLabelMargin == null) return withLineLabelRoom(spec, opts, (o) => renderFigure(spec, rows, o), (f) => f.panes.map((p) => p.lineLabelRoom));
  const mode = sm.mode ?? "shared";
  const cols = resolveColumns(spec, rows);
  const facetField = cols.facet;
  if (!facetField) {
    throw new Error("small_multiples requires a facet column (set columns.facet).");
  }
  const inputRows = rows;

  // The figure's series, resolved ONCE over ALL panes' rows — by the same rule renderPane applies to
  // a pane's own rows (series_order is filter + order, else encounter order).
  //
  // A colour is assigned BY POSITION, so a pane that is MISSING a series would otherwise shift every
  // later series one slot down the palette and paint it a colour the figure legend contradicts: a
  // two-series figure whose second pane lacked the first series painted the second series blue
  // (#0072B2) while the legend, and the other pane, said amber (#E69F00). Panes index into this list
  // instead (RenderOptions.paletteSeries), and the figure-level legend is built from it rather than
  // from pane 0, so a series the FIRST pane happens to lack still gets a key.
  //
  // Resolved before section_order scoping, for the same reason: a series found only in an excluded
  // section takes no legend row (drawnSeries, below) but keeps its slot, so no drawn series changes
  // colour.
  //
  // First-encounter order over a subset preserves the parent's relative order, so a figure whose
  // panes all carry every series resolves exactly what pane 0 resolved — nothing moves.
  // The colours are resolved here too, over the same rows (color-map.ts figureSeriesColors).
  const { series: figureSeries, groups: figureGroups, colors: figureColors } = figureSeriesColors(spec, rows, cols.series);
  // `end_labels`: one right margin for every pane, wide enough for any figure series' name, so the
  // panes' frames stay aligned (each pane names only its own lines).
  const endLabelsMargin = endLabelsMarginRight(spec, figureSeries, opts.marginRight ?? TBL_MARGIN_RIGHT);
  if (endLabelsMargin != null) opts = { ...opts, marginRight: endLabelsMargin };
  // The right margin every pane renders with, which the data widths below subtract.
  const paneMarginRight = opts.marginRight ?? TBL_MARGIN_RIGHT;
  rows = inSectionOrder(spec, cols, rows);
  // A filtering title selector (`title_selectors.<key>.column`): the panes DRAW the rows it keeps, while
  // the series list above (colours), the shape list, the bin edges and the probes that set the shared
  // axes all read every row, so nothing but the drawn rows moves between options. `allRows` IS `rows`
  // when no selector filters, which keeps every other figure's render unchanged.
  const allRows = rows;
  const filtering = hasRowFilter(spec);
  if (filtering) rows = filterRowsBySelections(spec, rows, opts.selections ?? {});
  // `small_multiples.x_range: per-pane`: each pane its own x range and `x_ticks: data` values.
  const ownXRange = spec.small_multiples?.x_range === "per-pane";
  // Mirrors assemblePaneResult: a figure that resolves to ONE series adopts the title selector's
  // colour, so the figure-level legend matches the panes. A group member keeps its group's colour.
  // Under a filtering selector, the series counted are the ones its rows keep.
  const accentSeries = filtering ? seriesPresentIn(figureSeries, rows, cols.series) : figureSeries;
  if (opts.accentColor && accentSeries.length === 1 && !figureGroups?.has(accentSeries[0] as string)) {
    figureColors.set(accentSeries[0] as string, opts.accentColor);
  }

  // Histogram shared mode (default): bin every pane to ONE set of thresholds computed over ALL
  // in-scope rows, so panes share a common continuous x-domain and their bars line up. Threaded into
  // every pane's renderPane via opts.binThresholds.
  const binThresholds = figureBinThresholds(spec, allRows, cols, mode);

  // A horizontal dumbbell never reaches here: `columns.facet` is rejected on it (spec/facet-groups.ts)
  // and normalizeSpec at the top throws. A horizontal bar or stack is horizontal panes (`hp`, below);
  // every other figure is a vertical (or non-categorical) grid, with no category gutter, row-sized
  // height or sections.
  const keyOf = rowCategoryKey(rows, cols);

  // 1. Partition + order panes (see figurePaneValues).
  const paneValues = figurePaneValues(spec, rows, facetField);

  if (!paneValues.length) throw new Error("No panes: facet_field produced no values in scope.");

  // Horizontal panes (horizontal-panes.ts): ONE row order, label column and series list for the whole
  // figure, so every pane draws the same rows in the same places. Without a caller's height the panes
  // take the height of a single chart of one pane's rows with a bar slot for each of the figure's
  // series (horizontalPanesHeight), the engine's own (heightFromModel), fitted under `rowsMaxHeight`
  // when a framed PNG export passes one.
  const hp = horizontalPanes(spec) ? horizontalPanesLayout(spec, rows) : undefined;
  // What section headers wrapped to the figure's width add to the rows' height, in every pane.
  const headerRoomPx = hp ? sectionHeadersPx(spec, hp.order, opts.gridWidth ?? opts.width ?? 720) : 0;
  const rowsHeight = (order: PaneRowOrder, maxHeight?: number): number =>
    horizontalPanesHeight(spec, rows, order, maxHeight != null ? { maxHeight: maxHeight - headerRoomPx } : {}) + headerRoomPx;
  if (hp && opts.height == null) {
    opts = { ...opts, height: rowsHeight(hp.order, opts.rowsMaxHeight), heightFromModel: true };
  }
  let effHeight = opts.height;
  // The spec each pane is drawn from: the figure's, with the pane's own formats.
  const paneSpecs = new Map(figurePaneValues(spec, allRows, facetField).map((v) => [v, paneSpec(spec, v)]));
  const specOf = (value: string): ChartSpec => paneSpecs.get(value) ?? spec;
  if (hasPaneFormats(spec)) opts = { ...opts, paneSpecs: paneValues.map(specOf) };
  // What marker labels add to that height above the rows, once the panes are probed (below).
  let markerRoomPx = 0;
  // The panes the axes are probed over: every pane of the unfiltered figure, so a pane an option
  // empties still holds the shared axes where they were.
  const allPaneValues = filtering ? figurePaneValues(spec, allRows, facetField) : paneValues;

  // How many DISTINCT series the figure draws: rows in a drawn pane, through series_order's filter.
  // The stacked net dot needs two (spec/bar-stack.ts drawsNetDots). Not `figureSeries.length`, which
  // also counts series found only in panes pane_order leaves out.
  const drawnPanes = new Set(paneValues);
  const drawnSeries = new Set<string>();
  // A series picker with no picks draws none (engine/empty-pane.ts), so the legend keys none.
  if (!emptyPickerMessage(spec)) {
    for (const r of rows) {
      if (drawnPanes.has(r[facetField] as string)) drawnSeries.add(cols.series ? (r[cols.series] ?? "") : SINGLE_SERIES_KEY);
    }
  }
  const listedSeries = spec.series_order?.length ? new Set(spec.series_order) : null;
  const chartSeriesCount = [...drawnSeries].filter((s) => !listedSeries || listedSeries.has(s)).length;
  // The figure legend keys only the series a pane draws: one found only in a pane pane_order leaves
  // out is drawn nowhere. Its rows are still built over `figureSeries` and then filtered, so every
  // drawn series keeps the row it had — colour and marker both index the full list.
  const legendSeries = figureSeries.filter((s) => drawnSeries.has(s));
  const drawnKeyRows = (rows: LegendItem[]): LegendItem[] => rows.filter((r) => drawnSeries.has(r.series));

  // A point chart's SEPARATE shape channel (columns.shape not the series): ONE shape list, which
  // every pane's symbols and the shape legend index. A pane numbering its own shapes drew a shape
  // another pane also has with a different marker, and the legend (pane 0's) had no row for a shape
  // pane 0 lacks. The list is renderPane's own shape rule run over the rows of every DRAWN pane
  // (pane.ts shapeDomainOver), so a figure whose panes already agreed resolves the list each pane
  // did and renders unchanged. Unlike a series' colour position, a shape found only in a pane
  // pane_order leaves out takes no position: the panes never counted it, and neither did the legend.
  const shapePanes = filtering ? new Set(allPaneValues) : drawnPanes;
  const figureShapes =
    cols.shape && cols.shape !== cols.series && (spec.chartType === "scatter" || spec.chartType === "dotplot")
      ? shapeDomainOver(spec, allRows.filter((r) => shapePanes.has(r[facetField] as string)))
      : undefined;
  // The figure's shape legend: every shape some pane draws (a pane's `shapeNames` is its symbol
  // domain, which is also its draw filter), in the figure's order and with the figure's symbols.
  const figureShapeLegend = (firstLayers: MarkLayers | undefined, paneShapes: Array<string[] | undefined>) => {
    const layers = firstLayers ?? { underlay: [], overlay: [], tagging: [], dashedNames: new Set<string>() };
    if (!figureShapes || !layers.shapeNames || layers.shapeIsSeries) return buildShapeLegendItems(spec, layers);
    const drawn = new Set(paneShapes.flatMap((s) => s ?? []));
    return buildShapeLegendItems(spec, { ...layers, shapeNames: figureShapes.filter((s) => drawn.has(s)) }, figureShapes);
  };
  // 2. Grid layout. columns = config else default; rows = ceil(n / columns). col = i % columns,
  //    row = floor(i / columns).
  // Column count: a live-layer override (responsive reflow) wins, else the spec config, else the
  // default — which is a SINGLE ROW when pane_widths is set (variable widths are per-column across
  // one row of panes), and the ≈ceil(sqrt(n)) grid otherwise. Clamp to [1, paneValues.length].
  const variableWidths = sm.pane_widths != null && sm.pane_widths !== "equal";
  // Horizontal panes are always one row of all their panes, whatever a caller's `columns` (a live
  // reflow) or the spec asks: a second row's first pane would draw a second label column.
  const requestedColumns = (panes: string[]): number =>
    hp
      ? horizontalPaneCount(spec, rows)
      : opts.columns && opts.columns > 0
        ? opts.columns
        : sm.columns && sm.columns > 0
          ? sm.columns
          : variableWidths
            ? panes.length
            : defaultColumns(panes.length);
  const columnsOf = (panes: string[]): number => Math.max(1, Math.min(requestedColumns(panes), panes.length));
  const columns = columnsOf(paneValues);
  const gridRows = Math.ceil(paneValues.length / columns);

  const titleFor = (value: string): string => ownValue(sm.pane_titles, value) ?? value;
  const seriesLabels = spec.series_labels ?? {};

  // Variable pane widths (`pane_widths`) — used by BOTH modes. Resolve the per-column weight
  // vector once here: a proportion array is used directly; "equal-bar" weights each column by the
  // band span of its busiest pane (see barSpan); "equal"/unset ⇒ undefined (uniform). The TOTAL inner grid width is
  // `opts.gridWidth` (live grid) else `opts.width` (golden tests pass one width as the row total).
  const gridGap = opts.gridGap ?? 0;
  const availW = opts.gridWidth ?? opts.width ?? 720;
  const colWeightsOf = (rows: TidyRow[], paneValues: string[], columns: number): number[] | undefined => {
    const pw = sm.pane_widths;
    if (Array.isArray(pw) && pw.length === columns) {
      return pw;
    } else if (pw === "equal-bar") {
      const barCount = (value: string): { cats: number; perCat: number } => {
        const pr = rows.filter((r) => (r[facetField] as string) === value);
        const catSet = new Set<string>();
        const serSet = new Set<string>();
        for (const r of pr) {
          const c = keyOf(r);
          if (c) catSet.add(c);
          const s = cols.series ? (r[cols.series] as string) : "";
          if (s) serSet.add(s);
        }
        return { cats: Math.max(1, catSet.size), perCat: Math.max(1, serSet.size) };
      };
      // A vertical band of n categories spans n + 2·outer − inner steps of the data width, not n
      // (d3 band: step = width / (n − inner + 2·outer)), and each step holds `perCat` bars (a
      // grouped bar's inner series band has no padding). Weighting by bar count alone left the
      // busier pane's bars wider. Horizontal bars take their thickness from the pane's height, so
      // their weighting stays the plain bar count.
      const horizontal = spec.orientation === "horizontal";
      const barSpan = (value: string): number => {
        const { cats, perCat } = barCount(value);
        return horizontal ? cats * perCat : perCat * (cats + 2 * VBAND_PADDING_OUTER - VBAND_PADDING_INNER);
      };
      const weights = Array.from({ length: columns }, () => 0);
      paneValues.forEach((v, i) => {
        const col = i % columns;
        weights[col] = Math.max(weights[col] as number, barSpan(v));
      });
      return weights;
    }
    return undefined;
  };
  const colWeights = colWeightsOf(rows, paneValues, columns);

  // The panes a layout is found for: the ones this render draws, or those another selection would.
  interface DrawnPanes {
    rows: TidyRow[];
    paneValues: string[];
    columns: number;
  }
  const drawnNow: DrawnPanes = { rows, paneValues, columns };

  // Vertical categorical facets: coordinate the x-axis label layout so panes' baselines align — used
  // by BOTH modes. Each pane would otherwise pick single/wrap/rotate from ITS own width + category
  // count, so a pane that rotates (or has longer labels) reserves a taller bottom margin and drops
  // its baseline below the others'. Given each column's inner DATA width, force (a) the WORST-CASE
  // mode across panes for a consistent look, and (b) the MAX bottom margin so every pane reserves
  // the same space. Returns {} for a non-categorical x (no coordination needed).
  const coordinateXLabels = (
    dataWByCol: number[],
    leftByCol: number[],
    { rows, paneValues, columns }: DrawnPanes = drawnNow,
  ): { mode?: BandLabelMode; marginBottom?: number } => {
    if (spec.xAxisType !== "categorical") return {};
    const rank: Record<BandLabelMode, number> = { single: 0, wrap: 1, rotate: 2 };
    const paneCats = paneValues.map((value, i) => {
      const col = i % columns;
      const catList = Array.from(
        new Set(rows.filter((r) => (r[facetField] as string) === value).map((r) => r[cols.x] as string).filter(Boolean)),
      );
      const dataW = dataWByCol[col] ?? 0;
      return { cats: catList, mode: bandLabelMode(catList, dataW), ...(dataW > 0 ? { room: { slot: dataW / catList.length, left: leftByCol[col] ?? 0, right: paneMarginRight } } : {}) };
    });
    let worst: BandLabelMode = "single";
    for (const p of paneCats) if (rank[p.mode] > rank[worst]) worst = p.mode;
    return { mode: worst, marginBottom: Math.max(...paneCats.map((p) => bandLabelMarginBottom(p.cats, worst, p.room))) };
  };

  const paneRowsOf = (value: string): TidyRow[] => rows.filter((r) => (r[facetField] as string) === value);
  const allPaneRowsOf = (value: string): TidyRow[] => allRows.filter((r) => (r[facetField] as string) === value);

  // A mono stack's shades are ranked ONCE, over the rows of every pane the figure draws under any
  // selection, read pane by pane. A pane ranking its own rows shaded one series differently wherever a
  // series summed to the other sign in it, or was missing from it, and the legend matched one pane.
  // The rows of sections section_order leaves out count, as on a single chart (pane.ts
  // rowsWithEverySection), so they come from `inputRows`.
  const monoBasis: Partial<RenderOptions> = isMonoStack(spec)
    ? { monoBasisRows: allPaneValues.flatMap((v) => inputRows.filter((r) => (r[facetField] as string) === v)) }
    : {};

  // A pane's bin edges: the figure's in shared mode. Per-pane mode bins each pane on its own, so
  // under a filtering selector a pane bins at the edges of all ITS rows, as its probe does.
  const paneBins = (value: string): number[] | undefined =>
    binThresholds ?? (filtering ? figureBinThresholds(spec, allPaneRowsOf(value), cols, "shared") : undefined);

  // A probe render of one pane over its own rows (classNameSuffix "probe", SVG discarded), which
  // each mode reads its shared ranges off. `binThresholds` is only ever set in shared mode
  // (figureBinThresholds), so a per-pane probe passes none unless a selector filters. Under a
  // filtering selector the probe reads every row of the pane. Each pane is probed at most once.
  const probeCache = new Map<string, PaneResult>();
  // Shared mode: the layout a pane is drawn at, where its value axis is measured in px (sharedLayout, below).
  let layoutOf: (value: string, on?: DrawnPanes) => MeasuringOptions = () => ({});
  const probePane = (value: string): PaneResult => {
    const cached = probeCache.get(value);
    if (cached) return cached;
    const bins = paneBins(value);
    const p = renderPane(
      specOf(value),
      allPaneRowsOf(value),
      {
        ...opts,
        height: effHeight,
        pane: true,
        paneFacetValue: value,
        ...(bins ? { binThresholds: bins } : {}),
        ...layoutOf(value),
      },
      "probe",
    );
    probeCache.set(value, p);
    return p;
  };
  // Under a filtering selector, what a pane takes from every row of it beyond the mode's own options:
  // its bin edges and a histogram's bin span (which `sharesXRange` leaves to each pane). Its value axis is the mode's (selectionYDomains). Under `x_range: per-pane`
  // (never on a histogram) the pane's own x range and `x_ticks: data` values, from its all-rows probe,
  // where the figure would otherwise share them, so neither moves between options.
  const filterPaneOpts = (value: string): Partial<RenderOptions> => {
    if (!filtering) return {};
    const bins = paneBins(value);
    const histX = spec.chartType === "histogram" ? histogramXDomain(spec, allPaneRowsOf(value), bins) : undefined;
    const ownX = ownXRange ? figureSharedX([probePane(value)]) : undefined;
    const ownTicks = ownXRange ? figureXTickValues(spec, [probePane(value)]) : undefined;
    return {
      ...(bins ? { binThresholds: bins } : {}),
      ...(histX ? { sharedX: { data: histX, scale: histX } } : {}),
      ...(ownX ? { sharedX: ownX } : {}),
      ...(ownTicks ? { xTickValues: ownTicks } : {}),
    };
  };

  // Under a filtering selector, the value axes (R15, see SelectionDomains): each pane's is the union
  // of its domains under every selection that draws it, and the shared axis the union over every
  // selection and pane. Each selection's panes are probed with the options they are drawn with
  // (`filterPaneOpts`, then the mode's x range `xOpts`). Measured once per rows and spec (keptDomains), unless the
  // caller forced an option the probes inherit (forcesValueDomain): a forced `yDomain` is then every
  // probe's and so the axis drawn, and is not kept for later renders. A pane no selection could be
  // measured in (past SELECTOR_COMBINATION_LIMIT) is left to its all-rows probe.
  const selectionYDomains = (xOpts: Partial<RenderOptions>): NonNullable<SelectionDomains["figure"]> => {
    const measure = (): SelectionDomains => measureSelections(xOpts);
    return (measuresAfresh(spec, opts) ? measure() : keptDomains("figure", inputRows, spec, opts, measure)).figure!;
  };
  const measureSelections = (xOpts: Partial<RenderOptions>): SelectionDomains => {
    // Each pane's probes, one per selection that draws it; of pane `only` alone when it is given.
    const probesOn = (o: MeasuringOptions, only?: string): Map<string, PaneResult[]> => {
      const byPane = new Map<string, PaneResult[]>();
      for (const sel of measuredSelections(spec, opts)) {
        const kept = filterRowsBySelections(spec, allRows, sel);
        const panes = figurePaneValues(spec, kept, facetField);
        // The layout this selection is drawn at, not the active one's: the axis is every selection's.
        const on: DrawnPanes = { rows: kept, paneValues: panes, columns: columnsOf(panes) };
        for (const value of panes) {
          if (only != null && value !== only) continue;
          const p = selectionProbe(
            specOf(value),
            kept.filter((r) => (r[facetField] as string) === value),
            { ...opts, height: effHeight, pane: true, paneFacetValue: value, ...filterPaneOpts(value), ...xOpts, ...layoutOf(value, on), ...o },
          );
          if (p) byPane.set(value, [...(byPane.get(value) ?? []), p]);
        }
      }
      return byPane;
    };
    const byPane = probesOn({});
    const roomy: typeof withLabelRoom = (s, probes, domain, drawnOn) => (opts.yDomain != null ? domain : withLabelRoom(s, probes, domain, drawnOn));
    const all = [...byPane.values()].flat();
    const figure = {
      ...(all.length && mode === "shared" ? { shared: roomy(spec, all, unionValueDomain(all), (o) => [...probesOn(o).values()].flat()) } : {}),
      panes: new Map(mode === "shared" ? [] : [...byPane].map(([value, probes]) => [value, roomy(spec, probes, unionValueDomain(probes), (o) => probesOn(o, value).get(value) ?? [])])),
    };
    return { figure, inPx: all.some((p) => p.axisInPx) };
  };

  // Both modes render their panes through this ONE loop, so the result collection cannot drift
  // between them (it has: the painted fills were once collected only in per-pane mode, so shared mode, the
  // DEFAULT, had none and its legend fell through to the palette — panes
  // painted a `highlightSeries`-dimmed series grey, the one legend over them keyed it amber;
  // key-agreement.test.ts asserts both modes against the fill the panes are drawn in). The modes
  // differ only in the options `modeOpts` adds per pane (domain and layout policy), which follow the
  // common ones exactly as the two loops' option literals once did. Panes render in pane order, each
  // with classNameSuffix `p${i}`, and each pane's afterRender fires right after its own render.
  const renderPanes = (modeOpts: (col: number, value: string) => Partial<RenderOptions>) => {
    // The first pane's mark layers, for the figure-level legend (rect swatches for bar/stacked,
    // mono/categorical seriesColors), and its value formatter, for a
    // `{value}` token in a keyed annotation label. Per-pane mode: each pane has its own scale, so the
    // first one keys them. Shared mode: every pane shares one value scale, so it IS the figure's.
    let firstLayers: MarkLayers | undefined;
    let firstFormatValue: ((v: number) => string) | undefined;
    const paneFormat = new Map<string, { spec: ChartSpec; format: (v: number) => string }>();
    // The "Total" row is keyed when ANY pane draws net dots: under `netDisplay: auto` each pane decides
    // over its own rows, so the first may draw none beside one that does.
    let legendExtras: MarkLayers["legendExtras"];
    // Each pane's PAINTED colours and textures, in pane order — folded into the figure legend's (see
    // series-key.ts). Collected rather than taken from pane 0 so a series pane 0 lacks is
    // still keyed, matching how `figureSeries` is resolved over every pane's rows.
    const panePaints: Array<Map<string, SeriesPaint>> = [];
    const paneShapes: Array<string[] | undefined> = [];
    const paneOpts = (value: string, i: number): RenderOptions => ({
      ...opts,
      height: effHeight,
      pane: true,
      paneFacetValue: value,
      paletteSeries: figureSeries,
      ...(figureShapes ? { paletteShapes: figureShapes } : {}),
      chartSeriesCount,
      ...monoBasis,
      ...filterPaneOpts(value),
      ...modeOpts(i % columns, value),
    });
    // Gap labels over the plot take as many lines as their own pane needs, so every pane keeps the most
    // any one does, read from a render with no hooks (each must run once, on the panes returned).
    const gapLines =
      spec.chartType === "dumbbell" && spec.gap_annotation
        ? paneValues.flatMap((value, i) => renderPane(specOf(value), paneRowsOf(value), { ...paneOpts(value, i), hooks: undefined }, `p${i}`).gapRowLines ?? [])
        : [];
    const gapRowLines = gapLines.length
      ? { rows: Math.max(...gapLines.map((l) => l.rows)), headerRows: Math.max(...gapLines.map((l) => l.headerRows)) }
      : undefined;
    // Marker labels stacked, or raised off the first bar, take room above the rows (assemble-plot.ts MarkerRoom): every pane leaves the
    // most any one needs, so the rows line up, and rows fitted under `rowsMaxHeight` leave it free.
    let markerRoom: MarkerRoom | undefined;
    if (hp && mayLiftRows(spec)) {
      // Solve the union once, then measure its room once. Shared slots are final: changing
      // room cannot reorder or re-lift them, so no cross-pane convergence loop is needed.
      for (let pass = 0; pass < 2; pass++) {
        const rooms = paneValues.flatMap((value, i) => renderPane(specOf(value), paneRowsOf(value), { ...paneOpts(value, i), markerRoom, hooks: undefined, ...(opts.measureOnly ? { measureOnly: () => {} } : {}) }, `p${i}`).markerRoom ?? []);
        if (!rooms.length) break;
        const measurements = rooms.flatMap((r) => r.measurements ?? []);
        const limits = rooms.flatMap((r) => r.limit ?? []);
        const limit = limits.length ? {
          budget: Math.min(...limits.map((l) => l.budget)), gaps: Math.max(...limits.map((l) => l.gaps)),
          top: Math.max(...limits.map((l) => l.top)), gap: Math.max(...limits.map((l) => l.gap)),
        } : undefined;
        if (limit) {
          limit.top = Math.min(limit.top, limit.budget);
          limit.gap = Math.min(limit.gap, Math.max(0, limit.budget - limit.top) / Math.max(1, limit.gaps));
        }
        const rises = pass === 0 && measurements.length ? sharedMarkerRises(measurements) : markerRoom?.rises;
        let overflow = markerRoom?.overflow ?? false;
        if (pass === 0 && rises) for (const m of measurements) {
          const ceiling = m.ceiling == null ? Infinity : m.ceiling + (m.inGap ? limit!.gap : limit!.top) - m.allowance!;
          if (rises[m.key]! > ceiling) {
            // A label taller than the available room keeps its standalone bar clearance;
            // it may extend above the SVG, but never consumes another pixel of row space.
            const minimum = Math.max(...measurements.filter((a) => a.key === m.key).map((a) => a.rise));
            rises[m.key] = Math.max(minimum, ceiling);
            overflow = true;
          }
        }
        const next: MarkerRoom = { top: pass === 0 && rises ? 0 : Math.max(...rooms.map((r) => r.top)), gap: pass === 0 && rises ? 0 : Math.max(...rooms.map((r) => r.gap)), ...(rises ? { rises } : {}), ...(limit ? { limit } : {}), ...(overflow ? { overflow } : {}) };
        markerRoom = next;
        const gaps = hp.order.sectionOf ? new Set(hp.order.categories.map((c) => hp.order.sectionOf!.get(c))).size - 1 : 0;
        if (opts.heightFromModel) markerRoomPx = markerRoom.top + markerRoom.gap * Math.max(0, gaps);
        if (opts.rowsMaxHeight != null) effHeight = rowsHeight(hp.order, opts.rowsMaxHeight - markerRoomPx);
        // Without an automatic top label, retain the historical one-pass room coordination.
        if (!rises) break;
      }
    }
    const panes: FigurePane[] = paneValues.map((value, i) => {
      const p = renderPane(specOf(value), paneRowsOf(value), { ...paneOpts(value, i), ...(gapRowLines ? { gapRowLines } : {}), ...(markerRoom ? { markerRoom } : {}) }, `p${i}`);
      if (i === 0) {
        firstLayers = p.layers;
        firstFormatValue = p.formatValue;
      }
      // The rows and their keys both read it, and a `tickLabel` hook is called once for a value.
      const printed = new Map<number, string>();
      const format = (v: number): string => {
        if (!printed.has(v)) printed.set(v, p.formatValue(v));
        return printed.get(v)!;
      };
      paneFormat.set(value, { spec: specOf(value), format });
      legendExtras ??= p.layers.legendExtras;
      panePaints.push(p.seriesPaints);
      paneShapes.push(p.layers.shapeNames);
      // Escape hatch, per pane: a figure has no single SVG (each pane is its own), so this fires
      // once per pane, LAST — after renderPane's own assembly — with ctx.facet set to the SAME
      // FigurePane.value the tooltip hook (Task 5) already uses, not a second derivation of it.
      if (opts.hooks?.afterRender && p.svg) {
        opts.hooks.afterRender(p.svg, { phase: opts.phase ?? "live", facet: value });
      }
      return {
        value,
        title: titleFor(value),
        ...(isBlankTitle(ownValue(sm.pane_subtitles, value)) ? {} : { subtitle: ownValue(sm.pane_subtitles, value) as string }),
        svg: p.svg,
        ...(p.labelNotes.length ? { labelNotes: p.labelNotes } : {}),
        ...(p.tickRoom ? { tickRoom: p.tickRoom } : {}),
        ...(p.lineLabelRoom ? { lineLabelRoom: p.lineLabelRoom } : {}),
        ...(p.labelRoom ? { labelRoom: p.labelRoom } : {}),
        ...(p.labelsPast ? { labelsPast: p.labelsPast } : {}),
        ...(p.strayValues ? { strayValues: p.strayValues } : {}),
        dataInScope: p.dataInScope,
        colors: p.colors,
        seriesOrder: p.seriesNames,
        dashedNames: p.layers.dashedNames,
        symbolScale: p.layers.symbolScaleOpts,
        shapeIsSeries: p.layers.shapeIsSeries ?? false,
        pointOrder: p.layers.pointOrder,
        valueAffixes: p.valueAffixes ?? resolveValueAffixes(spec),
        tooltipXParse: p.tooltipXParse,
        tooltipXFormat: p.tooltipXFormat,
        overlayTooltips: p.overlayTooltips,
        netMode: p.layers.netMode,
        legendVisualOrder: p.layers.legendVisualOrder,
        seriesKeyRows: buildSeriesKeyRows(spec, p.seriesNames, p.colors, p.layers, p.seriesHatches, p.seriesPainted, figureSeries),
      };
    });
    if (firstLayers && legendExtras) firstLayers = { ...firstLayers, legendExtras };
    return { panes, firstLayers, firstFormatValue, paneFormat, panePaints, paneShapes };
  };

  // The figure result over the rendered panes. Figure-level legend: series config is shared across
  // panes, so compute it ONCE — from the FIGURE's series/colors (not pane 0's: a pane may be missing
  // a series) plus the first pane's mark layers, which carry the swatch shapes and are the same for
  // every pane. L1/single-series → null. Its textures come from what the PANES painted, never from
  // figureColors — see series-key.ts.
  const figureResult = (
    resultMode: FigureRenderResult["mode"],
    { panes, firstLayers, firstFormatValue, paneFormat, panePaints, paneShapes }: ReturnType<typeof renderPanes>,
    columnWidths: number[] | undefined,
    /** The columns' outer widths at another left margin, where they are not the same at every one. */
    widthsAt?: (left: number) => number[],
  ): FigureRenderResult => {
    if (widthsAt) {
      panes.forEach(({ tickRoom: room }, i) => {
        if (!room) return;
        const plot = (left: number): number => (widthsAt(left)[i % columns] as number) - left;
        const drawn = room.plotAt(room.margin) - plot(room.margin);
        room.plotAt = (left) => plot(left) + drawn;
      });
    }
    const first = panes[0];
    const figureLayers = firstLayers ?? { underlay: [], overlay: [], tagging: [], dashedNames: new Set<string>() };
    const paneValue: PaneValue | undefined = hasPaneFormats(spec) ? (facet) => valueFormats(facet != null ? [facet] : paneValues, paneFormat) : undefined;
    // A layout that is only measured has no drawing to key.
    if (paneValue && !opts.measureOnly) {
      const rowKeys = paneRowKeys(spec, paneValue);
      for (const p of rowKeys.size ? panes : []) {
        p.svg?.querySelectorAll("[data-annotation]").forEach((el) => {
          const key = rowKeys.get(el.getAttribute("data-annotation") as string);
          if (key != null) el.setAttribute("data-annotation", key);
        });
      }
    }
    const keys = seriesKeys(panePaints, (s) => figureLayers.seriesColors?.get(s) ?? figureColors.get(s));
    const legendItems = buildLegendItems(
      spec,
      legendSeries,
      figureColors,
      figureLayers,
      drawnKeyRows(buildSeriesKeyRows(spec, figureSeries, figureColors, figureLayers, keys.hatches, keys.colors)),
      firstFormatValue,
      panes.flatMap((p) => p.dataInScope ?? []),
      panePaints,
      paneValue,
    );

    return {
      mode: resultMode,
      panes,
      columns,
      rows: gridRows,
      ...(columnWidths ? { columnWidths } : {}),
      legendItems,
      shapeLegendItems: figureShapeLegend(firstLayers, paneShapes),
      colorLegendTitle: spec.color_legend_title,
      shapeLegendTitle: spec.shape_legend_title,
      seriesLabels,
      colors: figureColors,
      seriesOrder: figureSeries,
      dashedNames: first?.dashedNames ?? new Set(),
      valueAffixes: first?.valueAffixes ?? resolveValueAffixes(spec),
      xAxisTitle: spec.x_axis_title ?? null,
      dataInScope: first?.dataInScope ?? [],
      tooltipXParse: first?.tooltipXParse,
      tooltipXFormat: first?.tooltipXFormat,
      legendVisualOrder: firstLayers?.legendVisualOrder,
      netMode: firstLayers?.netMode,
    };
  };

  // PER-PANE mode: each pane is its OWN single-frame SVG with an independent y-scale and units
  // (a continuous x range is still shared — see sharesXRange) (Plot faceting can't give
  // independent y-scales, so we render + compose N
  // mini-SVGs instead of one faceted SVG). Each pane gets a distinct deterministic
  // classNameSuffix ("p0", "p1", …) so clip-path ids stay unique across the composed DOM, and
  // `pane: true` thins its line stroke.
  // Horizontal panes always share their value axis (validation rejects per-pane), so they take the
  // shared path below whatever the mode says.
  if (mode === "per-pane" && !hp) {
    // Variable pane widths in per-pane mode: distribute the inner data width by the resolved
    // weights, but EVERY column keeps its own full y-label gutter (independent axes). Absent
    // (equal) ⇒ leave widths undefined so the live grid uses equal `1fr` columns as before.
    const perPaneWidthsAt = (left: number | undefined): number[] => perPaneColumnWidths(availW, columns, gridGap, colWeights, left).colWidths;
    const perPaneWidths = variableWidths ? perPaneWidthsAt(opts.marginLeft) : undefined;
    // Coordinate x-label rotation/wrap + bottom margin across panes so their baselines align — each
    // pane draws its own x-axis, so a pane with longer/rotated labels would otherwise sit lower.
    // Data width per column: the variable per-pane widths, else the single equal pane width.
    const perPaneDataW = perPaneWidths
      ? perPaneWidths.map((w) => w - (opts.marginLeft ?? TBL_MARGIN_LEFT) - paneMarginRight)
      : Array.from({ length: columns }, () => (opts.width ?? availW) - (opts.marginLeft ?? TBL_MARGIN_LEFT) - paneMarginRight);
    const { mode: ppXLabelMode, marginBottom: ppMarginBottom } = coordinateXLabels(perPaneDataW, perPaneDataW.map(() => opts.marginLeft ?? TBL_MARGIN_LEFT));
    // The panes share one x range (see sharesXRange), read off a probe render of each pane.
    const xProbes = sharesXRange(spec) ? allPaneValues.map(probePane) : [];
    const sharedX = figureSharedX(xProbes);
    const xTickValues = figureXTickValues(spec, xProbes);
    // Ticks fit the narrowest pane, measured with the margins renderPane itself subtracts.
    const xTickWidth = paneTickWidth(
      spec,
      Array.from({ length: columns }, (_, c) => perPaneWidths?.[c] ?? opts.width ?? availW),
      opts.marginLeft ?? TBL_MARGIN_LEFT,
      opts,
    );
    // Each pane renders over its own rows only (own y-domain/units). Under a filtering selector its
    // value axis is the union of its own under every selection (R15).
    const paneYDomains = filtering ? selectionYDomains(sharedX ? { sharedX } : {}).panes : undefined;
    const rendered = renderPanes((col, value) => ({
      ...(paneYDomains ? { yDomain: paneYDomains.get(value) ?? probePane(value).yDomain } : {}),
      ...(perPaneWidths ? { width: perPaneWidths[col] } : {}),
      ...(ppXLabelMode ? { xLabelMode: ppXLabelMode } : {}),
      ...(ppMarginBottom != null ? { marginBottom: ppMarginBottom } : {}),
      ...(sharedX ? { sharedX } : {}),
      ...(xTickWidth != null ? { xTickWidth } : {}),
      ...(xTickValues ? { xTickValues } : {}),
    }));
    return figureResult("per-pane", rendered, perPaneWidths, perPaneWidths && perPaneWidthsAt);
  }

  // Shared mode's layout: its columns' widths and the x-axis labels its panes agree on.
  function sharedLayout(on: DrawnPanes = drawnNow) {
    // 3. Per-row width math (single source: sharedColumnWidths). The label-less (non-leftmost)
    //    columns drop the label gutter for a small left margin; column OUTER widths are made unequal
    //    so the inner DATA width is IDENTICAL across a row (labeled col 0 wider, label-less cols
    //    narrower). `availW`/`gridGap`/`colWeights` were resolved once above (shared by both modes).
    const { colWidths, marginLeft: colMarginLeft } = sharedColumnWidths(
      availW,
      on.columns,
      gridGap,
      opts.marginLeft ?? TBL_MARGIN_LEFT,
      on === drawnNow ? colWeights : colWeightsOf(on.rows, on.paneValues, on.columns),
    );

    // 3b. Vertical categorical facets: coordinate the x-axis label layout so panes' baselines align
    //     (shared by both modes — see coordinateXLabels). Data width per column: the shared-mode
    //     column outer width minus its own left margin + the right margin.
    const colDataW = colWidths.map((w, c) => w - (colMarginLeft[c] as number) - paneMarginRight);
    const { mode: forcedXLabelMode, marginBottom: forcedMarginBottom } = coordinateXLabels(colDataW, colMarginLeft, on);
    const xTickWidth = paneTickWidth(spec, colWidths, colMarginLeft, opts);
    const pane = (col: number): Partial<RenderOptions> => ({
      width: colWidths[col],
      ...(forcedXLabelMode ? { xLabelMode: forcedXLabelMode } : {}),
      ...(forcedMarginBottom != null ? { marginBottom: forcedMarginBottom } : {}),
      hideYAxisLabels: col > 0,
      marginLeft: colMarginLeft[col],
      ...(xTickWidth != null ? { xTickWidth, ...(on.columns > 1 ? { xTickBeside: true } : {}) } : {}),
    });
    return { colWidths, pane };
  }

  // SHARED mode: the SAME per-pane composition as above (N independent mini-SVGs in the grid,
  // each its own frame with its own crosshair / dimming / selection), with TWO differences:
  //   1. ALL panes use ONE shared y-domain, computed once over ALL in-scope rows.
  //   2. y-axis tick LABELS show only on the leftmost column (col 0); panes with col > 0 keep
  //      their gridlines + plot area + left margin but hide the tick label text (so panes stay
  //      aligned and the same width).

  // 1. Shared y-domain: probe EACH pane independently and UNION the per-pane domains. A single
  //    combined probe over all in-scope rows would, for STACKED bars, sum same-category rows
  //    ACROSS panes (panes share the x-categories) and inflate the scale. Probing per pane and
  //    unioning is correct for every chart type, and — because computeYAxis's nice-rounding is
  //    monotonic — yields exactly the combined-probe domain for line/single-series/grouped bars,
  //    so those stay unchanged. Each per-pane probe already applies the bar zero-baseline +
  //    value-label headroom, so the union endpoints carry it. Probe SVGs are discarded.
  //    A lone yAxisPolicy bound's ascending fallback is decided on the FIGURE (Ruling 74): whenever
  //    another pane ascends on its own, a pane whose own axis needed it (nothing on the bound's open
  //    side) contributes the domain it had before the fallback existed (reversed or [b, b]), not its
  //    fallback domain. That keeps its pinned end as its own markers extend it (a facet-scoped marker
  //    beyond a bar's ceiling), and leaves those figures exactly as they were before the fallback.
  //    Dropping the pane instead lost such a marker's extent and drew it off the frame. Only when
  //    every pane needs the fallback does the figure take it, as the union of their fallback domains.
  //    Reversed axes are unioned on their numeric bounds (see unionValueDomain).
  //    Vertical bars, stacks and histograms are probed at the layout they are drawn at: their callouts and marker labels make the
  //    axis longer by px. A waterfall's levels take their room on the shared axis itself, in every pane
  //    (withLabelRoom), so its probes leave their own axes as they are.
  const shared = hp ? undefined : sharedLayout();
  if (shared) {
    const layouts = new Map([[drawnNow, shared]]);
    const at = (value: string, on: DrawnPanes = drawnNow): Partial<RenderOptions> => {
      if (!layouts.has(on)) layouts.set(on, sharedLayout(on));
      return layouts.get(on)!.pane(Math.max(0, on.paneValues.indexOf(value)) % on.columns);
    };
    if (spec.chartType === "waterfall") layoutOf = (value, on) => ({ ...at(value, on), growYDomain: false });
    else if (spec.chartType === "bar" || spec.chartType === "stacked" || spec.chartType === "histogram") layoutOf = at;
  }
  const probes = allPaneValues.map(probePane);
  //    Shared x range (continuous axes), from the same probes; ticks fit the narrowest column (3c).
  const sharedX = sharesXRange(spec) ? figureSharedX(probes) : undefined;
  //    Under a filtering selector, the union over every selection and pane instead (R15), each pane
  //    probed at the shared bins and x range it is drawn with.
  let sharedYDomain: [number, number] =
    (filtering
      ? selectionYDomains({ ...(binThresholds ? { binThresholds } : {}), ...(sharedX ? { sharedX } : {}) }).shared
      : undefined) ?? unionValueDomain(probes);
  if (shared && !filtering && opts.yDomain == null) {
    // Only `valueLabel` of the hooks prints what is measured here.
    const hooks = opts.hooks?.valueLabel ? { valueLabel: opts.hooks.valueLabel } : undefined;
    sharedYDomain = withLabelRoom(spec, probes, sharedYDomain, (o) =>
      allPaneValues.map((value) => renderPane(spec, allPaneRowsOf(value), { ...opts, height: effHeight, pane: true, paneFacetValue: value, hooks, ...(binThresholds ? { binThresholds } : {}), ...(sharedX ? { sharedX } : {}), ...layoutOf(value), ...o }, "probe")),
    );
  }

  // Horizontal panes: one row, the label column left of the first pane and HPANE_GAP between panes,
  // every plot the same width (sharedColumnWidths with the label column as col 0's margin). Each pane
  // draws the figure's rows and series on the shared value axis; only the leftmost labels the rows.
  if (hp) {
    const { colWidths: hpWidths } = sharedColumnWidths(availW, columns, HPANE_GAP, hp.gutter);
    const rendered = renderPanes((col, value) => {
      const series = hp.series(value);
      return {
        yDomain: sharedYDomain,
        width: hpWidths[col],
        categoryGutter: col === 0 ? hp.gutter : SHARED_LABELLESS_MARGIN_LEFT,
        ...(col > 0 ? { hideCategoryLabels: true } : {}),
        sectionHeaderWidth: availW,
        sharedRowOrder: hp.order.categories,
        // Sections: keyed and grouped as the figure decided, so every pane opens the same gaps.
        sharedSectionKeyed: hp.order.sectionKeyed,
        ...(hp.order.sectionOf ? { sharedSectionOf: hp.order.sectionOf } : {}),
        sharedSeries: series,
        // What the pane draws: a pane coloured by its facet is one series, whatever the figure's count.
        chartSeriesCount: series.length,
      };
    });
    const result = figureResult("shared", rendered, hpWidths);
    return {
      ...result,
      panes: result.panes.map((p, i) => ({
        ...p,
        rowOrder: hp.order.categories,
        ...(hp.order.sectionOf ? { rowSectionOf: hp.order.sectionOf } : {}),
        titleDx: horizontalPaneTitleDx(i % columns, hp.gutter),
      })),
      paneHeights: result.panes.map(() => (effHeight as number) + markerRoomPx),
    };
  }

  // 3c. x ticks (the shared x range is above, with the y probes); ticks fit the narrowest column.
  //     Under `x_range: per-pane` each pane ticks its own values (filterPaneOpts, else renderPane's).
  const xTickValues = ownXRange ? undefined : figureXTickValues(spec, probes);

  // 4. Render each pane as its own single frame at its column's OUTER width + left margin, forcing
  //    the shared y-domain. Panes hide the y-tick LABELS on non-leftmost columns.
  const rendered = renderPanes((col) => ({
    yDomain: sharedYDomain,
    ...(binThresholds ? { binThresholds } : {}),
    ...(sharedX ? { sharedX } : {}),
    ...(xTickValues ? { xTickValues } : {}),
    ...shared!.pane(col),
  }));
  return figureResult("shared", rendered, shared!.colWidths, (left) => sharedColumnWidths(availW, columns, gridGap, left, colWeights).colWidths);
}
